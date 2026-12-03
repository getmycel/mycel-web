/**
 * Connects the UI to an engine host: the native engine in the Tauri desktop
 * app, otherwise the WebAssembly engine in a Web Worker. Both speak the same
 * messages (`protocol.ts`). Each connection is its own engine (one per
 * editor pane). `?engine=wasm` forces the worker, e.g. to
 * compare the two in the desktop app.
 */
import type { FromWorker, ToWorker } from "./protocol";

export interface EngineConnection {
  send(message: ToWorker): void;
  close(): void;
}

/** Whether this runs in the Tauri app (desktop or mobile). */
export function isTauri(): boolean {
  return "__TAURI_INTERNALS__" in globalThis;
}

/** Whether this is the Tauri desktop app (Android and iOS keep the worker). */
export function isTauriDesktop(): boolean {
  return isTauri() && !/Android|iPhone|iPad/i.test(navigator.userAgent);
}

/**
 * Whether this is the Tauri Android or iOS app. Its webview can't save
 * through download links or pick folders: Tauri's Android file chooser
 * crashes the app on a folder request (wry's `RustWebChromeClient` reads
 * the intent's MIME type, which a folder intent lacks).
 */
export function isTauriMobile(): boolean {
  return isTauri() && !isTauriDesktop();
}

export function connectEngine(onMessage: (message: FromWorker) => void): EngineConnection {
  const forced = new URLSearchParams(location.search).get("engine");
  if (isTauriDesktop() && forced !== "wasm") return connectNative(onMessage);
  const worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (event: MessageEvent<FromWorker>) => onMessage(event.data);
  return { send: (message) => worker.postMessage(message), close: () => worker.terminate() };
}

/** Native engine ids: each connection (editor pane) gets its own engine in the Rust process. */
let nextNativeEngine = 0;

/** The native engine: the host runs on this thread, the engine in the app's Rust process. */
function connectNative(onMessage: (message: FromWorker) => void): EngineConnection {
  const id = nextNativeEngine++;
  let closed = false;
  // Loaded lazily so the browser build never fetches the Tauri glue.
  const host = import("./native-host").then((m) =>
    m.startNativeHost(id, (message) => {
      if (!closed) onMessage(message);
    }),
  );
  return {
    send: (message) =>
      void host.then((handle) => {
        if (!closed) return handle(message);
      }),
    close: () => {
      closed = true;
      void host.then(() => import("./native-host")).then((m) => m.closeNativeEngine(id));
    },
  };
}
