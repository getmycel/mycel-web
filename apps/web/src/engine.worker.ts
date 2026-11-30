/// <reference lib="webworker" />
/**
 * The engine worker: owns the WebAssembly Typst engine so compiling never
 * blocks typing. Receives block documents, serializes them to Typst,
 * compiles, fetches requested packages/resources and streams results back.
 */
import {
  type BlockSpan,
  type Fetcher,
  MycelEngine,
  UNIVERSE_INDEX_URL,
  blockAt,
  blocksToTypst,
  cachedPackages,
  directFetcher,
  initEngine,
  templateCatalog,
  typstToBlocks,
} from "@mycel/engine";
import wasmUrl from "@mycel/engine/pkg/mycel_engine_wasm_bg.wasm?url";
import type { FromWorker, ToWorker } from "./protocol";

const post = (message: FromWorker) => self.postMessage(message);

/**
 * Packages straight from Typst Universe (it sends CORS headers), kept in the
 * Cache API so reloads don't download them again; later via the Mycel server.
 */
const fetcher: Fetcher = cachedPackages(directFetcher);

const ready = (async () => {
  await initEngine(wasmUrl);
  const engine = new MycelEngine(fetcher);
  const names: string[] = await (await fetch("/fonts/fonts.json")).json();
  const fonts = await Promise.all(
    names.map(async (name) => new Uint8Array(await (await fetch(`/fonts/${name}`)).arrayBuffer())),
  );
  for (const font of fonts) engine.addFont(font);
  engine.setContext("page.json", { title: "Mycel demo" });
  post({ type: "ready", fonts: fonts.length });
  return engine;
})();

/**
 * Mycel's preview wrapper around the document: real checkboxes for the
 * portable `[ ]` / `[x]` task syntax. Exported `.typ` files don't include it.
 */
const PREVIEW_MAIN = `#let mycel-checkbox(checked) = box(
  width: 0.75em, height: 0.75em, baseline: 0.1em, radius: 1.5pt,
  stroke: 0.6pt + luma(90), fill: if checked { luma(235) } else { none },
  align(center + horizon, if checked { text(0.65em)[✓] }),
)
#show "[ ]": mycel-checkbox(false)
#show "[x]": mycel-checkbox(true)
#include "/doc.typ"
`;

/** Only the newest render request matters; older ones are skipped. */
let latest = 0;
/**
 * Block spans of the last successful compile: the engine resolves clicks on
 * that document, which is also the one the preview shows.
 */
let shownSpans: BlockSpan[] = [];
/** The Typst source those spans point into, as UTF-8 (span offsets are byte offsets). */
let shownSource = new Uint8Array();
/** Project files copied from the last template starter, removed when the document is replaced. */
let starterFiles: string[] = [];

function clearStarterFiles(engine: MycelEngine) {
  for (const path of starterFiles) engine.removeFile(path);
  starterFiles = [];
}

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  try {
    const engine = await ready;
    if (message.type === "import") {
      clearStarterFiles(engine);
      post({ type: "imported", doc: typstToBlocks(message.source) });
      return;
    }
    if (message.type === "catalog") {
      try {
        const response = await fetch(UNIVERSE_INDEX_URL);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        post({ type: "catalog", templates: templateCatalog(await response.json()) });
      } catch (error) {
        post({ type: "catalog", templates: [], error: String(error) });
      }
      return;
    }
    if (message.type === "newFromTemplate") {
      const starter = await engine.templateStarter(message.spec);
      // The starter's bibliographies, images and chapters sit next to its
      // main file, which becomes /doc.typ: copy them to the project root,
      // replacing the previous starter's.
      clearStarterFiles(engine);
      for (const file of starter.files) engine.setFile(`/${file.path}`, file.data);
      starterFiles = starter.files.map((file) => `/${file.path}`);
      post({ type: "imported", doc: typstToBlocks(starter.source) });
      return;
    }
    if (message.type === "pdf") {
      const bytes = new Uint8Array(engine.pdf());
      self.postMessage({ type: "pdf", bytes } satisfies FromWorker, [bytes.buffer]);
      return;
    }
    if (message.type === "functions") {
      try {
        post({ type: "functions", spec: message.spec, functions: await engine.packageFunctions(message.spec) });
      } catch (error) {
        // Without the list the slash menu and options form just offer less.
        post({ type: "functions", spec: message.spec, functions: [] });
        console.warn(`listing functions of ${message.spec} failed:`, error);
      }
      return;
    }
    if (message.type === "jump") {
      const jump = engine.jumpFromClick(message.page, message.x, message.y);
      const span = jump?.type === "file" && jump.file === "/doc.typ" ? blockAt(shownSpans, jump.offset) : undefined;
      // Offsets are UTF-8 byte offsets (from Rust), not UTF-16 string indices.
      const prefix =
        span && jump?.type === "file" ? new TextDecoder().decode(shownSource.subarray(span.start, jump.offset)) : null;
      post({ type: "jumped", jump, path: span?.path ?? null, prefix });
      return;
    }
    latest = message.seq;
    const { source, spans } = blocksToTypst(message.doc);
    // The document stays portable Typst; preview-only niceties live in the
    // wrapping main file.
    engine.setFile("/doc.typ", new TextEncoder().encode(source));
    engine.setMain(PREVIEW_MAIN);
    const started = performance.now();
    await engine.compileSettled((output) => {
      if (message.seq !== latest) return;
      if (output.ok) {
        shownSpans = spans;
        shownSource = new TextEncoder().encode(source);
      }
      post({
        type: "rendered",
        seq: message.seq,
        ok: output.ok,
        pages: output.pages,
        diagnostics: output.diagnostics,
        source,
        spans,
        pending: output.requests.length,
        millis: Math.round(performance.now() - started),
      });
    });
  } catch (error) {
    post({ type: "error", message: String(error) });
  }
};
