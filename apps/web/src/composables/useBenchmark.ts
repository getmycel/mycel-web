/**
 * The optional editor-latency spike. Owns the settle callback that pairs a
 * compile request with its rendered result; the root only starts it and routes
 * rendered messages here.
 */
import type { Editor } from "@tiptap/vue-3";
import type { Ref } from "vue";
import { benchSize, runBench } from "../bench";
import type { EngineBackend, RenderedMessage } from "./useEngineClient";

export interface BenchmarkController {
  /** Resolve a pending compile once its result has no fetches outstanding. */
  handleRendered(message: RenderedMessage): void;
  /** Run the spike; returns whether benchmark mode was active. */
  start(
    backend: EngineBackend,
    prepare: () => Promise<Editor | undefined>,
  ): Promise<boolean>;
}

type CompileResult = { millis: number; source: string };

export function useBenchmark(
  status: Ref<string>,
  render: (delay?: number) => void,
): BenchmarkController {
  let onCompiled: ((result: CompileResult) => void) | undefined;

  function handleRendered(message: RenderedMessage) {
    if (message.pending !== 0 || !onCompiled) return;
    const resolve = onCompiled;
    onCompiled = undefined;
    resolve({ millis: message.millis, source: message.source });
  }

  async function start(
    backend: EngineBackend,
    prepare: () => Promise<Editor | undefined>,
  ): Promise<boolean> {
    if (!benchSize) return false;
    const editor = await prepare();
    if (!editor) return true;
    const compile = () =>
      new Promise<CompileResult>((resolve) => {
        onCompiled = resolve;
        render(0);
      });
    void runBench({ editor, backend, compile }, benchSize).then((r) => {
      status.value = `Bench: keystroke p50 ${r.keystroke.p50} ms, p95 ${r.keystroke.p95} ms`;
    });
    return true;
  }

  return { handleRendered, start };
}
