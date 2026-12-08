/**
 * CSP check: serves the production build (`dist/`) with the desktop app's
 * Content-Security-Policy from `tauri.conf.json`, then drives the app in
 * Chromium (first compile, the IEEE sample with its Universe package, font
 * store and GitHub request, the template gallery, the source editor) and
 * fails on any violation.
 *
 * `cargo tauri dev` loads the dev server, where Tauri applies no CSP, so this
 * and the desktop self-test against the built files are what exercise it:
 *
 *     bun run build && bun e2e/csp.ts
 */
import puppeteer from "puppeteer-core";

const PORT = 4175;
const url = `http://localhost:${PORT}/`;
const dist = new URL("../dist/", import.meta.url).pathname;
const conf = await Bun.file(new URL("../../desktop-mobile/src-tauri/tauri.conf.json", import.meta.url)).json();
const directives: Record<string, string> = conf.app.security.csp;
// `CSP_SET='script-src=…'` replaces one directive (to try a change, or to see a violation caught).
for (const [name, sources] of [process.env.CSP_SET?.split(/=(.*)/s) ?? []].filter((pair) => pair.length > 1))
  directives[name!] = sources!;
const csp = Object.entries(directives)
  .map(([name, sources]) => `${name} ${sources}`)
  .join("; ");

const server = Bun.serve({
  port: PORT,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    let file = Bun.file(dist + (path === "/" ? "index.html" : path.slice(1)));
    if (!(await file.exists())) file = Bun.file(`${dist}index.html`);
    return new Response(file, { headers: { "Content-Security-Policy": csp } });
  },
});

const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
const violations: string[] = [];
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  await page.exposeFunction("reportViolation", (text: string) => violations.push(text));
  await page.evaluateOnNewDocument(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      const report = (window as unknown as { reportViolation(text: string): void }).reportViolation;
      report(`${event.effectiveDirective} blocked ${event.blockedURI || "inline"} (${event.sourceFile}:${event.lineNumber})`);
    });
  });
  // Workers report their own violations only to the console.
  page.on("console", (m) => {
    if (/Content Security Policy/i.test(m.text())) violations.push(`console: ${m.text()}`);
  });
  const compiled = (timeout: number) =>
    page.waitForFunction(
      () => /^Compiled in/.test(document.querySelector(".status")?.textContent ?? "") && document.querySelectorAll(".page svg").length > 0,
      { timeout },
    );

  await page.goto(url);
  await compiled(90_000);
  // The IEEE sample: a Universe package, font-store fonts and a GitHub request.
  await page.click(".page-link:not([aria-current])");
  await page.waitForFunction(() => document.querySelector(".source pre")?.textContent?.includes("#show: ieee.with("), { timeout: 10_000 });
  await compiled(90_000);
  // The gallery: the Universe catalog and its thumbnails.
  await page.click(".gallery-button");
  await page.waitForSelector(".template-gallery[open] .gallery-card img", { timeout: 30_000 });
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>(".gallery-card img")].some((img) => img.complete && img.naturalWidth > 0), { timeout: 30_000 });
  await page.keyboard.press("Escape");
  // The source editor: CodeMirror injects its styles at runtime; highlighting comes from the engine.
  await page.click(".source-switch [data-value=typst]");
  await page.waitForFunction(
    () => {
      const editor = document.querySelector(".cm-editor");
      return !!editor && getComputedStyle(editor).display === "flex" && !!document.querySelector(".cm-line [class*='typ-']");
    },
    { timeout: 10_000 },
  );
  await page.click(".source-switch [data-value=blocks]");

  if (violations.length) throw new Error(`CSP violations:\n${violations.join("\n")}`);
  console.log(`csp test passed (${csp.length} chars of policy, no violations)`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  // A blocked engine shows up as a timeout first; say what was blocked.
  if (violations.length && !(error instanceof Error && error.message.startsWith("CSP violations")))
    console.error(`CSP violations:\n${violations.join("\n")}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.stop(true);
}
