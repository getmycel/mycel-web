/**
 * An editor pane's connection to its compile engine (each pane has one).
 * Owns the render debounce, the sequence numbers that discard stale
 * compiles, and the last compile's state.
 */
import type { BlockRender, HeadingLooks, RenderCrop, RenderedReference } from "@mycel/editor";
import type { BlockDoc, Diagnostic, TextStyle } from "@mycel/engine";
import { computed, shallowRef, type ComputedRef, type Ref } from "vue";
import { connectEngine, type EngineConnection } from "../connect";
import type { FromWorker, RenderInput, ToWorker } from "../protocol";
import { withoutWhitePaper } from "../utils/pageSvg";
import type { BundledPackage } from "../utils/projectFiles";

export type EngineBackend = "native" | "wasm";

export type RenderedMessage = Extract<FromWorker, { type: "rendered" }>;
type RegionsMessage = Extract<FromWorker, { type: "regions" }>;

/** A page SVG's width in points, from its `viewBox`. */
/** How long a page image no crop uses any more stays valid (see `handleRegions`). */
const STALE_IMAGE_MS = 5_000;

/** A page SVG as an image for block crops. */
export interface PageImage {
  url: string;
  width: number;
  /** The white paper was removed (otherwise the page keeps its own fill). */
  transparent: boolean;
}

function svgWidth(svg: string): number | undefined {
  const box = /viewBox="([^"]+)"/.exec(svg.slice(0, 500))?.[1]?.trim().split(/[\s,]+/);
  const width = Number(box?.[2]);
  return Number.isFinite(width) && width > 0 ? width : undefined;
}

/** A short hash of `text` (FNV-1a), to key images by their content. */
function hashString(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(36);
}

/** A preview page: its SVG and a key that changes with its content. */
export interface PreviewPage {
  key: string;
  svg: string;
}

/**
 * What a page looked like after its last compile (`EngineClient.takeLooks`):
 * restored when the page opens again, so it shows its template's look at
 * once instead of the editor's default until the first compile. It owns its
 * image URLs until restored or disposed.
 */
export interface PageLooks {
  pages: PreviewPage[];
  headingLooks: HeadingLooks;
  bodyStyle: TextStyle | null;
  references: readonly RenderedReference[];
  blockRenders: readonly BlockRender[];
  images: Map<string, PageImage>;
  snippetUrls: string[];
}

export interface EngineClient {
  send(message: ToWorker): void;
  /** Register the pane's message handler; later registrations replace earlier ones. */
  subscribe(handler: (message: FromWorker) => void | Promise<void>): void;
  /** Compile the document shortly after the caller stops changing it. */
  scheduleRender(getInput: () => RenderInput | undefined, delay?: number): void;
  /**
   * Render the changed math, raw and call blocks on their own shortly after
   * the caller stops changing them, ahead of a deferred full compile.
   */
  scheduleBlockRenders(getInput: () => RenderInput | undefined, delay?: number): void;
  /** Send a scheduled render now (before an export, or when the preview opens). */
  flushRender(): void;
  /** The packages the document uses, with their files, for a `.mycel` file (after any pending render). */
  requestPackages(): Promise<BundledPackage[]>;
  /**
   * The open page's looks (its last compile's preview, heading looks, body
   * font, references and block renders), taken out of the client so `clear`
   * leaves them alone; `undefined` if nothing was compiled yet.
   */
  takeLooks(): PageLooks | undefined;
  /** Show a page's saved looks until its next compile replaces them. */
  restoreLooks(looks: PageLooks): void;
  /** Free saved looks that won't be restored. */
  disposeLooks(looks: PageLooks): void;
  /** Whether the open page has its looks: from a compile, or restored. */
  looksReady: Ref<boolean>;
  /** Import Typst source into blocks without making a page (pasted Typst). */
  parse(source: string): Promise<BlockDoc | null>;
  /** Typst source as highlighted HTML for a source field; `null` if the engine couldn't. */
  highlight(source: string, math: boolean): Promise<string | null>;
  /** Serialize a block document as portable Typst (to save a linked file). */
  serialize(doc: BlockDoc): Promise<string>;
  /** Apply a render result unless a newer compile has superseded it. */
  handleRendered(message: RenderedMessage): boolean;
  /**
   * Forget the last page's compile results (switching pages): its renders,
   * heading looks and printed references would land on the next page's
   * blocks by path.
   */
  clear(): void;
  /**
   * Forget what was found per block (renders, heading looks, references),
   * keeping the preview: the editor switched between the page's main
   * document and a chapter, so block paths mean other blocks now.
   */
  forgetBlocks(): void;
  /** Resolve the promise first-run imports and benchmarks wait for. */
  markReady(backend: EngineBackend): void;
  close(): void;
  status: Ref<string>;
  /** The last compile failed: `status` counts its errors, and the preview shows the last version that compiled. */
  failed: Ref<boolean>;
  pages: Ref<PreviewPage[]>;
  diagnostics: Ref<Diagnostic[]>;
  source: Ref<string>;
  pending: Ref<number>;
  millis: Ref<number>;
  /**
   * The page's files the last settled successful compile read (paths as in
   * the page's `files` map); `null` while the document has errors, when
   * which files it uses isn't known.
   */
  filesRead: Ref<ReadonlySet<string> | null>;
  /** The page's `.typ` files the document includes, in reading order (the last compile's). */
  includes: Ref<readonly string[]>;
  /**
   * The blocks the editor shows rendered, as crops of the newest successful
   * compile's pages (see `BlockRenders` in `@mycel/editor`).
   */
  blockRenders: Ref<readonly BlockRender[]>;
  /** How Typst set each heading in the newest successful compile (see `HeadingLookExtension`). */
  headingLooks: Ref<HeadingLooks>;
  /** Each `@reference` as Typst printed it in the newest successful compile. */
  renderedReferences: Ref<readonly RenderedReference[]>;
  /** How the newest successful compile set body text (its first paragraph). */
  bodyStyle: Ref<TextStyle | null>;
  errors: ComputedRef<Diagnostic[]>;
  backend: Promise<EngineBackend>;
}

/** Create the engine client and start the connection. */
export function useEngineClient(): EngineClient {
  const status = shallowRef("Loading engine…");
  const failed = shallowRef(false);
  const pages = shallowRef<PreviewPage[]>([]);
  /**
   * The last successful render's pages by key, from every such message, even
   * superseded ones: the host leaves out pages whose key it sent last time.
   */
  let pageCache = new Map<string, string>();
  const diagnostics = shallowRef<Diagnostic[]>([]);
  const source = shallowRef("");
  const pending = shallowRef(0);
  const millis = shallowRef(0);
  const filesRead = shallowRef<ReadonlySet<string> | null>(null);
  const includes = shallowRef<readonly string[]>([]);
  const blockRenders = shallowRef<readonly BlockRender[]>([]);
  const headingLooks = shallowRef<HeadingLooks>({ headings: [], bodySize: null });
  const renderedReferences = shallowRef<readonly RenderedReference[]>([]);
  const bodyStyle = shallowRef<TextStyle | null>(null);
  const looksReady = shallowRef(false);
  /** Whether the newest successful compile had nothing left to fetch (fonts, packages). */
  let settled = false;
  /** Object URLs of page SVGs used by block renders, by page key. */
  let pageImages = new Map<string, PageImage>();

  /** The image of the page with `key` (without white paper), made from the cached SVG on first use. */
  function pageImage(key: string, images: Map<string, PageImage>): PageImage | undefined {
    const known = images.get(key) ?? pageImages.get(key);
    if (known) return known;
    const page = pageCache.get(key);
    const width = page && svgWidth(page);
    if (!page || !width) return undefined;
    const { svg, transparent } = withoutWhitePaper(page);
    return { url: URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })), width, transparent };
  }

  function handleRegions(message: RegionsMessage) {
    if (message.seq !== seq) return;
    // A pass still fetching (a template's font, say) looks different from the settled one.
    if (settled) looksReady.value = true;
    headingLooks.value = { headings: message.headings, bodySize: message.body?.size ?? null };
    if (message.body?.family !== bodyStyle.value?.family) bodyStyle.value = message.body;
    renderedReferences.value = message.references;
    const images = new Map<string, PageImage>();
    retireSnippets();
    // Pages to crop from without the boxes around blocks in a call's body
    // (the editor draws those boxes itself), keyed by their content.
    const plain = new Map(message.plainPages.map(({ page, svg }) => [page, svg]));
    // The pages of the document laid out in one column (`BlockRegion.layout`).
    const layoutPages = new Map(message.layoutPages.map(({ page, svg }) => [page, svg]));
    const svgImage = (svg: string, key: string): [string, PageImage | undefined] => {
      const svgKey = `${key}:${hashString(svg)}`;
      const known = images.get(svgKey) ?? pageImages.get(svgKey);
      if (known) return [svgKey, known];
      const width = svgWidth(svg);
      if (!width) return [svgKey, undefined];
      const stripped = withoutWhitePaper(svg);
      const url = URL.createObjectURL(new Blob([stripped.svg], { type: "image/svg+xml" }));
      return [svgKey, { url, width, transparent: stripped.transparent }];
    };
    blockRenders.value = message.blocks.map(({ path, rects: own, layout }) => {
      const crops: RenderCrop[] = [];
      const wide = layout?.length ? layout : undefined;
      for (const rect of wide ?? own) {
        let key = wide ? `layout:${rect.page}` : message.pageKeys[rect.page];
        let image: PageImage | undefined;
        const svg = wide ? layoutPages.get(rect.page) : undefined;
        if (wide) [key, image] = svg === undefined ? [key, undefined] : svgImage(svg, key);
        else if (key !== undefined && !rect.whole && plain.has(rect.page)) [key, image] = svgImage(plain.get(rect.page)!, `${key}:plain`);
        else image = key === undefined ? undefined : pageImage(key, images);
        if (!key || !image) continue;
        images.set(key, image);
        crops.push({
          url: image.url,
          pageWidth: image.width,
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          opaque: !image.transparent,
          page: rect.whole,
        });
      }
      return { path, crops };
    });
    // Pages no render uses any more. Their images stay valid a little longer:
    // the editor keeps showing the old crop until the new one has decoded
    // (`showRender`), so it never shows a revoked (blank) image.
    const stale = [...pageImages].filter(([key]) => !images.has(key)).map(([, { url }]) => url);
    if (stale.length) setTimeout(() => stale.forEach((url) => URL.revokeObjectURL(url)), STALE_IMAGE_MS);
    pageImages = images;
  }
  const errors = computed(() =>
    diagnostics.value.filter((d) => d.severity === "error"),
  );

  let resolveBackend!: (backend: EngineBackend) => void;
  const backend = new Promise<EngineBackend>((resolve) => {
    resolveBackend = resolve;
  });

  let handler: ((message: FromWorker) => void | Promise<void>) | undefined;
  /** Pending "parse" replies by id; they never reach the root's handler. */
  const parses = new Map<number, (doc: BlockDoc | null) => void>();
  /** Pending "typst" replies by id (see `serialize`). */
  const serializations = new Map<number, { resolve: (source: string) => void; reject: (error: Error) => void }>();
  /** Pending "highlight" replies by id. */
  const highlights = new Map<number, (html: string | null) => void>();
  let parseId = 0;
  let serializeId = 0;
  let highlightId = 0;
  const connection: EngineConnection = connectEngine((message) => {
    if (message.type === "parsed") {
      parses.get(message.id)?.(message.doc);
      parses.delete(message.id);
      return;
    }
    if (message.type === "highlighted") {
      highlights.get(message.id)?.(message.html);
      highlights.delete(message.id);
      return;
    }
    if (message.type === "regions") {
      handleRegions(message);
      return;
    }
    if (message.type === "blockRenders") {
      handleBlockRenders(message);
      return;
    }
    if (message.type === "bundle" && packageRequests.length) {
      packageRequests.shift()?.(message.packages);
      return;
    }
    if (message.type === "typst" && message.id !== undefined) {
      serializations.get(message.id)?.resolve(message.source);
      serializations.delete(message.id);
      return;
    }
    void handler?.(message);
  });

  function parse(source: string): Promise<BlockDoc | null> {
    const id = ++parseId;
    return new Promise((resolve) => {
      parses.set(id, resolve);
      send({ type: "parse", id, source });
    });
  }

  /** Typst source as highlighted HTML (Typst's own grammar), or `null` if the engine couldn't. */
  function highlight(source: string, math: boolean): Promise<string | null> {
    const id = ++highlightId;
    return new Promise((resolve) => {
      highlights.set(id, resolve);
      send({ type: "highlight", id, source, math });
    });
  }

  function serialize(doc: BlockDoc): Promise<string> {
    const id = ++serializeId;
    return new Promise((resolve, reject) => {
      serializations.set(id, { resolve, reject });
      send({ type: "typst", doc, id });
    });
  }

  function send(message: ToWorker) {
    connection.send(message);
  }

  function subscribe(next: (message: FromWorker) => void | Promise<void>) {
    handler = next;
  }

  let seq = 0;
  /** Says "Compiling…" once a compile takes long enough to notice. */
  let slowTimer: ReturnType<typeof setTimeout> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The scheduled render's document getter, so `flushRender` can send it early. */
  let scheduled: (() => RenderInput | undefined) | undefined;
  function sendRender() {
    clearTimeout(timer);
    const getInput = scheduled;
    scheduled = undefined;
    const input = getInput?.();
    if (!input) return;
    send({ type: "render", seq: ++seq, ...input });
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => {
      if (!failed.value) status.value = "Compiling…";
    }, 300);
  }
  function scheduleRender(getInput: () => RenderInput | undefined, delay = 120) {
    clearTimeout(timer);
    scheduled = getInput;
    timer = setTimeout(sendRender, delay);
  }
  function flushRender() {
    if (scheduled) sendRender();
  }

  /** Callers waiting for "bundle" answers, in the order they asked. */
  const packageRequests: ((packages: BundledPackage[]) => void)[] = [];
  function requestPackages(): Promise<BundledPackage[]> {
    flushRender();
    return new Promise((resolve) => {
      packageRequests.push(resolve);
      send({ type: "bundle" });
    });
  }

  let snippetSeq = 0;
  let snippetTimer: ReturnType<typeof setTimeout> | undefined;
  function scheduleBlockRenders(getInput: () => RenderInput | undefined, delay = 150) {
    clearTimeout(snippetTimer);
    snippetTimer = setTimeout(() => {
      const input = getInput();
      if (input) send({ type: "blockRenders", seq: ++snippetSeq, ...input });
    }, delay);
  }

  /** Images of blocks rendered on their own; revoked once a full compile's crops replace them. */
  let snippetUrls: string[] = [];
  function retireSnippets() {
    const stale = snippetUrls;
    snippetUrls = [];
    if (stale.length) setTimeout(() => stale.forEach((url) => URL.revokeObjectURL(url)), STALE_IMAGE_MS);
  }

  /** Show blocks rendered on their own in place of their (older) full-compile crops. */
  function handleBlockRenders(message: Extract<FromWorker, { type: "blockRenders" }>) {
    if (message.seq !== snippetSeq || !message.blocks.length) return;
    const replaced = new Map<string, BlockRender>();
    for (const { path, pages: snippetPages } of message.blocks) {
      const crops: RenderCrop[] = [];
      for (const page of snippetPages) {
        const width = svgWidth(page.svg);
        if (!width) continue;
        const { svg, transparent } = withoutWhitePaper(page.svg);
        const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        snippetUrls.push(url);
        for (const rect of page.rects) {
          crops.push({ url, pageWidth: width, x: rect.x, y: rect.y, width: rect.width, height: rect.height, opaque: !transparent, page: rect.whole });
        }
      }
      if (crops.length) replaced.set(path.join("."), { path, crops });
    }
    const kept = blockRenders.value.filter((render) => !replaced.has(render.path.join(".")));
    blockRenders.value = [...kept, ...replaced.values()];
  }

  function handleRendered(message: RenderedMessage): boolean {
    let next: PreviewPage[] | undefined;
    if (message.ok) {
      next = message.pageKeys.map((key, i) => ({ key, svg: message.pages[i] ?? pageCache.get(key) ?? "" }));
      pageCache = new Map(next.map((page) => [page.key, page.svg]));
    }
    if (message.seq !== seq) return false;
    clearTimeout(slowTimer);
    // Keep the last good preview while the document has errors.
    if (next) pages.value = next;
    diagnostics.value = message.diagnostics;
    source.value = message.source;
    pending.value = message.pending;
    millis.value = message.millis;
    settled = message.ok && message.pending === 0;
    // A page with errors gets no "regions": show it as it is.
    if (!message.ok) looksReady.value = true;
    if (!message.ok) filesRead.value = null;
    else if (message.pending === 0) filesRead.value = new Set(message.filesRead);
    if (message.includes.join("\n") !== includes.value.join("\n")) includes.value = message.includes;
    const errorCount = message.diagnostics.filter((d) => d.severity === "error").length;
    failed.value = !message.ok && message.pending === 0;
    status.value =
      message.pending > 0
        ? `Fetching ${message.pending}…`
        : message.unresolved.length
          ? `Couldn't load ${message.unresolved.join(", ")}`
          : failed.value
            ? errorCount === 1
              ? "1 error"
              : errorCount
                ? `${errorCount} errors`
                : "Couldn't compile"
            : `Compiled in ${message.millis} ms`;
    return true;
  }

  function takeLooks(): PageLooks | undefined {
    if (!pages.value.length && !blockRenders.value.length) return undefined;
    const looks: PageLooks = {
      pages: pages.value,
      headingLooks: headingLooks.value,
      bodyStyle: bodyStyle.value,
      references: renderedReferences.value,
      blockRenders: blockRenders.value,
      images: pageImages,
      snippetUrls,
    };
    // Theirs now: `clear` and later compiles mustn't revoke them.
    pageImages = new Map();
    snippetUrls = [];
    return looks;
  }

  function restoreLooks(looks: PageLooks) {
    pages.value = looks.pages;
    pageCache = new Map(looks.pages.map((page) => [page.key, page.svg]));
    headingLooks.value = looks.headingLooks;
    bodyStyle.value = looks.bodyStyle;
    renderedReferences.value = looks.references;
    blockRenders.value = looks.blockRenders;
    for (const [key, image] of looks.images) pageImages.set(key, image);
    snippetUrls.push(...looks.snippetUrls);
    looksReady.value = true;
  }

  function disposeLooks(looks: PageLooks) {
    for (const { url } of looks.images.values()) URL.revokeObjectURL(url);
    for (const url of looks.snippetUrls) URL.revokeObjectURL(url);
  }

  function forgetBlocks() {
    retireSnippets();
    blockRenders.value = [];
    headingLooks.value = { headings: [], bodySize: null };
    renderedReferences.value = [];
  }

  function clear() {
    forgetBlocks();
    failed.value = false;
    looksReady.value = false;
    pages.value = [];
    diagnostics.value = [];
    source.value = "";
    includes.value = [];
  }

  function close() {
    clearTimeout(timer);
    clearTimeout(slowTimer);
    clearTimeout(snippetTimer);
    for (const url of snippetUrls) URL.revokeObjectURL(url);
    for (const { url } of pageImages.values()) URL.revokeObjectURL(url);
    pageImages.clear();
    for (const resolve of parses.values()) resolve(null);
    parses.clear();
    for (const resolve of highlights.values()) resolve(null);
    highlights.clear();
    const closed = new Error("the engine closed before answering");
    for (const { reject } of serializations.values()) reject(closed);
    serializations.clear();
    connection.close();
  }

  return {
    send,
    subscribe,
    parse,
    highlight,
    serialize,
    scheduleRender,
    scheduleBlockRenders,
    flushRender,
    requestPackages,
    takeLooks,
    restoreLooks,
    disposeLooks,
    looksReady,
    handleRendered,
    clear,
    forgetBlocks,
    markReady: resolveBackend,
    close,
    status,
    failed,
    pages,
    diagnostics,
    source,
    pending,
    millis,
    filesRead,
    includes,
    blockRenders,
    headingLooks,
    renderedReferences,
    bodyStyle,
    errors,
    backend,
  };
}
