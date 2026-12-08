#!/usr/bin/env bun
/**
 * Screenshots for the README: a fresh browser profile (so the first-run
 * sample pages), 1440×900 at 2× for the desktop shots, a 390×844 phone.
 *
 *     bun run dev   # in another terminal
 *     bun e2e/readme-shots.ts [url] [dir]   # docs/images/ by default
 *
 * Unlike `smoke.ts` this checks nothing; it only waits until each view has
 * settled (compiled, fonts and thumbnails loaded) before taking it.
 */
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import puppeteer, { type Page } from "puppeteer-core";

const url = process.argv[2] ?? `http://localhost:${process.env.MYCEL_PORT || 5174}/`;
const dir = process.argv[3] ?? fileURLToPath(new URL("../../../docs/images", import.meta.url));
mkdirSync(dir, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium",
  args: ["--no-sandbox"],
});

/** Until the status says compiled and every font and image has loaded. */
async function settled(page: Page, extra?: () => boolean) {
  await page.waitForFunction(
    (check) =>
      /^Compiled in/.test(document.querySelector(".status")?.textContent ?? "") &&
      (!check || new Function(`return (${check})()`)()),
    { timeout: 90_000 },
    extra?.toString(),
  );
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Lazy images below the fold never load, so wait at most 10 s.
    const loads = [...document.images]
      .filter((img) => !img.complete)
      .map((img) => new Promise((done) => (img.addEventListener("load", done, { once: true }), img.addEventListener("error", done, { once: true }))));
    await Promise.race([Promise.all(loads), new Promise((done) => setTimeout(done, 10_000))]);
  });
  // Let transitions and the scroll-spy finish.
  await new Promise((done) => setTimeout(done, 600));
}

/** Click the editor mode button labelled `label` (Edit, Split, Preview). */
async function mode(page: Page, label: string) {
  await page.$$eval(".modes button", (buttons, l) => buttons.find((b) => b.textContent?.trim() === l)?.click(), label);
}

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await page.goto(url);
  await settled(page, () => document.querySelectorAll(".page-link").length === 2);

  // The welcome page, editing: blocks with rendered math and the contents panel.
  await mode(page, "Edit");
  await settled(page);
  await page.screenshot({ path: `${dir}/editor.png` });

  // The IEEE sample (a Universe template), editor beside the preview.
  await page.$$eval(".page-link", (links) =>
    (links.find((l) => l.textContent?.trim() === "IEEE paper") as HTMLElement | undefined)?.click(),
  );
  await mode(page, "Split");
  await settled(
    page,
    () => (document.querySelector(".source pre")?.textContent ?? "").includes("#show: ieee.with(") && document.querySelectorAll(".page svg").length > 0,
  );
  await page.screenshot({ path: `${dir}/split.png` });

  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await settled(page);
  await page.screenshot({ path: `${dir}/split-dark.png` });
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);

  // The same page in a colour theme (Catppuccin Mocha), chosen in Settings.
  await page.evaluate(() => localStorage.setItem("mycel:theme", JSON.stringify({ mode: "catppuccin-mocha" })));
  await page.reload();
  await settled(page, () => document.querySelectorAll(".page-link").length === 2);
  await page.$$eval(".page-link", (links) =>
    (links.find((l) => l.textContent?.trim() === "IEEE paper") as HTMLElement | undefined)?.click(),
  );
  await mode(page, "Split");
  await settled(
    page,
    () =>
      document.documentElement.dataset.theme === "catppuccin-mocha" &&
      (document.querySelector(".source pre")?.textContent ?? "").includes("#show: ieee.with(") &&
      document.querySelectorAll(".page svg").length > 0,
  );
  await page.screenshot({ path: `${dir}/split-catppuccin.png` });
  await page.evaluate(() => localStorage.removeItem("mycel:theme"));
  await page.reload();
  await settled(page);

  // The template gallery (Typst Universe).
  await page.click(".gallery-button");
  await page.waitForSelector(".template-gallery[open] .gallery-card img", { timeout: 30_000 });
  await settled(page);
  await page.screenshot({ path: `${dir}/gallery.png` });
  await page.keyboard.press("Escape");

  // A phone: the sample in preview.
  const phone = await browser.newPage();
  await phone.emulate({
    viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    userAgent: "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36",
  });
  await phone.goto(url);
  await settled(phone, () => document.documentElement.dataset.layout === "mobile");
  await phone.tap(".mode-toggle");
  await settled(phone, () => document.querySelector(".mode-toggle")?.textContent?.trim() === "Edit" && !!document.querySelector(".page svg"));
  await phone.screenshot({ path: `${dir}/mobile.png` });

  console.log(`screenshots in ${dir}`);
} finally {
  await browser.close();
}
