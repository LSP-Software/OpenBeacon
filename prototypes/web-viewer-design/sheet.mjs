// PROTOTYPE: node sheet.mjs <out.png> <columns> <cellWidth> <image...> stitches images from png/ into one contact sheet.
import { chromium } from "playwright-core";
const here = new URL(".", import.meta.url).pathname;
const [out, cols, cell, ...names] = process.argv.slice(2);
const html = `<body style="margin:0;background:#777;padding:12px;display:grid;grid-template-columns:repeat(${cols},${cell}px);gap:12px;width:max-content">${names.map((n) => `<img src="file://${here}png/${n}.jpg" style="width:100%">`).join("")}</body>`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
await page.setContent("<p>x</p>");
await page.goto("file://" + here + "out/1-map.html");
await page.setContent(html);
await page.waitForTimeout(400);
await page.screenshot({ path: `${here}png/${out}`, fullPage: true });
await browser.close();
