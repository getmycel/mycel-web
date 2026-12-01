/**
 * The open document: page CRUD, editor/page lifetime and the first-run/import
 * flow. The root stays a coordinator; this owns the invariants that must hold
 * when switching, deleting or replacing a page's content.
 */
import type { BlockDoc } from "@mycel/engine";
import type { OpenPage } from "@mycel/store";
import { nextTick } from "vue";
import ieeeSample from "../sample-ieee.typ?raw";
import sample from "../sample.typ?raw";
import type { ProjectFile } from "../protocol";
import { type ImportEntry, expandZips, planImport } from "../utils/projectFiles";
import type { EngineClient } from "./useEngineClient";
import type { EditorSession } from "./useEditorSession";
import type { Library } from "./useLibrary";
import type { PageFiles } from "./usePageFiles";
import type { TemplateState } from "./useTemplateState";
import type { WorkspaceState } from "./useWorkspace";

export interface DocumentSessionOptions {
  engine: EngineClient;
  workspace: WorkspaceState;
  editor: EditorSession;
  templates: TemplateState;
  pageFiles: PageFiles;
  /** My templates and fonts: loaded into the engine before the first page opens. */
  library: Library;
  /** Queue a compile; the root owns the debounce wiring. */
  render(delay?: number): void;
  /** Show `text` in the status line and announce it (the root's live region). */
  notify(text: string): void;
}

export interface DocumentSession {
  /** Open the workspace and start observing its page list. */
  init(): Promise<void>;
  /**
   * Open the first remembered page, or on first run create the sample pages:
   * a welcome page with Mycel's default template, and an IEEE paper.
   */
  start(): Promise<void>;
  switchTo(id: string): Promise<void>;
  createPage(title?: string, parentId?: string | null): Promise<string | undefined>;
  addNode(parentId: string | null, kind: "page" | "folder"): Promise<void>;
  moveNode(id: string, parentId: string | null, beforeId?: string): void;
  renameNode(id: string, title: string): void;
  /** Delete without asking; the dialog owner confirms first. */
  deleteNode(id: string): Promise<void>;
  /** Start a page from a template; the page is made once the starter loads. */
  newFromTemplate(spec: string): void;
  /** The engine failed: a pending template makes no page (e.g. offline). */
  cancelTemplate(): void;
  /** Apply an "imported" document; `files` (a template starter's) are kept with the page. */
  applyImport(doc: BlockDoc, files?: readonly ProjectFile[]): Promise<void>;
  /**
   * Import files as a new page: a `.typ` file, several files, a folder or a
   * `.zip`. The main `.typ` becomes the document; the other files stay with it.
   */
  importEntries(entries: readonly ImportEntry[]): Promise<void>;
  /** Import Typst `source` into page `id` and wait until it is applied. */
  importInto(id: string, source: string): Promise<void>;
  dispose(): void;
}

export function useDocumentSession(options: DocumentSessionOptions): DocumentSession {
  const { engine, workspace, editor, templates, pageFiles, library, render, notify } = options;
  let openPage: OpenPage | undefined;
  let importTarget: string | undefined;
  /** The page title of a template starter that is loading. */
  let pendingTemplate: string | undefined;
  /** Resolves when the pending import has been applied (first run imports one page at a time). */
  let importDone: (() => void) | undefined;
  let initPromise: Promise<void> | undefined;

  function init(): Promise<void> {
    // The library goes to the engine before any page renders with it.
    initPromise ??= workspace.init().then(async () => {
      const ws = workspace.workspace.value;
      if (ws) await library.attach(ws).catch((error) => notify(`Couldn't load My templates: ${String(error)}`));
    });
    return initPromise;
  }

  /** Close the open page and open `id` in a fresh editor. */
  async function switchTo(id: string) {
    const ws = workspace.workspace.value;
    // Folders have no document; the sidebar expands them instead.
    if (!ws || id === workspace.currentId.value || workspace.get(id)?.kind !== "page") return;
    editor.destroy();
    pageFiles.detach();
    // Saving continues in the background until the old page has let go.
    void openPage?.close();
    openPage = undefined;
    editor.clearSlash();
    engine.pages.value = [];
    engine.diagnostics.value = [];
    engine.source.value = "";
    // The last page's renders, heading looks and printed references would land on the new page's blocks by path.
    engine.blockRenders.value = [];
    engine.headingLooks.value = { headings: [], bodySize: null };
    engine.renderedReferences.value = [];
    templates.reset();
    workspace.select(id);
    const page = await ws.openPage(id);
    if (workspace.currentId.value !== id) return void page.close();
    openPage = page;
    // The engine gets the page's files before its first render.
    await pageFiles.attach(page);
    if (openPage !== page) return;
    editor.create(page);
    // Document attributes arrive from Yjs right after the editor is built.
    await nextTick();
    templates.sync(editor.editor.value);
    render(0);
  }

  async function createPage(title?: string, parentId: string | null = null) {
    const id = workspace.create(title, parentId);
    if (!id) return undefined;
    await switchTo(id);
    return id;
  }

  /** "+" and "New …" in the sidebar: a page opens, a folder appears in the tree. */
  async function addNode(parentId: string | null, kind: "page" | "folder") {
    if (kind === "folder") {
      workspace.createFolder("New folder", parentId);
      return;
    }
    await createPage(undefined, parentId);
    editor.startWithTitle();
  }

  /** Drag-and-drop and the Move commands; the status region says where it went. */
  function moveNode(id: string, parentId: string | null, beforeId?: string) {
    const node = workspace.get(id);
    if (!node) return;
    if (!workspace.move(id, parentId, beforeId)) {
      notify(`Can't move ${node.title} into itself`);
      return;
    }
    const parent = parentId ? workspace.get(parentId)?.title : undefined;
    const siblings = workspace.children(parentId);
    const position = siblings.findIndex((p) => p.id === id) + 1;
    notify(`Moved ${node.title} to ${parent ? `“${parent}”` : "the top level"}, position ${position} of ${siblings.length}`);
  }

  /** An empty title makes the page title follow the editor content again. */
  function renameNode(id: string, title: string) {
    if (title) return workspace.rename(id, title);
    const fromContent = id === workspace.currentId.value ? editor.autoTitle() : undefined;
    workspace.followContent(id, fromContent);
  }

  async function deleteNode(id: string) {
    const ws = workspace.workspace.value;
    const target = workspace.get(id);
    if (!ws || !target) return;
    const closesCurrent = !!workspace.currentId.value && ws.isWithin(workspace.currentId.value, id);
    if (closesCurrent) {
      editor.destroy();
      pageFiles.detach();
      // The page's storage must let go before it can be deleted.
      await openPage?.close();
      openPage = undefined;
      workspace.currentId.value = undefined;
    }
    await workspace.remove(id);
    // The deleted pages' files go too, unless another page has the same ones.
    void pageFiles.collect().catch(() => undefined);
    if (!closesCurrent) return;
    const next = workspace.recent(1)[0]?.id;
    if (next) await switchTo(next);
    else await createPage();
  }

  function newFromTemplate(spec: string) {
    pendingTemplate = /^@[^/]+\/([^:]+):/.exec(spec)?.[1] ?? "Untitled";
    engine.status.value = `Loading ${spec}…`;
    engine.send({ type: "newFromTemplate", spec });
  }

  function cancelTemplate() {
    pendingTemplate = undefined;
  }

  async function applyImport(doc: BlockDoc, files?: readonly ProjectFile[]) {
    // A template's page is made only now, so a failed load leaves no empty page.
    if (pendingTemplate !== undefined) {
      const title = pendingTemplate;
      pendingTemplate = undefined;
      importTarget = await createPage(title);
    }
    const target = importTarget;
    importTarget = undefined;
    if (target && target !== workspace.currentId.value) await switchTo(target);
    if (files?.length) await pageFiles.addFiles(files);
    const template = (doc.attrs as { template?: unknown } | undefined)?.template ?? null;
    editor.applyImport(doc, template);
    templates.sync(editor.editor.value);
    render(0);
    importDone?.();
    importDone = undefined;
  }

  /** Import Typst `source` into page `id` and wait until it is applied. */
  function importInto(id: string, source: string): Promise<void> {
    importTarget = id;
    const done = new Promise<void>((resolve) => (importDone = resolve));
    engine.send({ type: "import", source });
    return done;
  }

  async function importEntries(picked: readonly ImportEntry[]) {
    if (!picked.length) return;
    let plan;
    try {
      plan = planImport(await expandZips(picked));
    } catch (error) {
      notify(`Couldn't read that zip: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (!plan) {
      notify("Nothing to import: no .typ file there");
      return;
    }
    const source = new TextDecoder().decode(await plan.main.read());
    const files = await Promise.all(plan.files.map(async ({ path, entry }) => ({ path, data: await entry.read() })));
    // Always a new page: an import never replaces what is open.
    const id = await createPage(plan.title);
    if (!id || workspace.currentId.value !== id) return;
    // Files first, so the first compile of the imported document finds them.
    await pageFiles.addFiles(files);
    await importInto(id, source);
    const kept = files.length ? ` with ${files.length} file${files.length === 1 ? "" : "s"}` : "";
    const left = plan.skipped ? ` (${plan.skipped} left out)` : "";
    notify(`Imported ${plan.title}${kept}${left}`);
  }

  async function start() {
    await init();
    const remembered = workspace.lastPage();
    const first = workspace.recent(1)[0]?.id;
    if (remembered && workspace.get(remembered)) await switchTo(remembered);
    else if (first) await switchTo(first);
    else {
      // Titles follow the content; these only show until the imports land.
      const welcome = workspace.create("Welcome");
      const ieee = workspace.create("IEEE paper");
      if (!welcome || !ieee) return;
      await engine.backend;
      await importInto(ieee, ieeeSample);
      // The welcome page is imported last, so it is the one left open.
      await importInto(welcome, sample);
    }
  }

  function dispose() {
    editor.destroy();
    pageFiles.detach();
    void openPage?.close();
  }

  return {
    init,
    start,
    switchTo,
    createPage,
    addNode,
    moveNode,
    renameNode,
    deleteNode,
    newFromTemplate,
    cancelTemplate,
    applyImport,
    importEntries,
    importInto,
    dispose,
  };
}
