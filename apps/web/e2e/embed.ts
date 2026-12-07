/**
 * Embed check (`src/embed.ts`): serves the production build with the CSPs
 * from `apps/web-host/_headers`, frames `/embed` from a host page on another
 * origin (standing in for OpenCloud's app, `integrations/opencloud`) and
 * drives the message protocol in Chromium:
 *
 * - `/` still refuses to be framed; `/embed` may be.
 * - Opening a file and doing nothing sends no `changed` (the file isn't rewritten).
 * - Typing sends `changed` with the new text; Ctrl+S sends `changed` then `save`.
 * - A read-only file sends neither.
 * - Nothing is written to the origin's IndexedDB (the normal app's workspace).
 *
 *     bun run build && bun e2e/embed.ts
 */
import puppeteer, { type Frame, type Page } from "puppeteer-core";

const APP = 4176;
const HOST = 4177;
const dist = new URL("../dist/", import.meta.url).pathname;
const headers = await Bun.file(new URL("../../web-host/_headers", import.meta.url)).text();

/** The CSP `_headers` gives `path` (the last one set in its block wins over `/*`). */
function cspFor(path: string): string {
  const blocks = headers.split(/\n(?=\S)/);
  const block = blocks.find((b) => b.split("\n")[0]?.trim() === path);
  const line = block?.split("\n").find((l) => l.trim().startsWith("Content-Security-Policy:"));
  if (!line) throw new Error(`_headers has no CSP for ${path}`);
  return line.trim().slice("Content-Security-Policy:".length).trim();
}
const mainCsp = cspFor("/*");
const embedCsp = cspFor("/embed");
if (!/frame-ancestors 'none'/.test(mainCsp)) throw new Error("the app's CSP must keep frame-ancestors 'none'");

const app = Bun.serve({
  port: APP,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    // A blank page on the app's origin, to seed its storage without running the app.
    if (path === "/seed") return new Response("<!doctype html><title>seed</title>", { headers: { "Content-Type": "text/html" } });
    const embed = /^\/embed(\.html)?$/.test(path);
    let file = Bun.file(dist + (embed ? "embed.html" : path === "/" ? "index.html" : path.slice(1)));
    if (!(await file.exists())) file = Bun.file(`${dist}index.html`);
    return new Response(file, { headers: { "Content-Security-Policy": embed ? embedCsp : mainCsp } });
  },
});

/** A stand-in for OpenCloud's app: frames the embed and logs every message. */
const hostPage = (target: string) => `<!doctype html><meta charset="utf-8">
<body style="margin:0"><iframe id="f" src="http://localhost:${APP}${target}" style="border:0;width:1200px;height:800px"></iframe>
<script>
  const params = new URLSearchParams(location.search);
  window.log = [];
  const frame = document.getElementById("f");
  addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow || event.data?.mycel !== 1) return;
    window.log.push(event.data);
    if (event.data.type === "ready") {
      frame.contentWindow.postMessage({
        mycel: 1, type: "load", name: "notes.typ",
        source: "= Notes\\n\\n$ x^2 $\\n\\nFirst paragraph.\\n",
        readOnly: params.has("ro"),
      }, event.origin);
    }
  });
</script>`;
const host = Bun.serve({
  port: HOST,
  fetch: (request) => {
    const path = new URL(request.url).pathname;
    return new Response(hostPage(path === "/main" ? "/" : "/embed"), { headers: { "Content-Type": "text/html" } });
  },
});

const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM ?? "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
const failures: string[] = [];
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Logged = { type: string; source?: string };
const log = (page: Page) => page.evaluate(() => (window as unknown as { log: Logged[] }).log);

async function embedFrame(page: Page): Promise<Frame> {
  for (let i = 0; i < 100; i++) {
    const frame = page.frames().find((f) => f.url().includes("/embed"));
    if (frame) return frame;
    await sleep(100);
  }
  throw new Error("the embed frame never loaded");
}

/** Wait until the log has a message of `type` (after `from` entries), or fail after `ms`. */
async function waitFor(page: Page, type: string, from = 0, ms = 20_000): Promise<Logged | undefined> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const found = (await log(page)).slice(from).find((m) => m.type === type);
    if (found) return found;
    await sleep(100);
  }
  return undefined;
}

try {
  // The normal app can't be framed.
  {
    const page = await browser.newPage();
    const blocked = new Promise<boolean>((resolve) => {
      page.on("console", (m) => {
        if (/frame-ancestors/.test(m.text())) resolve(true);
      });
      setTimeout(() => resolve(false), 5_000);
    });
    await page.goto(`http://127.0.0.1:${HOST}/main`);
    check(await blocked, "/ refuses to be framed (frame-ancestors 'none')");
    await page.close();
  }

  // Edit and save. The host is on the same site as the app (localhost, another
  // port), so the frame shares the normal app's localStorage: seed a two-pane layout.
  {
    const page = await browser.newPage();
    page.on("pageerror", (e) => console.log("page error:", e.message));
    await page.goto(`http://localhost:${APP}/seed`);
    await page.evaluate(() =>
      localStorage.setItem("mycel:layout", JSON.stringify({ panes: [{ page: null, mode: "split" }, { page: null, mode: "edit" }], focused: 0, ratio: 0.5 })),
    );
    await page.goto(`http://localhost:${HOST}/`);
    check(!!(await waitFor(page, "ready")), "the embed says ready");
    const frame = await embedFrame(page);
    await frame.waitForSelector(".ProseMirror", { timeout: 30_000 });
    await frame.waitForFunction(() => document.querySelector(".ProseMirror")?.textContent?.includes("First paragraph"), { timeout: 30_000 });
    check(true, "the file opens in the editor");
    check(
      await frame.$eval("#workspace", (e) => e.getAttribute("data-panes") === "1"),
      "the normal app's saved two-pane layout isn't restored",
    );
    await sleep(3_000);
    check(!(await log(page)).some((m) => m.type === "changed"), "opening without an edit sends no change");
    check(
      !(await frame.evaluate(() => document.body.textContent?.includes("uses a font Mycel doesn't have"))),
      "no missing-font notice (Inter, fetched by the blank page's replaced render, reaches the preview)",
    );
    check(
      await frame.evaluate(async () => (await indexedDB.databases()).length === 0),
      "nothing is stored in IndexedDB",
    );

    const before = (await log(page)).length;
    await frame.click(".ProseMirror p:last-of-type");
    await page.keyboard.press("End");
    await page.keyboard.type(" Added.");
    const changed = await waitFor(page, "changed", before);
    check(!!changed?.source?.includes("First paragraph. Added."), `typing sends the new text (${JSON.stringify(changed?.source)})`);

    await page.keyboard.type(" More.");
    const beforeSave = (await log(page)).length;
    await page.keyboard.down("Control");
    await page.keyboard.press("s");
    await page.keyboard.up("Control");
    const save = await waitFor(page, "save", beforeSave, 5_000);
    const after = (await log(page)).slice(beforeSave);
    const lastChange = after.filter((m) => m.type === "changed").at(-1);
    check(!!save, "Ctrl+S asks the host to save");
    check(!!lastChange?.source?.includes("Added. More."), "the latest text goes out before the save");
    check(after.findIndex((m) => m.type === "changed") < after.findIndex((m) => m.type === "save"), "changed comes before save");

    // A math block's source field (CodeMirror) opens and is highlighted under the embed's CSP.
    await frame.click('div[data-source-view="mathBlock"] .source-display');
    const highlighted = await frame
      .waitForSelector('div[data-source-view="mathBlock"] .source-field.cm-editor [class*="typ-"]', { timeout: 10_000 })
      .then(() => true, () => false);
    check(highlighted, "a math block's source opens in a highlighted field");
    await page.keyboard.press("Escape");
    await page.close();
  }

  // Read-only.
  {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${HOST}/?ro`);
    await waitFor(page, "ready");
    const frame = await embedFrame(page);
    await frame.waitForSelector(".preview, .ProseMirror", { timeout: 30_000 });
    await sleep(3_000);
    // Even in the Edit view the editor stays read-only.
    const edit = await frame.$$("button");
    for (const button of edit) {
      if ((await button.evaluate((b) => b.textContent?.trim())) === "Edit") await button.click();
    }
    await frame.waitForSelector(".ProseMirror", { timeout: 10_000 });
    check(
      await frame.$eval(".ProseMirror", (e) => e.getAttribute("contenteditable") === "false"),
      "a read-only file can't be edited in the Edit view",
    );
    await page.keyboard.down("Control");
    await page.keyboard.press("s");
    await page.keyboard.up("Control");
    await sleep(1_000);
    const sent = (await log(page)).filter((m) => m.type !== "ready");
    check(sent.length === 0, `a read-only file sends nothing (${sent.map((m) => m.type).join(", ") || "none"})`);
    await page.close();
  }
} finally {
  await browser.close();
  app.stop();
  host.stop();
}

if (failures.length) {
  console.error(`\n${failures.length} failed`);
  process.exit(1);
}
console.log("\nembed: all checks passed");
