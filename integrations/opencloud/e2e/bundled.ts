/**
 * The bundled editor as OpenCloud would serve it: `dist/` under
 * `/assets/apps/mycel/` (OpenCloud's apps route), every response with
 * OpenCloud's default CSP merged with this app's `public/csp.yaml` (as the
 * proxy does), and a same-origin host page standing in for the app's
 * `App.vue` (same iframe URL, same messages). Fails on any CSP violation, on
 * any request outside the app's folder, or when the protocol misbehaves.
 *
 *     bun run build && bun run test
 *
 * It opens a `.typ` (text) and a `.mycel` (a zip, as bytes, the way the
 * app's `mycel-bundle` route loads it), edits and saves each.
 *
 * `--no-app-csp` leaves `csp.yaml` out: the engine must then be refused (a check
 * that the CSP is really applied).
 */
import { strToU8, strFromU8, unzipSync, zipSync } from "fflate";
import puppeteer, { type Frame, type Page } from "puppeteer-core";

const PORT = 4190;
const PREFIX = "/assets/apps/mycel/";
const dist = new URL("../dist/", import.meta.url).pathname;
const withAppCsp = !process.argv.includes("--no-app-csp");

/** OpenCloud's default CSP: services/proxy/pkg/config/csp.yaml (opencloud-eu/opencloud, main, 2026-12-03). */
const DEFAULT_CSP: Record<string, string[]> = {
  "child-src": ["'self'"],
  "connect-src": ["'self'", "blob:", "https://raw.githubusercontent.com/opencloud-eu/awesome-apps/", "https://update.opencloud.eu/"],
  "default-src": ["'none'"],
  "font-src": ["'self'"],
  "frame-ancestors": ["'self'"],
  "frame-src": ["'self'", "blob:", "https://embed.diagrams.net/"],
  "img-src": ["'self'", "data:", "blob:", "https://raw.githubusercontent.com/opencloud-eu/awesome-apps/"],
  "manifest-src": ["'self'"],
  "media-src": ["'self'", "blob:"],
  "object-src": ["'self'", "blob:"],
  "script-src": ["'self'", "'unsafe-inline'"],
  "style-src": ["'self'", "'unsafe-inline'", "blob:"],
};

const merged = structuredClone(DEFAULT_CSP);
if (withAppCsp) {
  const app = Bun.YAML.parse(await Bun.file(`${dist}csp.yaml`).text()) as { directives: Record<string, string[]> };
  for (const [name, sources] of Object.entries(app.directives)) merged[name] = [...new Set([...(merged[name] ?? []), ...sources])];
}
const csp = Object.entries(merged)
  .map(([name, sources]) => `${name} ${sources.join(" ")}`)
  .join("; ");

/**
 * The URL the built App.vue computes: `new URL('../editor/' + 'embed.html', import.meta.url)`, resolved
 * against the chunk that holds it (found in `dist/`, so a build that moves it fails here), with
 * `?v=` from the build's `editor/version.json`.
 */
const BUNDLED = "../editor/";
let chunk: string | undefined;
for (const name of new Bun.Glob("js/**/*.mjs").scanSync(dist)) {
  const text = await Bun.file(dist + name).text();
  if (text.includes(`\`${BUNDLED}\``) || text.includes(`"${BUNDLED}"`) || text.includes(`'${BUNDLED}'`)) {
    if (!text.includes("import.meta.url")) throw new Error(`${name} has the editor path but no import.meta.url`);
    chunk = name;
  }
}
if (!chunk) throw new Error(`no chunk in dist/js holds ${BUNDLED}`);
const { version } = (await Bun.file(`${dist}editor/version.json`).json()) as { version?: unknown };
if (typeof version !== "string" || !/^[0-9a-f]{16}$/.test(version)) throw new Error(`dist/editor/version.json has no version: ${version}`);
const editorUrl = `${new URL(`${BUNDLED}embed.html`, `http://localhost:${PORT}${PREFIX}${chunk}`).pathname}?v=${version}`;

/** A `.mycel` as Mycel writes it: `main.typ`, a file it uses, a package it imports and the manifest. */
const BUNDLE = zipSync({
  "main.typ": strToU8(
    '#import "@local/greet:0.1.0": greet\n= Bundle\n\nFirst paragraph with a picture.\n\n#image("assets/dot.svg", width: 1cm)\n\n#greet\n',
  ),
  "assets/dot.svg": strToU8('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'),
  "packages/local/greet/0.1.0/typst.toml": strToU8('[package]\nname = "greet"\nversion = "0.1.0"\nentrypoint = "lib.typ"\n'),
  "packages/local/greet/0.1.0/lib.typ": strToU8("#let greet = [Hello from the bundled package]\n"),
  "mycel.json": strToU8(
    '{ "format": "mycel", "version": 1, "main": "main.typ", "title": "Bundle", "packages": ["@local/greet:0.1.0"] }\n',
  ),
});

/** The host: `?bundle` loads `BUNDLE` (fetched as bytes), else a `.typ`. Logs every message; keeps the last bytes. */
const hostPage = `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
<body style="margin:0"><iframe id="f" src="${editorUrl}" style="border:0;width:1200px;height:800px"></iframe>
<script>
  window.log = [];
  const frame = document.getElementById("f");
  const bundle = location.search === "?bundle";
  addEventListener("message", async (event) => {
    if (event.source !== frame.contentWindow || event.origin !== location.origin || event.data?.mycel !== 1) return;
    const { bytes, ...rest } = event.data;
    if (bytes) window.lastBytes = bytes;
    // What the host would save: the contents it holds when "save" arrives.
    if (event.data.type === "save") window.savedBytes = window.lastBytes;
    window.log.push(bytes ? { ...rest, size: bytes.byteLength } : rest);
    if (event.data.type !== "ready") return;
    const load = bundle
      ? { name: "bundle.mycel", bytes: await (await fetch("/bundle.mycel")).arrayBuffer() }
      : { name: "notes.typ", source: "= Notes\\n\\nFirst paragraph with $x^2$.\\n" };
    frame.contentWindow.postMessage({ mycel: 1, type: "load", ...load }, location.origin);
    // The .mycel run is a host with more documents (the sidebar); the .typ run sends none.
    if (bundle) {
      frame.contentWindow.postMessage({ mycel: 1, type: "documents", items: [
        { id: "this", name: "bundle.mycel", detail: "/ · now", current: true },
        { id: "other", name: "other.typ", detail: "/notes · yesterday" },
      ] }, location.origin);
    }
  });
</script>`;

const outside: string[] = [];
const server = Bun.serve({
  port: PORT,
  async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
    const headers = { "Content-Security-Policy": csp };
    if (path === "/host") return new Response(hostPage, { headers: { ...headers, "Content-Type": "text/html" } });
    if (path === "/bundle.mycel") return new Response(BUNDLE, { headers });
    if (!path.startsWith(PREFIX)) {
      outside.push(path);
      return new Response("not found", { status: 404, headers });
    }
    const file = Bun.file(dist + path.slice(PREFIX.length));
    if (path.includes("..") || !(await file.exists())) return new Response("not found", { status: 404, headers });
    return new Response(file, { headers });
  },
});

const browser = await puppeteer.launch({ executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium", args: ["--no-sandbox"] });
const failures: string[] = [];
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Logged = { type: string; source?: string; size?: number; text?: string };
const log = (page: Page) => page.evaluate(() => (window as unknown as { log: Logged[] }).log);
async function waitFor(page: Page, type: string, from = 0, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const found = (await log(page)).slice(from).find((m) => m.type === type);
    if (found) return found;
    await sleep(100);
  }
  return undefined;
}

const violations: string[] = [];

/** Open the host page (`query` picks the file) and wait for the editor's frame. */
async function open(query = ""): Promise<{ page: Page; frame: Frame }> {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 800 });
  const note = (text: string) => {
    if (/Content Security Policy|Refused to/i.test(text)) violations.push(text.slice(0, 200));
  };
  page.on("console", (m) => note(m.text()));
  page.on("workercreated", (worker) => worker.on("console", (m) => note(m.text())));
  await page.evaluateOnNewDocument(() => {
    addEventListener("securitypolicyviolation", (e) => console.error(`Refused to (CSP) ${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.goto(`http://localhost:${PORT}/host${query}`);
  let frame: Frame | undefined;
  for (let i = 0; i < 100 && !frame; i++, await sleep(100)) frame = page.frames().find((f) => f.url().includes("/editor/embed.html"));
  if (!frame) throw new Error("the editor frame never loaded");
  return { page, frame };
}

/** Type ` Added.` at the end of the last paragraph and press Ctrl+S; the messages sent since. */
async function editAndSave(page: Page, frame: Frame): Promise<{ save?: Logged; changed?: Logged }> {
  const before = (await log(page)).length;
  await frame.click(".ProseMirror p:last-of-type");
  await page.keyboard.press("End");
  await page.keyboard.type(" Added.");
  await page.keyboard.down("Control");
  await page.keyboard.press("s");
  await page.keyboard.up("Control");
  const save = await waitFor(page, "save", before, 10_000);
  const changed = (await log(page)).slice(before).filter((m) => m.type === "changed").at(-1);
  return { save, changed };
}

try {
  const { page, frame } = await open();

  if (!withAppCsp) {
    // A refused WebAssembly compile in the worker is a thrown CompileError,
    // not a console message; the editor shows it.
    const blocked = await frame
      .waitForFunction(() => /WebAssembly[^]*Content Security/.test(document.body.textContent ?? ""), { timeout: 30_000 })
      .then(() => true, () => false);
    check(blocked && !(await log(page)).some((m) => m.type === "ready"), "without csp.yaml the engine is blocked (the CSP is applied)");
  } else {
    check(!!(await waitFor(page, "ready")), "the bundled editor says ready");
    const compiled = await frame
      .waitForFunction(() => /Compiled in/.test(document.body.textContent ?? ""), { timeout: 40_000 })
      .then(() => true, () => false);
    check(compiled, "the WebAssembly engine compiles the file inside OpenCloud's CSP");
    await frame.waitForFunction(() => document.querySelector(".ProseMirror")?.textContent?.includes("First paragraph"), { timeout: 10_000 });
    check(true, "the file opens in the editor");
    await sleep(2_000);
    check(
      !(await frame.evaluate(() => document.body.textContent?.includes("uses a font Mycel doesn't have"))),
      "fonts load from the app's folder (no missing-font notice)",
    );
    check(!(await log(page)).some((m) => m.type === "changed"), "opening without an edit sends no change");

    const { save, changed } = await editAndSave(page, frame);
    check(!!save && !!changed?.source?.includes("Added."), "an edit and Ctrl+S reach the host (changed, then save)");
    check(
      !(await frame.$('button[aria-controls="sidebar"]')),
      "a host that lists no documents gets no sidebar toggle",
    );

    // The inline math's source field (CodeMirror) opens and is highlighted inside OpenCloud's CSP.
    await frame.click('span[data-source-view="mathInline"] .source-display');
    const highlighted = await frame
      .waitForSelector('span[data-source-view="mathInline"] .source-field.cm-editor [class*="typ-"]', { timeout: 10_000 })
      .then(() => true, () => false);
    check(highlighted, "an inline equation's source opens in a highlighted field");
    await page.keyboard.press("Escape");

    // The `= heading` goes to the host (it names new files after it), and a rename comes back.
    const titles = async () => (await log(page)).filter((m) => m.type === "title").map((m) => m.text);
    check((await titles())[0] === "Notes", `the heading is sent after load (${JSON.stringify(await titles())})`);
    const beforeHeading = (await log(page)).length;
    await frame.click(".ProseMirror h1");
    await page.keyboard.press("End");
    await page.keyboard.type(" plan");
    await page.keyboard.down("Control");
    await page.keyboard.press("s");
    await page.keyboard.up("Control");
    await waitFor(page, "save", beforeHeading, 10_000);
    const sinceHeading = (await log(page)).slice(beforeHeading);
    const titleAt = sinceHeading.findIndex((m) => m.type === "title" && m.text === "Notes plan");
    check(
      titleAt >= 0 && titleAt < sinceHeading.findIndex((m) => m.type === "save"),
      `a changed heading is sent before the save (${sinceHeading.map((m) => m.text ?? m.type).join(", ")})`,
    );
    await page.evaluate(() => {
      const f = document.getElementById("f") as HTMLIFrameElement;
      f.contentWindow?.postMessage({ mycel: 1, type: "renamed", name: "Notes plan.typ" }, location.origin);
    });
    const renamed = await frame
      .waitForFunction(() => document.querySelector("header")?.textContent?.includes("Notes plan"), { timeout: 5_000 })
      .then(() => true, () => false);
    check(renamed, "renamed: the editor shows the file's new name");

    // The file name in the header renames the file: the stem is edited, the extension stays.
    const beforeRename = (await log(page)).length;
    await frame.click("header .file-name");
    // It opens focused with the name selected, so typing replaces it.
    await frame.waitForSelector("header input.file-rename", { timeout: 5_000 });
    await page.keyboard.type("My notes");
    await page.keyboard.press("Enter");
    const asked = await waitFor(page, "rename", beforeRename, 5_000);
    check(
      (asked as (Logged & { name?: string }) | undefined)?.name === "My notes.typ",
      `the header's file name asks the host to rename the file (${JSON.stringify(asked)})`,
    );

    // A .mycel: a zip in, the page with its files, a new zip out.
    const bundle = await open("?bundle");
    check(!!(await waitFor(bundle.page, "ready")), ".mycel: the editor says ready");
    const shown = await bundle.frame
      .waitForFunction(() => document.querySelector(".ProseMirror")?.textContent?.includes("First paragraph with a picture"), { timeout: 30_000 })
      .then(() => true, () => false);
    check(shown, ".mycel: its main.typ opens in the editor");
    const bundleCompiled = await bundle.frame
      .waitForFunction(() => /Compiled in/.test(document.body.textContent ?? ""), { timeout: 40_000 })
      .then(() => true, () => false);
    await sleep(1_000);
    const text = (await bundle.frame.evaluate(() => document.body.textContent)) ?? "";
    // A missing file would be a compile error ("file not found"); the file list naming it doesn't count.
    check(bundleCompiled && !/not found/i.test(text), ".mycel: it compiles with the file and package it carries");
    // The files rail marks files the compile didn't read; every file here is read.
    check(!/Not used/.test(text), `.mycel: no file reads "Not used" (its package files count as used)`);
    // Beside the frame's narrow editor side the document rail starts folded: its strip opens it at Files.
    // Unfolded, it opens on Contents when the page has headings, and the files are in its other tab.
    // The rail and its fold settle after the compile (the fold follows a ResizeObserver), so keep
    // opening it until the files show instead of checking once.
    await bundle.frame
      .waitForFunction(
        () => {
          if (document.querySelector(".files-list [data-rail-item]")) return true;
          document
            .querySelector<HTMLElement>(
              ".document-rail .rail-open-files, .document-rail .rail-tab-files[aria-selected=false]",
            )
            ?.click();
          return false;
        },
        { timeout: 10_000, polling: 200 },
      )
      .catch(() => undefined);
    const rail = await bundle.frame.$$eval(".files-list [data-rail-item]", (rows) =>
      rows.map((row) => row.textContent?.replace(/\s+/g, " ").trim() ?? ""),
    );
    check(
      rail.some((row) => row.startsWith("@local/greet:0.1.0")) && !rail.some((row) => row.includes("packages/")),
      `.mycel: the files list shows the bundled package as one row, not its files (${rail.join(" | ")})`,
    );
    check(!(await log(bundle.page)).some((m) => m.type === "changed"), ".mycel: opening without an edit sends no change");

    // The host's documents: a sidebar that lists them, opens one and creates new ones through the host.
    const sidebar = await bundle.frame
      .waitForFunction(() => {
        const nav = document.querySelector<HTMLElement>(".embed-documents");
        return !!nav && nav.checkVisibility() && /other\.typ/.test(nav.textContent ?? "");
      }, { timeout: 10_000 })
      .then(() => true, () => false);
    check(sidebar && !!(await bundle.frame.$('button[aria-controls="sidebar"]')), ".mycel: the host's documents show in the sidebar, with its toggle");
    const sent = async (type: string) => (await log(bundle.page)).filter((m) => m.type === type);
    await bundle.frame.click('.embed-document[data-id="this"]');
    await bundle.frame.click('.embed-document[data-id="other"]');
    await sleep(300);
    const opens = (await sent("open")) as (Logged & { id?: string })[];
    check(opens.length === 1 && opens[0].id === "other", `.mycel: choosing a document asks the host to open it (${JSON.stringify(opens)})`);
    await bundle.frame.click(".embed-new-typ");
    await bundle.frame.click('button[aria-label="Page actions"]');
    await bundle.frame.waitForFunction(
      () => [...document.querySelectorAll(".action-menu button")].some((b) => b.textContent?.includes("New Mycel document")),
      { timeout: 5_000 },
    );
    await bundle.frame.evaluate(() => {
      const item = [...document.querySelectorAll<HTMLElement>(".action-menu button")].find((b) => b.textContent?.includes("New Mycel document"));
      item?.click();
    });
    await sleep(300);
    const creates = ((await sent("create")) as (Logged & { kind?: string })[]).map((m) => m.kind);
    check(creates.join() === "typ,mycel", `.mycel: New (sidebar, then the ⋯ menu) asks the host to create one (${creates.join() || "none"})`);
    await bundle.page.keyboard.press("Escape");

    const saved = await editAndSave(bundle.page, bundle.frame);
    // Anything after "save" (a late compile, a file re-sync) would read as a new edit to the host.
    await sleep(3_000);
    const afterSave = (await log(bundle.page)).slice((await log(bundle.page)).findLastIndex((m) => m.type === "save") + 1);
    check(!afterSave.some((m) => m.type === "changed"), `.mycel: nothing changes after the save (${afterSave.map((m) => m.type).join(", ") || "none"})`);
    const bytes = await bundle.page.evaluate(() => {
      const held = (window as unknown as { savedBytes?: ArrayBuffer }).savedBytes;
      return held ? Array.from(new Uint8Array(held)) : [];
    });
    let entries: Record<string, Uint8Array> = {};
    try {
      entries = unzipSync(new Uint8Array(bytes));
    } catch {
      // Not a zip: the checks below fail.
    }
    const main = entries["main.typ"] ? strFromU8(entries["main.typ"]) : "";
    check(!!saved.save && !!saved.changed?.size, ".mycel: an edit and Ctrl+S send the new bytes, then save");
    check(
      main.includes("Added.") && !!entries["assets/dot.svg"] && !!entries["mycel.json"],
      `.mycel: the bytes held at "save" are a .mycel with the edit, the file and the manifest (${Object.keys(entries).join(", ") || "not a zip"})`,
    );
    // A PNG of page 1, drawn inside OpenCloud's CSP (img-src blob:).
    const thumbnail = entries[".mycel/thumbnail.png"];
    const isPng = !!thumbnail && thumbnail.length > 1_000 && [137, 80, 78, 71].every((b, i) => thumbnail[i] === b);
    const width = thumbnail ? new DataView(thumbnail.buffer, thumbnail.byteOffset).getUint32(16) : 0;
    check(isPng && width === 512, `.mycel: it carries a 512 px wide PNG of page 1 (${thumbnail?.length ?? 0} bytes, ${width} px)`);
    check(violations.length === 0, `no CSP violations${violations.length ? `: ${violations.join(" | ")}` : ""}`);
  }
  check(outside.length === 0, `no requests outside ${PREFIX}${outside.length ? `: ${[...new Set(outside)].join(", ")}` : ""}`);
} finally {
  await browser.close();
  server.stop();
}

if (failures.length) {
  console.error(`\n${failures.length} failed`);
  process.exit(1);
}
console.log(`\nbundled editor: all checks passed${withAppCsp ? "" : " (without csp.yaml)"}`);
