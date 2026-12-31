# Chroma Archive

Pantone 歷年年度代表色（2000 至今）的展示網站：色值、配色，以及 3D 產品設計發想。

網站：https://chroma-archive.piafyoyo06.workers.dev

技術：Astro、three.js、GSAP、Lenis、Tailwind CSS，部署在 Cloudflare Workers。

> 本站為個人作品，與 Pantone LLC 無關。色值皆為螢幕近似值，不是官方色彩標準。PANTONE® 為 Pantone LLC 的註冊商標。

## 開發

需要 Node.js 22.23.4 以上。

```bash
npm install
npm run dev          # http://localhost:4321
npm run build
npm run deploy       # 手動部署（推到 main 會自動部署）
```

```bash
npm run lint
npm run check        # 型別檢查
npm test             # 單元測試
npm run test:e2e     # Playwright（Chromium、WebKit）
npm run test:visual  # 截圖比對，只在本機跑
npm run size         # 打包大小（先 build）
npm run lhci         # Lighthouse（先 build）
```

## 部署

推到 `main` 由 Cloudflare Workers Builds 自動部署到正式站，不等 CI 結果。推送前先在本機跑 lint、`format:check`、`check`、`test`、`build`。

## 原則

- 介面只用中性色，元件的顏色只用 `ink`、`paper`、`coty`、`coty-ink`。
- 文字內容都是 HTML，WebGL 只做視覺；沒有 WebGL 或開啟減少動態效果時退回靜態版面。
- 每個動畫都處理 `prefers-reduced-motion`。
- 不使用 Pantone 官方圖片、商標圖形或官方文案。
- 新增一年只加資料，不寫特例程式碼。
- WCAG 2.2 AA。

效能預算：首頁初始 JS 120 KB、three.js 與場景 250 KB（gzip，CI 超標就失敗）；單一 3D 模型 1.5 MB；CLS 0.05；LCP 2.5 秒（CI 只警告，因為共用機器量測不穩）。

## 新增年度色

1. `data/colors.json` 的 `years` 尾端加一筆。
2. 複製 `src/content/years/_template.md` 成 `[year].md` 並填寫。
3. 執行 `npm run test:e2e` 和 `npm run test:visual`。測試會從 `data/colors.json` 讀取最新年份和色數。確認截圖差異符合預期後，再用 `npm run test:visual -- --update-snapshots` 更新基準。
4. 本機檢查通過並確認可以部署後，再推到 `main`。

顏色引用：`2016-1` 是 2016 年第 2 個年度色（從 0 起算），也可以直接寫 `#E8DCCB`。

## 更新中文字型

新增年度文章或改過中文文案後，先執行 `npm run build`，再用 `uv run scripts/subset-fonts.py` 更新 `src/fonts/`，最後重新建置。把更新過的字型和 CSS 一起提交。一般建置直接沿用這些檔案，不需要安裝 Python。

腳本從 Google Fonts 下載指定版本的 Noto Sans TC 和 Noto Serif TC，檢查 SHA-256 後才取用。首頁、典藏和色彩空間共用一組字，其他頁面用到的字另外打包。Noto Serif TC 只打包 400 一種字重，`font-light` 大標題用到的字另外做成 300 的小檔；中文襯線字要用其他字重時，先改腳本。原始授權放在 `public/fonts/`。

## 暫時無法升級的套件

- TypeScript 暫留 6.0.3。`typescript-eslint` 8.79.0 要求 TypeScript 低於 6.1，`@astrojs/check` 0.9.12 只支援 5 和 6。
- Fontsource 的四個字型套件暫留 5。`@fontsource/fraunces` 與 `@fontsource/inter` 6 不再附 `.woff`，產生 OG 圖的 satori 不支援 woff2；`@fontsource-variable/inter` 6 把 `→`、`↗` 等箭頭移到 104 KB 的 extra 字型檔，每一頁都會多下載。

## 待辦

- 決定草稿年份要不要顯示設計發想（目前有就顯示）。
- 自訂網域、Web Analytics。換網域時一起改 `astro.config.mjs` 的 `site` 和 `public/robots.txt`。
- 實機測試（iPhone Safari 換頁、中階 Android 幀率）與 VoiceOver、NVDA。
- 投稿 Awwwards。
