/** Messages between the UI thread and the engine worker. */
import type { BlockDoc, BlockSpan, Diagnostic } from "@mycel/engine";

export type ToWorker =
  | { type: "import"; source: string }
  | { type: "render"; seq: number; doc: BlockDoc };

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
  | { type: "error"; message: string };
