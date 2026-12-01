/**
 * The native engine of the Tauri desktop app: an `EngineCore` whose calls
 * are Tauri commands (`apps/desktop-mobile/src-tauri/src/engine.rs`), and the
 * engine host running on top of it on the main thread. Compiles run in the
 * app's Rust process, off the UI thread.
 *
 * Bytes (package archives, files, fonts, PDFs) cross as raw IPC bodies, with
 * their names in percent-encoded headers, rather than as JSON number arrays.
 */
import { type EngineCore, MycelEngine, cachedPackages, directFetcher, withFontStore } from "@mycel/engine";
import { invoke } from "@tauri-apps/api/core";
import { createEngineHost, prepareEngine } from "./engine-host";
import type { FromWorker, ToWorker } from "./protocol";

const header = (value: string | number) => encodeURIComponent(String(value));

/** A command taking raw bytes, with string parameters in headers. */
function invokeBytes<T>(command: string, data: Uint8Array, headers: Record<string, string | number> = {}) {
  const encoded = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, header(v)]));
  return invoke<T>(command, data, { headers: encoded });
}

export function nativeCore(): EngineCore {
  return {
    kind: "native",
    embedsFonts: true,
    setMain: (source) => invoke("engine_set_main", { source }),
    setFile: (path, data) => invokeBytes("engine_set_file", data, { path }),
    removeFile: (path) => invoke("engine_remove_file", { path }),
    addFont: (data) => invokeBytes("engine_add_font", data),
    addPackageArchive: (spec, archive) => invokeBytes("engine_add_package_archive", archive, { spec }),
    resolveResource: (kind, key, response) =>
      response.status === "ok"
        ? invokeBytes("engine_resolve_resource", response.body, {
            kind,
            key,
            code: response.code,
            "content-type": response.contentType,
          })
        : invoke("engine_resolve_resource_error", { kind, key, message: response.message }),
    setContext: (name, data) => invokeBytes("engine_set_context", data, { name }),
    setToday: (year, month, day) => invoke("engine_set_today", { year, month, day }),
    compile: () => invoke("engine_compile"),
    jumpFromClick: (page, x, y) => invoke("engine_jump_from_click", { page, x, y }),
    jumpFromCursor: (path, offset) => invoke("engine_jump_from_cursor", { path, offset }),
    regions: (path, ranges, pad) => invoke("engine_regions", { path, ranges, pad }),
    texts: (path, ranges) => invoke("engine_texts", { path, ranges }),
    packageFunctions: (spec) => invoke("engine_package_functions", { spec }),
    templateStarter: (spec) => invoke("engine_template_starter", { spec }),
    templateFile: (spec, path) =>
      invoke<ArrayBuffer>("engine_template_file", { spec, path }).then(
        (data) => new Uint8Array(data),
        () => undefined,
      ),
    pdf: () => invoke<ArrayBuffer>("engine_pdf").then((data) => new Uint8Array(data)),
    blocksToTypst: (doc) => invoke("engine_blocks_to_typst", { doc }),
    typstToBlocks: (source) => invoke("engine_typst_to_blocks", { source }),
  };
}

/** Start the engine host on this thread; returns its message handler. */
export function startNativeHost(onMessage: (message: FromWorker) => void): (message: ToWorker) => Promise<void> {
  // Same thread: nothing to transfer, and the UI handles messages after the
  // current task, as it would a worker's.
  const post = (message: FromWorker) => queueMicrotask(() => onMessage(message));
  const ready = prepareEngine(new MycelEngine(withFontStore(cachedPackages(directFetcher), "/fonts/store/"), nativeCore()), post);
  return createEngineHost(ready, post);
}
