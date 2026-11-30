// PROTOTYPE: screenshots out/*.html into png/. Desktop pages at 1440x900, phone pages at 390x844.
import { readdirSync, mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const here = new URL(".", import.meta.url).pathname;
const only = process.argv[2];
mkdirSync(`${here}png`, { recursive: true });
const browser = await chromium.launch();
for (const file of readdirSync(`${here}out`).filter((f) => f.endsWith(".html") && (!only || f.startsWith(only)))) {
  const phone = file.includes("phone");
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    deviceScaleFactor: phone ? 2 : 1.5,
  });
  await page.goto(`file://${here}out/${file}`);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${here}png/${file.replace(".html", ".jpg")}`, type: "jpeg", quality: 88 });
  await page.close();
}
await browser.close();
