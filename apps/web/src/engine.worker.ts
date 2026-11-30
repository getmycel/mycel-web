/// <reference lib="webworker" />
/**
 * The engine worker: runs the engine host (`engine-host.ts`) with the
 * WebAssembly Typst engine, so compiling never blocks typing.
 */
import { MycelEngine, cachedPackages, directFetcher, initEngine, withFontStore } from "@mycel/engine";
import wasmUrl from "@mycel/engine/pkg/mycel_engine_wasm_bg.wasm?url";
import { type Post, createEngineHost, prepareEngine } from "./engine-host";
import type { ToWorker } from "./protocol";

const post: Post = (message, transfer = []) => self.postMessage(message, transfer);

/**
 * Packages straight from Typst Universe (it sends CORS headers), kept in the
 * Cache API so reloads don't download them again; fonts a document names
 * from the app's font store. Later both come from the Mycel server.
 */
const ready = initEngine(wasmUrl).then(() => prepareEngine(new MycelEngine(withFontStore(cachedPackages(directFetcher), "/fonts/store/")), post));
const handle = createEngineHost(ready, post);

self.onmessage = (event: MessageEvent<ToWorker>) => void handle(event.data);
