/** Messages between the UI thread and the engine worker. */
import type { BlockDoc, BlockSpan, Diagnostic, FunctionInfo, Jump } from "@mycel/engine";

export type ToWorker =
  | { type: "import"; source: string }
  | { type: "render"; seq: number; doc: BlockDoc }
  /** A click on preview page `page` (zero-based) at `x`/`y` points. */
  | { type: "jump"; page: number; x: number; y: number }
  /** List the functions a package exports (the template's). */
  | { type: "functions"; spec: string };

export type FromWorker =
  | { type: "ready"; fonts: number }
  | { type: "imported"; doc: BlockDoc }
  | {
      type: "rendered";
      seq: number;
      ok: boolean;
      pages: string[];
      diagnostics: Diagnostic[];
      source: string;
      spans: BlockSpan[];
      /** Requests still being fetched (the preview shows placeholders). */
      pending: number;
      millis: number;
    }
  /**
   * Where a preview click leads. `path` is the clicked block in the document
   * of the last successful render, when the click hit the document itself.
   */
  | { type: "jumped"; jump: Jump | null; path: number[] | null }
  | { type: "functions"; spec: string; functions: FunctionInfo[] }
  | { type: "error"; message: string };
