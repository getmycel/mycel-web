/**
 * The Tiptap editor for a pane's open page, plus the slash-menu popup
 * state and the title/template bookkeeping tied to editor updates.
 */
import {
  BlockDiagnostics,
  EmptyLineHint,
  DocAttrsSync,
  LinkShortcut,
  TypstPaste,
  TypstCode,
  SourceFieldHost,
  type LinkablePage,
  PageLinks,
  ReferenceMenu,
  References,
  BlockRenders,
  HeadingLookExtension,
  type ImageAttrs,
  ImageFiles,
  RevealHighlight,
  SlashMenu,
  type SlashItem,
  imageSlashItem,
  insertImages,
  type SlashMenuState,
  type TemplateAttr,
  mycelExtensions,
  unwrapContent,
} from "@mycel/editor";
import type { BlockDoc } from "@mycel/engine";
import type * as Y from "yjs";

/**
 * What an editor edits: a page's main document (`OpenPage` fits: its
 * fragment and attribute map) or a chapter's blocks (`attrs: null`; a
 * chapter has no template and doesn't title the page).
 */
export interface EditorTarget {
  fragment: Y.XmlFragment;
  attrs: Y.Map<unknown> | null;
}
import { Extension } from "@tiptap/core";
import Collaboration from "@tiptap/extension-collaboration";
import { Editor } from "@tiptap/vue-3";
import { ref, shallowRef, type ComputedRef, type Ref, type ShallowRef } from "vue";
import { pickFiles } from "../utils/pickFiles";
import { codeMirrorFields } from "../source/field";

export interface EditorSessionOptions {
  /** DOM id of the pane's block-menu popup (`SlashMenu`'s listbox). */
  listboxId: string;
  currentId: Ref<string | undefined>;
  templateItems: ComputedRef<SlashItem[]>;
  /** The synced template header, used for a page's automatic title. */
  getTemplate(): TemplateAttr | null;
  onTemplateSync(): void;
  /** Queue a compile; the root supplies the render debounce. */
  render(delay?: number): void;
  touch(id: string, title?: string): void;
  /** A URL for an image stored with the page (`assets/x.png`). */
  resolveImage(src: string): Promise<string | undefined>;
  /** Store image files with the page; returns the images to insert. */
  addImages(files: readonly File[]): Promise<ImageAttrs[]>;
  /**
   * The block menu's Image item: choose images to insert (the page's own or
   * new uploads). Without it, the item asks for files to upload.
   */
  pickImages?(): Promise<ImageAttrs[]>;
  /** The `@` menu's "Add a source…", after `@query` was taken out (no such item without it). */
  addSource?(query: string): void;
  /** Import pasted Typst source into blocks. */
  parseTypst(source: string): Promise<BlockDoc | null>;
  /** Typst source as highlighted HTML for the source fields (`null` if it couldn't). */
  highlightTypst(source: string, math: boolean): Promise<string | null>;
  /** Mod-K: open the link editor. */
  onLinkRequest(): void;
  /** Ctrl/⌘-click on a reference or a click on a backlink: show the block at `path`. */
  onReferenceJump(path: number[]): void;
  /** The pages the `[[` menu offers (not the open one). */
  linkablePages(): LinkablePage[];
  /** Ctrl/⌘-click on a page link. */
  openPage(id: string): void;
  /** The `[[` menu's "New page": create it (without opening it); returns its id. */
  createLinkedPage(title: string): string | undefined;
  /** Alt+F10: move focus to the formatting bubble; false when it isn't shown. */
  focusToolbar(): boolean;
}

/** Where the block menu goes, in window pixels: below `top` or above `bottom`. */
export type MenuPosition = { left: number; top: number; bottom?: undefined } | { left: number; bottom: number; top?: undefined };

/** Room the menu needs above the caret to open upward: its max height (18rem) and a margin. */
const MENU_ROOM = 300;

export interface EditorSession {
  editor: ShallowRef<Editor | undefined>;
  slash: Ref<SlashMenuState | undefined>;
  /** Where the menu goes: below `top`, or above `bottom` (from the window's bottom edge). */
  slashPos: Ref<MenuPosition>;
  /** Build an editor on the page's Yjs fragments. */
  create(target: EditorTarget): Editor;
  destroy(): void;
  clearSlash(): void;
  startWithTitle(): void;
  /** Replace content and its template attribute after an import. */
  applyImport(doc: BlockDoc, template: unknown): void;
  autoTitle(): string | undefined;
}

/** Create an editor session whose callbacks are owned by the root component. */
export function useEditorSession(options: EditorSessionOptions): EditorSession {
  const editor = shallowRef<Editor>();
  const slash = ref<SlashMenuState>();
  const slashPos = ref<MenuPosition>({ left: 0, top: 0 });
  let touchTimer: ReturnType<typeof setTimeout> | undefined;
  /** Whether the editor shows the main document, whose content gives the page its title. */
  let titled = true;

  /**
   * The title comes from the template's `title`, else the first heading, else
   * the first text (there is no separate title field).
   */
  function autoTitle(): string | undefined {
    const ed = editor.value;
    if (!ed) return undefined;
    const tpl = options.getTemplate();
    const titleArg = tpl?.args.find((a) => a.name === "title")?.value;
    const fromTemplate = titleArg
      ? unwrapContent(titleArg)?.replace(/[*_`\\]/g, "")
      : undefined;
    let heading: string | undefined;
    let text: string | undefined;
    ed.state.doc.descendants((node) => {
      if (heading) return false;
      const content = node.textContent.trim();
      if (node.type.name === "heading" && content) heading = content;
      else if (node.isTextblock && content) text ??= content;
      return !node.isTextblock;
    });
    return (fromTemplate || heading || text)?.slice(0, 80);
  }

  function touchSoon() {
    clearTimeout(touchTimer);
    const id = options.currentId.value;
    touchTimer = setTimeout(() => {
      if (id && editor.value && id === options.currentId.value)
        options.touch(id, titled ? autoTitle() : undefined);
    }, 500);
  }

  /** Pasted, dropped or picked image files: store them, then insert their images. */
  async function insertImageFiles(target: Editor, files: readonly File[], pos: number | null) {
    const images = await options.addImages(files);
    if (editor.value === target && !target.isDestroyed) insertImages(target, images, pos);
  }

  /** Show the block or reference menu's state in the shared popup. */
  function menuChanged(state: SlashMenuState | undefined) {
    slash.value = state;
    const ed = editor.value;
    if (state && ed) {
      // Above the line being typed, so the menu doesn't cover what follows;
      // below it when there isn't room above (the top of the window).
      const at = ed.view.coordsAtPos(state.from);
      slashPos.value = at.top >= MENU_ROOM
        ? { left: at.left, bottom: window.innerHeight - at.top + 4 }
        : { left: at.left, top: at.bottom + 4 };
    }
  }

  function create(target: EditorTarget): Editor {
    titled = target.attrs !== null;
    const imageItem = imageSlashItem(async () => {
      if (options.pickImages) return options.pickImages();
      const files = await pickFiles({ accept: "image/*", multiple: true });
      return files.length ? options.addImages(files) : [];
    });
    const created = new Editor({
      extensions: [
        ...mycelExtensions({ history: false, resolveImage: options.resolveImage }),
        ImageFiles.configure({ onFiles: (files, pos) => void insertImageFiles(created, files, pos) }),
        Collaboration.configure({ fragment: target.fragment }),
        DocAttrsSync.configure({ map: target.attrs }),
        RevealHighlight,
        BlockDiagnostics,
        EmptyLineHint,
        BlockRenders,
        HeadingLookExtension,
        TypstPaste.configure({ parse: options.parseTypst }),
        TypstCode.configure({ parse: options.parseTypst }),
        SourceFieldHost.configure({ create: codeMirrorFields(options.highlightTypst) }),
        LinkShortcut.configure({ onRequest: options.onLinkRequest }),
        References.configure({ onJump: (path) => options.onReferenceJump(path) }),
        Extension.create({
          name: "mycelToolbarFocus",
          addKeyboardShortcuts: () => ({ "Alt-F10": () => options.focusToolbar() }),
        }),
        SlashMenu.configure({
          listboxId: options.listboxId,
          extraItems: () => [imageItem, ...options.templateItems.value],
          onChange: menuChanged,
        }),
        // `@` for references; it shares the popup (only one menu is open at a time).
        ReferenceMenu.configure({ listboxId: options.listboxId, onChange: menuChanged, addSource: options.addSource }),
        // `[[` links another page; also the same popup.
        PageLinks.configure({
          listboxId: options.listboxId,
          onChange: menuChanged,
          pages: () => options.linkablePages(),
          onOpen: (id) => options.openPage(id),
          createPage: (title) => options.createLinkedPage(title),
        }),
      ],
      onUpdate: ({ transaction }) => {
        options.onTemplateSync();
        options.render();
        // Content and template changes count; Yjs-only bookkeeping doesn't.
        if (transaction.docChanged) touchSoon();
      },
    });
    editor.value = created;
    return created;
  }

  function destroy() {
    clearTimeout(touchTimer);
    editor.value?.destroy();
    editor.value = undefined;
    slash.value = undefined;
  }

  function clearSlash() {
    slash.value = undefined;
  }

  /** Focus a new page's empty first heading synchronously (Tiptap's focus waits a frame). */
  function startWithTitle() {
    const ed = editor.value;
    if (!ed) return;
    ed.commands.setContent({
      type: "doc",
      content: [{ type: "heading", attrs: { level: 1 } }],
    });
    ed.view.focus();
    ed.commands.setTextSelection(1);
  }

  function applyImport(doc: BlockDoc, template: unknown) {
    // `setContent` only replaces the content; document attributes need a step.
    editor.value
      ?.chain()
      .setContent(doc)
      .command(({ tr }) => {
        tr.setDocAttribute("template", template);
        return true;
      })
      .run();
  }

  return {
    editor,
    slash,
    slashPos,
    create,
    destroy,
    clearSlash,
    startWithTitle,
    applyImport,
    autoTitle,
  };
}
