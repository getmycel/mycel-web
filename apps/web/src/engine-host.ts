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
  type Fetcher,
  type MycelEngine,
  type PageRect,
  type TextArea,
  type SnippetPage,
  UNIVERSE_INDEX_URL,
  blockAt,
  cachedPackages,
  catalogPlugins,
  cursorOffset,
  describeRequest,
  directFetcher,
  templateCatalog,
  withFontStore,
  withHostAllowlist,
  withPluginCatalog,
} from "@mycel/engine";
import previewCheckboxes from "./preview-checkboxes.typ?raw";
import { DEFAULT_ARGS_ATTR, defaultTemplateShow, defaultTemplateSource } from "./default-template";
import { type TopBlock, ownsLayout } from "./utils/ownLayout";
import { isSetupSource } from "./utils/setupSource";
import type { TemplateAttr } from "@mycel/editor";
import type { EngineFile, FromWorker, ToWorker } from "./protocol";
import { appUrl } from "./app-url";
import { refusingOwnHost } from "./own-host";
import { includeOrder } from "./utils/includes";
import { pinLocalImports } from "./utils/packages";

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
 * Mycel's default one, which looks like the editor, with its options,
 * unless it sets up its own layout (`ownsLayout`).
 */
function previewMain(doc: BlockDoc): string {
  const attrs = (doc.attrs ?? {}) as Record<string, unknown>;
  const content = Array.isArray(doc.content) ? (doc.content as TopBlock[]) : [];
  const template =
    attrs.template != null || ownsLayout(content)
      ? ""
      : `${defaultTemplateSource}\n${defaultTemplateShow(attrs[DEFAULT_ARGS_ATTR] as TemplateAttr["args"] | null)}\n`;
  return `${template}${previewCheckboxes}\n#include "/doc.typ"\n`;
}

/** Sends a message to the UI, transferring `transfer` instead of copying it where possible. */
export type Post = (message: FromWorker, transfer?: Transferable[]) => void;

/**
 * The hosts a document's `request()` may reach: the built-in plugins' (read
 * from their manifests when the engine starts) and what the app sends in a
 * "permissions" message (installed plugins' hosts and hosts the user allowed).
 */
export class HostAllowlist {
  private builtin = new Set<string>();
  private granted = new Set<string>();
  readonly allows = (host: string): boolean => this.builtin.has(host) || this.granted.has(host);
  setBuiltin(hosts: Iterable<string>): void {
    this.builtin = new Set([...hosts].map((h) => h.toLowerCase()));
  }
  setGranted(hosts: Iterable<string>): void {
    this.granted = new Set([...hosts].map((h) => h.toLowerCase()));
  }
}

/** Where the app serves Mycel's own plugins (`plugin-catalog.ts`). */
const PLUGIN_CATALOG = appUrl("plugins/");

let bundled: Promise<string[]> | undefined;
/** The plugins that come with Mycel (always installed): the catalog's list, read once. */
const bundledPlugins = (): Promise<string[]> => (bundled ??= catalogPlugins(PLUGIN_CATALOG));

/**
 * How engines fetch in the app: packages straight from Typst Universe (it
 * sends CORS headers), kept in the Cache API so reloads don't download them
 * again; Mycel's own plugins (`@mycel/<name>`) from the app's plugin catalog; fonts a document names from the app's font store; `request()` only
 * to allowed hosts, any other reported as "blocked" so the app can ask.
 * Later all of it goes through the Mycel server.
 *
 * The app's own host is never allowed (loopback excepted, for development):
 * framed inside OpenCloud the app shares OpenCloud's origin, and a document
 * mustn't be able to talk to its API.
 */
export function appFetcher(allowlist: HostAllowlist, post: Post): Fetcher {
  const allows = refusingOwnHost(location.hostname, allowlist.allows);
  return withHostAllowlist(
    withFontStore(withPluginCatalog(cachedPackages(directFetcher), PLUGIN_CATALOG), appUrl("fonts/store/")),
    allows,
    (host) => post({ type: "blocked", host }),
  );
}

/**
 * Load the default fonts (unless the engine has them built in) and the
 * page context, then report "ready".
 */
export async function prepareEngine(engine: MycelEngine, post: Post, allowlist?: HostAllowlist): Promise<MycelEngine> {
  // The hosts of the plugins that come with Mycel are always allowed.
  if (allowlist) {
    const hosts: string[] = [];
    for (const spec of await bundledPlugins()) {
      const manifest = await engine.pluginManifest(spec).catch(() => undefined);
      hosts.push(...(manifest?.permissions.http ?? []));
    }
    allowlist.setBuiltin(hosts);
  }
  let fonts = 0;
  if (!engine.core.embedsFonts) {
    const names: string[] = await (await fetch(appUrl("fonts/fonts.json"))).json();
    const data = await Promise.all(
      names.map(async (name) => new Uint8Array(await (await fetch(appUrl(`fonts/${name}`))).arrayBuffer())),
    );
    for (const font of data) fonts += await engine.addFont(font);
  }
  await engine.setContext("page.json", { title: "Mycel demo" });
  post({ type: "ready", fonts, backend: engine.core.kind });
  return engine;
}

/** Points of page kept above and below a block's own output when it is shown in the editor. */
const REGION_PAD = 3;
/** How many blocks rendered on their own are kept, by source. */
const SNIPPET_CACHE = 64;
/** At most this many blocks are rendered on their own per request (the full compile catches up). */
const SNIPPETS_PER_REQUEST = 8;
/** The project file a block rendered on its own is compiled from. */
const SNIPPET_PATH = "/block.typ";
/** The project file the one-column layout of the document is compiled from. */
const LAYOUT_PATH = "/layout.typ";
/** Put after the template header for the one-column layout. */
const ONE_COLUMN = "\n#set page(columns: 1)\n";

/** Column blocks' rects in the one-column layout (by index in the rendered blocks), and its pages. */
interface OneColumn {
  rects: Map<number, PageRect[]>;
  pages: { page: number; svg: string }[];
}

/** Block types the editor shows rendered (see `BlockRenders` in `@mycel/editor`). */
const RENDERED_TYPES = new Set(["mathBlock", "rawTypst", "functionBlock"]);

/** The parts of a block document's JSON this file reads. */
interface JsonNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
  text?: string;
}

/** The text of `node`'s text nodes, like ProseMirror's `textContent`. */
function textContent(node: JsonNode | undefined): string {
  if (!node) return "";
  return node.text ?? (node.content ?? []).map(textContent).join("");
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
 * Raw Typst that only sets up the document (`isSetupSource`) draws nothing
 * of its own, so it gets no crop.
 */
function renderedBlocks(doc: BlockDoc, spans: readonly BlockSpan[]): BlockSpan[] {
  return spans.filter((span) => {
    const node = nodeAtPath(doc, span.path);
    if (!node?.type || !RENDERED_TYPES.has(node.type)) return false;
    if (node.type === "rawTypst") {
      const source = node.attrs?.source;
      return typeof source !== "string" || !isSetupSource(source);
    }
    return node.type !== "functionBlock" || !node.attrs?.hasBody;
  });
}

/** The `@reference`s in a textblock, in order, as written (`@key` or `@key[…]`). */
function referencesIn(node: JsonNode | undefined): string[] {
  return (node?.content ?? []).flatMap((child) => {
    const source = child.type === "rawInline" ? String(child.attrs?.source ?? "") : "";
    return /^@[\p{L}\p{N}_]/u.test(source) ? [source] : [];
  });
}

/** Index of `needle` in `haystack` at or after `from`, or -1. */
function indexOfBytes(haystack: Uint8Array, needle: Uint8Array, from: number, to: number): number {
  outer: for (let i = from; i + needle.length <= to; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/**
 * What to ask the engine for besides block regions: every heading, every
 * reference (found in order inside its block's source, since inline nodes
 * have no spans), and the first paragraph (the body size).
 */
function textRequests(doc: BlockDoc, spans: readonly BlockSpan[], source: Uint8Array) {
  const encoder = new TextEncoder();
  const headings: BlockSpan[] = [];
  const references: { path: number[]; index: number; range: readonly [number, number] }[] = [];
  let body: BlockSpan | undefined;
  for (const span of spans) {
    const node = nodeAtPath(doc, span.path);
    if (node?.type === "heading") headings.push(span);
    if (node?.type === "paragraph" && !body) body = span;
    let at = span.start;
    referencesIn(node).forEach((ref, index) => {
      const found = indexOfBytes(source, encoder.encode(ref), at, span.end);
      if (found < 0) return;
      at = found + encoder.encode(ref).length;
      references.push({ path: span.path, index, range: [found, at] });
    });
  }
  return { headings, references, body };
}

/** The engine path of the page's main document. */
const DOC_PATH = "/doc.typ";

/** The bytes before a serialized document's first block: its template import and show rule. */
function preambleOf(source: Uint8Array, spans: readonly BlockSpan[]): Uint8Array {
  return source.subarray(0, spans.reduce((min, span) => Math.min(min, span.start), source.length));
}

/** A message handler for `ready`, the engine once it is prepared. */
export function createEngineHost(
  ready: Promise<MycelEngine>,
  post: Post,
  allowlist?: HostAllowlist,
): (message: ToWorker) => Promise<void> {
  /** Only the newest render request matters; older ones are skipped. */
  let latest = 0;
  /** That newest render request, and the seq of the last render that finished compiling. */
  let newestRender: Extract<ToWorker, { type: "render" }> | undefined;
  let settled = 0;
  /** The render being compiled, so exports wait for it rather than use the one before. */
  let rendering: Promise<unknown> = Promise.resolve();
  /** The newest "blockRenders" request; older ones stop early. */
  let latestSnippets = 0;
  /** Sources of the rendered blocks the last successful full compile drew. */
  let fullyRendered = new Set<string>();
  /** Blocks rendered on their own, by source (least recently used first). */
  const snippets = new Map<string, SnippetPage[]>();
  /**
   * Block spans of the last successful compile: the engine resolves clicks on
   * that document, which is also the one the preview shows.
   */
  let shownSpans: BlockSpan[] = [];
  /** The Typst source those spans point into, as UTF-8 (span offsets are byte offsets). */
  let shownSource = new Uint8Array();
  /** The engine path of the file the editor shows: `/doc.typ`, or a chapter edited as blocks. */
  let shownFile = DOC_PATH;
  /**
   * Keys of the pages the last posted successful render carried: the UI
   * keeps those SVGs, so a page with one of these keys is sent as `null`.
   */
  let postedKeys = new Set<string>();
  /** The open page's project files in the engine (absolute paths). */
  let projectFiles = new Set<string>();
  /** The text of every Typst file in the project, by engine path (for include order). */
  const typstTexts = new Map<string, string>();
  /**
   * Block documents' serialized source and block spans, by engine path: the
   * main document and chapters edited as blocks. A click in one of them that
   * the editor doesn't show still finds its block.
   */
  const blockFiles = new Map<string, { source: Uint8Array; spans: BlockSpan[] }>();

  /** Put one project file in the engine; a block chapter is serialized first. */
  async function setEngineFile(engine: MycelEngine, file: EngineFile) {
    const path = `/${file.path}`;
    if ("doc" in file) {
      const { source, spans } = await engine.blocksToTypst(file.doc);
      const bytes = new TextEncoder().encode(source);
      await engine.setFile(path, bytes);
      typstTexts.set(path, source);
      blockFiles.set(path, { source: bytes, spans });
      return;
    }
    await engine.setFile(path, file.data);
    blockFiles.delete(path);
    if (path.toLowerCase().endsWith(".typ")) typstTexts.set(path, new TextDecoder().decode(file.data));
    else typstTexts.delete(path);
  }

  async function removeEngineFile(engine: MycelEngine, path: string) {
    await engine.removeFile(path);
    typstTexts.delete(path);
    blockFiles.delete(path);
  }
  /**
   * The latest file update; renders wait for it. Messages are handled
   * concurrently, so without this a render sent right after "files" could
   * compile before the files are in place.
   */
  let filesSet: Promise<void> = Promise.resolve();
  /** The latest library update (packages and fonts); renders and starters wait for it. */
  let librarySet: Promise<void> = Promise.resolve();
  /** Fonts can't be replaced, so each is added once; a package sent again replaces the old copy. */
  const loadedFonts = new Set<string>();

  async function loadLibrary(engine: MycelEngine, message: Extract<ToWorker, { type: "library" }>) {
    for (const { spec, archive } of message.packages) await engine.core.addPackageArchive(spec, archive);
    for (const { key, data } of message.fonts) {
      if (loadedFonts.has(key)) continue;
      await engine.addFont(data);
      loadedFonts.add(key);
    }
  }

  async function replaceFiles(engine: MycelEngine, files: readonly EngineFile[]) {
    const next = new Set(files.map((file) => `/${file.path}`));
    for (const path of projectFiles) if (!next.has(path)) await removeEngineFile(engine, path);
    for (const file of files) await setEngineFile(engine, file);
    projectFiles = next;
  }

  async function updateFile(engine: MycelEngine, path: string, file: EngineFile | null) {
    const at = `/${path}`;
    if (file) {
      await setEngineFile(engine, { ...file, path });
      projectFiles.add(at);
    } else if (projectFiles.delete(at)) {
      await removeEngineFile(engine, at);
    }
  }

  /** The last one-column layout, kept while the document's text is the same. */
  let lastLayout: { source: string; result: OneColumn } | undefined;
  /** The editor's column in points at the editor's scale (`RENDER_PT`); 0 until the editor says. */
  let editorWidth = 0;
  /**
   * The set rule the last full layout put after the template header (see
   * `oneColumnLayout`), or `""`: blocks rendered on their own get it too,
   * so a block keeps its size while it is edited.
   */
  let currentRule = "";
  function setLayoutRule(rule: string) {
    if (rule === currentRule) return;
    currentRule = rule;
    snippets.clear();
  }

  /**
   * The set rule for the editor's layout: one column, and when the
   * template's text is wider than the editor, a page as much narrower
   * (same side margins), so blocks show at the editor's width with text
   * the size of the editor's.
   */
  function layoutRule(area: TextArea | undefined): string {
    if (!area || !editorWidth) return ONE_COLUMN;
    const text = area.pageWidth - area.left - area.right;
    if (text <= editorWidth + 1) return ONE_COLUMN;
    const pt = (value: number) => `${value.toFixed(2)}pt`;
    const width = area.left + editorWidth + area.right;
    return `\n#set page(columns: 1, width: ${pt(width)}, margin: (left: ${pt(area.left)}, right: ${pt(area.right)}))\n`;
  }

  /**
   * Rendered blocks laid out again for the editor: in one column, at the
   * editor's width (see `layoutRule`), so they show as wide as the editor
   * with text the size of the editor's. The whole document is compiled once
   * more with that set rule after its template header, which keeps
   * numbering right. Only when some block is in one column of a
   * multi-column page (`PageRect.column`) or the template's text is wider
   * than the editor. A block keeps its crop when the layout finds nothing
   * (a template that puts the body in `columns(..)`, where the set rule is
   * an error). `undefined` when there was nothing to lay out.
   */
  async function oneColumnLayout(
    engine: MycelEngine,
    doc: BlockDoc,
    encoded: Uint8Array,
    spans: readonly BlockSpan[],
    blocks: readonly BlockSpan[],
    rects: readonly PageRect[][],
    textArea: TextArea | undefined,
  ): Promise<OneColumn | undefined> {
    const rule = layoutRule(textArea);
    const resized = rule !== ONE_COLUMN;
    const inColumn = blocks.flatMap((block, i) => {
      const own = (rects[i] ?? []).filter((rect) => !rect.whole);
      return own.some((rect) => rect.column) || (resized && own.length) ? [i] : [];
    });
    setLayoutRule(inColumn.length ? rule : "");
    if (!inColumn.length) return undefined;
    const at = preambleOf(encoded, spans).length;
    const override = new TextEncoder().encode(rule);
    const source = new Uint8Array(encoded.length + override.length);
    source.set(encoded.subarray(0, at));
    source.set(override, at);
    source.set(encoded.subarray(at), at + override.length);
    const text = new TextDecoder().decode(source);
    if (lastLayout?.source === text) return lastLayout.result;
    const ranges = inColumn.map((i) => [blocks[i]!.start + override.length, blocks[i]!.end + override.length] as const);
    const main = previewMain(doc).replace(`#include "${DOC_PATH}"`, `#include "${LAYOUT_PATH}"`);
    const laid = await engine.layoutRegions(main, LAYOUT_PATH, text, ranges, REGION_PAD);
    const result: OneColumn = { rects: new Map(), pages: laid.pages };
    inColumn.forEach((block, i) => {
      const wide = laid.rects[i] ?? [];
      if (wide.length && wide.every((rect) => !rect.column)) result.rects.set(block, wide);
    });
    lastLayout = { source: text, result };
    return result;
  }

  /**
   * Render each rendered block whose source the last full compile didn't
   * draw, on its own: the document's preamble (its template import and show
   * rule) plus the block, inside the same main file. Cheap, because it skips
   * the rest of the page; numbering and later definitions settle with the
   * next full compile.
   */
  async function renderSnippets(engine: MycelEngine, message: Extract<ToWorker, { type: "blockRenders" }>) {
    latestSnippets = message.seq;
    const { source, spans } = await engine.blocksToTypst(message.doc);
    // A chapter's blocks render after the main document's preamble (the
    // template's import and show rule), then the chapter's own.
    const mainPreamble = message.shown
      ? await engine.blocksToTypst(message.shown.main).then((main) => {
          const bytes = new TextEncoder().encode(main.source);
          return preambleOf(bytes, main.spans);
        })
      : new Uint8Array();
    await filesSet;
    await librarySet;
    if (message.seq !== latestSnippets) return;
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const bytes = encoder.encode(source);
    const ownPreamble = preambleOf(bytes, spans);
    // The editor's layout, as the last full compile's crops had it.
    const rule = encoder.encode(currentRule);
    const preamble = new Uint8Array(mainPreamble.length + ownPreamble.length + (mainPreamble.length ? 1 : 0) + rule.length);
    preamble.set(mainPreamble);
    if (mainPreamble.length) preamble[mainPreamble.length] = 10; // "\n"
    preamble.set(ownPreamble, preamble.length - rule.length - ownPreamble.length);
    preamble.set(rule, preamble.length - rule.length);
    const main = previewMain(message.shown?.main ?? message.doc).replace(`#include "${DOC_PATH}"`, `#include "${SNIPPET_PATH}"`);
    const blocks: { path: number[]; pages: SnippetPage[] }[] = [];
    for (const block of renderedBlocks(message.doc, spans)) {
      const text = decoder.decode(bytes.subarray(block.start, block.end));
      if (fullyRendered.has(text)) continue;
      let pages = snippets.get(text);
      if (pages) {
        snippets.delete(text);
      } else {
        const own = encoder.encode(text);
        const snippet = new Uint8Array(preamble.length + own.length + 1);
        snippet.set(preamble);
        snippet.set(own, preamble.length);
        snippet[snippet.length - 1] = 10; // "\n"
        pages = await engine.renderSnippet(main, SNIPPET_PATH, decoder.decode(snippet), preamble.length, preamble.length + own.length, REGION_PAD);
        if (message.seq !== latestSnippets) return;
      }
      snippets.set(text, pages);
      if (snippets.size > SNIPPET_CACHE) snippets.delete(snippets.keys().next().value as string);
      if (pages.length) blocks.push({ path: [...block.path], pages });
      if (blocks.length >= SNIPPETS_PER_REQUEST) break;
    }
    post({ type: "blockRenders", seq: message.seq, blocks });
  }

  const handle = async (message: ToWorker): Promise<void> => {
    if (message.type === "permissions") {
      // Synchronous, so the next render's fetches already see it.
      allowlist?.setGranted(message.hosts);
      return;
    }
    if (message.type === "editorWidth") {
      if (message.width === editorWidth) return;
      editorWidth = message.width;
      // Lay the last render out again at the new width (its compile is cached).
      if (newestRender) await handle(newestRender);
      return;
    }
    if (message.type === "library") {
      // Chained before any await, like "files".
      librarySet = librarySet.then(async () => loadLibrary(await ready, message)).catch((error) => {
        post({ type: "error", message: `Couldn't load My templates and fonts: ${error instanceof Error ? error.message : String(error)}` });
      });
      return;
    }
    if (message.type === "files") {
      // Chained before any await, so it is in place for the next render.
      const files = message.files;
      filesSet = filesSet.then(async () => replaceFiles(await ready, files)).catch((error) => {
        post({ type: "error", message: `Couldn't load the page's files: ${error instanceof Error ? error.message : String(error)}` });
      });
      return;
    }
    if (message.type === "file") {
      // Chained like "files", after any whole-set update sent before it.
      const { path, file } = message;
      filesSet = filesSet.then(async () => updateFile(await ready, path, file)).catch((error) => {
        post({ type: "error", message: `Couldn't update ${path}: ${error instanceof Error ? error.message : String(error)}` });
      });
      return;
    }
    try {
      const engine = await ready;
      if (message.type === "import") {
        post({ type: "imported", doc: await engine.typstToBlocks(message.source) });
        return;
      }
      if (message.type === "plugin") {
        try {
          post({ type: "plugin", id: message.id, manifest: await engine.pluginManifest(message.spec), error: null });
        } catch (error) {
          post({ type: "plugin", id: message.id, manifest: null, error: error instanceof Error ? error.message : String(error) });
        }
        return;
      }
      if (message.type === "builtinPlugins") {
        const specs = await bundledPlugins();
        const manifests = await Promise.all(specs.map((spec) => engine.pluginManifest(spec)));
        post({ type: "builtinPlugins", manifests });
        return;
      }
      if (message.type === "highlight") {
        const html = await engine.highlight(message.source, message.math).catch(() => null);
        post({ type: "highlighted", id: message.id, html });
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
        await librarySet;
        const starter = await engine.templateStarter(message.spec, message.entrypoint);
        if (!message.entrypoint && starter.starters.length > 1) {
          post({ type: "templateStarters", spec: message.spec, starters: starter.starters });
          return;
        }
        // The starter's bibliographies, images and chapters sit next to its
        // main file, which becomes /doc.typ. The new page keeps them as its
        // files and sends them back with "files".
        const files = starter.files.map((file) => ({ path: file.path, data: Uint8Array.from(file.data) }));
        post(
          { type: "imported", doc: await engine.typstToBlocks(pinLocalImports(starter.source, message.spec)), files },
          files.map((file) => file.data.buffer),
        );
        return;
      }
      if (message.type === "blockRenders") {
        await renderSnippets(engine, message);
        return;
      }
      if (message.type === "bundle") {
        await rendering;
        const packages = (await engine.usedPackages()).map(({ spec, files }) => ({
          spec,
          files: files.map(({ path, data }) => ({ path, data: Uint8Array.from(data) })),
        }));
        post(
          { type: "bundle", packages },
          packages.flatMap((pkg) => pkg.files.map((file) => file.data.buffer)),
        );
        return;
      }
      if (message.type === "html") {
        await rendering;
        post({ type: "html", ...(await engine.html()) });
        return;
      }
      if (message.type === "pdf") {
        await rendering;
        const bytes = new Uint8Array(await engine.pdf());
        post({ type: "pdf", bytes }, [bytes.buffer]);
        return;
      }
      if (message.type === "functions") {
        // A local template file must be in place, and an @local package loaded.
        await filesSet;
        await librarySet;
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
        const at = jump?.type === "file" ? jump.file : undefined;
        // The shown file, another block document of the page, or a text file of the page.
        const own = at === shownFile ? { source: shownSource, spans: shownSpans } : at ? blockFiles.get(at) : undefined;
        const span = own && jump?.type === "file" ? blockAt(own.spans, jump.offset) : undefined;
        // Offsets are UTF-8 byte offsets (from Rust), not UTF-16 string indices.
        const prefix =
          span && own && jump?.type === "file" ? new TextDecoder().decode(own.source.subarray(span.start, jump.offset)) : null;
        const file =
          !at || at === shownFile ? null : at === DOC_PATH ? "" : projectFiles.has(at) ? at.slice(1) : null;
        post({ type: "jumped", jump, file, path: span?.path ?? null, prefix });
        return;
      }
      if (message.type === "cursor") {
        const offset = cursorOffset(shownSpans, shownSource, message.path, message.text);
        const points = offset === undefined ? [] : await engine.jumpFromCursor(shownFile, offset);
        post({ type: "cursorJumped", points, reveal: message.reveal, align: message.align });
        return;
      }
      latest = message.seq;
      newestRender = message;
      // Exports wait for this render, even before it reaches the compile.
      let finish!: () => void;
      rendering = new Promise<void>((resolve) => (finish = resolve));
      try {
        // The source editor's text compiles as typed; its blocks have no spans in it.
        const { source, spans } =
          message.source === undefined ? await engine.blocksToTypst(message.doc) : { source: message.source, spans: [] };
        // With a chapter shown, the main document is a file around it.
        const target = message.shown ? `/${message.shown.path}` : DOC_PATH;
        const main = message.shown ? await engine.blocksToTypst(message.shown.main) : undefined;
        await filesSet;
        await librarySet;
        if (message.seq !== latest) return;
        // The document stays portable Typst; preview-only niceties live in the
        // wrapping main file.
        const encoded = new TextEncoder().encode(source);
        await engine.setFile(target, encoded);
        typstTexts.set(target, source);
        blockFiles.set(target, { source: encoded, spans });
        if (main) {
          const mainBytes = new TextEncoder().encode(main.source);
          await engine.setFile(DOC_PATH, mainBytes);
          typstTexts.set(DOC_PATH, main.source);
          blockFiles.set(DOC_PATH, { source: mainBytes, spans: main.spans });
        }
        await engine.setMain(previewMain(message.shown?.main ?? message.doc));
        const includes = includeOrder(typstTexts);
        const started = performance.now();
        let passes = 0;
        const compiling = engine.compileSettled((output, last) => {
          passes += 1;
          if (message.seq !== latest) return;
          let pages: (string | null)[] = [];
          if (output.ok) {
            shownSpans = spans;
            shownSource = encoded;
            shownFile = target;
            pages = output.pages.map((svg, i) => (postedKeys.has(output.pageKeys[i]) ? null : svg));
            postedKeys = new Set(output.pageKeys);
          }
          // Block crops and looks are for the block editor, not the source editor.
          if (output.ok && message.source === undefined) {
            const blocks = renderedBlocks(message.doc, spans);
            const decoder = new TextDecoder();
            fullyRendered = new Set(blocks.map((b) => decoder.decode(encoded.subarray(b.start, b.end))));
            const pageKeys = output.pageKeys;
            const wanted = textRequests(message.doc, spans, encoded);
            const textRanges = [
              ...wanted.headings.map((h) => [h.start, h.end] as const),
              ...wanted.references.map((r) => r.range),
              ...(wanted.body ? [[wanted.body.start, wanted.body.end] as const] : []),
            ];
            void Promise.all([
              engine.editorRegions(target, blocks.map((b) => [b.start, b.end] as const), REGION_PAD),
              engine.texts(target, textRanges),
            ])
              .then(async ([{ rects, pages: plainPages, textArea }, texts]) => {
                // A chapter shows its crops as the preview has them.
                if (last && message.shown) setLayoutRule("");
                const layout =
                  last && !message.shown && message.seq === latest
                    ? await oneColumnLayout(engine, message.doc, encoded, spans, blocks, rects, textArea)
                    : undefined;
                const headingTexts = texts.slice(0, wanted.headings.length);
                const referenceTexts = texts.slice(wanted.headings.length, wanted.headings.length + wanted.references.length);
                const bodyText = wanted.body ? texts[texts.length - 1] : undefined;
                post({
                  type: "regions",
                  seq: message.seq,
                  pageKeys,
                  blocks: blocks.map((b, i) => ({ path: b.path, rects: rects[i] ?? [], layout: layout?.rects.get(i) })),
                  plainPages,
                  layoutPages: layout?.pages ?? [],
                  headings: wanted.headings.map((h, i) => ({
                    path: h.path,
                    text: headingTexts[i]?.text ?? "",
                    own: textContent(nodeAtPath(message.doc, h.path)),
                    style: headingTexts[i]?.style ?? null,
                  })),
                  references: wanted.references.map((r, i) => ({ path: r.path, index: r.index, text: referenceTexts[i]?.text ?? "" })),
                  body: bodyText?.style ?? null,
                });
              })
              .catch(() => {});
          }
          post({
            type: "rendered",
            seq: message.seq,
            ok: output.ok,
            pages,
            pageKeys: output.ok ? output.pageKeys : [],
            filesRead: (output.filesRead ?? []).filter((path) => path !== DOC_PATH).map((path) => path.slice(1)),
            includes,
            diagnostics: output.diagnostics,
            // The main document's, even with a chapter shown: saving compares it with the file.
            source: main?.source ?? source,
            spans,
            shownFile: target,
            // The last pass's leftover requests were given up on, not pending.
            pending: last ? 0 : output.requests.length,
            unresolved: last ? output.requests.map(describeRequest) : [],
            millis: Math.round(performance.now() - started),
          });
        });
        await compiling;
        if (message.seq === latest) settled = message.seq;
        else if (passes > 1 && settled === latest && newestRender) {
          // Replaced while it fetched (fonts, packages): the newer render already
          // finished without them, so nothing would show them. Compile it again.
          void handle(newestRender);
        }
      } finally {
        finish();
      }
    } catch (error) {
      post({ type: "error", message: error instanceof Error ? error.message : String(error) });
    }
  };
  return handle;
}
