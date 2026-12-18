import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = '.lighthouseci';
if (!existsSync(dir)) process.exit(0);
const pages = new Map();
for (const file of readdirSync(dir)
  .filter((name) => /^lhr-.*\.json$/.test(name))
  .sort()) {
  const { finalUrl, audits, categories } = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  const path = new URL(finalUrl).pathname;
  const value = (id) => Math.round(audits[id].numericValue);
  const tasks = audits['long-tasks']?.details?.items ?? [];
  const longest = Math.max(0, ...tasks.map(({ duration }) => duration));
  const row = {
    score: Math.round(categories.performance.score * 100),
    FCP: value('first-contentful-paint'),
    LCP: value('largest-contentful-paint'),
    TBT: value('total-blocking-time'),
    CLS: Number(audits['cumulative-layout-shift'].numericValue.toFixed(3)),
    SI: value('speed-index'),
    longestTask: Math.round(longest),
    KiB: Math.round(value('total-byte-weight') / 1024),
  };
  if (!pages.has(path)) pages.set(path, []);
  pages.get(path).push(row);
}

for (const [path, runs] of pages) {
  // Match LHCI's per-metric median for performance and LCP.
  const median = (key) => {
    const sorted = runs.map((run) => run[key]).sort((a, b) => a - b);
    return (
      (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
    );
  };
  console.log(
    `LHCI ${path} median score=${median('score')} LCP=${median('LCP')}ms TBT=${median('TBT')}ms`,
  );
  console.table(runs);
}
