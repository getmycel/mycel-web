<script setup lang="ts">
/**
 * The document's context menu (right-click, Shift+F10 or the Menu key):
 * clipboard, a block below the one clicked (through the block menu), turn
 * the block into another kind, text formatting for a selection, duplicate
 * and delete; in a table, its rows, columns and header. "Turn into…", "Format…"
 * and "Table…" swap the list in place. Shift+right-click,
 * a touch long-press and right-clicks in source editors keep the browser's menu.
 */
import {
  type TableCommand,
  blockAt,
  deleteBlock,
  duplicateBlock,
  hasHeaderRow,
  inTable,
  insertBlockBelow,
  tableCommands,
} from "@mycel/editor";
import type { Editor } from "@tiptap/vue-3";
import type { Node as PmNode } from "@tiptap/pm/model";
import { NodeSelection, type Selection, TextSelection } from "@tiptap/pm/state";
import { computed, inject, nextTick, onScopeDispose, ref, useTemplateRef, watch } from "vue";
import { FormatBubbleKey } from "../../composables/useFormatBubble";
import { menuPoint, whenReleased } from "../../utils/menuPoint";
import ActionMenu, { type MenuItem } from "../ui/ActionMenu.vue";

const props = defineProps<{ editor: Editor | undefined }>();
const bubble = inject(FormatBubbleKey, undefined);

const menu = useTemplateRef<InstanceType<typeof ActionMenu>>("menu");
type View = "main" | "turn" | "format" | "table";
const view = ref<View>("main");
/** Document position the menu acts on, and where it was opened. */
let pos = 0;
let point = { x: 0, y: 0 };
/** Bumped on every open, so the item lists read the editor's state afresh. */
const opened = ref(0);
/** The selection (and document) the menu was opened for. */
let saved: Selection | undefined;
let savedDoc: PmNode | undefined;
/** Opened by touch (handle, Android bar): full-height rows. */
const touchRows = ref(false);

const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
const LISTS = ["bulletList", "orderedList", "taskList"] as const;

const items = computed<MenuItem[]>(() => {
  void opened.value;
  const editor = props.editor;
  if (!editor) return [];
  const active = (name: string, attrs?: Record<string, unknown>) => editor.isActive(name, attrs);
  if (view.value === "turn") {
    const plain = active("paragraph") && !LISTS.some((l) => active(l)) && !active("blockquote");
    return [
      { id: "back", label: "‹ Back" },
      { id: "turn:text", label: "Text", current: plain, separatorBefore: true },
      ...[1, 2, 3].map((level) => ({ id: `turn:h${level}`, label: `Heading ${level}`, current: active("heading", { level }) })),
      { id: "turn:bullet", label: "Bulleted list", current: active("bulletList") },
      { id: "turn:numbered", label: "Numbered list", current: active("orderedList") },
      { id: "turn:task", label: "Task list", current: active("taskList") },
      { id: "turn:quote", label: "Quote", current: active("blockquote") },
      { id: "turn:code", label: "Code block", current: active("codeBlock") },
    ];
  }
  if (view.value === "table") {
    return [
      { id: "back", label: "‹ Back" },
      { id: "table:addRowBefore", label: "Insert row above", separatorBefore: true },
      { id: "table:addRowAfter", label: "Insert row below" },
      { id: "table:addColumnBefore", label: "Insert column left" },
      { id: "table:addColumnAfter", label: "Insert column right" },
      { id: "table:toggleHeaderRow", label: "Header row", current: hasHeaderRow(editor.state), separatorBefore: true },
      { id: "table:deleteRow", label: "Delete row", separatorBefore: true },
      { id: "table:deleteColumn", label: "Delete column" },
      { id: "table:deleteTable", label: "Delete table", danger: true },
    ];
  }
  if (view.value === "format") {
    return [
      { id: "back", label: "‹ Back" },
      { id: "mark:bold", label: "Bold", keys: `${mod}B`, current: active("bold"), separatorBefore: true },
      { id: "mark:italic", label: "Italic", keys: `${mod}I`, current: active("italic") },
      { id: "mark:underline", label: "Underline", keys: `${mod}U`, current: active("underline") },
      { id: "mark:strike", label: "Strikethrough", keys: `${mod}Shift+X`, current: active("strike") },
      { id: "mark:highlight", label: "Highlight", current: active("highlight") },
      { id: "mark:code", label: "Code", keys: `${mod}E`, current: active("code") },
      ...(bubble
        ? [
            { id: "color", label: "Colour…", current: active("color"), separatorBefore: true },
            { id: "link", label: active("link") ? "Edit link…" : "Link…", keys: `${mod}K` },
          ]
        : []),
      { id: "clear", label: "Clear formatting", separatorBefore: true },
    ];
  }
  const { selection } = editor.state;
  const block = blockAt(editor.state.doc, pos);
  const text = editor.state.doc.resolve(Math.min(pos, editor.state.doc.content.size)).parent.isTextblock;
  // A cell holds paragraphs only, so its text can't turn into another block.
  const table = inTable(editor.state);
  return [
    ...(selection.empty
      ? []
      : [
          { id: "cut", label: "Cut", keys: `${mod}X` },
          { id: "copy", label: "Copy", keys: `${mod}C` },
        ]),
    { id: "paste", label: "Paste", keys: `${mod}V` },
    // The caret on a link: on touch screens the bubble that edits it doesn't show by itself.
    ...(bubble && selection.empty && editor.isActive("link")
      ? [
          { id: "link", label: "Edit link…", separatorBefore: true },
          { id: "unlink", label: "Remove link" },
        ]
      : []),
    ...(selection.empty || !text ? [] : [{ id: "format", label: "Format…", separatorBefore: true }]),
    ...(table ? [{ id: "table", label: "Table…", separatorBefore: true }] : []),
    { id: "insert", label: "Insert block below…", separatorBefore: !table && (selection.empty || !text) },
    ...(text && !table ? [{ id: "turn", label: "Turn into…" }] : []),
    ...(block ? [{ id: "duplicate", label: "Duplicate block" }] : []),
    ...(block ? [{ id: "delete", label: "Delete block", danger: true }] : []),
  ];
});

/** Puts the selection where the user right-clicked, unless they clicked inside it. */
function selectAt(editor: Editor, at: { pos: number; inside: number }) {
  const { state } = editor;
  const { from, to } = state.selection;
  const atom = at.inside >= 0 ? state.doc.nodeAt(at.inside) : null;
  pos = atom?.isAtom ? at.inside : at.pos;
  if (pos >= from && pos <= to) return;
  const selection =
    atom?.isAtom && NodeSelection.isSelectable(atom)
      ? NodeSelection.create(state.doc, at.inside)
      : TextSelection.near(state.doc.resolve(at.pos));
  editor.view.dispatch(state.tr.setSelection(selection));
}

/**
 * The pointer type of the last press. Android's WebView can send a long
 * press's `contextmenu` without one, and a touch long press belongs to the
 * system's text selection and its Cut/Copy/Paste bar.
 */
let lastPointer = "";
const onPointerDown = (event: PointerEvent) => (lastPointer = event.pointerType);
addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
onScopeDispose(() => removeEventListener("pointerdown", onPointerDown, { capture: true }));

/** The editor's `contextmenu` handler. */
function open(event: MouseEvent) {
  const editor = props.editor;
  if (!editor?.isEditable || event.shiftKey) return;
  const pointer = (event as PointerEvent).pointerType || lastPointer;
  if (pointer === "touch" || pointer === "pen") return;
  if ((event.target as Element | null)?.closest("textarea, input")) return;
  event.preventDefault();
  point = menuPoint(event);
  const at = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
  if (at && (event.clientX || event.clientY)) selectAt(editor, at);
  else pos = editor.state.selection.from;
  whenReleased(event, () => show("main", false));
}

/** Opens a list at `point`, remembering the selection it acts on. */
function show(next: View, touch: boolean) {
  const editor = props.editor;
  if (!editor) return;
  saved = editor.state.selection;
  savedDoc = editor.state.doc;
  touchRows.value = touch;
  view.value = next;
  opened.value++;
  menu.value?.openAt(point);
}

/**
 * Opens the menu for the selection, below it (or at `at`, e.g. the block
 * handle): from the block handle and Android's text selection bar, so with
 * rows big enough for a finger.
 */
function openAtSelection(next: "main" | "format" = "main", at?: { x: number; y: number }) {
  const editor = props.editor;
  if (!editor?.isEditable) return false;
  const { from, to } = editor.state.selection;
  pos = from;
  if (at) point = at;
  else {
    const end = editor.view.coordsAtPos(to);
    const start = editor.view.coordsAtPos(from);
    point = { x: Math.min(start.left, end.left), y: end.bottom + 8 };
  }
  show(next === "format" && editor.state.selection.empty ? "main" : next, true);
  return true;
}
defineExpose({ open, openAtSelection });

// The editor focused last answers `window.mycelEditorMenu`, which the Android
// app calls from its text selection bar ("Format…", "Block…"). The app is told
// when the document has focus, so it adds those items only there.
type Bridge = { editorFocus?: (focused: boolean) => void };
const android = () => (window as unknown as { MycelAndroid?: Bridge }).MycelAndroid;
const entry = (next?: string) => openAtSelection(next === "format" ? "format" : "main");
const onFocus = () => {
  (window as unknown as { mycelEditorMenu?: typeof entry }).mycelEditorMenu = entry;
  android()?.editorFocus?.(true);
};
const onBlur = () => android()?.editorFocus?.(false);
watch(
  () => props.editor,
  (editor, _old, onCleanup) => {
    if (!editor) return;
    editor.on("focus", onFocus);
    editor.on("blur", onBlur);
    onCleanup(() => {
      editor.off("focus", onFocus);
      editor.off("blur", onBlur);
    });
  },
  { immediate: true },
);
onScopeDispose(() => {
  const w = window as unknown as { mycelEditorMenu?: typeof entry };
  if (w.mycelEditorMenu === entry) delete w.mycelEditorMenu;
});

async function reopen(next: View) {
  view.value = next;
  opened.value++;
  // The menu has just closed on the choice: open the other list at the same spot.
  await nextTick();
  menu.value?.openAt(point);
}

async function paste(editor: Editor) {
  editor.view.focus();
  try {
    if (navigator.clipboard.read) {
      for (const item of await navigator.clipboard.read()) {
        if (item.types.includes("text/html")) {
          editor.view.pasteHTML(await (await item.getType("text/html")).text());
          return;
        }
      }
    }
    editor.view.pasteText(await navigator.clipboard.readText());
  } catch (error) {
    console.warn("Couldn't read the clipboard", error);
  }
}

function turnInto(editor: Editor, kind: string) {
  const chain = editor.chain().focus().clearNodes();
  if (kind === "text") chain.setParagraph();
  else if (kind.startsWith("h")) chain.setHeading({ level: Number(kind.slice(1)) as 1 | 2 | 3 });
  else if (kind === "bullet") chain.toggleBulletList();
  else if (kind === "numbered") chain.toggleOrderedList();
  else if (kind === "task") chain.toggleTaskList();
  else if (kind === "quote") chain.toggleBlockquote();
  else if (kind === "code") chain.toggleCodeBlock();
  chain.run();
}

function onSelect(id: string) {
  const editor = props.editor;
  if (!editor) return;
  if (id === "back") return void reopen("main");
  if (id === "turn" || id === "format" || id === "table") return void reopen(id);
  // Android drops the text selection when its bar closes: act on the one the menu was opened for.
  if (saved && editor.state.doc === savedDoc && !editor.state.selection.eq(saved)) {
    editor.view.dispatch(editor.state.tr.setSelection(saved));
  }
  if (id.startsWith("turn:")) return turnInto(editor, id.slice(5));
  if (id.startsWith("table:")) {
    tableCommands[id.slice(6) as TableCommand](editor.state, editor.view.dispatch);
    editor.view.focus();
    return;
  }
  if (id.startsWith("mark:")) {
    editor.chain().focus().toggleMark(id.slice(5)).run();
    return;
  }
  if (id === "color" || id === "link" || id === "unlink") {
    // The colour list and the link editor are the format bubble's; it shows once the editor has focus again.
    editor.view.focus();
    if (id === "color") bubble?.pickColor();
    else if (id === "link") bubble?.editLink();
    else bubble?.removeLink();
    return;
  }
  if (id === "clear") {
    editor.chain().focus().unsetAllMarks().run();
    return;
  }
  if (id === "cut" || id === "copy") {
    editor.view.focus();
    document.execCommand(id);
    return;
  }
  if (id === "paste") return void paste(editor);
  const command = { insert: insertBlockBelow, duplicate: duplicateBlock, delete: deleteBlock }[id];
  const tr = command?.(editor.state, pos);
  if (tr) editor.view.dispatch(tr);
  editor.view.focus();
}
</script>

<template>
  <ActionMenu ref="menu" no-trigger :dense="!touchRows" label="Editor actions" :items="items" @select="onSelect" />
</template>
