/**
 * The UI connection to the compile engine. Owns the render debounce, the
 * sequence numbers that discard stale compiles, and the last compile's state.
 */
import type { BlockDoc, Diagnostic } from "@mycel/engine";
import { computed, shallowRef, type ComputedRef, type Ref } from "vue";
import { connectEngine, type EngineConnection } from "../connect";
import type { FromWorker, ToWorker } from "../protocol";

export type EngineBackend = "native" | "wasm";

export type RenderedMessage = Extract<FromWorker, { type: "rendered" }>;

/** A preview page: its SVG and a key that changes with its content. */
export interface PreviewPage {
  key: string;
  svg: string;
}

export interface EngineClient {
  send(message: ToWorker): void;
  /** Register the root's message handler; later registrations replace earlier ones. */
  subscribe(handler: (message: FromWorker) => void | Promise<void>): void;
  /** Compile the document shortly after the caller stops changing it. */
  scheduleRender(getDoc: () => BlockDoc | undefined, delay?: number): void;
  /** Import Typst source into blocks without making a page (pasted Typst). */
  parse(source: string): Promise<BlockDoc | null>;
  /** Serialize a block document as portable Typst (to save a linked file). */
  serialize(doc: BlockDoc): Promise<string>;
  /** Apply a render result unless a newer compile has superseded it. */
  handleRendered(message: RenderedMessage): boolean;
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
  let parseId = 0;
  let serializeId = 0;
  const connection: EngineConnection = connectEngine((message) => {
    if (message.type === "parsed") {
      parses.get(message.id)?.(message.doc);
      parses.delete(message.id);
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

  function close() {
    clearTimeout(timer);
    for (const resolve of parses.values()) resolve(null);
    parses.clear();
    const closed = new Error("the engine closed before answering");
    for (const { reject } of serializations.values()) reject(closed);
    serializations.clear();
    connection.close();
  }

  return {
    send,
    subscribe,
    parse,
    serialize,
    scheduleRender,
    handleRendered,
    markReady: resolveBackend,
    close,
    status,
    pages,
    diagnostics,
    source,
    pending,
    millis,
    filesRead,
    errors,
    backend,
  };
}
