#!/usr/bin/env bun
/**
 * Smoke test for the web demo: open it in headless Chromium, check the
 * welcome page (Mycel's default template), then wait for the WebAssembly
 * engine to compile the IEEE sample (template from Typst Universe +
 * a live `@mycel/sdk` request), edit a block, check the preview updates.
 *
 *     bun run dev   # in another terminal
 *     bun e2e/smoke.ts [url] [screenshot-dir]   # screenshots/ at the repo root by default
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { strToU8, unzipSync, zipSync } from "fflate";
import puppeteer from "puppeteer-core";

/** 1×1 PNGs in three colours (distinct bytes, so distinct assets). */
const PNG_RED = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
const PNG_GREEN = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNg+M8AAAICAQB7CYF4AAAAAElFTkSuQmCC";
const PNG_BLUE = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC";

const url = process.argv[2] ?? `http://localhost:${process.env.MYCEL_PORT || 5174}/`;
const shots = process.argv[3] ?? fileURLToPath(new URL("../../../screenshots", import.meta.url));
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  const logs: string[] = [];
  page.on("console", (m) => logs.push(`${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`pageerror: ${e}`));

  const storeFonts: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/fonts/store/") && r.url().endsWith(".otf")) storeFonts.push(r.url().split("/").pop() ?? "");
  });
  // Toasts sit over the top of the window and take clicks (to dismiss them), so
  // they would catch clicks meant for the UI below. Hidden except in the step
  // that checks them (`data-smoke-toasts` on <html>).
  await page.evaluateOnNewDocument(() => {
    addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "html:not([data-smoke-toasts]) .toast-stack { display: none; }";
      document.head.append(style);
    });
  });
  await page.goto(url);
  const status = () => page.$eval(".status", (el) => el.textContent ?? "");
  /**
   * Click `selector`, retrying once when the node was detached by a re-render
   * between Puppeteer finding it and clicking: compiles and synced edits
   * rerender the editor and the page tree while the smoke test runs.
   */
  const clickSelector = async (selector: string) => {
    try {
      await page.click(selector);
    } catch (error) {
      if (!String(error).includes("detached from document")) throw error;
      await page.click(selector);
    }
  };
  /** Run a command from the header's "⋯" page menu. */
  const pageAction = async (action: string) => {
    await page.click('button[aria-label="Page actions"]');
    await page.waitForSelector(`.action-menu:popover-open [data-action=${action}]`, { timeout: 5_000 });
    await page.click(`.action-menu:popover-open [data-action=${action}]`);
  };
  /** Page menu → Export… → choose `format` (a command id such as `export-pdf`) → Export. */
  const exportAs = async (format: string) => {
    await pageAction("export");
    await page.waitForSelector(`.export-dialog[open] input[value=${format}]`, { timeout: 5_000 });
    await page.click(`.export-dialog[open] input[value=${format}]`);
    await page.click(".export-dialog[open] button[type=submit]");
  };
  /** Open the Library (the sidebar's "Mycel" menu → Library…) on `tab`. */
  const openLibrary = async (tab: "templates" | "fonts" | "plugins") => {
    await page.click(".sidebar-footer .brand");
    await page.waitForSelector(".action-menu:popover-open [data-action=library]", { timeout: 5_000 });
    await page.click(".action-menu:popover-open [data-action=library]");
    await page.waitForSelector(`.library-dialog[open] [data-tab=${tab}]`, { timeout: 5_000 });
    await page.click(`.library-dialog[open] [data-tab=${tab}]`);
  };
  // First run makes two sample pages and leaves the welcome page open. It
  // has no template, so the preview uses Mycel's default one (Inter, from
  // the font store).
  await page.waitForFunction(
    () =>
      /^Compiled in/.test(document.querySelector(".status")?.textContent ?? "") &&
      (document.querySelector(".source pre")?.textContent ?? "").startsWith("= Welcome to Mycel") &&
      document.querySelectorAll(".page-link").length === 2,
    { timeout: 90_000 },
  );
  if ((await page.$eval(".source pre", (e) => e.textContent ?? "")).includes("#show:")) throw new Error("the welcome page has a template");
  if (!storeFonts.some((f) => f.startsWith("Inter-"))) throw new Error(`no Inter from the font store: ${storeFonts}`);
  // The page menu holds page commands only, in three groups; the workspace
  // menu (Mycel, at the bottom of the sidebar) has the Library; starring is a toggle next to the title.
  await page.click('button[aria-label="Page actions"]');
  await page.waitForSelector(".action-menu:popover-open [data-action]", { timeout: 5_000 });
  const pageMenu = await page.$eval(".action-menu:popover-open", (el) => ({
    ids: [...el.querySelectorAll<HTMLElement>("[data-action]")].map((b) => b.dataset.action),
    separators: el.querySelectorAll("[role=separator]").length,
  }));
  if (pageMenu.ids.join() !== "template-options,files,export,export-to-folder,delete" || pageMenu.separators !== 2) {
    throw new Error(`unexpected page menu: ${JSON.stringify(pageMenu)}`);
  }
  await page.keyboard.press("Escape");
  await page.click(".sidebar-footer .brand");
  await page.waitForSelector(".action-menu:popover-open [data-action=library]", { timeout: 5_000 });
  await page.keyboard.press("Escape");
  await page.click("header .star-toggle");
  await page.waitForSelector('header .star-toggle[aria-pressed="true"]', { timeout: 5_000 });
  await page.click("header .star-toggle");
  await page.waitForSelector('header .star-toggle[aria-pressed="false"]', { timeout: 5_000 });
  console.log("menus work (page menu: 5 commands in 3 groups; Mycel ▾ has the Library; star toggles by the title)");
  // Its options are the default template's; paper "a5" makes the page A5.
  await pageAction("template-options");
  await page.waitForSelector(".template-options[open] [name='paper']", { timeout: 10_000 });
  const defaults = await page.$$eval(".template-options [name]", (els) => els.map((e) => e.getAttribute("name")));
  for (const name of ["paper", "text-size", "font", "justify"]) {
    if (!defaults.includes(name)) throw new Error(`default template options lack ${name}: ${defaults}`);
  }
  await page.type(".template-options [name='paper']", '"a5"');
  await page.click(".template-options button[value='save']");
  await page.waitForFunction(() => document.querySelector(".page svg")?.getAttribute("viewBox")?.includes("419.5"), { timeout: 10_000 });
  console.log(`welcome page works (default template, Inter from the store, ${defaults.length} options, A5 applied)`);
  // The document rail: the headings in its Contents tab beside the editor
  // (in split view too: the rail, not the editor's width, holds them).
  await page.waitForSelector('.document-rail nav[aria-label="Contents"]', { visible: true, timeout: 5_000 });
  await page.setViewport({ width: 1400, height: 600 });
  await page.click(".modes button:nth-child(1)");
  const panelEntries = () => page.$$eval('nav[aria-label="Contents"] .contents-entry', (els) => els.map((e) => e.textContent?.trim()));
  const welcomeHeadings = ["Welcome to Mycel", "Writing", "Tasks", "A live plugin"];
  if (JSON.stringify(await panelEntries()) !== JSON.stringify(welcomeHeadings)) throw new Error(`contents panel lists ${await panelEntries()}`);
  const spied = (text: string) =>
    page.waitForFunction(
      (want) => document.querySelector('.contents-entry[aria-current="location"]')?.textContent?.trim() === want,
      { timeout: 5_000 },
      text,
    );
  await spied("Welcome to Mycel");
  // Clicking an entry scrolls to the heading, puts the caret there and marks it.
  await page.click(".document-rail li:nth-child(3) .contents-entry");
  await page.waitForFunction(
    () => {
      const block = document.querySelector(".doc-editor .mycel-revealed");
      const anchor = document.getSelection()?.anchorNode;
      return block?.textContent === "Tasks" && !!anchor && block.contains(anchor);
    },
    { timeout: 5_000 },
  );
  await spied("Tasks");
  await page.screenshot({ path: `${shots}/document-rail.png` });
  // Scrolling by hand moves the mark: the top is the first heading, the end the last.
  const paneBox = (await (await page.$(".editor-pane"))!.boundingBox())!;
  await page.mouse.move(paneBox.x + paneBox.width / 2, paneBox.y + paneBox.height / 2);
  await page.mouse.wheel({ deltaY: -5000 });
  await spied("Welcome to Mycel");
  await page.mouse.wheel({ deltaY: 5000 });
  await spied("A live plugin");
  // The editor's zoom is in the strip above it, and doesn't scale the rail.
  const widthAt = () => page.$eval(".document-rail", (el) => Math.round(el.getBoundingClientRect().width));
  const panelWidth = await widthAt();
  await page.click('.editor-strip .zoom-bar button[aria-label="Zoom in"]');
  await page.click('.editor-strip .zoom-bar button[aria-label="Zoom in"]');
  await page.waitForFunction(() => document.querySelector(".document")?.getAttribute("style")?.includes("zoom: 1.") === true, { timeout: 5_000 });
  if ((await widthAt()) !== panelWidth) throw new Error("zooming the document scaled the document rail");
  await page.click(".editor-strip .zoom-bar button:nth-child(2)");
  await page.waitForFunction(() => document.querySelector(".document")?.getAttribute("style")?.includes("zoom: 1;") === true, { timeout: 5_000 });
  // Folding the rail is remembered (`mycel:files-rail`); the folded strip opens it at a tab.
  const remembered = () => page.evaluate(() => localStorage.getItem("mycel:files-rail"));
  await page.click(".document-rail .rail-fold");
  await page.waitForFunction(() => !document.querySelector('nav[aria-label="Contents"]')?.checkVisibility(), { timeout: 5_000 });
  if ((await remembered()) !== "1") throw new Error(`folding the rail left mycel:files-rail = ${await remembered()}`);
  await page.click(".document-rail .rail-open-contents");
  await page.waitForFunction(() => !!document.querySelector('nav[aria-label="Contents"]')?.checkVisibility(), { timeout: 5_000 });
  if ((await remembered()) !== "0") throw new Error(`opening the rail left mycel:files-rail = ${await remembered()}`);
  await page.click(".modes button:nth-child(2)");
  await page.setViewport({ width: 1400, height: 900 });
  console.log("document rail works (contents tab beside the editor, click moves the caret, follows scrolling, zoom in the strip, fold remembered)");
  // The live plugin (built-in `@mycel/github-card`) and display math show their part of the page render in the editor.
  await page.waitForSelector('.doc-editor [data-function-block="repo-card"] .block-render-crop img', { timeout: 15_000 });
  await page.waitForSelector('.doc-editor div[data-source-view="mathBlock"] .block-render-crop img', { timeout: 15_000 });
  const pluginCrop = await page.$eval('.doc-editor [data-function-block="repo-card"] .block-render-crop', (el) => {
    const r = el.getBoundingClientRect();
    return { width: Math.round(r.width), height: Math.round(r.height) };
  });
  if (pluginCrop.height < 20 || pluginCrop.width < 200) throw new Error(`plugin render has an odd size: ${JSON.stringify(pluginCrop)}`);
  await page.screenshot({ path: `${shots}/block-renders.png` });
  // Clicking a rendered block still opens its source; Escape closes it
  // without touching the document (no new line) and leaves the block selected.
  const blockCount = () => page.$eval(".doc-editor .tiptap", (el) => el.children.length);
  const blocksBefore = await blockCount();
  await page.click('.doc-editor div[data-source-view="mathBlock"] .source-display');
  await page.waitForSelector('.doc-editor div[data-source-view="mathBlock"] .source-field', { timeout: 5_000 });
  await page.keyboard.press("Escape");
  await page.waitForSelector('.doc-editor div[data-source-view="mathBlock"].ProseMirror-selectednode', { timeout: 5_000 });
  if ((await blockCount()) !== blocksBefore) throw new Error(`Escape changed the document: ${blocksBefore} → ${await blockCount()} blocks`);
  console.log(`block renders work (live plugin ${pluginCrop.width}×${pluginCrop.height}, display math; click opens the source)`);

  // In edit mode (no preview) the full compile waits for a pause, and an
  // edited math block renders on its own well before that.
  await page.click(".modes button:nth-child(1)");
  const mathImage = () => page.$eval('.doc-editor div[data-source-view="mathBlock"] .block-render-crop img', (img) => (img as HTMLImageElement).src);
  const imageBefore = await mathImage();
  const statusBefore = await status();
  await page.click('.doc-editor div[data-source-view="mathBlock"] .source-display');
  await page.waitForSelector('.doc-editor div[data-source-view="mathBlock"] .source-field', { timeout: 5_000 });
  await page.keyboard.down("Control");
  await page.keyboard.press("KeyA");
  await page.keyboard.up("Control");
  await page.keyboard.type("x^2 + y^2 = z^2");
  const mathTyped = Date.now();
  await page.waitForFunction(
    (before) => {
      const img = document.querySelector('.doc-editor div[data-source-view="mathBlock"] .block-render-crop img') as HTMLImageElement | null;
      return !!img && img.src !== before && img.complete;
    },
    { timeout: 10_000 },
    imageBefore,
  );
  const snippetMs = Date.now() - mathTyped;
  const statusAtSnippet = await status();
  await page.keyboard.down("Control");
  await page.keyboard.press("Enter");
  await page.keyboard.up("Control");
  if (statusAtSnippet !== statusBefore) throw new Error(`a full compile ran before the math block re-rendered (${statusBefore} → ${statusAtSnippet})`);
  if ((await mathImage()) === imageBefore) throw new Error("the edited math block kept its old render");
  await page.click(".modes button:nth-child(2)");
  console.log(`edit mode renders an edited block on its own (${snippetMs} ms after typing, before the deferred full compile)`);
  // Typing elsewhere on the page recompiles it, so the crops get new page
  // images; they must swap without a blank frame (an image shown before it
  // has loaded) and never disappear.
  await page.evaluate(() => {
    const flags = { blank: 0, empty: 0, swaps: 0 };
    (window as unknown as { cropFlags: typeof flags }).cropFlags = flags;
    const watch = (selector: string) => {
      const target = document.querySelector(selector);
      if (!target) return;
      new MutationObserver(() => {
        const images = [...target.querySelectorAll<HTMLImageElement>(".block-render-crop img")];
        if (!images.length) flags.empty++;
        flags.swaps++;
        if (images.some((img) => !img.complete || img.naturalWidth === 0)) flags.blank++;
      }).observe(target, { childList: true, subtree: true });
    };
    watch('.doc-editor [data-function-block="repo-card"] .function-call');
    watch('.doc-editor div[data-source-view="mathBlock"] .source-display');
  });
  await page.click(".doc-editor .tiptap h1");
  await page.keyboard.press("End");
  await page.keyboard.type(" again", { delay: 60 });
  await page.waitForFunction(() => (document.querySelector(".source pre")?.textContent ?? "").includes("Welcome to Mycel again"), { timeout: 10_000 });
  await new Promise((r) => setTimeout(r, 1500));
  const cropFlags = await page.evaluate(() => (window as unknown as { cropFlags: { blank: number; empty: number; swaps: number } }).cropFlags);
  if (cropFlags.blank || cropFlags.empty) throw new Error(`crops flickered while typing elsewhere: ${JSON.stringify(cropFlags)}`);
  for (let i = 0; i < " again".length; i++) await page.keyboard.press("Backspace");
  console.log(`crops swap without flicker while typing elsewhere (${cropFlags.swaps} swaps, none blank)`);
  // A rendered call edits as Typst source: it becomes a raw block with the
  // call, its rendering stays above, edits go live, and Escape puts the source back.
  await page.click('.doc-editor [data-function-block="repo-card"] .function-call');
  const callField = '.doc-editor div[data-source-view="rawTypst"].is-editing .source-field';
  await page.waitForSelector(callField, { timeout: 5_000 });
  const fieldText = (selector: string) =>
    page.$eval(selector, (f) => [...f.querySelectorAll(".cm-line")].map((line) => line.textContent).join("\n"));
  const callText = await fieldText(callField);
  if (callText !== '#repo-card("typst/typst")') throw new Error(`unexpected call source:\n${callText}`);
  await page.waitForSelector('.doc-editor div[data-source-view="rawTypst"].is-editing .block-render-crop img', { timeout: 15_000 });
  // Typst's own highlighter colours the source (the field is CodeMirror).
  await page.waitForSelector(`${callField} .typ-func`, { timeout: 5_000 });
  await page.keyboard.down("Control");
  await page.keyboard.press("End");
  await page.keyboard.up("Control");
  await page.keyboard.type("\n#v(1pt)");
  await page.waitForFunction(() => (document.querySelector(".source pre")?.textContent ?? "").includes("#v(1pt)"), { timeout: 10_000 });
  if (!(await page.$(callField))) throw new Error("the source editor closed on a live update");
  // The live update leaves the caret where it was: typing goes on at the end.
  await page.keyboard.type("2");
  const afterLive = await fieldText(callField);
  if (!afterLive.endsWith("#v(1pt)2")) throw new Error(`typing after a live update landed elsewhere:\n${afterLive}`);
  await page.keyboard.press("Backspace");
  // A long source scrolls inside its field (about twenty lines) instead of growing without end.
  for (let i = 0; i < 30; i++) await page.keyboard.type(`\n// line ${i}`);
  const longField = await page.$eval(`${callField} .cm-scroller`, (s) => ({ shown: s.clientHeight, full: s.scrollHeight }));
  if (longField.full <= longField.shown || longField.shown > 600) throw new Error(`a long source doesn't scroll in its field: ${JSON.stringify(longField)}`);
  await (await page.$('.doc-editor div[data-source-view="rawTypst"].is-editing'))?.screenshot({ path: `${shots}/source-edit.png` });
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => {
      const src = document.querySelector(".source pre")?.textContent ?? "";
      return src.includes('#repo-card("typst/typst")') && !src.includes("#v(1pt)");
    },
    { timeout: 10_000 },
  );
  console.log("rendered calls edit as source (render above, live updates, Escape restores)");

  // Plugins: the built-in GitHub card is listed with what it may fetch, and
  // its command in the # menu inserts the import and the call.
  await openLibrary("plugins");
  await page.waitForSelector(".library-dialog[open] .plugin-entry", { timeout: 10_000 });
  const pluginList = await page.$eval(".library-dialog[open]", (el) => el.textContent ?? "");
  if (!pluginList.includes("@mycel/github-card:0.2.0") || !pluginList.includes("api.github.com")) {
    throw new Error(`built-in plugin not listed: ${pluginList}`);
  }
  await page.keyboard.press("Escape");
  await page.click(".doc-editor .tiptap h1");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/github");
  await page.waitForSelector("#slash-menu [role=option]", { timeout: 5_000 });
  const pluginOption = await page.$eval("#slash-menu [role=option][aria-selected=true]", (el) => el.textContent ?? "");
  if (!pluginOption.includes("GitHub repo card")) throw new Error(`# menu offers ${pluginOption}`);
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => (document.querySelector(".source pre")?.textContent ?? "").split('#import "@mycel/github-card:0.2.0": repo-card').length > 2,
    { timeout: 10_000 },
  );
  // A fetch to a host no plugin was granted is blocked, and the app asks.
  await page.keyboard.press("Escape");
  await page.click(".doc-editor .tiptap h1");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  // Pasted, so the # menu doesn't take the keys.
  await page.$eval(".doc-editor .tiptap", (el) => {
    const data = new DataTransfer();
    data.setData("text/plain", '#import "@mycel/sdk:0.1.0": request\n\n#request("https://blocked.example/data").status');
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() => document.querySelector(".blocked-host")?.textContent?.includes("blocked.example"), { timeout: 15_000 });
  await page.click(".blocked-host .allow-host");
  await page.waitForFunction(() => !document.querySelector(".blocked-host"), { timeout: 5_000 });
  await openLibrary("plugins");
  await page.waitForSelector(".library-dialog[open] .allowed-host", { timeout: 5_000 });
  const allowed = await page.$eval(".library-dialog[open] .allowed-host", (el) => el.textContent ?? "");
  if (!allowed.includes("blocked.example")) throw new Error(`allowed hosts: ${allowed}`);
  await page.click('.library-dialog[open] [aria-label="Stop allowing blocked.example"]');
  await page.keyboard.press("Escape");
  console.log("plugins work (built-in card listed, # command inserts it, unknown host blocked and allowed on request)");
  // Delete it: the IEEE sample opens, and the rest of the test runs on that.
  await pageAction("delete");
  await page.waitForSelector(".confirm-dialog[open]", { timeout: 5_000 });
  await page.click(".confirm-dialog[open] button[value=confirm]");
  // Wait until the IEEE sample has compiled with every request (package,
  // HTTP, fonts) settled.
  await page.waitForFunction(
    () =>
      /^Compiled in/.test(document.querySelector(".status")?.textContent ?? "") &&
      (document.querySelector(".source pre")?.textContent ?? "").includes("#show: ieee.with(") &&
      document.querySelectorAll(".page svg").length > 0,
    { timeout: 90_000 },
  );
  const first = await page.$$eval(".page svg", (svgs) => svgs.length);
  console.log(`status: ${await status()} — ${first} page(s)`);
  // charged-ieee names TeX Gyre Termes, which comes from the font store.
  if (!storeFonts.some((f) => f.startsWith("texgyretermes"))) throw new Error(`no TeX Gyre Termes from the font store: ${storeFonts}`);
  console.log(`font store works (${storeFonts.length} files: ${storeFonts.join(", ")})`);
  await page.screenshot({ path: `${shots}/web-split.png` });
  // The contents tab keeps the numbers Typst prints (the IEEE template numbers its headings).
  await page.click(".modes button:nth-child(1)");
  await page.waitForFunction(
    () => {
      const entries = [...document.querySelectorAll('nav[aria-label="Contents"] .contents-entry')];
      return entries.length >= 2 && entries.every((e) => e.querySelector(".contents-number")?.textContent?.trim());
    },
    { timeout: 10_000 },
  );
  const numbered = await page.$$eval('nav[aria-label="Contents"] .contents-entry', (els) => els.map((e) => e.textContent?.trim()));
  console.log(`the contents tab keeps Typst's heading numbers (${numbered.join(" | ")})`);
  await page.click(".modes button:nth-child(2)");

  // Click-to-block: clicking text in the preview selects and highlights its
  // block. Glyphs are `<use>` elements; the title comes from the template
  // package (no block), so try glyphs down the page until one hits a block.
  const glyphs = await page.$$(".page svg use");
  let revealed: string | undefined;
  for (let i = 0; i < glyphs.length && !revealed; i += Math.max(1, Math.floor(glyphs.length / 40))) {
    await glyphs[i].click();
    revealed = await page
      .waitForSelector(".doc-editor .mycel-revealed", { timeout: 1_500 })
      .then((el) => el?.evaluate((e) => e.textContent ?? ""))
      .catch(() => undefined);
  }
  if (!revealed) throw new Error("clicking the preview never revealed a block");
  const caretInBlock = await page.$eval(".doc-editor .mycel-revealed", (el) => {
    const anchor = document.getSelection()?.anchorNode;
    return !!anchor && (el === anchor || el.contains(anchor)) && el.closest(".tiptap") === document.activeElement;
  });
  if (!caretInBlock) throw new Error("the revealed block doesn't hold the focused selection");
  await page.screenshot({ path: `${shots}/web-jump.png` });
  console.log(`click-to-block works (revealed: ${JSON.stringify(revealed.slice(0, 40))})`);

  // Editor → preview: Ctrl+Alt+P marks the caret's place in the preview.
  await page.keyboard.down("Control");
  await page.keyboard.down("Alt");
  await page.keyboard.press("KeyP");
  await page.keyboard.up("Alt");
  await page.keyboard.up("Control");
  await page.waitForSelector(".page .caret-marker", { timeout: 5_000 });
  const markerPage = await page.$eval(".page .caret-marker", (el) =>
    [...document.querySelectorAll(".page")].indexOf(el.closest(".page") as Element),
  );
  await page.screenshot({ path: `${shots}/web-caret.png` });
  console.log(`caret in the preview works (marked on page ${markerPage + 1})`);

  // Zoom: the buttons step through levels, Ctrl+0 in the preview fits again.
  const zoomLabel = () => page.$eval(".preview-strip .zoom-bar button:nth-child(2)", (b) => b.textContent?.trim() ?? "");
  const pageWidth = () => page.$eval(".page", (el) => el.getBoundingClientRect().width);
  const fitWidth = await pageWidth();
  if ((await zoomLabel()) !== "Fit") throw new Error(`zoom starts at ${await zoomLabel()}`);
  await page.click(".preview-strip .zoom-bar [aria-label='Zoom in']");
  await page.click(".preview-strip .zoom-bar [aria-label='Zoom in']");
  const zoomed = await zoomLabel();
  const zoomedWidth = await pageWidth();
  if (!zoomed.endsWith("%") || zoomedWidth <= fitWidth) throw new Error(`zoom in: ${zoomed}, ${fitWidth} → ${zoomedWidth} px`);
  await page.focus(".preview-pane");
  await page.keyboard.down("Control");
  await page.keyboard.press("0");
  await page.keyboard.up("Control");
  if ((await zoomLabel()) !== "Fit" || Math.abs((await pageWidth()) - fitWidth) > 1) throw new Error("Ctrl+0 didn't fit the preview again");
  console.log(`preview zoom works (Fit → ${zoomed}: ${Math.round(fitWidth)} → ${Math.round(zoomedWidth)} px, Ctrl+0 fits)`);

  // Editor zoom scales the document column (its text, and its width while
  // the pane has room); a click still lands the caret on the clicked word;
  // Ctrl+0 in the editor resets to 100%.
  const editorZoomLabel = () => page.$eval(".editor-strip .zoom-bar button:nth-child(2)", (b) => b.textContent?.trim() ?? "");
  const lineHeight = () =>
    page.$eval(".doc-editor .tiptap > p", (p) => {
      const range = document.createRange();
      range.selectNodeContents(p);
      return range.getClientRects()[0]?.height ?? 0;
    });
  if ((await editorZoomLabel()) !== "100%") throw new Error(`editor zoom starts at ${await editorZoomLabel()}`);
  const plain = await lineHeight();
  await page.click(".editor-strip .zoom-bar [aria-label='Zoom in']");
  await page.click(".editor-strip .zoom-bar [aria-label='Zoom in']");
  const editorZoomed = await editorZoomLabel();
  const big = await lineHeight();
  const factor = Number.parseFloat(editorZoomed) / 100;
  if (Math.abs(big / plain - factor) > 0.08) throw new Error(`editor zoom ${editorZoomed}: line box ${plain} → ${big} px`);
  // Click the middle of the first paragraph's third word.
  const target = await page.$eval(".doc-editor .tiptap > p", (p) => {
    const text = [...p.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").split(" ").length > 3);
    if (!text?.textContent) return null;
    const start = text.textContent.split(" ").slice(0, 2).join(" ").length + 1;
    const word = text.textContent.slice(start).split(" ")[0] ?? "";
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, start + word.length);
    const r = range.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, word };
  });
  if (!target) throw new Error("no plain text paragraph to click in the editor");
  await page.mouse.click(target.x, target.y);
  const clicked = await page.evaluate(() => {
    const sel = document.getSelection();
    const text = sel?.anchorNode?.textContent ?? "";
    const at = sel?.anchorOffset ?? 0;
    return (text.slice(0, at).split(" ").pop() ?? "") + (text.slice(at).split(" ")[0] ?? "");
  });
  if (clicked !== target.word) throw new Error(`editor click at ${editorZoomed} landed in "${clicked}", not "${target.word}"`);
  await page.keyboard.down("Control");
  await page.keyboard.press("0");
  await page.keyboard.up("Control");
  if ((await editorZoomLabel()) !== "100%" || Math.abs((await lineHeight()) - plain) > 0.5)
    throw new Error("Ctrl+0 didn't reset the editor zoom");
  console.log(`editor zoom works (100% → ${editorZoomed}, text ${Math.round(plain)} → ${Math.round(big)} px a line, click lands on "${target.word}", Ctrl+0 resets)`);

  // A rendered block has a permanent cue: a 2px rule in the margin before it.
  const cue = await page.$eval(".doc-editor .has-render", (el) => getComputedStyle(el, "::before").width);
  if (cue !== "2px") throw new Error(`a rendered block's cue is ${cue} wide`);
  // The editor strip's Blocks | Typst switch shows the source and goes back.
  const switchPressed = () => page.$eval(".source-switch [aria-pressed=true]", (b) => b.getAttribute("data-value"));
  if ((await switchPressed()) !== "blocks") throw new Error(`the switch starts on ${await switchPressed()}`);
  await page.click(".source-switch [data-value=typst]");
  await page.waitForSelector(".cm-editor", { visible: true, timeout: 10_000 });
  if ((await switchPressed()) !== "typst") throw new Error("the switch doesn't show Typst as chosen");
  await page.click(".source-switch [data-value=blocks]");
  await page.waitForFunction(() => !document.querySelector(".cm-editor") && !!document.querySelector(".doc-editor")?.checkVisibility(), { timeout: 10_000 });
  // The preview follows the editor's scroll (Follow, on by default in split view).
  if ((await page.$eval(".follow-toggle", (b) => b.getAttribute("aria-pressed"))) !== "true") throw new Error("Follow is off by default");
  console.log("strips work (rendered-block cue, Blocks | Typst switch, Follow on)");

  // The command palette (Ctrl+P) finds commands and runs them; Escape closes it.
  const runFromPalette = async (query: string) => {
    await page.keyboard.down("Control");
    await page.keyboard.press("KeyP");
    await page.keyboard.up("Control");
    await page.waitForSelector(".command-palette[open] .palette-input", { timeout: 5_000 });
    await page.keyboard.type(query);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector(".command-palette[open]"), { timeout: 5_000 });
  };
  await runFromPalette("preview only");
  await page.waitForSelector(".modes button:nth-child(3)[aria-pressed=true]", { timeout: 5_000 });
  await runFromPalette("editor and preview");
  await page.waitForSelector(".modes button:nth-child(2)[aria-pressed=true]", { timeout: 5_000 });
  await page.keyboard.down("Control");
  await page.keyboard.press("KeyP");
  await page.keyboard.up("Control");
  await page.waitForSelector(".command-palette[open]", { timeout: 5_000 });
  const pageTitle = (await page.$eval("header .crumb[aria-current=page]", (el) => el.textContent?.trim() ?? "")).slice(0, 12);
  await page.keyboard.type(pageTitle);
  await page.waitForSelector(".command-palette[open] .palette-option[data-kind=page]", { timeout: 5_000 }).catch(async () => {
    throw new Error(`the palette finds no page for "${pageTitle}": ${await page.$eval(".command-palette", (e) => e.textContent)}`);
  });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".command-palette[open]"), { timeout: 5_000 });
  console.log("command palette works (Ctrl+P runs view commands, finds pages, Escape closes)");

  // PDF export downloads the last compile.
  const downloads = await mkdtemp(join(tmpdir(), "mycel-pdf-"));
  const cdp = await page.createCDPSession();
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
  await exportAs("export-pdf");
  await page.waitForFunction(
    () => /^Exported PDF/.test(document.querySelector(".status")?.textContent ?? ""),
    { timeout: 10_000 },
  );
  // Named after the page, e.g. "Mycel a Typst-native workspace.pdf".
  const pdfName = () => readdirSync(downloads).find((f) => f.endsWith(".pdf"));
  for (let i = 0; i < 50 && !pdfName(); i++) await new Promise((r) => setTimeout(r, 100));
  const pdfPath = join(downloads, pdfName() ?? "missing.pdf");
  const pdfHead = readFileSync(pdfPath).subarray(0, 4).toString();
  if (pdfHead !== "%PDF") throw new Error(`downloaded file isn't a PDF: ${pdfHead}`);
  console.log(`PDF export works (${pdfName()}, ${await status()})`);

  // HTML export compiles for Typst's HTML target and adds a stylesheet.
  await exportAs("export-html");
  await page.waitForFunction(
    () => /^Exported (HTML|.*\.html)/.test(document.querySelector(".status")?.textContent ?? ""),
    { timeout: 15_000 },
  );
  const htmlName = () => readdirSync(downloads).find((f) => f.endsWith(".html"));
  for (let i = 0; i < 50 && !htmlName(); i++) await new Promise((r) => setTimeout(r, 100));
  const exported = readFileSync(join(downloads, htmlName() ?? "missing.html"), "utf8");
  // The sample's template restyles its headings into plain text, so check for MathML.
  if (!exported.startsWith("<!DOCTYPE html>") || !exported.includes("max-width: 46rem") || !exported.includes("<math"))
    throw new Error(`exported HTML lacks a doctype, our stylesheet or MathML: ${exported.slice(0, 300)}`);
  console.log(`HTML export works (${htmlName()}, ${Math.round(exported.length / 1024)} KB, ${await status()})`);

  // Template options: the form lists the template's named parameters; saving
  // rewrites `#show: ieee.with(..)`.
  await pageAction("template-options");
  await page.waitForSelector(".template-options[open] [name='title']", { timeout: 20_000 });
  const fields = await page.$$eval(".template-options [name]", (els) => els.map((e) => e.getAttribute("name")));
  for (const name of ["title", "authors", "abstract", "paper-size"]) {
    if (!fields.includes(name)) throw new Error(`options form lacks ${name}: ${fields}`);
  }
  // Content options are text without brackets; code options stay code.
  const title = await page.$eval(".template-options [data-mode=text] [name='title']", (e) => (e as HTMLInputElement).value);
  if (title !== "Mycel: a Typst-native workspace") throw new Error(`title field shows ${JSON.stringify(title)}`);
  await page.click(".template-options [name='title']");
  await page.keyboard.press("End");
  await page.keyboard.type(" *v2*");
  await page.click(".template-options [data-mode=code] [name='paper-size']");
  await page.keyboard.type('"a4"');
  await page.screenshot({ path: `${shots}/web-options.png` });
  await page.click(".template-options button[value='save']");
  await page.waitForFunction(
    () => {
      const src = document.querySelector(".source pre")?.textContent ?? "";
      return src.includes('paper-size: "a4",') && src.includes("title: [Mycel: a Typst-native workspace *v2*],");
    },
    { timeout: 10_000 },
  );
  if (await page.$(".template-options[open]")) throw new Error("options dialog stayed open");
  console.log(`template options work (${fields.length} fields, text title and code paper-size saved)`);

  // Type into the first paragraph and expect a recompile.
  await page.click(".doc-editor .tiptap p");
  await page.keyboard.press("End");
  await page.keyboard.type(" Edited live!");
  await page.waitForFunction(
    () => document.querySelector(".source pre")?.textContent?.includes("Edited live!"),
    { timeout: 10_000 },
  );
  await page.waitForFunction(
    () => /^Compiled in/.test(document.querySelector(".status")?.textContent ?? ""),
    { timeout: 10_000 },
  );
  console.log(`after edit: ${await status()}`);

  // Typst typing shortcuts in a new paragraph: `== ` heading, `*bold*`,
  // `_emph_`, `+ ` numbered list. Start after the one-line "Introduction"
  // heading so Enter makes a fresh paragraph (End only reaches the end of
  // the *visual* line in a wrapped paragraph).
  await page.click(".doc-editor .tiptap h1");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("== Moi");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Some *bold* and _emph_ text.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("+ first item");
  const typed = await page.waitForFunction(
    () => {
      const src = document.querySelector(".source pre")?.textContent ?? "";
      return src.includes("+ first item") ? src : false;
    },
    { timeout: 10_000 },
  );
  const source = String(await typed.jsonValue());
  for (const expected of ["\n== Moi\n", "\nSome *bold* and _emph_ text.\n", "\n+ first item\n"]) {
    if (!source.includes(expected)) throw new Error(`typing shortcut failed, missing ${JSON.stringify(expected)} in:\n${source}`);
  }
  if (source.includes("\\==")) throw new Error("`== ` was escaped instead of becoming a heading");
  console.log("Typst typing shortcuts work (== heading, *bold*, _emph_, + list)");

  // Inline math: typing `$x^2$` makes a math node; Enter-less commit via click + edit.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Area $x^2$ done");
  await page.waitForSelector(".doc-editor span[data-source-view='mathInline']", { timeout: 5_000 });
  await page.click(".doc-editor span[data-source-view='mathInline'] .source-display");
  await page.waitForSelector(".doc-editor .source-field", { timeout: 5_000 });
  // The inline field sits in the line of text, about as wide as its source.
  const inlineBox = await page.$eval(".doc-editor span[data-source-view='mathInline'] .source-field", (field) => {
    const r = field.getBoundingClientRect();
    const line = field.closest("p")!.getBoundingClientRect();
    return { width: Math.round(r.width), height: Math.round(r.height), lineWidth: Math.round(line.width), display: getComputedStyle(field).display };
  });
  if (inlineBox.display !== "inline-flex" || inlineBox.width > inlineBox.lineWidth / 2 || inlineBox.height > 60) {
    throw new Error(`inline source field has an odd box: ${JSON.stringify(inlineBox)}`);
  }
  await (await page.$(".doc-editor p:has(span[data-source-view='mathInline'] .source-field)"))?.screenshot({ path: `${shots}/inline-math-edit.png` });
  await page.keyboard.down("Control");
  await page.keyboard.press("A");
  await page.keyboard.up("Control");
  await page.keyboard.type("pi r^2");
  await page.keyboard.press("Enter");
  // Display math from the sample: open, change, commit with Ctrl+Enter.
  await page.click(".doc-editor div[data-source-view='mathBlock'] .source-display");
  await page.waitForSelector(".doc-editor div[data-source-view] .source-field", { timeout: 5_000 });
  // CodeMirror draws its own caret; it must be there and in a visible colour.
  const caret = await page
    .waitForSelector(".doc-editor .source-field .cm-cursor", { timeout: 5_000 })
    .then((cursor) => cursor!.evaluate((c) => getComputedStyle(c).borderLeftColor));
  if (caret === "transparent" || caret === "rgba(0, 0, 0, 0)") throw new Error(`source field caret is invisible (${caret})`);
  await page.keyboard.press("End");
  await page.keyboard.type(" + 1");
  await page.keyboard.down("Control");
  await page.keyboard.press("Enter");
  await page.keyboard.up("Control");
  const mathSource = String(
    await (
      await page.waitForFunction(
        () => {
          const src = document.querySelector(".source pre")?.textContent ?? "";
          return src.includes("$pi r^2$") && src.includes(" + 1 $") ? src : false;
        },
        { timeout: 10_000 },
      )
    ).jsonValue(),
  );
  if (!mathSource.includes("Area $pi r^2$ done")) throw new Error(`inline math edit failed:\n${mathSource}`);
  console.log("math editing works (inline $..$ rule, click to edit, Ctrl+Enter)");

  // Editing polish: the formatting bubble over a selection, Ctrl+K links,
  // pasted Typst becoming blocks, diagnostics on blocks, shortcut help.
  const sourceWith = async (needle: string, what: string) => {
    try {
      return String(
        await (
          await page.waitForFunction(
            (n) => {
              const src = document.querySelector(".source pre")?.textContent ?? "";
              return src.includes(n) ? src : false;
            },
            { timeout: 10_000 },
            needle,
          )
        ).jsonValue(),
      );
    } catch {
      throw new Error(`${what}: ${JSON.stringify(needle)} never showed up in:\n${await page.$eval(".source pre", (e) => e.textContent)}`);
    }
  };
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Link me");
  await page.keyboard.down("Shift");
  await page.keyboard.press("Home");
  await page.keyboard.up("Shift");
  await page.waitForSelector(".format-bubble [role='toolbar'][aria-label='Format text']", { timeout: 5_000 });
  await page.screenshot({ path: `${shots}/format-bubble.png` });
  await page.click(".format-bubble button[aria-label='Bold']");
  await sourceWith("*Link me*", "bubble bold");
  await page.keyboard.down("Control");
  await page.keyboard.press("k");
  await page.keyboard.up("Control");
  await page.waitForFunction(() => document.activeElement?.id === "link-href", { timeout: 5_000 });
  await page.keyboard.type("typst.app");
  await page.keyboard.press("Enter");
  await sourceWith('#link("https://typst.app")[*Link me*]', "Ctrl+K link");
  // The caret is in the link now: the bubble offers to edit or remove it.
  await page.keyboard.press("ArrowLeft");
  await page.waitForSelector(".format-bubble [aria-label='Link'] a[href='https://typst.app']", { timeout: 5_000 });
  await page.keyboard.down("Alt");
  await page.keyboard.press("F10");
  await page.keyboard.up("Alt");
  const toolbarFocus = await page.evaluate(() => document.activeElement?.closest(".format-bubble") !== null);
  if (!toolbarFocus) throw new Error("Alt+F10 didn't move focus to the bubble");
  await page.keyboard.press("Escape");
  console.log("formatting bubble and links work (bold, Ctrl+K, link bubble, Alt+F10)");

  // Pasted Typst source turns into blocks; its error shows on the block.
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.$eval(".doc-editor .tiptap", (el) => {
    const data = new DataTransfer();
    data.setData("text/plain", "=== Pasted\n\nCall #nope(1) here");
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await sourceWith("\n=== Pasted\n", "pasted Typst heading");
  await sourceWith("Call #nope(1) here", "pasted Typst call");
  await page.waitForSelector(".doc-editor .mycel-diagnostic-error", { timeout: 10_000 });
  const blockError = await page.$eval(".doc-editor .mycel-diagnostic-message", (e) => e.textContent ?? "");
  if (!blockError.includes("nope")) throw new Error(`unexpected block diagnostic: ${blockError}`);
  await page.screenshot({ path: `${shots}/block-diagnostic.png` });
  await page.click(".diagnostics button");
  await page.waitForSelector(".doc-editor .mycel-revealed", { timeout: 5_000 });
  for (let i = 0; i < 4 && (await page.$(".doc-editor .mycel-diagnostic-error")); i++) {
    await page.keyboard.down("Control");
    await page.keyboard.press("z");
    await page.keyboard.up("Control");
    await new Promise((r) => setTimeout(r, 400));
  }
  await page.waitForFunction(() => !document.querySelector(".doc-editor .mycel-diagnostic"), { timeout: 10_000 });
  console.log(`pasted Typst and block diagnostics work (${JSON.stringify(blockError)}, undo clears it)`);

  await page.keyboard.down("Control");
  await page.keyboard.press("/");
  await page.keyboard.up("Control");
  await page.waitForSelector(".shortcuts-dialog[open]", { timeout: 5_000 });
  await page.screenshot({ path: `${shots}/shortcuts.png` });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".shortcuts-dialog[open]"), { timeout: 5_000 });
  console.log("shortcut help works (Ctrl+/ opens, Esc closes)");

  // Settings (Mycel ▾ → Settings…): a theme applies at once, Typst syntax
  // included, and "Match system" goes back to Mycel's own themes.
  await page.click(".sidebar-footer .brand");
  await page.waitForSelector(".action-menu:popover-open [data-action=settings]", { timeout: 5_000 });
  await page.click(".action-menu:popover-open [data-action=settings]");
  await page.waitForSelector(".settings-dialog[open] input[value=catppuccin-mocha]", { timeout: 5_000 });
  await page.click(".settings-dialog[open] input[value=catppuccin-mocha]");
  await page.waitForFunction(() => document.documentElement.dataset.theme === "catppuccin-mocha", { timeout: 5_000 });
  const mochaBg = await page.$eval("body", (b) => getComputedStyle(b).backgroundColor);
  if (mochaBg !== "rgb(30, 30, 46)") throw new Error(`Mocha's canvas is ${mochaBg}`);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".settings-dialog[open]"), { timeout: 5_000 });
  await page.click(".source-switch [data-value=typst]");
  await page.waitForSelector(".cm-editor [class*=typ-]", { visible: true, timeout: 10_000 });
  const syntax = await page.evaluate(() => {
    const probe = document.createElement("span");
    document.body.append(probe);
    const tokens = ["func", "key", "str", "num", "comment", "punct", "op", "ref", "var"].map((t) => {
      probe.style.color = `var(--syntax-${t})`;
      return getComputedStyle(probe).color;
    });
    probe.remove();
    const used = [...document.querySelectorAll(".cm-editor [class*=typ-]")].map((e) => getComputedStyle(e).color);
    return { matched: used.filter((c) => tokens.includes(c)).length, used: used.length };
  });
  if (!syntax.matched) throw new Error(`no Typst source colour is a Mocha syntax colour: ${JSON.stringify(syntax)}`);
  await page.click(".source-switch [data-value=blocks]");
  await page.waitForFunction(() => !document.querySelector(".cm-editor") && !!document.querySelector(".doc-editor")?.checkVisibility(), { timeout: 10_000 });
  await page.keyboard.down("Control");
  await page.keyboard.press(",");
  await page.keyboard.up("Control");
  await page.waitForSelector(".settings-dialog[open] input[value=system]", { timeout: 5_000 });
  await page.click(".settings-dialog[open] input[value=system]");
  await page.waitForFunction(() => document.documentElement.dataset.theme?.startsWith("mycel-"), { timeout: 5_000 });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".settings-dialog[open]"), { timeout: 5_000 });
  console.log(`settings work (Mocha applies, ${syntax.matched}/${syntax.used} source spans in its syntax colours, Ctrl+, opens, back to Match system)`);

  // Slash menu: `/` in an empty paragraph, filter, arrows + Enter, and an atom that opens its editor.
  await page.click(".doc-editor .tiptap h1");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/head");
  await page.waitForSelector("#slash-menu [role=option]", { timeout: 5_000 });
  const menuOpen = await page.$eval(".doc-editor .tiptap", (el) => el.getAttribute("aria-activedescendant"));
  if (menuOpen !== "slash-menu-0") throw new Error(`combobox attributes missing: ${menuOpen}`);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Slash heading");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/math");
  await page.waitForSelector("#slash-menu", { timeout: 5_000 });
  await page.keyboard.press("Enter");
  await page.waitForSelector(".doc-editor div[data-source-view] .source-field", { timeout: 5_000 });
  await page.keyboard.type("e^(i pi) = -1");
  await page.keyboard.down("Control");
  await page.keyboard.press("Enter");
  await page.keyboard.up("Control");
  const slashSource = String(
    await (
      await page.waitForFunction(
        () => {
          const src = document.querySelector(".source pre")?.textContent ?? "";
          return src.includes("e^(i pi)") ? src : false;
        },
        { timeout: 10_000 },
      )
    ).jsonValue(),
  );
  if (!slashSource.includes("\n== Slash heading\n") || !slashSource.includes("$ e^(i pi) = -1 $")) {
    throw new Error(`slash menu insert failed:\n${slashSource}`);
  }
  if (await page.$("#slash-menu")) throw new Error("slash menu stayed open");
  console.log("slash menu works (filter, arrows, Enter, heading + math)");

  // A block's source opens in its place (the render hides), and Backspace in an empty one removes it.
  const mathBlocks = () => page.$$eval(".doc-editor div[data-source-view='mathBlock']", (els) => els.length);
  const mathBefore = await mathBlocks();
  await page.keyboard.type("/math");
  await page.waitForSelector("#slash-menu", { timeout: 5_000 });
  await page.keyboard.press("Enter");
  await page.waitForSelector(".doc-editor div[data-source-view].is-editing .source-field", { timeout: 5_000 });
  const shownWhileEditing = await page.$$eval(".doc-editor div[data-source-view].is-editing > .source-display", (els) =>
    els.filter((el) => !(el as HTMLElement).hidden).length,
  );
  if (shownWhileEditing) throw new Error("the block's render stayed visible above its source while editing");
  await page.keyboard.press("Backspace");
  await page.waitForFunction((n) => document.querySelectorAll(".doc-editor div[data-source-view='mathBlock']").length === n, { timeout: 5_000 }, mathBefore);
  if (await page.$(".doc-editor .source-field")) throw new Error("a source field stayed open after Backspace removed its block");
  // Back below the earlier math block for the next step: Backspace may have selected it (an atom).
  if (await page.$(".doc-editor .ProseMirror-selectednode")) {
    await page.keyboard.press("Enter");
    await page.waitForSelector(".doc-editor .source-field", { timeout: 5_000 });
    await page.keyboard.down("Control");
    await page.keyboard.press("Enter");
    await page.keyboard.up("Control");
  }
  console.log("block sources edit in place, and Backspace removes an empty block");

  // Function block: `/function` opens the call form; name + a named argument, then Done.
  await page.keyboard.press("Enter");
  await page.keyboard.type("/function call");
  await page.waitForSelector("#slash-menu", { timeout: 5_000 });
  await page.keyboard.press("Enter");
  await page.waitForSelector(".doc-editor .function-form .function-name", { timeout: 5_000 });
  await page.keyboard.type("rect");
  await page.click(".doc-editor .function-form .function-actions button:first-child"); // Add argument
  await page.keyboard.type("width");
  await page.keyboard.press("Tab");
  await page.keyboard.type("50%");
  await page.keyboard.press("Enter"); // implicit form submission
  const fnSource = String(
    await (
      await page.waitForFunction(
        () => {
          const src = document.querySelector(".source pre")?.textContent ?? "";
          return src.includes("#rect(width: 50%)") ? src : false;
        },
        { timeout: 10_000 },
      )
    ).jsonValue(),
  );
  const header = await page.$eval(".doc-editor .function-call", (b) => b.getAttribute("title") || b.textContent);
  if (header !== "#rect(width: 50%)") throw new Error(`function header shows ${header}:\n${fnSource}`);
  console.log("function block editing works (slash insert, name + named arg)");

  // Table: `/table` inserts a 3×3 table with a header row, the caret in its
  // first cell; Tab moves between cells; block markers typed in a cell stay
  // text; the right-click menu's Table… list adds a column.
  await page.click(".doc-editor .tiptap h1");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/table");
  await page.waitForSelector("#slash-menu", { timeout: 5_000 });
  await page.keyboard.press("Enter");
  await page.waitForSelector(".doc-editor .tiptap table th", { timeout: 5_000 });
  for (const [i, text] of ["Name", "Size", "Note", "a", "- b", "---"].entries()) {
    if (i) await page.keyboard.press("Tab");
    await page.keyboard.type(text);
  }
  const tableSource = String(
    await (
      await page.waitForFunction(
        () => {
          const src = document.querySelector(".source pre")?.textContent ?? "";
          return src.includes("table.header(") ? src : false;
        },
        { timeout: 10_000 },
      )
    ).jsonValue(),
  );
  const tableShape = await page.$eval(".doc-editor .tiptap", (el) => ({
    tables: el.querySelectorAll("table").length,
    texts: [...el.querySelectorAll("table")].map((t) => t.textContent),
    blocksInCells: el.querySelectorAll("td :is(ul, ol, hr, h1, h2, h3), th :is(ul, ol, hr, h1, h2, h3)").length,
  }));
  if (tableShape.tables !== 1 || tableShape.blocksInCells) {
    throw new Error(`block markers in a cell changed the table: ${JSON.stringify(tableShape)}\n${tableSource}`);
  }
  if (
    !tableSource.includes("#table(\n  columns: 3,\n  table.header([Name], [Size], [Note]),\n  [a], [\\- b], [\\-\\--],\n  [], [], [],\n)")
  ) {
    throw new Error(`table source:\n${tableSource}`);
  }
  await page.click(".doc-editor .tiptap td", { button: "right" });
  const pickMenuItem = async (label: string) => {
    await page.waitForFunction(
      (l) => [...document.querySelectorAll(".action-menu:popover-open button")].some((b) => b.textContent?.trim().startsWith(l)),
      { timeout: 5_000 },
      label,
    );
    await page.evaluate((l) => {
      const item = [...document.querySelectorAll<HTMLElement>(".action-menu:popover-open button")].find((b) =>
        b.textContent?.trim().startsWith(l),
      );
      item?.click();
    }, label);
  };
  await pickMenuItem("Table…");
  await pickMenuItem("Insert column right");
  await page.waitForFunction(() => (document.querySelector(".source pre")?.textContent ?? "").includes("columns: 4,"), {
    timeout: 10_000,
  });
  console.log("tables work (slash insert, Tab between cells, markers stay text, Table… → Insert column right)");

  // `#` opens the same menu; a typed call closes it and becomes a block when the caret leaves the line.
  await page.click(".doc-editor .tiptap h1");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("#head");
  await page.waitForSelector("#slash-menu [role=option]", { timeout: 5_000 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("Hash heading");
  await page.keyboard.press("Enter");
  await page.keyboard.type("#line(length: 30%)");
  if (await page.$("#slash-menu")) throw new Error("# menu stayed open after (");
  await page.keyboard.press("Enter");
  const calls = () =>
    page.$$eval(".doc-editor .function-call", (els) => els.map((el) => el.getAttribute("title") || el.textContent));
  await page.waitForFunction(
    () => [...document.querySelectorAll(".doc-editor .function-call")].some((el) => (el.getAttribute("title") || el.textContent) === "#line(length: 30%)"),
    { timeout: 10_000 },
  );
  const hashSource = String(
    await (
      await page.waitForFunction(
        () => {
          const src = document.querySelector(".source pre")?.textContent ?? "";
          return src.includes("#line(length: 30%)") && src.includes("= Hash heading") ? src : false;
        },
        { timeout: 10_000 },
      )
    ).jsonValue(),
  );
  if (hashSource.includes("\\#line")) throw new Error(`typed call stayed escaped text:\n${hashSource}`);
  // One undo brings the text back; redo makes it a block again.
  await page.keyboard.down("Control");
  await page.keyboard.press("z");
  await page.keyboard.up("Control");
  await page.waitForFunction(
    () => [...document.querySelectorAll(".doc-editor .tiptap > p")].some((p) => p.textContent === "#line(length: 30%)"),
    { timeout: 5_000 },
  );
  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await page.keyboard.press("z");
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  await page.waitForFunction(
    () => [...document.querySelectorAll(".doc-editor .function-call")].some((el) => (el.getAttribute("title") || el.textContent) === "#line(length: 30%)"),
    { timeout: 5_000 },
  );
  console.log(`# menu and typed calls work (${(await calls()).join(", ")}; undo restores the text)`);

  // Keyboard: one tab stop in the mode toolbar, arrows move, Enter activates.
  await page.focus(".modes button[aria-pressed='true']");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  const pressed = await page.$eval(".modes button[aria-pressed='true']", (b) => b.textContent?.trim());
  if (pressed !== "Preview") throw new Error(`expected Preview mode via keyboard, got ${pressed}`);
  console.log("keyboard toolbar navigation works");
  await page.screenshot({ path: `${shots}/web-preview.png` });

  // Dark mode: the app adapts, the paper stays light.
  await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await page.click(".modes button:nth-child(2)");
  await page.screenshot({ path: `${shots}/web-dark.png` });

  // Packages are cached: a reload compiles without asking Universe again.
  const universe: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("packages.typst.org")) universe.push(r.url());
  });
  await page.reload();
  await page
    .waitForFunction(
      () => /^Compiled in/.test(document.querySelector(".status")?.textContent ?? ""),
      { timeout: 30_000 },
    )
    .catch(async () => {
      console.error("reload status:", await status());
      console.error(
        "reload panes:",
        await page.$$eval(".page-view", (els) => els.map((e) => e.getAttribute("data-pane"))),
      );
      console.error("reload layout:", await page.evaluate(() => localStorage.getItem("mycel:layout")));
      console.error(logs.slice(-40).join("\n"));
      throw new Error("the reloaded app never compiled");
    });
  if (universe.length) throw new Error(`reload fetched packages again: ${universe.join(", ")}`);
  console.log(`package cache works (reload: ${await status()}, no Universe requests)`);
  // Pages are kept locally (Yjs in IndexedDB): the reload shows the edited page.
  const kept = await page.$eval(".source pre", (e) => e.textContent ?? "");
  if (!kept.includes("Edited live!") || !kept.includes('paper-size: "a4"')) {
    throw new Error(`edits were lost on reload:\n${kept.slice(0, 400)}`);
  }
  const titles = await page.$$eval(".page-link", (links) => links.map((l) => l.textContent?.trim()));
  if (titles.length !== 1 || !titles[0]?.startsWith("Mycel: a Typst-native workspace")) {
    throw new Error(`unexpected pages after reload: ${titles}`);
  }
  console.log(`local pages work (reload kept edits and the template, page "${titles[0]}")`);

  // New from template: search the gallery, pick a template, its starter
  // becomes a new page and compiles (with the package's dependencies).
  await page.click(".gallery-button");
  await page.waitForSelector(".template-gallery[open] .gallery-card", { timeout: 30_000 });
  const total = await page.$$eval(".gallery-card", (cards) => cards.length);
  await page.type(".template-gallery input[type=search]", "basic-resume");
  await page.waitForFunction(() => document.querySelectorAll(".gallery-card").length < 10, { timeout: 5_000 });
  await page.screenshot({ path: `${shots}/web-gallery.png` });
  await page.click(".gallery-card[data-spec^='@preview/basic-resume:']");
  const resume = String(
    await (
      await page.waitForFunction(
        () => {
          const src = document.querySelector(".source pre")?.textContent ?? "";
          const done = /^Compiled in/.test(document.querySelector(".status")?.textContent ?? "");
          return done && src.includes("#show: resume.with(") ? src : false;
        },
        { timeout: 60_000 },
      )
    ).jsonValue(),
  );
  if (!(await page.$(".page svg"))) throw new Error(`template starter didn't render:\n${resume.slice(0, 300)}`);
  console.log(`template gallery works (${total} cards shown, basic-resume starter compiled)`);

  // The starter is a second page; the first is untouched.
  const pageCount = () => page.$$eval(".page-link", (links) => links.length);
  if ((await pageCount()) !== 2) throw new Error(`expected 2 pages, got ${await pageCount()}`);
  const current = () => page.$eval(".page-link[aria-current=page]", (l) => l.textContent?.trim());
  await page.click(".page-link:not([aria-current])");
  await page.waitForFunction(() => document.querySelector(".source pre")?.textContent?.includes("Edited live!"), {
    timeout: 10_000,
  });
  // Rename it from its row's menu; renamed titles stop following the content.
  await page.click(".tree-row:has(.tree-link[aria-current=page]) .menu-trigger");
  await page.waitForSelector(".action-menu:popover-open [data-action=rename]", { timeout: 5_000 });
  await page.click(".action-menu:popover-open [data-action=rename]");
  await page.waitForSelector(".tree-rename", { timeout: 5_000 });
  await page.keyboard.down("Control");
  await page.keyboard.press("a");
  await page.keyboard.up("Control");
  await page.keyboard.type("Renamed page");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => document.querySelector(".page-link[aria-current=page]")?.textContent?.trim() === "Renamed page",
    { timeout: 5_000 },
  );
  // Delete asks first; Esc keeps the page, confirming removes it.
  await pageAction("delete");
  await page.waitForSelector(".confirm-dialog[open]", { timeout: 5_000 });
  const safeFocused = await page.$eval(".confirm-dialog[open]", (d) => d.querySelector("button[value=cancel]") === document.activeElement);
  if (!safeFocused) throw new Error("delete confirmation doesn't focus the safe action");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".confirm-dialog[open]"), { timeout: 5_000 });
  if ((await pageCount()) !== 2) throw new Error("Esc on the delete confirmation deleted the page");
  await pageAction("delete");
  await page.waitForSelector(".confirm-dialog[open]", { timeout: 5_000 });
  await page.click(".confirm-dialog[open] button[value=confirm]");
  await page.waitForFunction(
    () => document.querySelectorAll(".page-link").length === 1 && document.querySelector(".page-link[aria-current=page]"),
    { timeout: 10_000 },
  );
  console.log(`page list works (switch, rename, delete; left with "${await current()}")`);

  // Nesting: a folder at the top level, a page inside the open page via its menu,
  // breadcrumbs for the path, and the sidebar collapsing with Ctrl+\\.
  await page.click(".new-folder");
  await page.waitForFunction(() => [...document.querySelectorAll(".tree-item[data-kind=folder]")].length === 1, {
    timeout: 5_000,
  });
  const parentTitle = await page.$eval(".tree-link[aria-current=page] .tree-title", (e) => e.textContent?.trim());
  // New child page from the row's "⋯" menu (the hover "+" is hidden for now).
  await page.click(".tree-row:has(.tree-link[aria-current=page]) .menu-trigger");
  await page.waitForSelector(".action-menu:popover-open [data-action=page]", { timeout: 5_000 });
  await page.click(".action-menu:popover-open [data-action=page]");
  await page.waitForFunction(
    (parent) =>
      [...document.querySelectorAll(".breadcrumbs .crumb")].map((c) => c.textContent?.trim()).join(" / ") ===
      `${parent} / Untitled`,
    { timeout: 10_000 },
    parentTitle,
  );
  // A new page starts with an empty first heading, its title, holding the
  // caret (the page's document loads first, so wait for the focus).
  await page
    .waitForFunction(
      () => {
        // In an empty heading the anchor is the <h1> itself, not a text node.
        const anchor = document.getSelection()?.anchorNode;
        const el = anchor instanceof Element ? anchor : anchor?.parentElement;
        return document.activeElement?.classList.contains("tiptap") && !!el?.closest("h1");
      },
      { timeout: 5_000 },
    )
    .catch(async () => {
      throw new Error(`new page's heading isn't focused (${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))})`);
    });
  await page.keyboard.type("Child page");
  // The title comes from that heading: no second title line.
  if (await page.$("#page-title")) throw new Error("a separate title field is back");
  await page.keyboard.press("Enter");
  await page.keyboard.type("First line");
  await page.waitForFunction(() => document.querySelector(".source pre")?.textContent?.includes("First line"), {
    timeout: 10_000,
  });
  await page.waitForFunction(
    () => document.querySelector(".tree-children .tree-link[aria-current=page] .tree-title")?.textContent?.trim() === "Child page",
    { timeout: 5_000 },
  );
  await page.screenshot({ path: `${shots}/web-tree.png` });
  const currents = await page.$$eval("#sidebar [aria-current=page]", (els) => els.length);
  if (currents !== 1) throw new Error(`the open page is marked ${currents} times in the sidebar`);

  // Drag and drop: "Child page" into the middle of "New folder".
  const rowOf = async (title: string) => {
    const handle = await page.waitForSelector(`xpath///div[contains(@class,"tree-row")][.//span[contains(@class,"tree-title")][normalize-space()="${title}"]]`);
    const box = await handle?.boundingBox();
    if (!box) throw new Error(`no row for ${title}`);
    return box;
  };
  const drag = async (from: string, to: string, at: number, finish: "drop" | "escape") => {
    const a = await rowOf(from);
    const b = await rowOf(to);
    await page.mouse.move(a.x + 40, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + 40, a.y + a.height / 2 + 8, { steps: 3 });
    await page.mouse.move(b.x + 60, b.y + b.height * at, { steps: 8 });
    if (finish === "escape") await page.keyboard.press("Escape");
    await page.mouse.up();
  };
  const crumbs = () => page.$$eval(".breadcrumbs .crumb", (cs) => cs.map((c) => c.textContent?.trim()).join(" / "));
  await drag("Child page", "New folder", 0.5, "escape");
  if ((await crumbs()) !== `${parentTitle} / Child page`) throw new Error(`Escape didn't cancel the drag: ${await crumbs()}`);
  await drag("Child page", "New folder", 0.5, "drop");
  await page.waitForFunction(() => document.querySelector(".breadcrumbs")?.textContent?.includes("New folder"), { timeout: 5_000 });
  const inFolder = await page.$eval(".tree-item[data-kind=folder] .tree-children", (ul) => ul.textContent?.includes("Child page"));
  if (!inFolder) throw new Error("dropped page isn't inside the folder");
  // The keyboard alternative: Move out of parent from the row's "⋯" menu.
  await page.click('button[aria-label="Actions for Child page"]');
  await page.waitForSelector(".action-menu:popover-open [data-action=out]", { timeout: 5_000 });
  await page.click(".action-menu:popover-open [data-action=out]");
  await page.waitForFunction(() => document.querySelector(".breadcrumbs .crumb")?.textContent?.trim() === "Child page", {
    timeout: 5_000,
  });
  // Moves are announced through the one live region, not the status line's.
  await page.waitForFunction(() => document.querySelector(".announcer")?.textContent?.startsWith("Moved "), { timeout: 5_000 });
  if (await page.$(".status[role], [role=status]:not(.announcer, .template-gallery *, .template-options *, .library-dialog *)"))
    throw new Error("a second live region is back");
  console.log(`dragging works (Esc cancels, drop into a folder, Move out from the menu; announced: ${await page.$eval(".announcer", (e) => e.textContent)})`);
  await page.click(".doc-editor .tiptap");
  await page.keyboard.down("Control");
  await page.keyboard.down("Alt");
  await page.keyboard.press("KeyB");
  await page.keyboard.up("Alt");
  await page.keyboard.up("Control");
  await page.waitForFunction(() => !document.querySelector("#sidebar")?.checkVisibility(), { timeout: 5_000 });
  await page.keyboard.down("Control");
  await page.keyboard.down("Alt");
  await page.keyboard.press("KeyB");
  await page.keyboard.up("Alt");
  await page.keyboard.up("Control");
  await page.waitForFunction(() => document.querySelector("#sidebar")?.checkVisibility(), { timeout: 5_000 });
  console.log(`page tree works (folder, child page under "${parentTitle}", breadcrumbs, Ctrl+Alt+B toggles the sidebar)`);

  // Files and images. Import a folder: its main.typ becomes a new page, and
  // the image and chapter next to it stay with the page.
  const project = await mkdtemp(join(tmpdir(), "mycel-open-"));
  const folder = join(project, "Field notes");
  mkdirSync(folder);
  writeFileSync(join(folder, "main.typ"), '= Field notes\n\n#image("fig.png", width: 2cm)\n\n#include "chapter.typ"\n');
  writeFileSync(join(folder, "chapter.typ"), "Chapter text from the folder.\n");
  writeFileSync(join(folder, "fig.png"), Buffer.from(PNG_RED, "base64"));
  /** Run an item of the sidebar's "Import…" menu. */
  const importAction = async (action: string) => {
    await page.click(".import-button");
    await page.waitForSelector(`.action-menu:popover-open [data-action=${action}]`, { timeout: 5_000 });
    await page.click(`.action-menu:popover-open [data-action=${action}]`);
  };
  await page.evaluate(() => (document.documentElement.dataset.smokeToasts = ""));
  const [folderChooser] = await Promise.all([page.waitForFileChooser(), importAction("folder")]);
  await folderChooser.accept([folder]);
  /** Wait for a successful compile whose source passes `check`; returns the source. */
  const compiled = async (check: string, what: string) => {
    try {
      return String(
        await (
          await page.waitForFunction(
            (needle) => {
              const src = document.querySelector(".source pre")?.textContent ?? "";
              const ok = /^Compiled in/.test(document.querySelector(".status")?.textContent ?? "") && !document.querySelector(".diagnostics");
              return ok && src.includes(needle) ? src : false;
            },
            { timeout: 20_000 },
            check,
          )
        ).jsonValue(),
      );
    } catch (error) {
      const diagnostics = await page.$eval(".diagnostics", (e) => e.textContent).catch(() => "none");
      throw new Error(`${what}: ${error} (status: ${await status()}; diagnostics: ${diagnostics})`);
    }
  };
  await compiled('#image("fig.png", width: 2cm)', "opened folder");
  const opened = await page.$eval("[aria-current=page]", (e) => e.textContent?.trim());
  if (opened !== "Field notes") throw new Error(`opened folder page is "${opened}"`);
  const shownImage = () => page.$$eval(".doc-editor div[data-image-view] > img", (imgs) => imgs.map((i) => (i as HTMLImageElement).src.slice(0, 5)));
  await page.waitForFunction(() => (document.querySelector(".doc-editor div[data-image-view] > img") as HTMLImageElement | null)?.complete, { timeout: 5_000 });
  if ((await shownImage()).join() !== "blob:") throw new Error(`folder image not shown: ${await shownImage()}`);
  await page.waitForFunction(() => document.querySelector(".announcer")?.textContent === "Imported Field notes with 2 files", { timeout: 5_000 });
  console.log("importing a folder works (main.typ + image + chapter, announced)");
  // The same message shows as a toast at the top; tapping it dismisses it.
  const importToast = ".toast[aria-label='Dismiss: Imported Field notes with 2 files']";
  await page.waitForSelector(importToast, { visible: true, timeout: 5_000 });
  const toastTop = await page.$eval(importToast, (toast) => toast.getBoundingClientRect().top / innerHeight);
  if (toastTop > 0.25) throw new Error(`the toast is ${Math.round(toastTop * 100)}% down the window`);
  await page.click(importToast);
  await page.waitForFunction((selector) => !document.querySelector(selector), { timeout: 2_000 }, importToast);
  await page.evaluate(() => delete document.documentElement.dataset.smokeToasts);
  console.log("toasts work (shown at the top, dismissed by a tap)");

  // The files rail lists the document, its chapters (in include order) and the assets.
  const railPaths = (group: string) =>
    page.$$eval(`.files-list [data-group=${group}] [data-rail-item]`, (rows) => rows.map((row) => (row as HTMLElement).dataset.path));
  const railCurrent = () => page.$$eval(".files-list [data-rail-item][aria-current=true]", (rows) => rows.map((row) => (row as HTMLElement).dataset.path));
  // The rail opens on Contents; the Files tab is remembered from here on (`mycel:rail-tab`).
  await page.waitForSelector(".document-rail .rail-tab-files", { timeout: 10_000 });
  await page.click(".document-rail .rail-tab-files");
  await page.waitForSelector('.files-list nav[aria-label="Page files"]', { timeout: 10_000 });
  await page.waitForFunction(() => !!document.querySelector(".files-list [data-group=chapters] [data-path='chapter.typ']"), { timeout: 10_000 });
  const [documentRows, chapterRows, assetRows] = [await railPaths("document"), await railPaths("chapters"), await railPaths("assets")];
  if (documentRows.join() !== "main.typ" || chapterRows.join() !== "chapter.typ" || assetRows.join() !== "fig.png") {
    throw new Error(`the rail lists ${documentRows} / ${chapterRows} / ${assetRows}`);
  }
  if ((await railCurrent()).join() !== "main.typ") throw new Error(`the rail marks ${await railCurrent()} as shown`);
  if (!(await page.$(".files-list .entry-dot"))) throw new Error("the rail doesn't mark main.typ as the entry point");
  // A chapter opens in the block editor; typing there reaches the preview.
  const glyphCount = () => page.$$eval(".page svg use", (uses) => uses.length);
  const glyphsBefore = await glyphCount();
  await page.click(".files-list [data-path='chapter.typ']");
  await page.waitForFunction(() => document.querySelector(".doc-editor")?.textContent?.includes("Chapter text from the folder."), { timeout: 15_000 });
  await page.waitForSelector(".chapter-bar", { timeout: 5_000 });
  if (!(await page.$eval(".chapter-bar", (bar) => bar.textContent?.includes("chapter.typ")))) throw new Error("the chapter bar doesn't name the chapter");
  if ((await railCurrent()).join() !== "chapter.typ") throw new Error(`the rail marks ${await railCurrent()} as shown`);
  await page.click(".doc-editor .tiptap p");
  await page.keyboard.press("End");
  await page.keyboard.type(" Zebra stripes");
  await page.waitForFunction((before) => document.querySelectorAll(".page svg use").length >= before + 10, { timeout: 20_000 }, glyphsBefore);
  // Back to the main document; the chapter keeps what was typed.
  await page.click(".chapter-bar .back-to-main");
  await page.waitForFunction(() => document.querySelector(".doc-editor")?.textContent?.includes("Field notes") && !document.querySelector(".chapter-bar"), { timeout: 10_000 });
  if ((await railCurrent()).join() !== "main.typ") throw new Error(`the rail marks ${await railCurrent()} after going back`);
  await page.click(".files-list [data-path='chapter.typ']");
  await page.waitForFunction(() => document.querySelector(".doc-editor")?.textContent?.includes("Zebra stripes"), { timeout: 10_000 });
  await page.click(".files-list [data-group=document] [data-path='main.typ']");
  await page.waitForFunction(() => !document.querySelector(".chapter-bar") && !!document.querySelector(".doc-editor")?.textContent?.includes("Field notes"), { timeout: 10_000 });
  await compiled('#image("fig.png", width: 2cm)', "main document after the chapter");
  // An image opens as a preview with a download button.
  await page.click(".files-list [data-path='fig.png']");
  await page.waitForSelector(".asset-file-view .asset-preview", { timeout: 5_000 });
  await page.click(".files-list [data-group=document] [data-path='main.typ']");
  await page.waitForSelector(".editor-pane", { timeout: 5_000 });
  console.log("files rail works (main.typ, chapter, image listed; chapter opens in the block editor, edits reach the preview, back to main)");

  // The sidebar, the files rail and the split between editor and preview are
  // as wide as their edges are dragged; arrow keys move them too.
  const widthOf = (selector: string) => page.$eval(selector, (el) => Math.round(el.getBoundingClientRect().width));
  const dragHandle = async (label: string, dx: number) => {
    const box = await (await page.$(`[role=separator][aria-label="${label}"]`))!.boundingBox();
    if (!box) throw new Error(`no handle "${label}"`);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
  };
  const sidebarBefore = await widthOf("#sidebar");
  await dragHandle("Resize the sidebar", 80);
  const sidebarAfter = await widthOf("#sidebar");
  if (Math.abs(sidebarAfter - sidebarBefore - 80) > 4) throw new Error(`sidebar ${sidebarBefore} → ${sidebarAfter} px after an 80 px drag`);
  const railBefore = await widthOf(".document-rail");
  await page.focus('[role=separator][aria-label="Resize the contents and files"]');
  await page.keyboard.press("ArrowRight");
  const railAfter = await widthOf(".document-rail");
  if (railAfter - railBefore !== 16) throw new Error(`files rail ${railBefore} → ${railAfter} px after ArrowRight`);
  // Enter restores the default; the sidebar goes back too, so later steps see the usual layout.
  await page.keyboard.press("Enter");
  await page.focus('[role=separator][aria-label="Resize the sidebar"]');
  await page.keyboard.press("Enter");
  if ((await widthOf("#sidebar")) !== sidebarBefore) throw new Error("Enter didn't restore the sidebar's width");
  // Split: one pane, one engine; the divider between editor and preview moves.
  const wasSplit = (await page.$eval(".modes button:nth-child(2)", (b) => b.getAttribute("aria-pressed"))) === "true";
  if (!wasSplit) await page.click(".modes button:nth-child(2)");
  if ((await page.$$eval(".page-view", (els) => els.length)) !== 1) throw new Error("Split opened another pane");
  const editorBefore = await widthOf(".page-view .editor-side");
  await dragHandle("Resize the editor and preview", 120);
  const editorAfter = await widthOf(".page-view .editor-side");
  if (Math.abs(editorAfter - editorBefore - 120) > 6) throw new Error(`editor ${editorBefore} → ${editorAfter} px after a 120 px drag`);
  await page.focus('[role=separator][aria-label="Resize the editor and preview"]');
  await page.keyboard.press("Enter");
  if (Math.abs((await widthOf(".page-view .editor-side")) - editorBefore) > 2) throw new Error("Enter didn't restore the split");
  if (!wasSplit) await page.click(".modes button:nth-child(1)");
  console.log(
    `resizing works (sidebar ${sidebarBefore} → ${sidebarAfter} px by dragging, files rail ${railBefore} → ${railAfter} px by keyboard, editor ${editorBefore} → ${editorAfter} px in split)`,
  );

  // Whole document: the chapters stack below main.typ, each editable in place.
  await page.click(".whole-bar .whole-toggle");
  await page.waitForSelector(".chapter-editor[data-path='chapter.typ'] .tiptap", { timeout: 10_000 });
  if (!(await page.$eval(".chapter-editor[data-path='chapter.typ']", (el) => el.textContent?.includes("Zebra stripes")))) {
    throw new Error("the whole document doesn't show the chapter's text");
  }
  const glyphsWhole = await glyphCount();
  await page.click(".chapter-editor[data-path='chapter.typ'] .tiptap p");
  await page.keyboard.press("End");
  await page.keyboard.type(" Quokka herds");
  await page.waitForFunction((before) => document.querySelectorAll(".page svg use").length >= before + 10, { timeout: 20_000 }, glyphsWhole);
  await page.screenshot({ path: `${shots}/whole-document.png` });
  await page.click(".whole-bar .whole-toggle");
  await page.waitForFunction(() => !document.querySelector(".chapter-editor"), { timeout: 5_000 });
  console.log("whole document works (the chapter stacks below main.typ, edits in it reach the preview, back to main.typ only)");

  // Paste an image file, then drop one: both are stored with the page.
  const putImage = (type: "paste" | "drop", base64: string, name: string) =>
    page.$eval(
      ".doc-editor .tiptap",
      (el, type, base64, name) => {
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        const data = new DataTransfer();
        data.items.add(new File([bytes], name, { type: "image/png" }));
        const box = el.lastElementChild?.getBoundingClientRect() ?? el.getBoundingClientRect();
        const event =
          type === "paste"
            ? new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })
            : new DragEvent("drop", { dataTransfer: data, clientX: box.left + 5, clientY: box.bottom - 2, bubbles: true, cancelable: true });
        el.dispatchEvent(event);
      },
      type,
      base64,
      name,
    );
  await page.click(".doc-editor .tiptap h1");
  await page.keyboard.press("End");
  await putImage("paste", PNG_BLUE, "image.png");
  await compiled('#image("assets/image.png")', "pasted image");
  await putImage("drop", PNG_GREEN, "dropped photo.png");
  await compiled('#image("assets/dropped-photo.png")', "dropped image");

  // The slash menu's Image item: the page has images, so it offers them
  // (with "Upload new…") before any file chooser.
  const imageItem = async () => {
    await page.click(".doc-editor .tiptap h1");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.type("/image");
    await page.waitForSelector("#slash-menu [role=option]", { timeout: 5_000 });
    await page.keyboard.press("Enter");
    await page.waitForSelector(".image-picker[open] .image-choice", { timeout: 5_000 });
  };
  await imageItem();
  const offered = await page.$$eval(".image-picker[open] .image-choice", (els) => els.map((el) => el.getAttribute("data-path")));
  if (!offered.includes("assets/image.png") || !offered.includes("assets/dropped-photo.png")) {
    throw new Error(`the picker offers ${offered}`);
  }
  const pickerFocus = await page.evaluate(() => document.activeElement?.getAttribute("data-path"));
  if (pickerFocus !== offered[0]) throw new Error(`the picker should focus its first image, not ${pickerFocus}`);
  await page.screenshot({ path: `${shots}/image-picker.png` });
  const pickedPath = join(project, "picked.png");
  writeFileSync(pickedPath, Buffer.from(PNG_RED, "base64"));
  const [imageChooser] = await Promise.all([page.waitForFileChooser(), page.click(".image-picker[open] .upload-image")]);
  await imageChooser.accept([pickedPath]);
  // Same bytes as the folder's fig.png, but that isn't under assets/: a new path.
  await compiled('#image("assets/picked.png")', "picked image");
  // Choosing one of the page's images inserts it again, no upload.
  await imageItem();
  await page.click('.image-picker[open] .image-choice[data-path="assets/image.png"]');
  const withImages = await page.waitForFunction(
    () => {
      const src = document.querySelector(".source pre")?.textContent ?? "";
      return src.split('#image("assets/image.png")').length === 3 ? src : false;
    },
    { timeout: 10_000 },
  );
  const images = (await shownImage()).length;
  if (images !== 5) throw new Error(`expected 5 images in the editor, found ${images}:\n${await withImages.jsonValue()}`);
  await page.screenshot({ path: `${shots}/web-images.png` });
  console.log(`images work (paste, drop, Image item: picker of ${offered.length} page images, upload new, reuse one)`);

  // Export .typ: a page with files downloads as a zip of main.typ and the files.
  await exportAs("export-typst");
  await page.waitForFunction(() => /^Exported Field notes\.zip/.test(document.querySelector(".status")?.textContent ?? ""), { timeout: 10_000 });
  const zipPath = join(downloads, "Field notes.zip");
  for (let i = 0; i < 50 && !existsSync(zipPath); i++) await new Promise((r) => setTimeout(r, 100));
  const entries = Object.keys(unzipSync(readFileSync(zipPath))).sort();
  const expected = ["assets/dropped-photo.png", "assets/image.png", "assets/picked.png", "chapter.typ", "fig.png", "main.typ"].map((f) => `Field notes/${f}`);
  if (entries.join() !== expected.join()) throw new Error(`unexpected zip entries: ${entries}`);
  console.log(`export works (${entries.length} files in Field notes.zip)`);

  // The files survive a reload (assets in IndexedDB, paths in the page).
  await page.reload();
  await compiled('#image("assets/picked.png")', "reloaded page with files");
  await page.waitForFunction(() => document.querySelectorAll(".doc-editor div[data-image-view] > img").length === 5, { timeout: 10_000 });
  console.log("page files survive a reload");

  // Import the exported zip: a second "Field notes" page with all the files.
  const pagesBefore = await page.$$eval(".page-link", (links) => links.length);
  const [zipChooser] = await Promise.all([page.waitForFileChooser(), importAction("typst")]);
  await zipChooser.accept([zipPath]);
  await page.waitForFunction(() => document.querySelector(".announcer")?.textContent === "Imported Field notes with 5 files", { timeout: 10_000 });
  await compiled('#image("assets/picked.png")', "imported zip");
  await page.waitForFunction(() => document.querySelectorAll(".doc-editor div[data-image-view] > img").length === 5, { timeout: 10_000 });
  const pagesAfter = await page.$$eval(".page-link", (links) => links.length);
  if (pagesAfter !== pagesBefore + 1) throw new Error(`the zip import didn't make one new page (${pagesBefore} → ${pagesAfter})`);
  console.log("importing the exported zip works (round trip)");

  // Export .mycel: one file with main.typ, the page's files and a manifest;
  // importing it gives the page back with the same files.
  await exportAs("export-mycel");
  const mycelPath = join(downloads, "Field notes.mycel");
  for (let i = 0; i < 50 && !existsSync(mycelPath); i++) await new Promise((r) => setTimeout(r, 100));
  const bundle = unzipSync(readFileSync(mycelPath));
  const bundleEntries = Object.keys(bundle).sort();
  const manifest = JSON.parse(new TextDecoder().decode(bundle["mycel.json"])) as { format: string; main: string };
  if (!bundleEntries.includes("main.typ") || manifest.format !== "mycel" || manifest.main !== "main.typ" || bundleEntries.length !== 8) {
    throw new Error(`unexpected .mycel contents: ${bundleEntries.join(", ")} / ${JSON.stringify(manifest)}`);
  }
  const [mycelChooser] = await Promise.all([page.waitForFileChooser(), importAction("typst")]);
  await mycelChooser.accept([mycelPath]);
  await page.waitForFunction(() => document.querySelector(".announcer")?.textContent === "Imported Field notes with 5 files", { timeout: 10_000 });
  await compiled('#image("assets/picked.png")', "imported .mycel");
  console.log(`.mycel export and import work (${bundleEntries.length} entries, manifest, same 5 files back)`);

  // Drop a .typ file and its image on the sidebar: another new page.
  await page.$eval(
    "#sidebar",
    (el, png) => {
      const data = new DataTransfer();
      data.items.add(new File(['= Dropped\n\n#image("pic.png")\n'], "dropped.typ", { type: "" }));
      data.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], "pic.png", { type: "image/png" }));
      const options = { dataTransfer: data, bubbles: true, cancelable: true };
      el.dispatchEvent(new DragEvent("dragenter", options));
      el.dispatchEvent(new DragEvent("dragover", options));
      (window as unknown as { dropOptions: DragEventInit }).dropOptions = options;
    },
    PNG_GREEN,
  );
  // Vue applies the highlight on its next render.
  await page.waitForSelector("#sidebar[data-file-drop]", { timeout: 2_000 });
  await page.$eval("#sidebar", (el) =>
    el.dispatchEvent(new DragEvent("drop", (window as unknown as { dropOptions: DragEventInit }).dropOptions)),
  );
  await page.waitForFunction(() => document.querySelector(".announcer")?.textContent === "Imported dropped with 1 file", { timeout: 10_000 });
  await compiled('#image("pic.png")', "dropped .typ");
  if (await page.$("#sidebar[data-file-drop]")) throw new Error("the drop highlight stayed on");
  console.log("dropping files on the sidebar imports them");

  // The page's files: pic.png is used; once its image is deleted it isn't,
  // and "Remove unused" takes it off the page.
  const fileUsage = () =>
    page.$$eval(".files-list [data-group=assets] [data-rail-item]", (rows) => rows.map((row) => `${(row as HTMLElement).dataset.path}: ${(row as HTMLElement).dataset.usage}`));
  const waitForUsage = (expected: string) =>
    page.waitForFunction(
      (want) =>
        Array.from(document.querySelectorAll(".files-list [data-group=assets] [data-rail-item]"), (row) => `${(row as HTMLElement).dataset.path}: ${(row as HTMLElement).dataset.usage}`).join() === want,
      { timeout: 5_000 },
      expected,
    ).catch(async () => {
      throw new Error(`files rail shows ${await fileUsage()}, expected ${expected}`);
    });
  // "Files…" in the page menu focuses the rail (on the shown file's row).
  await pageAction("files");
  await page.waitForFunction(() => !!document.activeElement?.closest(".files-list nav"), { timeout: 5_000 });
  await waitForUsage("pic.png: used");
  await page.click(".doc-editor div[data-image-view] > img");
  await page.keyboard.press("Delete");
  await page.waitForFunction(
    () => /^Compiled in/.test(document.querySelector(".status")?.textContent ?? "") && !(document.querySelector(".source pre")?.textContent ?? "").includes("#image"),
    { timeout: 10_000 },
  );
  await waitForUsage("pic.png: unused");
  await page.screenshot({ path: `${shots}/web-files.png` });
  await page.click(".files-list .remove-unused");
  await page.waitForSelector(".files-list .confirm-dialog[open] button[value=confirm]", { timeout: 5_000 });
  await page.click(".files-list .confirm-dialog[open] button[value=confirm]");
  await page.waitForFunction(() => document.querySelector(".announcer")?.textContent === "Deleted pic.png", { timeout: 10_000 });
  // With no files left the rail goes away.
  await page.waitForFunction(() => !document.querySelector(".files-list") && !document.querySelector(".rail-tab-files"), { timeout: 5_000 });
  console.log("page files in the rail work (used, not used after deleting the image, remove unused, rail gone without files)");

  // My templates: upload a package as a .zip, start a page from it, and it
  // still compiles after a reload (the library loads before the first render).
  // The starter imports an older version, as a template's repository may.
  const pkgDir = await mkdtemp(join(tmpdir(), "mycel-package-"));
  const pkgZip = join(pkgDir, "demo-thesis.zip");
  writeFileSync(
    pkgZip,
    zipSync({
      "demo-thesis/typst.toml": strToU8(
        '[package]\nname = "demo-thesis"\nversion = "0.1.0"\nentrypoint = "lib.typ"\ndescription = "A demo thesis"\n\n[template]\npath = "template"\nentrypoint = "main.typ"\n',
      ),
      "demo-thesis/lib.typ": strToU8(
        '/// A demo thesis.\n#let thesis(title: [Title], body) = {\n  set heading(numbering: "1.")\n  align(center, text(17pt)[*#title*])\n  body\n}\n',
      ),
      "demo-thesis/template/main.typ": strToU8(
        '// How to compile: typst compile main.typ\n#import "@local/demo-thesis:0.0.9": thesis\n#show: thesis.with(title: [My thesis])\n\n= Introduction <intro>\n\nWritten with a local template @knuth1984.\n\n#bibliography("refs.bib")\n',
      ),
      "demo-thesis/template/refs.bib": strToU8(
        "@book{knuth1984,\n  author = {Knuth, Donald E.},\n  title = {The {TeX}book},\n  year = {1984},\n}\n",
      ),
      "demo-thesis/.git/HEAD": strToU8("ref: refs/heads/main\n"),
    }),
  );
  await page.click(".gallery-button");
  await page.waitForSelector(".template-gallery[open] .gallery-manage", { timeout: 10_000 });
  // Upload and remove live in the Library; the gallery's link opens its Templates tab.
  await page.click(".template-gallery .gallery-manage");
  await page.waitForSelector(".library-dialog[open] [role=tab][data-tab=templates][aria-selected=true]", { timeout: 5_000 });
  if (await page.$(".template-gallery[open]")) throw new Error("the gallery stayed open behind the Library");
  const [pkgChooser] = await Promise.all([page.waitForFileChooser(), page.click(".library-dialog .upload-zip")]);
  await pkgChooser.accept([pkgZip]);
  await page.waitForFunction(
    () => document.querySelector(".library-dialog .templates-status")?.textContent?.startsWith("Added demo-thesis 0.1.0"),
    { timeout: 15_000 },
  );
  if (!(await page.$(".library-dialog .library-template[data-spec='@local/demo-thesis:0.1.0']"))) throw new Error("the upload isn't listed");
  await page.screenshot({ path: `${shots}/web-my-templates.png` });
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".library-dialog[open]"), { timeout: 5_000 });
  // The gallery still starts pages from My templates.
  await page.click(".gallery-button");
  await page.waitForSelector(".template-gallery[open] .gallery-card[data-spec='@local/demo-thesis:0.1.0']", { timeout: 10_000 });
  await page.click(".gallery-card[data-spec='@local/demo-thesis:0.1.0']");
  const localCompiled = async () =>
    String(
      await (
        await page.waitForFunction(
          () => {
            const src = document.querySelector(".source pre")?.textContent ?? "";
            const done = /^Compiled in/.test(document.querySelector(".status")?.textContent ?? "");
            return done && src.includes('#import "@local/demo-thesis:0.1.0": thesis') ? src : false;
          },
          { timeout: 20_000 },
        )
      ).jsonValue(),
    );
  await localCompiled();
  if (!(await page.$(".page svg"))) throw new Error("local template starter didn't render");
  await page.reload({ waitUntil: "networkidle0" });
  await localCompiled();
  // Front matter: the header's arguments as fields above the document, and a contents list.
  await page.waitForFunction(
    () => document.querySelector('.front-field[data-param="title"] .tiptap')?.textContent === "My thesis",
    { timeout: 10_000 },
  );
  await page.click('.front-field[data-param="title"] .tiptap');
  await page.keyboard.press("End");
  await page.keyboard.type(" draft");
  await page.waitForFunction(() => (document.querySelector(".source pre")?.textContent ?? "").includes("title: [My thesis draft]"), {
    timeout: 10_000,
  });
  // The contents list lives in the editor's contents panel now, which a one-heading page doesn't get.
  if (await page.$(".front-contents")) throw new Error("the front matter still has a contents list");
  if ((await page.$$eval(".doc-editor h1", (els) => els.length)) !== 1) throw new Error("the starter page doesn't have exactly one heading");
  if (await page.$(".document-rail .rail-tab-contents")) throw new Error("a page with one heading has a contents tab");
  await page.screenshot({ path: `${shots}/web-front-matter.png` });
  console.log("front matter works (title edited as rich text; no contents panel for one heading)");
  // References read as Typst printed them (the default style numbers citations);
  // `@` searches the bibliography and labels. Headings show their numbers.
  await page.waitForFunction(
    () => document.querySelector('.doc-editor .source-display[data-kind="ref-citation"]')?.textContent === "[1]",
    { timeout: 10_000 },
  );
  await page.waitForFunction(() => document.querySelector(".doc-editor h1 .heading-number")?.textContent === "1.", {
    timeout: 10_000,
  });
  await page.click(".doc-editor .tiptap > p:last-of-type");
  await page.keyboard.press("End");
  await page.keyboard.type(" See @knu");
  await page.waitForFunction(
    () => document.querySelector("#slash-menu[aria-label='Insert reference'] [aria-selected=true]")?.textContent?.includes("Knuth, 1984"),
    { timeout: 5_000 },
  );
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => (document.querySelector(".source pre")?.textContent ?? "").includes("See @knuth1984"), {
    timeout: 10_000,
  });
  // A label reference names its target.
  await page.keyboard.type("and @intro");
  await page.waitForSelector("#slash-menu [role=option]", { timeout: 5_000 });
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => [...document.querySelectorAll('.doc-editor .source-display[data-kind="ref-heading"]')].some((e) => e.textContent === "Section 1"),
    { timeout: 10_000 },
  );
  console.log("references work (citations and labels as Typst printed them, @ menu, heading numbers)");

  // A bibliography opens in the source editor, beside the entries it defines; typing there reaches the engine and the rail.
  await page.click(".files-list [data-path='refs.bib']");
  await page.waitForSelector(".source-file-view textarea.source-text", { timeout: 5_000 });
  const bibText = () => page.$eval(".source-file-view textarea", (el) => (el as HTMLTextAreaElement).value);
  if (!(await bibText()).includes("knuth1984")) throw new Error(`the source editor shows ${await bibText()}`);
  const bibEntries = () => page.$$eval(".source-file-view .bib-entry", (rows) => rows.map((row) => row.textContent?.replace(/\s+/g, " ").trim()));
  await page.waitForFunction(() => document.querySelectorAll(".source-file-view .bib-entry").length === 1, { timeout: 5_000 });
  await page.click(".source-file-view textarea");
  await page.keyboard.down("Control");
  await page.keyboard.press("End");
  await page.keyboard.up("Control");
  await page.keyboard.type("\n@book{lamport1994,\n  author = {Lamport, Leslie},\n  title = {LaTeX},\n  year = {1994},\n}\n");
  await page.waitForFunction(() => document.querySelectorAll(".source-file-view .bib-entry").length === 2, { timeout: 5_000 });
  await page.waitForFunction(
    () => document.querySelector(".files-list [data-path='refs.bib']")?.textContent?.includes("2 entries"),
    { timeout: 20_000 },
  ).catch(async () => {
    throw new Error(`the rail shows ${await page.$eval(".files-list [data-path='refs.bib']", (e) => e.textContent)}, entries: ${await bibEntries()}`);
  });
  // What was typed is in the page's file: leaving and coming back shows it.
  await page.click(".files-list [data-group=document] [data-path='main.typ']");
  await page.waitForSelector(".editor-pane", { timeout: 5_000 });
  await page.click(".files-list [data-path='refs.bib']");
  await page.waitForFunction(() => (document.querySelector(".source-file-view textarea") as HTMLTextAreaElement | null)?.value.includes("lamport1994"), { timeout: 5_000 });
  await page.screenshot({ path: `${shots}/web-source-file.png` });
  // The editor's text shows in the rail's count and in @ citations (the page lists 2 sources until the entry goes).
  await page.$eval(".source-file-view textarea", (el) => {
    const area = el as HTMLTextAreaElement;
    area.value = area.value.replace(/\n@book\{lamport1994[\s\S]*$/, "");
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.waitForFunction(() => document.querySelectorAll(".source-file-view .bib-entry").length === 1, { timeout: 5_000 });
  await page.click(".files-list [data-group=document] [data-path='main.typ']");
  await page.waitForSelector(".editor-pane", { timeout: 5_000 });
  console.log("source files work (a .bib opens as text with its entries, typing adds one, the rail counts it)");
  // Backlinks in the document: the labelled heading and the bibliography list where they're referenced.
  await page.waitForFunction(
    () => document.querySelector('.doc-editor h1 .backlinks[data-backlinks="label"] summary')?.textContent === "Referenced once",
    { timeout: 10_000 },
  );
  await page.waitForFunction(
    () => document.querySelector('.doc-editor .backlinks[data-backlinks="bibliography"] summary')?.textContent === "1 of 1 source cited",
    { timeout: 10_000 },
  );
  await page.click('.doc-editor h1 .backlinks[data-backlinks="label"] summary');
  await page.click('.doc-editor .backlinks[data-backlinks="bibliography"] summary');
  await page.screenshot({ path: `${shots}/web-backlinks-document.png` });
  await page.click('.doc-editor h1 .backlinks[data-backlinks="label"] .backlink');
  // The reference is in the last paragraph; the jump highlights it.
  await page.waitForSelector(".doc-editor .tiptap > p.mycel-revealed", { timeout: 5_000 });
  // New sources from the `@` menu: "Add a source…" (the only item when nothing matches);
  // cancelling puts the typed `@query` back, pasted BibTeX goes into refs.bib and is cited.
  await page.keyboard.press("Escape");
  await (await page.$(".doc-editor .tiptap > p:last-of-type"))!.click({ offset: { x: 2, y: 6 } });
  await page.keyboard.press("End");
  await page.keyboard.type(" cf. @lamp");
  await page.waitForFunction(
    () => document.querySelector("#slash-menu[aria-label='Insert reference'] [aria-selected=true]")?.textContent?.includes("Add a source"),
    { timeout: 5_000 },
  );
  await page.keyboard.press("Enter");
  await page.waitForSelector(".source-dialog[open]", { timeout: 5_000 });
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    () => !document.querySelector(".source-dialog[open]") && !!document.querySelector(".doc-editor .tiptap > p:last-of-type")?.textContent?.endsWith("cf. @lamp"),
    { timeout: 5_000 },
  );
  if (await page.$("#slash-menu")) throw new Error("the @ menu opened again after cancelling Add a source");
  // Like after Escape, typing on keeps the menu closed; typing `@` again opens it.
  for (let i = 0; i < "@lamp".length; i++) await page.keyboard.press("Backspace");
  await page.keyboard.type("@lamp");
  await page.waitForSelector("#slash-menu [role=option]", { timeout: 5_000 });
  await page.keyboard.press("Enter");
  await page.waitForSelector(".source-dialog[open]", { timeout: 5_000 });
  await page.click(".source-dialog label:has(input[value=paste])");
  await page.type(".source-dialog textarea", "@book{lamport1994, author={Lamport, Leslie}, title={{LaTeX}: A Document Preparation System}, year={1994}, month=jun}");
  await page.waitForFunction(() => document.querySelector(".source-dialog .pasted-entries")?.textContent?.includes("Lamport, 1994"), { timeout: 5_000 });
  await page.click(".source-dialog button[type=submit]");
  await page.waitForFunction(() => (document.querySelector(".source pre")?.textContent ?? "").includes("cf. @lamport1994"), {
    timeout: 10_000,
  });
  await page.waitForFunction(
    () => document.querySelector('.doc-editor .backlinks[data-backlinks="bibliography"] summary')?.textContent === "2 of 2 sources cited",
    { timeout: 10_000 },
  );
  console.log("adding a source works (@ menu → Add a source…, cancel restores @query, pasted BibTeX cited and in refs.bib)");
  // Zotero: connect with a key, search, tick a work; it's added and cited. Picked again, it's
  // only cited. api.zotero.org is answered in the page, so no key or network is needed.
  await page.evaluate(() => {
    const real = window.fetch.bind(window);
    const json = (body: unknown, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json", ...headers } });
    window.fetch = async (input, init) => {
      const url = new URL(String(input instanceof Request ? input.url : input), location.href);
      if (url.host !== "api.zotero.org") return real(input, init);
      if (new Headers(init?.headers).get("Zotero-API-Key") !== "smoke-key") return new Response("Forbidden", { status: 403 });
      if (url.pathname === "/keys/current") return json({ userID: 1, username: "smoke", access: { user: { library: true } } });
      const all = [
        { key: "ITEM1", meta: { creatorSummary: "Hopper", parsedDate: "1952" }, data: { itemType: "book", title: "Compiling Routines", citationKey: "hopper1952" },
          bibtex: "\n@book{hopper_compiling_1952,\n\ttitle = {Compiling {Routines}},\n\tabstract = {Not printed.},\n\tauthor = {Hopper, Grace},\n\tyear = {1952},\n}\n" },
        { key: "NOTE1", meta: {}, data: { itemType: "note" }, bibtex: "" },
      ];
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const found = all.filter((i) => !q || (i.data.title ?? "").toLowerCase().includes(q));
      return json(found, { "Total-Results": String(found.length) });
    };
  });
  for (const pass of ["added", "cited"]) {
    await (await page.$(".doc-editor .tiptap > p:last-of-type"))!.click({ offset: { x: 2, y: 6 } });
    await page.keyboard.press("End");
    // A query nothing on the page matches, so "Add a source…" is the only item.
    await page.keyboard.type(" and @zz");
    await page.waitForFunction(
      () => document.querySelector("#slash-menu[aria-label='Insert reference'] [aria-selected=true]")?.textContent?.includes("Add a source"),
      { timeout: 5_000 },
    );
    await page.keyboard.press("Enter");
    await page.waitForSelector(".source-dialog[open]", { timeout: 5_000 });
    await page.click(".source-dialog label:has(input[value=zotero])");
    if (pass === "added") {
      await page.type(".zotero-picker input[type=password]", "smoke-key");
      await page.click(".zotero-picker button");
    }
    await page.waitForSelector(".zotero-picker input[type=search]", { timeout: 5_000 });
    await page.type(".zotero-picker input[type=search]", "compiling");
    await page.waitForFunction(
      (pass) => {
        const rows = [...document.querySelectorAll(".zotero-results li")].map((li) => li.textContent ?? "");
        return rows.length === 1 && rows[0].includes("@hopper1952") && rows[0].includes("already on this page") === (pass === "cited");
      },
      { timeout: 5_000 },
      pass,
    );
    await page.click(".zotero-results input[type=checkbox]");
    if (pass === "cited") await (await page.$(".source-dialog"))!.screenshot({ path: `${shots}/web-zotero.png` });
    await page.click(".source-dialog button[type=submit]");
    await page.waitForFunction(
      (n) => ((document.querySelector(".source pre")?.textContent ?? "").match(/@hopper1952\b/g) ?? []).length === n,
      { timeout: 10_000 },
      pass === "added" ? 1 : 2,
    );
  }
  await page.waitForFunction(
    () => document.querySelector('.doc-editor .backlinks[data-backlinks="bibliography"] summary')?.textContent === "3 of 3 sources cited",
    { timeout: 10_000 },
  );
  console.log("Zotero works (connect with a key, search, tick a work: added once and cited, then only cited)");
  // "Add a source…" heads the @ menu, but the first match stays highlighted, so Enter cites it.
  await (await page.$(".doc-editor .tiptap > p:last-of-type"))!.click({ offset: { x: 2, y: 6 } });
  await page.keyboard.press("End");
  await page.keyboard.type(" @hopp");
  await page.waitForFunction(
    () => {
      const options = [...document.querySelectorAll("#slash-menu[aria-label='Insert reference'] [role=option]")];
      return options[0]?.textContent?.includes("Add a source") && options[1]?.getAttribute("aria-selected") === "true" && options[1].textContent?.includes("Hopper");
    },
    { timeout: 5_000 },
  );
  await page.keyboard.press("Escape");
  for (let i = 0; i < " @hopp".length; i++) await page.keyboard.press("Backspace");
  // Ctrl+Alt+R opens Add a source at the caret; cancelling leaves the text as it was.
  const before = await page.$eval(".doc-editor .tiptap > p:last-of-type", (p) => p.textContent);
  await page.keyboard.down("Control");
  await page.keyboard.down("Alt");
  await page.keyboard.press("KeyR");
  await page.keyboard.up("Alt");
  await page.keyboard.up("Control");
  await page.waitForSelector(".source-dialog[open]", { timeout: 5_000 });
  await page.keyboard.press("Escape");
  await page.waitForFunction(
    (before) => !document.querySelector(".source-dialog[open]") && document.querySelector(".doc-editor .tiptap > p:last-of-type")?.textContent === before,
    { timeout: 5_000 },
    before,
  );
  console.log("Add a source heads the @ menu (the match stays highlighted) and opens with Ctrl+Alt+R");
  // Page links: `[[` searches the workspace's pages and links one; Ctrl-click opens it,
  // and the linked page lists this one under "Linked from".
  await page.keyboard.press("Escape");
  // At the paragraph's start: its middle can sit on the reference chip when the files rail narrows the column.
  await (await page.$(".doc-editor .tiptap > p:last-of-type"))!.click({ offset: { x: 2, y: 6 } });
  await page.keyboard.press("End");
  await page.keyboard.type(" Also [[basic-res");
  await page.waitForFunction(
    () => document.querySelector("#slash-menu[aria-label='Link to page'] [role=option]")?.textContent?.includes("basic-resume"),
    { timeout: 5_000 },
  );
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => /#link\("mycel:\/\/page\/[^"]+"\)\[basic-resume\]/.test(document.querySelector(".source pre")?.textContent ?? ""), {
    timeout: 10_000,
  });
  await page.keyboard.down("Control");
  await page.click(".doc-editor a[href^='mycel://page/']");
  await page.keyboard.up("Control");
  await page.waitForFunction(() => document.querySelector(".tree-link[aria-current=page]")?.textContent?.includes("basic-resume"), {
    timeout: 10_000,
  });
  await page.waitForFunction(() => document.querySelector(".page-backlinks")?.textContent?.includes("My thesis"), { timeout: 10_000 });
  await page.screenshot({ path: `${shots}/web-backlinks.png` });
  await page.click(".page-backlinks button");
  await page.waitForFunction(() => document.querySelector(".doc-editor a[href^='mycel://page/']") !== null, { timeout: 10_000 });
  console.log("backlinks work (labelled heading and bibliography in the document, [[ page link, Ctrl-click, linked from)");
  // The template's options come from the uploaded package.
  await pageAction("template-options");
  await page.waitForSelector(".template-options[open] [name='title']", { timeout: 10_000 });
  await page.keyboard.press("Escape");
  console.log("my templates work (zip upload, stale starter version pinned, options form, survives a reload)");

  // Fonts: add a font file to the workspace.
  await openLibrary("fonts");
  await page.waitForSelector(".library-dialog[open] .add-fonts", { timeout: 5_000 });
  const fontDir = fileURLToPath(new URL("../public/fonts/", import.meta.url));
  const fontFile = join(fontDir, readdirSync(fontDir).find((n) => n.endsWith(".ttf")) ?? "");
  const [fontChooser] = await Promise.all([page.waitForFileChooser(), page.click(".library-dialog .add-fonts")]);
  await fontChooser.accept([fontFile]);
  await page.waitForFunction(() => document.querySelector(".fonts-status")?.textContent === "Added 1 font file.", { timeout: 10_000 });
  if (!(await page.$(".library-dialog .library-font"))) throw new Error("the added font isn't listed");
  // Tabs: arrow keys move between them (wrapping), Home/End jump, and focus follows.
  const activeTab = () =>
    page.$eval(".library-dialog [role=tab][aria-selected=true]", (el) => ({
      tab: el.getAttribute("data-tab"),
      focused: document.activeElement === el,
      tabindexes: [...document.querySelectorAll(".library-dialog [role=tab]")].map((t) => t.getAttribute("tabindex")).join(),
    }));
  await page.focus(".library-dialog [role=tab][data-tab=fonts]");
  for (const [key, expected] of [
    ["ArrowRight", "plugins"],
    ["ArrowRight", "templates"],
    ["ArrowLeft", "plugins"],
    ["Home", "templates"],
    ["End", "plugins"],
    ["ArrowLeft", "fonts"],
  ] as const) {
    await page.keyboard.press(key);
    const now = await activeTab();
    if (now.tab !== expected || !now.focused || now.tabindexes !== (expected === "templates" ? "0,-1,-1" : expected === "fonts" ? "-1,0,-1" : "-1,-1,0"))
      throw new Error(`${key} gave ${JSON.stringify(now)}, wanted ${expected}`);
  }
  if (!(await page.$eval(".library-dialog [data-panel=fonts]", (el) => el.checkVisibility()))) throw new Error("the Fonts panel is hidden");
  if (await page.$eval(".library-dialog [data-panel=plugins]", (el) => el.checkVisibility())) throw new Error("the Plugins panel shows on the Fonts tab");
  await page.keyboard.press("Escape");
  console.log("fonts work (added a .ttf to the workspace)");

  // ---- Two pages side by side ---------------------------------------------
  const paneTitles = () => page.$$eval(".page-view .pane-title", (els) => els.map((e) => e.textContent?.trim() ?? ""));
  const paneCount = () => page.$$eval(".page-view", (els) => els.length);
  const crumb = () => page.$eval(".breadcrumbs [aria-current=page]", (e) => e.textContent?.trim() ?? "");
  const currentTitle = await crumb();
  // Ctrl+\ splits the view, showing the focused page on both sides.
  await page.keyboard.down("Control");
  await page.keyboard.press("Backslash");
  await page.keyboard.up("Control");
  await page.waitForFunction(
    (title) => {
      const titles = [...document.querySelectorAll(".page-view .pane-title")].map((e) => e.textContent?.trim());
      return titles.length === 2 && titles.every((t) => t === title);
    },
    { timeout: 30_000 },
    currentTitle,
  );
  if ((await paneCount()) !== 2) throw new Error("Ctrl+\\ didn't split the view");
  // Ctrl+\ again moves the focus to the other pane instead of splitting further.
  const focusedPane = () => page.$eval(".page-view[data-focused=true]", (e) => e.getAttribute("data-pane"));
  const firstFocused = await focusedPane();
  await page.keyboard.down("Control");
  await page.keyboard.press("Backslash");
  await page.keyboard.up("Control");
  await page.waitForFunction(
    (was) => document.querySelector(".page-view[data-focused=true]")?.getAttribute("data-pane") !== was,
    { timeout: 5_000 },
    firstFocused,
  );
  console.log(`split view works (Ctrl+\\ splits ${JSON.stringify(currentTitle)} onto both sides, again moves focus)`);

  // Both panes edit one Y.Doc: a change in either appears in the other.
  const editIn = async (pane: number, text: string) => {
    await clickSelector(`.page-view[data-pane="${pane}"] .doc-editor .tiptap > p:last-of-type`);
    await page.keyboard.press("End");
    await page.keyboard.type(text);
    await page.waitForFunction(
      (marker) => {
        const editors = [...document.querySelectorAll(".doc-editor .tiptap")];
        return editors.length === 2 && editors.every((e) => e.textContent?.includes(marker));
      },
      { timeout: 10_000 },
      text,
    );
  };
  await editIn(0, " shared-from-left");
  await editIn(1, " shared-from-right");
  console.log("both panes edit one document (typing on either side appears in both)");

  // The divider moves with the keyboard and its position is remembered.
  const dividerRatio = () => page.$eval(".split-divider", (e) => Number(e.getAttribute("aria-valuenow")));
  const startRatio = await dividerRatio();
  await page.focus(".split-divider");
  await page.keyboard.press("ArrowRight");
  const movedRatio = await dividerRatio();
  if (!(movedRatio > startRatio)) throw new Error(`the divider didn't move: ${startRatio} → ${movedRatio}`);

  // One pane closes; the other keeps the page.
  await clickSelector('.page-view[data-pane="1"] .pane-close');
  await page.waitForFunction(() => document.querySelectorAll(".page-view").length === 1, { timeout: 5_000 });
  // "Open to the side" from a tree row opens that page in a new pane.
  await clickSelector('button[aria-label="Actions for basic-resume"]');
  await page.waitForSelector(".action-menu:popover-open [data-action=side]", { timeout: 5_000 });
  await clickSelector(".action-menu:popover-open [data-action=side]");
  await page.waitForFunction(
    () => {
      const titles = [...document.querySelectorAll(".page-view .pane-title")].map((e) => e.textContent?.trim());
      return titles.length === 2 && titles.includes("basic-resume");
    },
    { timeout: 30_000 },
  );
  const beforeReload = await paneTitles();
  if (beforeReload[0] === beforeReload[1]) throw new Error(`the panes show the same page: ${beforeReload}`);
  console.log(`open to the side works (${beforeReload.join(" | ")})`);

  // The layout, its pages and the divider position survive a reload.
  await page.reload();
  await page.waitForFunction(
    (titles) => {
      const now = [...document.querySelectorAll(".page-view .pane-title")].map((e) => e.textContent?.trim());
      return now.length === 2 && now.every((t, i) => t === titles[i]);
    },
    { timeout: 30_000 },
    beforeReload,
  );
  if (Math.abs((await dividerRatio()) - movedRatio) > 1)
    throw new Error(`the divider moved on reload: ${movedRatio} → ${await dividerRatio()}`);
  console.log("the layout survives a reload (both panes, their pages and the divider)");

  // Narrow screens show only the focused pane's body; its header switches.
  await page.setViewport({ width: 600, height: 900 });
  await page.waitForFunction(
    () => {
      const other = document.querySelector(".page-view[data-focused=false]");
      return !!other && !other.querySelector(".pane-body")?.checkVisibility?.();
    },
    { timeout: 5_000 },
  );
  if (await page.$eval(".split-divider", (e) => e.checkVisibility?.() ?? false))
    throw new Error("the divider shows on a narrow screen");
  await clickSelector(".page-view[data-focused=false] .pane-title");
  await page.waitForFunction(
    () => {
      const focused = document.querySelector(".page-view[data-focused=true]");
      return !!focused?.querySelector(".pane-body")?.checkVisibility?.();
    },
    { timeout: 5_000 },
  );
  await page.setViewport({ width: 1400, height: 900 });
  console.log("narrow screens show one pane at a time (the header switches focus)");
  await clickSelector('.page-view[data-pane="1"] .pane-close');
  await page.waitForFunction(() => document.querySelectorAll(".page-view").length === 1, { timeout: 5_000 });

  // A phone gets the mobile layout: one bar, pages in a drawer, edit ⇄ preview.
  const phone = await browser.newPage();
  phone.on("pageerror", (e) => logs.push(`pageerror: (phone) ${e}`));
  await phone.emulate({
    viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    userAgent: "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36",
  });
  await phone.goto(url);
  await phone.waitForFunction(
    () => document.documentElement.dataset.layout === "mobile" && /^Compiled in/.test(document.querySelector(".status")?.textContent ?? ""),
    { timeout: 60_000 },
  );
  if (!(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))) {
    throw new Error("the phone layout scrolls sideways");
  }
  await phone.tap(".mobile-bar [aria-label='Pages']");
  await phone.waitForSelector("#mobile-drawer .tree-link", { visible: true, timeout: 5_000 });
  await phone.screenshot({ path: `${shots}/mobile-drawer.png` });
  const phoneTitle = await phone.$eval(".mobile-bar h1", (el) => el.textContent?.trim() ?? "");
  const otherIndex = await phone.$$eval("#mobile-drawer .tree-link", (els, title) => els.findIndex((el) => el.textContent?.trim() !== title), phoneTitle);
  await (await phone.$$("#mobile-drawer .tree-link"))[otherIndex]?.tap();
  await phone.waitForFunction(
    (title) =>
      document.querySelector(".mobile-bar h1")?.textContent?.trim() !== title &&
      getComputedStyle(document.querySelector(".drawer")?.parentElement as Element).display === "none",
    { timeout: 10_000 },
    phoneTitle,
  );
  await phone.tap(".mode-toggle");
  await phone.waitForFunction(
    () => document.querySelector(".mode-toggle")?.textContent?.trim() === "Edit" && document.querySelector(".page svg"),
    { timeout: 15_000 },
  );
  await phone.screenshot({ path: `${shots}/mobile-preview.png` });
  await phone.close();
  console.log(`phones get the mobile layout (the drawer opens another page than "${phoneTitle}" and closes, edit ⇄ preview)`);

  const errors = logs.filter((l) => l.startsWith("error") || l.startsWith("pageerror"));
  if (first < 1 || errors.length) {
    console.error(logs.join("\n"));
    process.exit(1);
  }
  console.log("smoke test passed");
} finally {
  await browser.close();
}
