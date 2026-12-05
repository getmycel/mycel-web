/**
 * The embed side of `embed.ts`: waits for the framing page's `load`, opens
 * the file as a page (in the in-memory workspace), reports each new version
 * with `changed` and asks the host to save.
 *
 * A `.typ` comes and goes as text. A `.mycel` comes as zip bytes: its files
 * and packages become the page's files, and each new version goes back as
 * a whole new `.mycel` (`exportBundle`), so files added in the editor are
 * saved with it.
 *
 * Only messages from `window.parent` count, and the origin of the first
 * `load` is pinned: later messages from another origin are ignored, and
 * replies go only to that origin. The host is self-hosted, so its origin
 * can't be known in advance.
 */
import { computed, shallowRef, watch, type ComputedRef } from "vue";
import type { PaneHandle } from "../components/pane/context";
import { type EmbedDocument, type EmbedNewKind, type FromEmbed, isToEmbed, type ToEmbed } from "../embed";
import { documentTitle } from "../utils/headingTitle";
import { exportBundle, unpackBundle } from "../utils/projectFiles";
import { pageThumbnail } from "../utils/thumbnail";
import { filesEdited, markFilesSaved } from "./usePageFiles";
import type { WorkspaceState } from "./useWorkspace";

export interface EmbedHostOptions {
  pane(): PaneHandle | undefined;
  workspace: WorkspaceState;
  /** Show the pane's page in the preview only (a read-only file). */
  readOnly(): void;
  notify(text: string): void;
}

export interface EmbedHost {
  /** Whether the host has unsaved changes (as it last said). */
  dirty: ComputedRef<boolean>;
  /** Whether the host opened the file read-only. */
  readOnly: ComputedRef<boolean>;
  /** Whether a file is open (the host sent `load`). */
  linked(id: string): boolean;
  /** Start listening and tell the host the embed is ready. */
  start(): void;
  /** Send the latest contents and ask the host to save them. */
  save(): Promise<void>;
  /** The host's documents for the sidebar; `null` when the host keeps none (no sidebar). */
  documents: ComputedRef<readonly EmbedDocument[] | null>;
  /** Ask the host to open one of its documents instead of this one. */
  open(id: string): void;
  /** Ask the host to create a new document and open it. */
  create(kind: EmbedNewKind): void;
  /** Ask the host to rename the file to `name` (it answers `renamed`). */
  rename(name: string): void;
  stop(): void;
}

type Load = Extract<ToEmbed, { type: "load" }>;

/** `bytes` as an `ArrayBuffer` of exactly its length. */
function bufferOf(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function useEmbedHost(options: EmbedHostOptions): EmbedHost {
  /** The host's origin, pinned by its first `load`. */
  let origin: string | undefined;
  /** The page holding the file. */
  let pageId: string | undefined;
  /** The `.mycel` file's bytes as the host sent them; undefined for a `.typ`. */
  let originalBytes: ArrayBuffer | undefined;
  /** The `.typ` file's text as the host sent it. */
  let original = "";
  /** The imported page serialized before any edit: the text that means "unchanged". */
  let baseline: string | undefined;
  /**
   * What was last sent with `changed`: the text, or for a `.mycel` `true`
   * (the original bytes) or a fingerprint of what the bundle was built from.
   */
  let sent: string | boolean = "";
  /** The title last sent with `title`. */
  let sentTitle: string | undefined;
  /** Reports run one after another, so none is dropped and the newest goes out last. */
  let reports: Promise<void> = Promise.resolve();
  const readOnly = shallowRef(false);
  const hostDirty = shallowRef(false);
  const documents = shallowRef<readonly EmbedDocument[] | null>(null);
  let stopWatch: (() => void) | undefined;

  function post(message: FromEmbed) {
    // Before the first `load`, only `ready` goes out, to any origin: it carries nothing.
    if (message.type !== "ready" && !origin) return;
    window.parent.postMessage(message, origin ?? "*");
  }

  async function serialize(): Promise<string | undefined> {
    const pane = options.pane();
    const doc = pane?.shown.mainDoc();
    if (!pane || !doc || pane.documents.pageId.value !== pageId) return undefined;
    return pane.engine.serialize(doc);
  }

  /** The open page as `.mycel` bytes, with `source` as its main document. */
  async function bundle(pane: PaneHandle, source: string): Promise<ArrayBuffer> {
    const [files, packages, thumbnail] = await Promise.all([
      pane.pageFiles.list(),
      pane.engine.requestPackages(),
      pageThumbnail(pane.engine.pages.value),
    ]);
    const title = options.workspace.get(pageId ?? "")?.title;
    return bufferOf(exportBundle(title, source, files, packages, thumbnail).bytes);
  }

  /**
   * Report `source`: the original contents when it matches the untouched
   * import (and, for a `.mycel`, no file was edited), else the new ones.
   * Queued behind earlier reports; resolves once this one is sent or skipped.
   *
   * A `.mycel` is skipped when it would be built from what the last one was
   * (same text, same files): each one is a new `ArrayBuffer`, which the host
   * would take for a new edit. `force` (a save) sends it anyway, because a
   * chapter's text can change without changing the file list.
   */
  function report(source: string, force = false): Promise<void> {
    const run = reports.then(() => send(source, force));
    reports = run.catch(() => {});
    return run;
  }

  async function send(source: string, force: boolean) {
    if (readOnly.value || baseline === undefined || !pageId) return;
    const unchanged = source === baseline;
    if (!originalBytes) {
      const text = unchanged ? original : source;
      if (text === sent) return;
      sent = text;
      post({ mycel: 1, type: "changed", source: text });
      return;
    }
    const pane = options.pane();
    if (!pane) return;
    const untouched = unchanged && !filesEdited(pageId);
    if (untouched) {
      if (sent === true) return;
      sent = true;
      post({ mycel: 1, type: "changed", bytes: originalBytes });
      return;
    }
    const fingerprint = JSON.stringify([source, pane.pageFiles.entries.value.map((f) => [f.path, f.key])]);
    if (!force && fingerprint === sent) return;
    sent = fingerprint;
    post({ mycel: 1, type: "changed", bytes: await bundle(pane, source) });
  }

  /** Tell the host the document's title when it differs from the last one sent. */
  function reportTitle() {
    const pane = options.pane();
    if (readOnly.value || !pageId || !pane || pane.documents.pageId.value !== pageId) return;
    const text = documentTitle(pane.shown.mainDoc());
    if (text === sentTitle) return;
    sentTitle = text;
    post({ mycel: 1, type: "title", text });
  }

  async function load(message: Load) {
    const pane = options.pane();
    if (!pane) return;
    // An empty `.mycel` (a new file) is an empty page.
    const contents =
      message.bytes?.byteLength
        ? unpackBundle(message.name, new Uint8Array(message.bytes))
        : { title: message.name.replace(/\.(typ|mycel)$/i, ""), source: message.source ?? "", files: [] };
    const id = await pane.documents.createPage(contents.title || "Untitled");
    if (!id) return;
    if (contents.files.length) await pane.pageFiles.addFiles(contents.files);
    await pane.documents.importInto(id, contents.source);
    // The files came with the file: not edits.
    markFilesSaved(id);
    pageId = id;
    originalBytes = message.bytes;
    original = contents.source;
    sent = message.bytes ? true : contents.source;
    readOnly.value = message.readOnly ?? false;
    baseline = await serialize();
    options.workspace.setFile(id, message.name);
    if (readOnly.value) options.readOnly();
    stopWatch?.();
    // A full compile's source is the page serialized (see `engine.source`);
    // a `.mycel` also changes when its files do.
    stopWatch = watch(
      () => [pane.engine.source.value, pane.pageFiles.entries.value, filesEdited(id)] as const,
      ([next]) => {
        if (next && pane.documents.pageId.value === id) {
          void report(next).catch(reportFailed);
          reportTitle();
        }
      },
    );
    reportTitle();
  }

  function reportFailed(error: unknown) {
    options.notify(`Couldn't send the changes: ${error instanceof Error ? error.message : String(error)}`);
  }

  function onMessage(event: MessageEvent) {
    if (event.source !== window.parent || window.parent === window) return;
    if (origin && event.origin !== origin) return;
    const message: unknown = event.data;
    if (!isToEmbed(message)) return;
    if (message.type === "status") {
      hostDirty.value = message.dirty;
      return;
    }
    if (message.type === "documents") {
      // Only from the host that sent the file.
      if (origin) documents.value = message.items;
      return;
    }
    if (message.type === "renamed") {
      if (origin && pageId) {
        options.workspace.setFile(pageId, message.name);
        options.workspace.rename(pageId, message.name.replace(/\.(typ|mycel)$/i, ""));
      }
      return;
    }
    // One file per embed: a second `load` is ignored.
    if (origin) return;
    origin = event.origin;
    load(message).catch((error: unknown) =>
      options.notify(`Couldn't open ${message.name}: ${error instanceof Error ? error.message : String(error)}`),
    );
  }

  async function save() {
    if (readOnly.value || !pageId) return;
    try {
      const source = await serialize();
      if (source !== undefined) await report(source, true);
      // The title the saved contents have, before the host acts on the save.
      reportTitle();
      post({ mycel: 1, type: "save" });
    } catch (error) {
      options.notify(`Couldn't save: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return {
    dirty: computed(() => hostDirty.value),
    readOnly: computed(() => readOnly.value),
    linked: (id) => id === pageId,
    start() {
      if (window.parent === window) {
        options.notify("This is Mycel's embedded editor: open a .typ or .mycel file from an app that uses it, such as OpenCloud");
        return;
      }
      window.addEventListener("message", onMessage);
      post({ mycel: 1, type: "ready" });
    },
    save,
    documents: computed(() => documents.value),
    open: (id) => post({ mycel: 1, type: "open", id }),
    create: (kind) => post({ mycel: 1, type: "create", kind }),
    rename(name) {
      if (pageId && !readOnly.value) post({ mycel: 1, type: "rename", name });
    },
    stop() {
      window.removeEventListener("message", onMessage);
      stopWatch?.();
    },
  };
}
