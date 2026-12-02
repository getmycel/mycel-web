/**
 * Engine self-test, enabled with `?selftest`: drives every engine message
 * (import, render with package, HTTP and font store fetches, jump,
 * functions, PDF, new from template) through the same connection the app uses, and posts a
 * report to the dev server (`/__bench?selftest` → `selftest-results.json`).
 *
 * It exists for the Tauri desktop app, whose WebKitGTK webview the
 * puppeteer smoke test can't drive:
 *
 *     cargo tauri dev --config '{"build":{"devUrl":"http://localhost:5174/?selftest","beforeDevCommand":""}}'
 */
import type { BlockDoc } from "@mycel/engine";
import { connectEngine } from "./connect";
import type { FromWorker, ToWorker } from "./protocol";
import sample from "./sample-ieee.typ?raw";

export const selftestRequested = new URLSearchParams(location.search).has("selftest");

/** A 1×1 transparent PNG. */
const TINY_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

type Step = { name: string; ok: boolean; detail: string; millis: number };

export async function runSelftest(): Promise<void> {
  // A built app runs under the desktop CSP (`tauri.conf.json`); anything it blocks fails the test.
  const violations: string[] = [];
  // Whether a CSP is in force at all: it blocks eval (the dev server serves none).
  let cspActive = false;
  try {
    new Function("");
  } catch {
    cspActive = true;
  }
  let probeReports = cspActive ? 1 : 0;
  document.addEventListener("securitypolicyviolation", (event) => {
    // The probe's own report, once.
    if (event.blockedURI === "eval" && probeReports > 0) return void probeReports--;
    violations.push(`${event.effectiveDirective} blocked ${event.blockedURI || "inline"}`);
  });
  const waiters: ((message: FromWorker) => boolean)[] = [];
  const engine = connectEngine((message) => {
    const i = waiters.findIndex((accept) => accept(message));
    if (i >= 0) waiters.splice(i, 1);
  });
  /** Send `message` (if any) and wait for the first reply `pick` accepts. */
  const reply = <T>(message: ToWorker | undefined, pick: (m: FromWorker) => T | undefined, timeout = 60_000) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timed out")), timeout);
      waiters.push((m) => {
        if (m.type === "error") {
          clearTimeout(timer);
          reject(new Error(m.message));
          return true;
        }
        const value = pick(m);
        if (value === undefined) return false;
        clearTimeout(timer);
        resolve(value);
        return true;
      });
      if (message) engine.send(message);
    });

  const send = (message: ToWorker) => engine.send(message);

  const steps: Step[] = [];
  async function step(name: string, run: () => Promise<string>) {
    const started = performance.now();
    try {
      steps.push({ name, ok: true, detail: await run(), millis: Math.round(performance.now() - started) });
    } catch (error) {
      steps.push({ name, ok: false, detail: String(error), millis: Math.round(performance.now() - started) });
    }
  }

  let seq = 0;
  const render = (doc: BlockDoc) =>
    reply({ type: "render", seq: ++seq, doc }, (m) =>
      m.type === "rendered" && m.seq === seq && m.pending === 0 ? m : undefined,
    );

  let backend = "?";
  let doc: BlockDoc | undefined;
  let pages = 0;
  /** The block the "jump from click" step hit. */
  let clicked: { path: number[]; text: string } | undefined;
  await step("ready", async () => {
    const m = await reply(undefined, (m) => (m.type === "ready" ? m : undefined));
    backend = m.backend;
    return `${m.backend}, ${m.fonts} fonts added`;
  });
  await step("import sample", async () => {
    doc = await reply({ type: "import", source: sample }, (m) => (m.type === "imported" ? m.doc : undefined));
    return `${(doc.content as unknown[] | undefined)?.length ?? 0} blocks`;
  });
  await step("render with package + HTTP fetch", async () => {
    if (!doc) throw new Error("no document");
    const m = await render(doc);
    if (!m.ok) throw new Error(m.diagnostics.map((d) => d.message).join("; "));
    // The template names TeX Gyre fonts: they must have come from the font store.
    const fonts = m.diagnostics.filter((d) => d.message.startsWith("unknown font family"));
    if (fonts.length) throw new Error(fonts.map((d) => d.message).join("; "));
    pages = m.pages.length;
    return `${pages} page(s), ${m.millis} ms, no missing fonts`;
  });
  await step("jump from click", async () => {
    // Scan a grid on page 1 until a click lands in the document.
    for (let y = 100; y < 800; y += 20) {
      for (let x = 60; x < 560; x += 40) {
        const m = await reply({ type: "jump", page: 0, x, y }, (m) => (m.type === "jumped" ? m : undefined));
        if (m.path) {
          clicked = { path: m.path, text: m.prefix ?? "" };
          return `(${x}, ${y}) → block ${m.path.join(".")}, prefix ${JSON.stringify(m.prefix?.slice(-20))}`;
        }
      }
    }
    throw new Error("no click hit a block");
  });
  await step("jump from cursor", async () => {
    if (!clicked) throw new Error("no clicked block");
    const m = await reply({ type: "cursor", path: clicked.path, text: "", reveal: true }, (m) =>
      m.type === "cursorJumped" ? m : undefined,
    );
    if (!m.points.length) throw new Error(`block ${clicked.path.join(".")} not found in the preview`);
    const { page, x, y } = m.points[0];
    return `block ${clicked.path.join(".")} → page ${page + 1} (${Math.round(x)}, ${Math.round(y)})`;
  });
  await step("unchanged pages are not resent", async () => {
    if (!doc) throw new Error("no document");
    const m = await render(doc);
    const sent = m.pages.filter((svg) => svg !== null).length;
    if (sent) throw new Error(`${sent} of ${m.pages.length} unchanged page(s) resent`);
    return `${m.pages.length} page(s) reused, ${m.millis} ms`;
  });
  await step("template functions", async () => {
    const spec = (doc?.attrs as { template?: { package: string } } | undefined)?.template?.package ?? "";
    const fns = await reply({ type: "functions", spec }, (m) => (m.type === "functions" ? m.functions : undefined));
    if (!fns.length) throw new Error(`no functions for ${spec}`);
    return fns.map((f) => `${f.name}(${f.params.length})`).join(", ");
  });
  await step("pdf", async () => {
    const bytes = await reply({ type: "pdf" }, (m) => (m.type === "pdf" ? m.bytes : undefined));
    const head = new TextDecoder().decode(bytes.subarray(0, 4));
    if (head !== "%PDF") throw new Error(`not a PDF: ${head}`);
    return `${bytes.byteLength} bytes`;
  });
  await step("new from template (basic-resume)", async () => {
    const starter = await reply({ type: "newFromTemplate", spec: "@preview/basic-resume:0.2.10" }, (m) =>
      m.type === "imported" ? m : undefined,
    );
    // The app keeps a starter's files with the new page and sends them back.
    send({ type: "files", files: starter.files ?? [] });
    const m = await render(starter.doc);
    if (!m.ok) throw new Error(m.diagnostics.map((d) => d.message).join("; "));
    return `${m.pages.length} page(s), ${m.millis} ms`;
  });

  await step("image file", async () => {
    // A 1×1 PNG stored with the page, as pasting an image does.
    const png = Uint8Array.from(atob(TINY_PNG), (c) => c.charCodeAt(0));
    send({ type: "files", files: [{ path: "assets/dot.png", data: png }] });
    const m = await render({ type: "doc", content: [{ type: "image", attrs: { src: "assets/dot.png", alt: "dot", width: "2cm" } }] });
    if (!m.ok) throw new Error(m.diagnostics.map((d) => d.message).join("; "));
    if (!m.source.includes('#image("assets/dot.png"')) throw new Error(`unexpected source: ${m.source}`);
    send({ type: "files", files: [] });
    const gone = await render({ type: "doc", content: [{ type: "image", attrs: { src: "assets/dot.png" } }] });
    if (gone.ok) throw new Error("compiled without the file");
    return `${m.millis} ms; missing file reported`;
  });

  const ok = steps.every((s) => s.ok) && violations.length === 0;
  const report = { userAgent: navigator.userAgent, backend, ok, cspActive, steps, violations };
  // Only the dev server takes the report; a built app shows it in the title and the page.
  await fetch("/__bench?selftest", { method: "POST", body: JSON.stringify(report, null, 2) }).catch(() => undefined);
  const failed = [...steps.filter((s) => !s.ok).map((s) => s.name), ...violations];
  document.title = ok ? "selftest passed" : `selftest failed: ${failed.join("; ")}`;
  document.body.textContent = JSON.stringify(report, null, 2);
  engine.close();
}
