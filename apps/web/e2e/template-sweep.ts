#!/usr/bin/env bun
/**
 * Template sweep: start a page from each Typst Universe template in the real
 * web app (headless Chromium), wait for it to settle, then record how it looks
 * and what the editor made of it: a screenshot of the editor beside the
 * preview, the editor's block census (raw Typst, function, math, code blocks,
 * rendered crops), preview pages, diagnostics, the options form's fields,
 * console errors and timings. One JSON line per template; templates already
 * in the output are skipped, so a stopped sweep resumes.
 *
 *     bun run dev   # in another terminal
 *     bun e2e/template-sweep.ts --out ~/dev/mycel-template-sweep [--names a,b] [--from rust.jsonl] [--limit N] [--concurrency 2]
 *
 * `--from` takes the Rust sweep's JSONL (`examples/templates.rs --all --json`)
 * and sweeps the templates whose starter compiled there.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import puppeteer, { type Browser } from "puppeteer-core";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const url = arg("url") ?? `http://localhost:${process.env.MYCEL_PORT || 5174}/`;
const out = arg("out") ?? join(process.env.HOME ?? ".", "dev/mycel-template-sweep");
const concurrency = Number(arg("concurrency") ?? 2);
const results = join(out, "ui.jsonl");
const shots = join(out, "shots");
mkdirSync(shots, { recursive: true });

const lines = (path: string) =>
  existsSync(path)
    ? readFileSync(path, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];

let names: string[] = arg("names")?.split(",") ?? [];
const from = arg("from");
if (from) names.push(...lines(from).filter((r) => r.compiles).map((r) => r.name as string));
const done = new Set(lines(results).map((r) => r.name as string));
names = [...new Set(names)].filter((n) => !done.has(n));
const limit = arg("limit");
if (limit) names = names.slice(0, Number(limit));
console.log(`${names.length} templates to sweep (${done.size} already done)`);

/** Status lines that mean the engine is still busy. */
const BUSY = /compil|load|fetch|download|start|wait/i;

async function sweep(browser: Browser, name: string) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 300));
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${String(e).slice(0, 300)}`));
  await page.evaluateOnNewDocument(() => {
    addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = ".toast-stack { display: none; }";
      document.head.append(style);
    });
  });
  const record: Record<string, unknown> = { name };
  try {
    await page.goto(url);
    // First run makes the two sample pages and compiles the welcome page.
    await page.waitForFunction(
      () => /^Compiled in/.test(document.querySelector(".status")?.textContent ?? "") && document.querySelectorAll(".page-link").length === 2,
      { timeout: 120_000 },
    );
    await page.click(".gallery-button");
    await page.waitForSelector(".template-gallery[open] .gallery-card", { timeout: 60_000 });
    await page.type(".template-gallery input[type=search]", name);
    const card = `.template-gallery .gallery-card[data-spec^='@preview/${name}:']`;
    await page.waitForSelector(card, { timeout: 10_000 });
    record.spec = await page.$eval(card, (b) => b.getAttribute("data-spec"));
    const started = Date.now();
    await page.click(card);
    // A package with several starters asks which one first: take the first.
    await page.waitForFunction(() => document.querySelectorAll(".page-link").length === 3 || document.querySelector(".starter-dialog[open]"), {
      timeout: 120_000,
    });
    if (await page.$(".starter-dialog[open]")) {
      record.starters = await page.$$eval(".starter-dialog[open] input[name=starter]", (inputs) => inputs.length);
      await page.click(".starter-dialog[open] button[value=create]");
      await page.waitForFunction(() => document.querySelectorAll(".page-link").length === 3, { timeout: 120_000 });
    }
    // Settled: the status isn't busy and hasn't changed for 2 s.
    await page.waitForFunction(
      (busy: string) => {
        const w = window as unknown as { __sweep?: { text: string; since: number } };
        const text = document.querySelector(".status")?.textContent ?? "";
        if (!w.__sweep || w.__sweep.text !== text) w.__sweep = { text, since: Date.now() };
        return !new RegExp(busy, "i").test(text.replace(/^Compiled in.*/, "")) && Date.now() - w.__sweep.since > 2000;
      },
      { timeout: 180_000, polling: 250 },
      BUSY.source,
    );
    record.settleMs = Date.now() - started;
    // Block renders (crops of the main compile) arrive after it; give them a moment.
    await new Promise((r) => setTimeout(r, 1500));
    Object.assign(
      record,
      await page.evaluate(() => {
        const editor = document.querySelector(".doc-editor .ProseMirror") ?? document.querySelector(".doc-editor");
        const count = (sel: string) => editor?.querySelectorAll(sel).length ?? 0;
        const views: Record<string, number> = {};
        for (const el of editor?.querySelectorAll("[data-source-view]") ?? []) {
          const k = el.getAttribute("data-source-view") ?? "?";
          views[k] = (views[k] ?? 0) + 1;
        }
        const functions: Record<string, number> = {};
        for (const el of editor?.querySelectorAll("[data-function-block]") ?? []) {
          const k = el.getAttribute("data-function-block") ?? "?";
          functions[k] = (functions[k] ?? 0) + 1;
        }
        const top = [...(editor?.children ?? [])];
        return {
          status: document.querySelector(".status")?.textContent ?? "",
          previewPages: document.querySelectorAll(".page svg").length,
          diagnostics: [...document.querySelectorAll(".diagnostics li")].map((li) => (li.textContent ?? "").trim().slice(0, 200)),
          topBlocks: top.length,
          topKinds: top.reduce<Record<string, number>>((acc, el) => {
            const k = el.getAttribute("data-source-view") ?? (el.hasAttribute("data-function-block") ? "functionBlock" : el.tagName.toLowerCase());
            acc[k] = (acc[k] ?? 0) + 1;
            return acc;
          }, {}),
          sourceViews: views,
          functionBlocks: functions,
          renderedCrops: count(".block-render-crop img"),
          editorTextChars: (editor?.textContent ?? "").length,
          editorHeight: editor?.scrollHeight ?? 0,
          missingFontsBanner:
            [...document.querySelectorAll("p, div, span")]
              .filter((el) => (el.textContent ?? "").trim().startsWith("This page uses fonts"))
              .at(-1)
              ?.textContent?.trim()
              .slice(0, 300) ?? null,
        };
      }),
    );
    await page.screenshot({ path: join(shots, `${name}.webp`), type: "webp", quality: 70 });
    // The options form: one field per named parameter of the template function.
    try {
      await page.click('button[aria-label="Page actions"]');
      await page.waitForSelector(".action-menu:popover-open [data-action=template-options]", { timeout: 3_000 });
      await page.click(".action-menu:popover-open [data-action=template-options]");
      await page.waitForSelector(".template-options[open]", { timeout: 10_000 });
      await new Promise((r) => setTimeout(r, 500));
      record.optionFields = await page.$$eval(".template-options [name]", (els) => [...new Set(els.map((e) => e.getAttribute("name")))].length);
      await page.keyboard.press("Escape");
    } catch {
      record.optionFields = null;
    }
    // A tall shot of the editor alone (Edit mode), to see more of the blocks.
    const edit = await page.evaluateHandle(() => [...document.querySelectorAll("header button")].find((b) => b.textContent?.trim() === "Edit"));
    if (edit.asElement()) {
      await (edit.asElement() as import("puppeteer-core").ElementHandle<Element>).click();
      await page.setViewport({ width: 1400, height: 2400 });
      await new Promise((r) => setTimeout(r, 1000));
      await page.screenshot({ path: join(shots, `${name}.edit.webp`), type: "webp", quality: 60 });
    }
  } catch (e) {
    record.failure = String(e).split("\n")[0].slice(0, 300);
    record.status = await page.$eval(".status", (el) => el.textContent ?? "").catch(() => null);
    await page.screenshot({ path: join(shots, `${name}.webp`), type: "webp", quality: 70 }).catch(() => {});
  }
  record.consoleErrors = errors.slice(0, 20);
  await context.close().catch(() => {});
  return record;
}

const launch = () =>
  puppeteer.launch({
    executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
let browser = await launch();
/** One relaunch at a time when Chromium dies under both workers. */
let relaunching: Promise<Browser> | null = null;
const liveBrowser = async () => {
  if (browser.connected) return browser;
  relaunching ??= launch().then((b) => {
    browser = b;
    relaunching = null;
    return b;
  });
  return relaunching;
};
try {
  const queue = [...names];
  let finished = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (let name = queue.shift(); name; name = queue.shift()) {
        const started = Date.now();
        const record = await sweep(await liveBrowser(), name);
        // The browser died under this template: not the template's fault, try it again.
        if (!browser.connected || /Connection closed|Target closed|Session closed/.test(String(record.failure ?? ""))) {
          console.log(`browser lost during ${name}; retrying it`);
          queue.push(name);
          continue;
        }
        record.totalMs = Date.now() - started;
        appendFileSync(results, `${JSON.stringify(record)}\n`);
        finished++;
        console.log(`[${finished}/${names.length}] ${record.failure ? "FAIL" : "ok  "} ${name} (${record.totalMs} ms) ${record.failure ?? record.status}`);
      }
    }),
  );
} finally {
  await browser.close();
}
