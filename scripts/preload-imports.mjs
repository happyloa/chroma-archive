// @ts-check
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 讓瀏覽器從 HTML 就能找到入口腳本的共用模組。
 * 只走靜態 imports，保留 three.js、模型載入器等模組的延遲載入。
 * @returns {import('astro').AstroIntegration}
 */
export default function preloadImports() {
  /** @type {Map<string, string[]>} */
  const imports = new Map();
  return {
    name: 'preload-imports',
    hooks: {
      'astro:build:setup'({ updateConfig }) {
        updateConfig({
          plugins: [
            {
              name: 'collect-static-imports',
              generateBundle(_, bundle) {
                if (this.environment.name !== 'client') return;
                for (const asset of Object.values(bundle)) {
                  if (asset.type === 'chunk') imports.set(asset.fileName, asset.imports);
                }
              },
            },
          ],
        });
      },
      async 'astro:build:done'({ dir }) {
        const root = fileURLToPath(dir);
        for (const file of await readdir(root, { recursive: true })) {
          if (!file.endsWith('.html')) continue;
          const path = join(root, file);
          const html = await readFile(path, 'utf8');
          const entries = [...html.matchAll(/<script\b[^>]*\bsrc="\/([^"]+\.js)"/g)].map(
            (m) => m[1],
          );
          const modules = new Set(entries);
          // Set 的走訪也會包含後續加入的項目，同一個模組只處理一次。
          for (const name of modules) {
            for (const dep of imports.get(name) ?? []) {
              if (imports.has(dep)) modules.add(dep);
            }
          }
          for (const name of entries) modules.delete(name);
          if (!modules.size) continue;
          const links = [...modules]
            .map((name) => `<link rel="modulepreload" href="/${name}">`)
            .join('');
          await writeFile(path, html.replace('</head>', links + '</head>'));
        }
      },
    },
  };
}
