#!/usr/bin/env bun
/**
 * Spike (d) driver for Chromium: opens the demo with `?bench=<blocks>` and waits
 * for the in-page benchmark (`src/bench.ts`) to post its results to the dev server.
 *
 *     bun run dev   # in another terminal
 *     bun e2e/bench.ts [blocks] [url]
 */
import puppeteer from "puppeteer-core";

const blocks = process.argv[2] ?? "5000";
const url = process.argv[3] ?? `http://localhost:${process.env.MYCEL_PORT || 5174}/`;
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  page.on("pageerror", (e) => console.error(`pageerror: ${e}`));
  if (process.env.STYLE) await page.evaluateOnNewDocument((css) => {
    document.addEventListener("DOMContentLoaded", () => document.head.append(Object.assign(document.createElement("style"), { textContent: css })));
  }, process.env.STYLE);
  await page.goto(`${url}?bench=${blocks}`);
  await page.waitForFunction(() => document.title === "bench done", { timeout: 300_000 });
  console.log(await page.$eval(".status", (el) => el.textContent));
} finally {
  await browser.close();
}
