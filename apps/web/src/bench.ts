/**
 * Spike (d): editor latency benchmark, enabled with `?bench=<blocks>`.
 *
 * Loads a generated document, measures the WebAssembly compile, then types
 * through the browser's native editing path (`execCommand("insertText")`, so
 * ProseMirror's DOM observer runs as for real input) and times each keystroke
 * until the next paint. Results go to the dev server (`/__bench`), which
 * appends them to `apps/web/bench-results.jsonl`.
 */
import type { Editor } from "@tiptap/vue-3";

/** Block count requested via `?bench=N`, or `undefined` when not benchmarking. */
export const benchSize = (() => {
  const n = Number(new URLSearchParams(location.search).get("bench"));
  return Number.isInteger(n) && n > 0 ? n : undefined;
})();

const words = "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor".split(" ");

/** A document of `n` blocks: a heading every 20 blocks, otherwise paragraphs. */
function generate(n: number) {
  const content = Array.from({ length: n }, (_, i) => {
    if (i % 20 === 0) {
      return { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: `Section ${i / 20 + 1}` }] };
    }
    const text = Array.from({ length: 12 }, (_, j) => words[(i + j) % words.length]).join(" ");
    return { type: "paragraph", content: [{ type: "text", text: `${i}. ${text}.` }] };
  });
  return { type: "doc", content };
}

/** Resolves after the browser has painted the current state. */
const nextPaint = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function stats(samples: number[]) {
  const s = [...samples].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0;
  const round = (x: number) => Math.round(x * 10) / 10;
  const mean = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
  return { n: s.length, mean: round(mean), p50: round(at(0.5)), p95: round(at(0.95)), max: round(at(1)) };
}

/** Hooks the benchmark needs from the app. */
export interface BenchHost {
  editor: Editor;
  /** Which engine compiles: WebAssembly in a worker, or native (Tauri desktop). */
  backend: "wasm" | "native";
  /** Serializes and compiles now; resolves with the engine's compile time and the `.typ` source. */
  compile: () => Promise<{ millis: number; source: string }>;
}

/**
 * Runs the benchmark and posts the results.
 *
 * @param keys number of keystrokes to time.
 * @param gap pause between keystrokes in ms (≈ a fast typist).
 */
export async function runBench({ editor, backend, compile }: BenchHost, n: number, keys = 200, gap = 60) {
  const doc = generate(n);

  let t = performance.now();
  editor.commands.setContent(doc, { emitUpdate: false });
  await nextPaint();
  const loadMs = performance.now() - t;

  const roundtrip = performance.now();
  const cold = await compile();
  const compileColdRoundtripMs = performance.now() - roundtrip;
  const warm = await compile();

  // Main-thread cost the app pays on every debounced render.
  t = performance.now();
  const json = editor.getJSON();
  const serializeMs = performance.now() - t;
  t = performance.now();
  structuredClone(json);
  const cloneMs = performance.now() - t;

  // Type in the middle of the document, through native editing.
  let pos = 0;
  editor.state.doc.forEach((node, offset, index) => {
    if (index === Math.floor(n / 2)) pos = offset + node.nodeSize - 1;
  });
  editor.commands.focus(pos);
  editor.commands.setTextSelection(pos);
  await nextPaint();

  let native = true;
  const samples: number[] = [];
  const syncSamples: number[] = [];
  for (let i = 0; i < keys; i++) {
    t = performance.now();
    if (!native || !document.execCommand("insertText", false, i % 6 === 5 ? " " : "x")) {
      native = false;
      editor.view.dispatch(editor.state.tr.insertText("x"));
    }
    syncSamples.push(performance.now() - t);
    await nextPaint();
    samples.push(performance.now() - t);
    await sleep(gap);
  }

  const result = {
    userAgent: navigator.userAgent,
    backend,
    blocks: n,
    loadMs: Math.round(loadMs),
    compileColdMs: cold.millis,
    compileColdRoundtripMs: Math.round(compileColdRoundtripMs),
    compileWarmMs: warm.millis,
    serializeMs: Math.round(serializeMs * 10) / 10,
    cloneMs: Math.round(cloneMs * 10) / 10,
    sourceBytes: cold.source.length,
    inputPath: native ? "execCommand" : "dispatch",
    keystroke: stats(samples),
    keystrokeSync: stats(syncSamples),
  };
  await fetch("/__bench", { method: "POST", body: JSON.stringify(result) });
  await fetch("/__bench?source", { method: "POST", body: cold.source });
  document.title = "bench done";
  return result;
}
