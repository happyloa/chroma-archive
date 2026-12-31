# /// script
# requires-python = ">=3.11"
# dependencies = ["fonttools==4.69.1", "brotli==1.2.1"]
# ///
"""Run after an Astro build. Only the generated WOFF2 files and CSS ship to browsers."""

from hashlib import sha256
from html.parser import HTMLParser
from itertools import groupby
from pathlib import Path
from urllib.request import urlopen

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

REVISION = 'ff5f6bca9517e1875f133deba6cc680c1212a936'
FAMILIES = {
    'Sans': '864727d210d54f2537bbe23b3a839436c3992af72de9322af5270897246bd44f',
    'Serif': '0077e18f57c6908f4a000969880940bdb0dad057c0e8d98b49dc364c3d1b09c6',
}
DIST = Path('dist')
OUT = Path('src/fonts')
CACHE = Path('node_modules/.cache/chroma-fonts')
# Serif text is always 400 and only the large `font-light` headings use 300, so each weight ships
# as a static file. Sans really mixes 400 and 500 and stays variable.
SERIF_WEIGHT = 400
LIGHT_WEIGHT = 300
VOID = {'br', 'hr', 'img', 'input', 'link', 'meta', 'source', 'wbr'}


class Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.skip = False
        self.chars = set()
        # Text inside `font-light` elements; nested tags are tracked by depth.
        self.light = set()
        self.light_depth = 0

    def handle_starttag(self, tag, attrs):
        if tag not in VOID and (
            self.light_depth or 'font-light' in (dict(attrs).get('class') or '').split()
        ):
            self.light_depth += 1
        if tag in ('script', 'style'):
            self.skip = True

    def handle_endtag(self, tag):
        if self.light_depth and tag not in VOID:
            self.light_depth -= 1
        if tag in ('script', 'style'):
            self.skip = False

    def handle_data(self, data):
        if not self.skip:
            self.chars.update(data)
            if self.light_depth:
                self.light.update(data)


def characters():
    if not (DIST / 'index.html').exists():
        raise SystemExit('Run npm run build first.')
    common = set(chr(i) for i in range(32, 127))
    all_chars = set()
    light = set()
    years = {}
    for page in DIST.rglob('*.html'):
        path = page.relative_to(DIST)
        if path.parts[0] == 'en':
            # English pages do not use the Chinese fonts (see global.css).
            continue
        text = Text()
        text.feed(page.read_text(encoding='utf-8'))
        # Latin letters and digits come from Fraunces.
        light.update(c for c in text.light if ord(c) > 0x2E7F)
        if path.as_posix() in ('index.html', 'archive/index.html', 'space/index.html'):
            common.update(text.chars)
        if page.parent.parent == DIST / 'years' and page.parent.name.isdigit():
            # Neighbouring years share a cache entry when browsing the archive.
            key = str(int(page.parent.name) // 2 * 2)
            years.setdefault(key, set()).update(text.chars)
        else:
            # Year pages have their own supplements, so "more" only covers the rest.
            all_chars.update(text.chars)
    # Client-only notifications and lab controls.
    client = set(Path('src/i18n/client.ts').read_text(encoding='utf-8'))
    groups = {'common': common, 'more': (all_chars | client) - common}
    for key, chars in sorted(years.items()):
        groups[key] = (chars | client) - common
    return groups, light


def unicode_ranges(points):
    for _, group in groupby(enumerate(sorted(points)), key=lambda pair: pair[1] - pair[0]):
        values = [code for _, code in group]
        yield f'U+{values[0]:X}' + (f'-{values[-1]:X}' if len(values) > 1 else '')


def source(family, expected):
    path = CACHE / f'{family}.ttf'
    if not path.exists():
        url = (f'https://raw.githubusercontent.com/google/fonts/{REVISION}/ofl/'
               f'noto{family.lower()}tc/Noto{family}TC%5Bwght%5D.ttf')
        with urlopen(url, timeout=120) as response:
            data = response.read()
        if sha256(data).hexdigest() != expected:
            raise ValueError(f'Invalid download: {family}')
        path.write_bytes(data)
    if sha256(path.read_bytes()).hexdigest() != expected:
        raise ValueError(f'Invalid font: {path}')
    return path


def write(original, family, name, chars, suffix, weight=None):
    """Save one subset and return its @font-face rule. A fixed weight drops the variable axis."""
    with TTFont(original, recalcTimestamp=False) as font:
        points = set(map(ord, chars)) & font.getBestCmap().keys()
        if not points:
            return None
        tool = subset.Subsetter()
        tool.populate(unicodes=points)
        tool.subset(font)
        if weight:
            instancer.instantiateVariableFont(font, {'wght': weight}, inplace=True)
        filename = f'noto-{family.lower()}-tc-{name}.woff2'
        font.flavor = 'woff2'
        font.save(OUT / filename)
        print(filename, len(points), (OUT / filename).stat().st_size)
        return f"""@font-face {{
  font-family: 'Noto {family} TC {suffix}';
  font-style: normal;
  font-display: swap;
  font-weight: {weight or '100 900'};
  src: url('./{filename}') format('woff2');
  unicode-range: {','.join(unicode_ranges(points))};
}}"""


def main():
    groups, light = characters()
    CACHE.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    styles = {key: ['/* Generated by scripts/subset-fonts.py */'] for key in groups}
    for family, digest in FAMILIES.items():
        original = source(family, digest)
        weight = SERIF_WEIGHT if family == 'Serif' else None
        for name, chars in groups.items():
            suffix = 'Extra' if name == 'more' else 'Variable'
            rule = write(original, family, name, chars, suffix, weight)
            if rule:
                styles[name].append(rule)
        if family == 'Serif':
            rule = write(original, family, 'light', light, 'Variable', LIGHT_WEIGHT)
            if rule:
                styles['common'].append(rule)
    for key, css in styles.items():
        filename = 'noto.css' if key == 'common' else f'supplement-{key}.css'
        (OUT / filename).write_text('\n\n'.join(css) + '\n', encoding='utf-8', newline='\n')


if __name__ == '__main__':
    main()
