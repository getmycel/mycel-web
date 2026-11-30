#!/usr/bin/env bun
/**
 * Offline test for the production web build: serve `dist/` with
 * `vite preview`, visit once online (the service worker installs, the
 * sample's package and the template catalog get cached), then stop the
 * server, go offline and check that the app reloads, compiles, shows the
 * offline badge and the cached gallery, and explains an uncached template.
 *
 *     bun run offline   # builds first; or: bun e2e/offline.ts after `vite build`
 */
import { spawn } from "node:child_process";
import puppeteer from "puppeteer-core";

const PORT = 4174;
const url = `http://localhost:${PORT}/`;

const server = spawn("bunx", ["vite", "preview", "--port", String(PORT), "--strictPort"], {
  cwd: new URL("..", import.meta.url).pathname,
  stdio: "ignore",
  detached: true,
});
const stopServer = () => {
  // The whole group: bunx runs vite as a child.
  if (server.pid) {
    try {
      process.kill(-server.pid);
    } catch {}
  }
};

const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
const logs: string[] = [];
try {
  for (let i = 0; ; i++) {
    if (await fetch(url).then((r) => r.ok, () => false)) break;
    if (i > 100) throw new Error("vite preview didn't start");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  page.on("console", (m) => logs.push(`${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`pageerror: ${e}`));
  page.on("requestfailed", (r) => logs.push(`failed: ${r.url()} ${r.failure()?.errorText}`));
  const compiled = (timeout: number) =>
    page.waitForFunction(
      () => /^Compiled in/.test(document.querySelector(".status")?.textContent ?? "") && document.querySelectorAll(".page svg").length > 0,
      { timeout },
    );

  // Online: first visit. The service worker installs and takes control.
  await page.goto(url);
  await compiled(90_000);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, { timeout: 60_000 });
  // The IEEE sample caches its Universe package and font-store fonts.
  await page.click(".page-link:not([aria-current])");
  await page.waitForFunction(() => document.querySelector(".source pre")?.textContent?.includes("#show: ieee.with("), { timeout: 10_000 });
  await compiled(90_000);
  // Opening the gallery caches the catalog.
  await page.click(".gallery-button");
  await page.waitForSelector(".template-gallery[open] .gallery-card", { timeout: 30_000 });
  await page.keyboard.press("Escape");
  if (await page.$(".offline-badge")) throw new Error("offline badge shown while online");
  console.log("online visit done (service worker controls the page, package and catalog cached)");

  // Offline: no server, no network.
  stopServer();
  await page.setOfflineMode(true);
  await page.waitForSelector(".offline-badge", { timeout: 5_000 });
  await page.waitForFunction(() => document.querySelector(".announcer")?.textContent?.startsWith("Offline."), { timeout: 5_000 });
  await page.reload();
  await page.waitForFunction(() => document.querySelector(".source pre")?.textContent?.includes("#show: ieee.with("), { timeout: 30_000 });
  await compiled(60_000);
  await page.waitForSelector(".offline-badge", { timeout: 5_000 });
  console.log(`offline reload works (${await page.$eval(".status", (e) => e.textContent)})`);

  // Offline mode doesn't cover the engine's Web Worker (it can't emulate
  // network conditions); interception does, so fail Universe there.
  await page.setRequestInterception(true);
  page.on("request", (request) => {
    if (new URL(request.url()).hostname.endsWith("typst.org")) void request.abort("internetdisconnected");
    else void request.continue();
  });
  await page.click(".gallery-button");
  await page.waitForSelector(".template-gallery[open] .gallery-card", { timeout: 30_000 });
  const note = await page.$eval(".gallery-offline", (e) => e.textContent?.replace(/\s+/g, " ").trim());
  // A template that was never used here: its package can't be downloaded.
  await page.type(".template-gallery input[type=search]", "basic-resume");
  await page.waitForFunction(() => document.querySelectorAll(".gallery-card").length < 10, { timeout: 5_000 });
  const pagesBefore = await page.$$eval(".tree-link", (links) => links.length);
  await page.click(".gallery-card[data-spec^='@preview/basic-resume:']");
  await page.waitForFunction(() => /offline/.test(document.querySelector(".status")?.textContent ?? ""), { timeout: 30_000 });
  if ((await page.$$eval(".tree-link", (links) => links.length)) !== pagesBefore) throw new Error("a failed template left a page");
  console.log(`offline gallery works ("${note}"; choosing an uncached one: "${await page.$eval(".status", (e) => e.textContent)}")`);

  await page.setOfflineMode(false);
  await page.waitForFunction(() => !document.querySelector(".offline-badge"), { timeout: 5_000 });
  await page.waitForFunction(() => document.querySelector(".announcer")?.textContent === "Back online.", { timeout: 5_000 });
  console.log("offline test passed");
} catch (error) {
  console.error(logs.slice(-20).join("\n"));
  const pages = await browser.pages();
  const last = pages[pages.length - 1];
  if (process.env.SHOT) await last?.screenshot({ path: process.env.SHOT }).catch(() => {});
  if (last)
    console.error(
      await last
        .evaluate(() => `svgs: ${document.querySelectorAll(".page svg").length}, pages: ${document.querySelectorAll(".page").length}; status: ${document.querySelector(".status")?.textContent}; source: ${document.querySelector(".source pre")?.textContent?.slice(0, 80)}; body: ${document.body.innerText.slice(0, 200)}`)
        .catch(String),
    );
  throw error;
} finally {
  await browser.close();
  stopServer();
}
