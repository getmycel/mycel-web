/** Messages between the UI thread and the engine worker. */
import type { BlockDoc, BlockSpan, Diagnostic, FunctionInfo, Jump, TemplateEntry } from "@mycel/engine";

export type ToWorker =
  | { type: "import"; source: string }
  | { type: "render"; seq: number; doc: BlockDoc }
  /** A click on preview page `page` (zero-based) at `x`/`y` points. */
  | { type: "jump"; page: number; x: number; y: number }
  /** List the functions a package exports (the template's). */
  | { type: "functions"; spec: string }
  /** Export the last successful compile as PDF. */
  | { type: "pdf" }
  /** List Universe's templates for the gallery. */
  | { type: "catalog" }
  /** Start over from a template's starter (answered with "imported"). */
  | { type: "newFromTemplate"; spec: string };

export type FromWorker =
  /** The engine is ready: `native` (Tauri desktop) or `wasm` (worker). */
  | { type: "ready"; fonts: number; backend: "native" | "wasm" }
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
  | {
      type: "jumped";
      jump: Jump | null;
      path: number[] | null;
      /** The block's Typst source up to the clicked point, to place the caret. */
      prefix: string | null;
    }
  | { type: "functions"; spec: string; functions: FunctionInfo[] }
  /**
   * Universe's templates; empty when the index couldn't be loaded.
   * `refreshing`: the cached copy, sent at once; another `catalog` follows
   * from the network. `savedAt` (ms since the epoch) on the final message
   * means the network failed and this is the copy cached then (offline).
   */
  | { type: "catalog"; templates: TemplateEntry[]; error?: string; savedAt?: number; refreshing?: boolean }
  /** The PDF's bytes (transferred, not copied). */
  | { type: "pdf"; bytes: Uint8Array<ArrayBuffer> }
  | { type: "error"; message: string };
