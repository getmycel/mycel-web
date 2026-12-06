/**
 * The document open in one editor pane: its editor/page lifetime, imports
 * and template starters. Each pane has its own session (and engine); the
 * workspace-wide actions (move, rename, delete) are `useWorkspaceActions`.
 * This owns the invariants that must hold when switching pages or replacing
 * a page's content.
 */
import type { BlockDoc } from "@mycel/engine";
import type { OpenPage } from "@mycel/store";
import { nextTick, shallowRef, type Ref, type ShallowRef } from "vue";
import ieeeSample from "../sample-ieee.typ?raw";
import sample from "../sample.typ?raw";
import type { ProjectFile } from "../protocol";
import { convertImports } from "../utils/convertImports";
import { type ImportEntry, expandZips, planImport } from "../utils/projectFiles";
import type { EngineClient, PageLooks } from "./useEngineClient";
import type { EditorSession } from "./useEditorSession";
import type { OpenPages } from "./useOpenPages";
import type { PageFiles } from "./usePageFiles";
import type { TemplateState } from "./useTemplateState";
import type { WorkspaceState } from "./useWorkspace";

export interface DocumentSessionOptions {
  engine: EngineClient;
  workspace: WorkspaceState;
  /** Page documents shared with the other pane. */
  openPages: OpenPages;
  editor: EditorSession;
  templates: TemplateState;
  pageFiles: PageFiles;
  /** Resolves once the engine has the library (My templates and fonts). */
  libraryReady: Promise<void>;
  /** Queue a compile; the pane owns the debounce wiring. */
  render(delay?: number): void;
  /** Show `text` in the status line and announce it (the root's live region). */
  notify(text: string): void;
}

export interface DocumentSession {
  /** The page open in this pane. */
  pageId: Readonly<Ref<string | undefined>>;
  /** The open page's document, once its editor is built (`undefined` while none is). */
  page: Readonly<ShallowRef<OpenPage | undefined>>;
  /** Close the open page (if any) and open `id` in a fresh editor. */
  open(id: string): Promise<void>;
  /** Close the open page; resolves once this pane has let go of its document. */
  close(): Promise<void>;
  /** Create a page and open it here. */
  createPage(title?: string, parentId?: string | null): Promise<string | undefined>;
  /** Start a page from a template; the page is made once the starter loads. */
  newFromTemplate(spec: string, entrypoint?: string, title?: string): void;
  /** The engine failed: a pending template makes no page (e.g. offline). */
  cancelTemplate(): void;
  /** Apply an "imported" document; `files` (a template starter's) are kept with the page. */
  applyImport(doc: BlockDoc, files?: readonly ProjectFile[]): Promise<void>;
  /**
   * Import files as a new page: a `.typ` file, several files, a folder or a
   * `.zip`. The main `.typ` becomes the document; the other files stay with it.
   */
  importEntries(entries: readonly ImportEntry[]): Promise<void>;
  /** Import Typst `source` into page `id` (opening it here) and wait until it is applied. */
  importInto(id: string, source: string): Promise<void>;
  /**
   * First run: create the sample pages, a welcome page with Mycel's default
   * template and an IEEE paper, and leave the welcome page open.
   */
  createSamples(): Promise<void>;
  dispose(): void;
}

export function useDocumentSession(options: DocumentSessionOptions): DocumentSession {
  const { engine, workspace, editor, templates, pageFiles, render, notify } = options;
  const pageId = shallowRef<string>();
  const current = shallowRef<OpenPage>();
  let openPage: OpenPage | undefined;
  let importTarget: string | undefined;
  /** The page title of a template starter that is loading. */
  let pendingTemplate: string | undefined;
  /** Resolves when the pending import has been applied (first run imports one page at a time). */
  let importDone: (() => void) | undefined;

  /**
   * Pages' looks from their last compile, so a page opened again shows its
   * template's look at once (most recently left last).
   */
  const looks = new Map<string, PageLooks>();
  const LOOKS_KEPT = 8;

  function keepLooks(id: string | undefined) {
    const taken = engine.takeLooks();
    if (!id || !taken) return void (taken && engine.disposeLooks(taken));
    const old = looks.get(id);
    if (old) engine.disposeLooks(old);
    looks.delete(id);
    looks.set(id, taken);
    while (looks.size > LOOKS_KEPT) {
      const [oldest, entry] = looks.entries().next().value as [string, PageLooks];
      engine.disposeLooks(entry);
      looks.delete(oldest);
    }
  }

  /** Tear down the editor and forget the last page's compile results. */
  function teardown() {
    editor.destroy();
    editor.clearSlash();
    engine.clear();
    templates.reset();
  }

  /** Tear down and detach the open page; returns the document to close. */
  function release(): OpenPage | undefined {
    current.value = undefined;
    teardown();
    pageFiles.detach();
    const page = openPage;
    openPage = undefined;
    return page;
  }

  /** The page shown (read-only) while the next one loads, and its id. */
  let leaving: { page: OpenPage; id: string | undefined } | undefined;

  async function open(id: string) {
    const ws = workspace.workspace.value;
    // Folders have no document; the sidebar expands them instead.
    if (!ws || id === pageId.value || workspace.get(id)?.kind !== "page") return;
    // The current page stays on screen, read-only, until the next one is
    // ready, and both swap in one step: no empty or unstyled frames.
    if (openPage) {
      leaving = { page: openPage, id: pageId.value };
      openPage = undefined;
      editor.editor.value?.setEditable(false);
    }
    pageId.value = id;
    const [page] = await Promise.all([options.openPages.open(ws, id), options.libraryReady]);
    if (pageId.value !== id) return void page.close();
    openPage = page;
    // The engine gets the page's files before its first render.
    await pageFiles.attach(page);
    if (openPage !== page) return;
    const previous = leaving;
    leaving = undefined;
    keepLooks(previous?.id);
    teardown();
    // Saving continues in the background until the old page has let go.
    void previous?.page.close();
    editor.create(page);
    current.value = page;
    const saved = looks.get(id);
    if (saved) {
      looks.delete(id);
      engine.restoreLooks(saved);
    }
    // Document attributes arrive from Yjs right after the editor is built.
    await nextTick();
    templates.sync(editor.editor.value);
    render(0);
  }

  async function close() {
    pageId.value = undefined;
    const previous = leaving;
    leaving = undefined;
    await Promise.all([release()?.close(), previous?.page.close()]);
  }

  async function createPage(title?: string, parentId: string | null = null) {
    const id = workspace.create(title, parentId);
    if (!id) return undefined;
    await open(id);
    return id;
  }

  /** Start a page from template `spec`; `entrypoint` and `title` pick one of its starters. */
  function newFromTemplate(spec: string, entrypoint?: string, title?: string) {
    pendingTemplate = title ?? /^@[^/]+\/([^:]+):/.exec(spec)?.[1] ?? "Untitled";
    engine.status.value = `Loading ${spec}…`;
    engine.send({ type: "newFromTemplate", spec, entrypoint });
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
    if (target && target !== pageId.value) await open(target);
    if (files?.length) await pageFiles.addFiles(files);
    const template = (doc.attrs as { template?: unknown } | undefined)?.template ?? null;
    editor.applyImport(doc, template);
    templates.sync(editor.editor.value);
    render(0);
    importDone?.();
    importDone = undefined;
  }

  function importInto(id: string, source: string): Promise<void> {
    importTarget = id;
    const done = new Promise<void>((resolve) => (importDone = resolve));
    engine.send({ type: "import", source });
    return done;
  }

  async function importEntries(picked: readonly ImportEntry[]) {
    if (!picked.length) return;
    let expanded;
    try {
      expanded = await expandZips(picked);
    } catch (error) {
      notify(`Couldn't read that zip: ${errorText(error)}`);
      return;
    }
    let converted;
    try {
      converted = await convertImports(expanded);
    } catch (error) {
      notify(`Couldn't convert that document: ${errorText(error)}`);
      return;
    }
    const plan = planImport(converted.entries, converted.main);
    if (!plan) {
      notify("Nothing to import: no .typ, .docx or Markdown file there");
      return;
    }
    const source = new TextDecoder().decode(await plan.main.read());
    const files = await Promise.all(plan.files.map(async ({ path, entry }) => ({ path, data: await entry.read() })));
    // Always a new page: an import never replaces what is open.
    const id = await createPage(plan.title);
    if (!id || pageId.value !== id) return;
    // Files first, so the first compile of the imported document finds them.
    await pageFiles.addFiles(files);
    await importInto(id, source);
    const kept = files.length ? ` with ${files.length} file${files.length === 1 ? "" : "s"}` : "";
    const left = plan.skipped ? ` (${plan.skipped} left out)` : "";
    const notes = converted.notes.length ? `. ${converted.notes.join(", ")}` : "";
    notify(`Imported ${plan.title}${kept}${left}${notes}`);
  }

  async function createSamples() {
    // Titles follow the content; these only show until the imports land.
    const welcome = workspace.create("Welcome");
    const ieee = workspace.create("IEEE paper");
    if (!welcome || !ieee) return;
    await engine.backend;
    await importInto(ieee, ieeeSample);
    // The welcome page is imported last, so it is the one left open.
    await importInto(welcome, sample);
  }

  function dispose() {
    pageId.value = undefined;
    void leaving?.page.close();
    leaving = undefined;
    void release()?.close();
    for (const entry of looks.values()) engine.disposeLooks(entry);
    looks.clear();
  }

  return {
    pageId,
    page: current,
    open,
    close,
    createPage,
    newFromTemplate,
    cancelTemplate,
    applyImport,
    importEntries,
    importInto,
    createSamples,
    dispose,
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
