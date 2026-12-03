/**
 * Which of the open page's files a pane shows: the main document or an
 * included chapter in the block editor, another text file (a `.bib`, a
 * `.typ` the document doesn't include, data) in the source editor, or an
 * asset as a preview. The engine always compiles the whole page; this says
 * which file the editor edits and what a render sends (see `RenderInput`).
 */
import { fragmentToJson, fillFragment } from "@mycel/editor";
import type { BlockDoc } from "@mycel/engine";
import { type OpenPage, type Source, isBlockSource } from "@mycel/store";
import { computed, shallowRef, watch, type ComputedRef, type ShallowRef } from "vue";
import * as Y from "yjs";
import type { RenderInput } from "../protocol";
import type { DocumentSession } from "./useDocumentSession";
import type { EditorSession } from "./useEditorSession";
import type { EngineClient } from "./useEngineClient";
import { CONVERTING, type PageFiles } from "./usePageFiles";

/** How the pane shows a file. */
export type ShownKind = "main" | "blocks" | "text" | "asset";

export interface ShownFile {
  /** The shown file's project path; `null` for the main document. */
  path: ShallowRef<string | null>;
  kind: ShallowRef<ShownKind>;
  /** The shown text file (kind `text`), for the source editor. */
  text: ShallowRef<Y.Text | undefined>;
  /** Whether the editor holds the page's main document (its template, front matter, title). */
  isMain: ComputedRef<boolean>;
  /**
   * Show the main document (`null`) or project file `path`. An included
   * `.typ` chapter opens as blocks, converting it from text the first time;
   * other text files open as text; anything else as an asset.
   */
  show(path: string | null): Promise<void>;
  /** What the next render compiles; `undefined` without a page. */
  renderInput(): RenderInput | undefined;
  /** The page's main document as blocks, whatever the editor shows (exports, saving). */
  mainDoc(): BlockDoc | undefined;
  /**
   * "Whole document" mode: the main document with its included chapters
   * stacked below it in reading order, each editable in place.
   */
  whole: ShallowRef<boolean>;
  /** The chapters to stack in whole-document mode: those kept as blocks, in include order. */
  chapters: ComputedRef<readonly { path: string; fragment: Y.XmlFragment }[]>;
  /** Turn whole-document mode on (showing the main document, chapters as blocks) or off. */
  setWhole(on: boolean): Promise<void>;
}

export interface ShownFileOptions {
  documents: DocumentSession;
  editor: EditorSession;
  engine: EngineClient;
  pageFiles: PageFiles;
  /** Compile again (`0`: now). */
  render(delay?: number): void;
  /** Say why a file couldn't be opened. */
  notify(text: string): void;
}

const isTypst = (path: string) => path.toLowerCase().endsWith(".typ");

export function useShownFile(options: ShownFileOptions): ShownFile {
  const { documents, editor, engine, pageFiles } = options;
  const path = shallowRef<string | null>(null);
  const kind = shallowRef<ShownKind>("main");
  const text = shallowRef<Y.Text>();
  const isMain = computed(() => kind.value === "main");
  /** Each `show` call's number; a slower, older one gives up. */
  let shows = 0;

  const whole = shallowRef(false);
  /** Bumped when the page's sources change, so `chapters` follows them. */
  const sourcesVersion = shallowRef(0);

  // A newly opened page starts on its main document (the session built that editor).
  watch(documents.page, (page, _, onCleanup) => {
    shows++;
    path.value = null;
    kind.value = "main";
    text.value = undefined;
    whole.value = false;
    if (!page) return;
    // The shown file replaced (loaded from disk again) or removed: show what is there now.
    const onSources = (event: Y.YMapEvent<Source>) => {
      sourcesVersion.value++;
      const at = path.value;
      if (at === null || event.transaction.origin === CONVERTING || !event.keysChanged.has(at)) return;
      if (!page.sources.has(at) && !page.files.has(at)) void show(null);
      else {
        path.value = null;
        void show(at);
      }
    };
    page.sources.observe(onSources);
    onCleanup(() => page.sources.unobserve(onSources));
  });

  /** Convert a chapter kept as text into blocks, in place; `undefined` if Typst couldn't be imported. */
  async function toBlocks(page: OpenPage, at: string, source: Y.Text): Promise<Y.XmlFragment | undefined> {
    const doc = await engine.parse(source.toString());
    if (!doc || page.sources.get(at) !== source) return undefined;
    const fragment = new Y.XmlFragment();
    // Not an edit: the chapter's text stays what it was (it isn't unsaved).
    page.doc.transact(() => {
      page.sources.set(at, fragment);
      fillFragment(fragment, doc);
    }, CONVERTING);
    return fragment;
  }

  const chapters = computed(() => {
    void sourcesVersion.value;
    const page = documents.page.value;
    if (!page || !whole.value) return [];
    return engine.includes.value.flatMap((at) => {
      const source = page.sources.get(at);
      return source && isBlockSource(source) ? [{ path: at, fragment: source }] : [];
    });
  });

  async function setWhole(on: boolean) {
    const page = documents.page.value;
    if (!page) return;
    if (!on) {
      whole.value = false;
      return;
    }
    await show(null);
    const n = shows;
    const unreadable: string[] = [];
    for (const at of engine.includes.value) {
      const source = page.sources.get(at);
      if (source && !isBlockSource(source) && !(await toBlocks(page, at, source))) unreadable.push(at);
      if (n !== shows || documents.page.value !== page) return;
    }
    if (unreadable.length) options.notify(`Shown as Typst source only, on their own: ${unreadable.join(", ")}`);
    whole.value = true;
  }

  async function show(next: string | null) {
    const page = documents.page.value;
    // Showing one file leaves the whole-document view.
    if (next !== null) whole.value = false;
    if (!page || next === path.value) return;
    const n = ++shows;
    if (next === null) {
      pageFiles.setShown(null);
      engine.forgetBlocks();
      editor.destroy();
      editor.create(page);
      path.value = null;
      kind.value = "main";
      text.value = undefined;
      options.render(0);
      return;
    }
    let source = page.sources.get(next);
    const included = engine.includes.value.includes(next);
    if (source && isTypst(next) && included && !isBlockSource(source)) {
      source = (await toBlocks(page, next, source)) ?? source;
      if (n !== shows || documents.page.value !== page) return;
      if (!isBlockSource(source)) options.notify(`${next} couldn't be read as blocks, so it opens as Typst source`);
    }
    engine.forgetBlocks();
    editor.destroy();
    if (source && isBlockSource(source)) {
      pageFiles.setShown(next);
      editor.create({ fragment: source, attrs: null });
      kind.value = "blocks";
      text.value = undefined;
    } else {
      pageFiles.setShown(null);
      kind.value = source ? "text" : "asset";
      text.value = source && !isBlockSource(source) ? source : undefined;
    }
    path.value = next;
    options.render(0);
  }

  function mainDoc(): BlockDoc | undefined {
    const page = documents.page.value;
    if (!page) return undefined;
    if (kind.value === "main") return editor.editor.value?.getJSON() as BlockDoc | undefined;
    return fragmentToJson(page.fragment, page.attrs) as BlockDoc;
  }

  function renderInput(): RenderInput | undefined {
    const main = mainDoc();
    if (!main) return undefined;
    const shown = path.value;
    if (kind.value !== "blocks" || shown === null) return { doc: main };
    const doc = editor.editor.value?.getJSON() as BlockDoc | undefined;
    return doc ? { doc, shown: { path: shown, main } } : { doc: main };
  }

  return { path, kind, text, isMain, show, renderInput, mainDoc, whole, chapters, setWhole };
}
