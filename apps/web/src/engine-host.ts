/**
 * The engine host: answers the UI's messages (`ToWorker`) with an engine.
 * Serializes block documents to Typst, compiles, fetches requested
 * packages and resources, and streams the results back. It runs in a Web
 * Worker with the WebAssembly engine, or on the main thread of the Tauri
 * desktop app with the native one (which compiles off the UI thread).
 */
import {
  type BlockDoc,
  type BlockSpan,
  type MycelEngine,
  UNIVERSE_INDEX_URL,
  blockAt,
  cursorOffset,
  templateCatalog,
} from "@mycel/engine";
import previewCheckboxes from "./preview-checkboxes.typ?raw";
import { DEFAULT_ARGS_ATTR, defaultTemplateShow, defaultTemplateSource } from "./default-template";
import type { TemplateAttr } from "@mycel/editor";
import type { FromWorker, ProjectFile, ToWorker } from "./protocol";

const CATALOG_CACHE = "mycel-catalog-v1";
const SAVED_AT = "x-mycel-saved-at";

/**
 * Universe's template catalog, stale-while-revalidate: the copy kept in the
 * Cache API is posted at once (`refreshing`), then the network's, which
 * replaces the copy. When the network fails (offline), the final message is
 * the copy again with its `savedAt`.
 */
async function loadCatalog(post: Post): Promise<void> {
  // Storage can be unavailable (private mode, quota); then there's no copy.
  const cache = await globalThis.caches?.open(CATALOG_CACHE).catch(() => undefined);
  const saved = await cache?.match(UNIVERSE_INDEX_URL).catch(() => undefined);
  const copy = saved && {
    templates: templateCatalog(await saved.json()),
    savedAt: Number(saved.headers.get(SAVED_AT)) || undefined,
  };
  if (copy) post({ type: "catalog", templates: copy.templates, refreshing: true });
  try {
    const response = await fetch(UNIVERSE_INDEX_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.text();
    await cache
      ?.put(UNIVERSE_INDEX_URL, new Response(body, { headers: { "content-type": "application/json", [SAVED_AT]: String(Date.now()) } }))
      .catch(() => {});
    post({ type: "catalog", templates: templateCatalog(JSON.parse(body)) });
  } catch (error) {
    if (copy) {
      post({ type: "catalog", templates: copy.templates, savedAt: copy.savedAt });
      return;
    }
    const reason = navigator.onLine
      ? String(error)
      : "you're offline, and the template list hasn't been downloaded on this device yet";
    post({ type: "catalog", templates: [], error: reason });
  }
}

/**
 * The main file around `/doc.typ`. A document without a template gets
 * Mycel's default one, which looks like the editor, with its options.
 */
function previewMain(doc: BlockDoc): string {
  const attrs = (doc.attrs ?? {}) as Record<string, unknown>;
  const template =
    attrs.template != null
      ? ""
      : `${defaultTemplateSource}\n${defaultTemplateShow(attrs[DEFAULT_ARGS_ATTR] as TemplateAttr["args"] | null)}\n`;
  return `${template}${previewCheckboxes}\n#include "/doc.typ"\n`;
}

/** Sends a message to the UI, transferring `transfer` instead of copying it where possible. */
export type Post = (message: FromWorker, transfer?: Transferable[]) => void;

/**
 * Load the default fonts (unless the engine has them built in) and the
 * page context, then report "ready".
 */
export async function prepareEngine(engine: MycelEngine, post: Post): Promise<MycelEngine> {
  let fonts = 0;
  if (!engine.core.embedsFonts) {
    const names: string[] = await (await fetch("/fonts/fonts.json")).json();
    const data = await Promise.all(
      names.map(async (name) => new Uint8Array(await (await fetch(`/fonts/${name}`)).arrayBuffer())),
    );
    for (const font of data) fonts += await engine.addFont(font);
  }
  await engine.setContext("page.json", { title: "Mycel demo" });
  post({ type: "ready", fonts, backend: engine.core.kind });
  return engine;
}

/** Points of page kept above and below a block's own output when it is shown in the editor. */
const REGION_PAD = 3;

/** Block types the editor shows rendered (see `BlockRenders` in `@mycel/editor`). */
const RENDERED_TYPES = new Set(["mathBlock", "rawTypst", "functionBlock"]);

/** The parts of a block document's JSON this file reads. */
interface JsonNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
}

/** The node at `path` (child indices from the root) of a block document. */
function nodeAtPath(doc: BlockDoc, path: readonly number[]): JsonNode | undefined {
  let node: JsonNode | undefined = doc as JsonNode;
  for (const index of path) node = node?.content?.[index];
  return node;
}

/**
 * The spans of blocks the editor shows rendered: math, raw Typst, and calls
 * without a content body (a body is edited in place, so it isn't replaced).
 */
function renderedBlocks(doc: BlockDoc, spans: readonly BlockSpan[]): BlockSpan[] {
  return spans.filter((span) => {
    const node = nodeAtPath(doc, span.path);
    if (!node?.type || !RENDERED_TYPES.has(node.type)) return false;
    return node.type !== "functionBlock" || !node.attrs?.hasBody;
  });
}

/** A message handler for `ready`, the engine once it is prepared. */
export function createEngineHost(ready: Promise<MycelEngine>, post: Post): (message: ToWorker) => Promise<void> {
  /** Only the newest render request matters; older ones are skipped. */
  let latest = 0;
  /**
   * Block spans of the last successful compile: the engine resolves clicks on
   * that document, which is also the one the preview shows.
   */
  let shownSpans: BlockSpan[] = [];
  /** The Typst source those spans point into, as UTF-8 (span offsets are byte offsets). */
  let shownSource = new Uint8Array();
  /**
   * Keys of the pages the last posted successful render carried: the UI
   * keeps those SVGs, so a page with one of these keys is sent as `null`.
   */
  let postedKeys = new Set<string>();
  /** The open page's project files in the engine (absolute paths). */
  let projectFiles = new Set<string>();
  /**
   * The latest file update; renders wait for it. Messages are handled
   * concurrently, so without this a render sent right after "files" could
   * compile before the files are in place.
   */
  let filesSet: Promise<void> = Promise.resolve();

  async function replaceFiles(engine: MycelEngine, files: readonly ProjectFile[]) {
    const next = new Set(files.map((file) => `/${file.path}`));
    for (const path of projectFiles) if (!next.has(path)) await engine.removeFile(path);
    for (const file of files) await engine.setFile(`/${file.path}`, file.data);
    projectFiles = next;
  }

  return async (message) => {
    if (message.type === "files") {
      // Chained before any await, so it is in place for the next render.
      const files = message.files;
      filesSet = filesSet.then(async () => replaceFiles(await ready, files)).catch((error) => {
        post({ type: "error", message: `Couldn't load the page's files: ${error instanceof Error ? error.message : String(error)}` });
      });
      return;
    }
    try {
      const engine = await ready;
      if (message.type === "import") {
        post({ type: "imported", doc: await engine.typstToBlocks(message.source) });
        return;
      }
      if (message.type === "parse") {
        let doc: BlockDoc | null = null;
        try {
          doc = await engine.typstToBlocks(message.source);
        } catch (error) {
          console.warn("importing pasted Typst failed:", error);
        }
        post({ type: "parsed", id: message.id, doc });
        return;
      }
      if (message.type === "typst") {
        post({ type: "typst", source: (await engine.blocksToTypst(message.doc)).source, id: message.id });
        return;
      }
      if (message.type === "catalog") {
        await loadCatalog(post);
        return;
      }
      if (message.type === "newFromTemplate") {
        const starter = await engine.templateStarter(message.spec);
        // The starter's bibliographies, images and chapters sit next to its
        // main file, which becomes /doc.typ. The new page keeps them as its
        // files and sends them back with "files".
        const files = starter.files.map((file) => ({ path: file.path, data: Uint8Array.from(file.data) }));
        post(
          { type: "imported", doc: await engine.typstToBlocks(starter.source), files },
          files.map((file) => file.data.buffer),
        );
        return;
      }
      if (message.type === "pdf") {
        const bytes = new Uint8Array(await engine.pdf());
        post({ type: "pdf", bytes }, [bytes.buffer]);
        return;
      }
      if (message.type === "functions") {
        try {
          post({ type: "functions", spec: message.spec, functions: await engine.packageFunctions(message.spec) });
        } catch (error) {
          // Without the list the slash menu and options form just offer less.
          post({ type: "functions", spec: message.spec, functions: [] });
          console.warn(`listing functions of ${message.spec} failed:`, error);
        }
        return;
      }
      if (message.type === "jump") {
        const jump = await engine.jumpFromClick(message.page, message.x, message.y);
        const span = jump?.type === "file" && jump.file === "/doc.typ" ? blockAt(shownSpans, jump.offset) : undefined;
        // Offsets are UTF-8 byte offsets (from Rust), not UTF-16 string indices.
        const prefix =
          span && jump?.type === "file"
            ? new TextDecoder().decode(shownSource.subarray(span.start, jump.offset))
            : null;
        post({ type: "jumped", jump, path: span?.path ?? null, prefix });
        return;
      }
      if (message.type === "cursor") {
        const offset = cursorOffset(shownSpans, shownSource, message.path, message.text);
        const points = offset === undefined ? [] : await engine.jumpFromCursor("/doc.typ", offset);
        post({ type: "cursorJumped", points, reveal: message.reveal });
        return;
      }
      latest = message.seq;
      const { source, spans } = await engine.blocksToTypst(message.doc);
      await filesSet;
      if (message.seq !== latest) return;
      // The document stays portable Typst; preview-only niceties live in the
      // wrapping main file.
      await engine.setFile("/doc.typ", new TextEncoder().encode(source));
      await engine.setMain(previewMain(message.doc));
      const started = performance.now();
      await engine.compileSettled((output) => {
        if (message.seq !== latest) return;
        let pages: (string | null)[] = [];
        if (output.ok) {
          shownSpans = spans;
          shownSource = new TextEncoder().encode(source);
          pages = output.pages.map((svg, i) => (postedKeys.has(output.pageKeys[i]) ? null : svg));
          postedKeys = new Set(output.pageKeys);
        }
        if (output.ok) {
          const blocks = renderedBlocks(message.doc, spans);
          const pageKeys = output.pageKeys;
          void engine
            .regions("/doc.typ", blocks.map((b) => [b.start, b.end] as const), REGION_PAD)
            .then((rects) =>
              post({
                type: "regions",
                seq: message.seq,
                pageKeys,
                blocks: blocks.map((b, i) => ({ path: b.path, rects: rects[i] ?? [] })),
              }),
            )
            .catch(() => {});
        }
        post({
          type: "rendered",
          seq: message.seq,
          ok: output.ok,
          pages,
          pageKeys: output.ok ? output.pageKeys : [],
          filesRead: (output.filesRead ?? []).filter((path) => path !== "/doc.typ").map((path) => path.slice(1)),
          diagnostics: output.diagnostics,
          source,
          spans,
          pending: output.requests.length,
          millis: Math.round(performance.now() - started),
        });
      });
    } catch (error) {
      post({ type: "error", message: error instanceof Error ? error.message : String(error) });
    }
  };
}
