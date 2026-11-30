/**
 * Connects the UI to an engine host: the WebAssembly engine in a Web Worker,
 * speaking the messages in `protocol.ts`.
 */
import type { FromWorker, ToWorker } from "./protocol";

export interface EngineConnection {
  send(message: ToWorker): void;
  close(): void;
}

export function connectEngine(onMessage: (message: FromWorker) => void): EngineConnection {
  const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (event: MessageEvent<FromWorker>) => onMessage(event.data);
  return { send: (message) => worker.postMessage(message), close: () => worker.terminate() };
}
