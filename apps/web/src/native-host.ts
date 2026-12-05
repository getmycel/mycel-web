/**
 * The native engine of the Tauri desktop app: an `EngineCore` whose calls
 * are Tauri commands (`apps/desktop-mobile/src-tauri/src/engine.rs`), and the
 * engine host running on top of it on the main thread. Compiles run in the
 * app's Rust process, off the UI thread.
 *
 * Bytes (package archives, files, fonts, PDFs) cross as raw IPC bodies, with
 * their names in percent-encoded headers, rather than as JSON number arrays.
 */
import { type EngineCore, MycelEngine } from "@mycel/engine";
import { invoke } from "@tauri-apps/api/core";
import { HostAllowlist, appFetcher, createEngineHost, prepareEngine } from "./engine-host";
import type { FromWorker, ToWorker } from "./protocol";

const header = (value: string | number) => encodeURIComponent(String(value));

/** A command taking raw bytes, with string parameters in headers. */
function invokeBytes<T>(command: string, data: Uint8Array, headers: Record<string, string | number> = {}) {
  const encoded = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, header(v)]));
  return invoke<T>(command, data, { headers: encoded });
}

export function nativeCore(engine: number): EngineCore {
  /** A command for this engine. */
  const call = <T>(command: string, args: Record<string, unknown> = {}) => invoke<T>(command, { engine, ...args });
  /** A bytes command for this engine. */
  const callBytes = <T>(command: string, data: Uint8Array, headers: Record<string, string | number> = {}) =>
    invokeBytes<T>(command, data, { engine, ...headers });
  return {
    kind: "native",
    embedsFonts: true,
    setMain: (source) => call("engine_set_main", { source }),
    setFile: (path, data) => callBytes("engine_set_file", data, { path }),
    removeFile: (path) => call("engine_remove_file", { path }),
    addFont: (data) => callBytes("engine_add_font", data),
    aliasFamily: (alias, target) => call("engine_alias_family", { alias, target }),
    addPackageArchive: (spec, archive) => callBytes("engine_add_package_archive", archive, { spec }),
    resolveResource: (kind, key, response) =>
      response.status === "ok"
        ? callBytes("engine_resolve_resource", response.body, {
            kind,
            key,
            code: response.code,
            "content-type": response.contentType,
          })
        : call("engine_resolve_resource_error", { kind, key, message: response.message }),
    setContext: (name, data) => callBytes("engine_set_context", data, { name }),
    setToday: (year, month, day) => call("engine_set_today", { year, month, day }),
    compile: () => call("engine_compile"),
    jumpFromClick: (page, x, y) => call("engine_jump_from_click", { page, x, y }),
    jumpFromCursor: (path, offset) => call("engine_jump_from_cursor", { path, offset }),
    regions: (path, ranges, pad) => call("engine_regions", { path, ranges, pad }),
    editorRegions: (path, ranges, pad) => call("engine_editor_regions", { path, ranges, pad }),
    usedPackages: () => call("engine_used_packages"),
    packagePaths: (spec) => call("engine_package_paths", { spec }),
    packageFile: (spec, path) =>
      call<ArrayBuffer>("engine_package_file", { spec, path }).then(
        (data) => new Uint8Array(data),
        () => undefined,
      ),
    renderSnippet: (main, path, source, start, end, pad) =>
      call("engine_render_snippet", { main, path, source, start, end, pad }),
    layoutRegions: (main, path, source, ranges, pad) => call("engine_layout_regions", { main, path, source, ranges, pad }),
    texts: (path, ranges) => call("engine_texts", { path, ranges }),
    packageFunctions: (spec) => call("engine_package_functions", { spec }),
    pluginManifest: (spec) => call("engine_plugin_manifest", { spec }),
    templateStarter: (spec, entrypoint) => call("engine_template_starter", { spec, entrypoint }),
    templateFile: (spec, path) =>
      call<ArrayBuffer>("engine_template_file", { spec, path }).then(
        (data) => new Uint8Array(data),
        () => undefined,
      ),
    pdf: () => call<ArrayBuffer>("engine_pdf").then((data) => new Uint8Array(data)),
    html: () => call("engine_html"),
    blocksToTypst: (doc) => invoke("engine_blocks_to_typst", { doc }),
    typstToBlocks: (source) => invoke("engine_typst_to_blocks", { source }),
    highlight: (source, math) => invoke("engine_highlight", { source, math }),
  };
}

/** Free native engine `engine` (its pane closed). */
export async function closeNativeEngine(engine: number): Promise<void> {
  await invoke("engine_close", { engine }).catch(() => undefined);
}

/** Start the engine host for native engine `engine` on this thread; returns its message handler. */
export function startNativeHost(
  engine: number,
  onMessage: (message: FromWorker) => void,
): (message: ToWorker) => Promise<void> {
  // Same thread: nothing to transfer, and the UI handles messages after the
  // current task, as it would a worker's.
  const post = (message: FromWorker) => queueMicrotask(() => onMessage(message));
  const allowlist = new HostAllowlist();
  const ready = prepareEngine(new MycelEngine(appFetcher(allowlist, post), nativeCore(engine)), post, allowlist);
  return createEngineHost(ready, post, allowlist);
}
