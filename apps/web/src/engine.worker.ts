/// <reference lib="webworker" />
/**
 * The engine worker: owns the WebAssembly Typst engine so compiling never
 * blocks typing. Receives block documents, serializes them to Typst,
 * compiles, fetches requested packages/resources and streams results back.
 */
import { type Fetcher, MycelEngine, blocksToTypst, directFetcher, initEngine, typstToBlocks } from "@mycel/engine";
import wasmUrl from "@mycel/engine/pkg/mycel_engine_wasm_bg.wasm?url";
import type { FromWorker, ToWorker } from "./protocol";

const post = (message: FromWorker) => self.postMessage(message);

/** Packages come through the dev-server proxy; resources directly (dev only). */
const fetcher: Fetcher = {
  async package(spec) {
    const [, ns, name, version] = /^@([^/]+)\/([^:]+):(.+)$/.exec(spec) ?? [];
    const response = await fetch(`/universe/${ns}/${name}-${version}.tar.gz`);
    if (!response.ok) throw new Error(`package ${spec}: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  },
  resource: directFetcher.resource,
};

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

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  try {
    const engine = await ready;
    if (message.type === "import") {
      post({ type: "imported", doc: typstToBlocks(message.source) });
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
