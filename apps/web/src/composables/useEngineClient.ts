/**
 * An editor pane's connection to its compile engine (each pane has one).
 * Owns the render debounce, the sequence numbers that discard stale
 * compiles, and the last compile's state.
 */
import type { BlockRender, HeadingLooks, RenderCrop, RenderedReference } from "@mycel/editor";
import type { BlockDoc, Diagnostic, TextStyle } from "@mycel/engine";
import { computed, shallowRef, type ComputedRef, type Ref } from "vue";
import { connectEngine, type EngineConnection } from "../connect";
import type { FromWorker, ToWorker } from "../protocol";
import { withoutWhitePaper } from "../utils/pageSvg";

export type EngineBackend = "native" | "wasm";

export type RenderedMessage = Extract<FromWorker, { type: "rendered" }>;
type RegionsMessage = Extract<FromWorker, { type: "regions" }>;

/** A page SVG's width in points, from its `viewBox`. */
/** How long a page image no crop uses any more stays valid (see `handleRegions`). */
const STALE_IMAGE_MS = 5_000;

/** A page SVG as an image for block crops. */
interface PageImage {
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

/** A preview page: its SVG and a key that changes with its content. */
export interface PreviewPage {
  key: string;
  svg: string;
}

export interface EngineClient {
  send(message: ToWorker): void;
  /** Register the pane's message handler; later registrations replace earlier ones. */
  subscribe(handler: (message: FromWorker) => void | Promise<void>): void;
  /** Compile the document shortly after the caller stops changing it. */
  scheduleRender(getDoc: () => BlockDoc | undefined, delay?: number): void;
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
  /** Resolve the promise first-run imports and benchmarks wait for. */
  markReady(backend: EngineBackend): void;
  close(): void;
  status: Ref<string>;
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
  const blockRenders = shallowRef<readonly BlockRender[]>([]);
  const headingLooks = shallowRef<HeadingLooks>({ headings: [], bodySize: null });
  const renderedReferences = shallowRef<readonly RenderedReference[]>([]);
  const bodyStyle = shallowRef<TextStyle | null>(null);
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
    headingLooks.value = { headings: message.headings, bodySize: message.body?.size ?? null };
    if (message.body?.family !== bodyStyle.value?.family) bodyStyle.value = message.body;
    renderedReferences.value = message.references;
    const images = new Map<string, PageImage>();
    blockRenders.value = message.blocks.map(({ path, rects }) => {
      const crops: RenderCrop[] = [];
      for (const rect of rects) {
        const key = message.pageKeys[rect.page];
        const image = key === undefined ? undefined : pageImage(key, images);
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
  let timer: ReturnType<typeof setTimeout> | undefined;
  function scheduleRender(getDoc: () => BlockDoc | undefined, delay = 120) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const doc = getDoc();
      if (!doc) return;
      send({ type: "render", seq: ++seq, doc });
    }, delay);
  }

  function handleRendered(message: RenderedMessage): boolean {
    let next: PreviewPage[] | undefined;
    if (message.ok) {
      next = message.pageKeys.map((key, i) => ({ key, svg: message.pages[i] ?? pageCache.get(key) ?? "" }));
      pageCache = new Map(next.map((page) => [page.key, page.svg]));
    }
    if (message.seq !== seq) return false;
    // Keep the last good preview while the document has errors.
    if (next) pages.value = next;
    diagnostics.value = message.diagnostics;
    source.value = message.source;
    pending.value = message.pending;
    millis.value = message.millis;
    if (!message.ok) filesRead.value = null;
    else if (message.pending === 0) filesRead.value = new Set(message.filesRead);
    status.value =
      message.pending > 0
        ? `Fetching ${message.pending}…`
        : `Compiled in ${message.millis} ms`;
    return true;
  }

  function clear() {
    pages.value = [];
    diagnostics.value = [];
    source.value = "";
    blockRenders.value = [];
    headingLooks.value = { headings: [], bodySize: null };
    renderedReferences.value = [];
  }

  function close() {
    clearTimeout(timer);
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
    handleRendered,
    clear,
    markReady: resolveBackend,
    close,
    status,
    pages,
    diagnostics,
    source,
    pending,
    millis,
    filesRead,
    blockRenders,
    headingLooks,
    renderedReferences,
    bodyStyle,
    errors,
    backend,
  };
}
