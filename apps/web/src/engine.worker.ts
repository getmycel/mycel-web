/// <reference lib="webworker" />
/**
 * The engine worker: runs the engine host (`engine-host.ts`) with the
 * WebAssembly Typst engine, so compiling never blocks typing.
 */
import { MycelEngine, initEngine } from "@mycel/engine";
import wasmUrl from "@mycel/engine/pkg/mycel_engine_wasm_bg.wasm?url";
import { HostAllowlist, type Post, appFetcher, createEngineHost, prepareEngine } from "./engine-host";
import type { ToWorker } from "./protocol";

const post: Post = (message, transfer = []) => self.postMessage(message, transfer);

const allowlist = new HostAllowlist();
const ready = initEngine(wasmUrl).then(() => prepareEngine(new MycelEngine(appFetcher(allowlist, post)), post, allowlist));
const handle = createEngineHost(ready, post, allowlist);

self.onmessage = (event: MessageEvent<ToWorker>) => void handle(event.data);
