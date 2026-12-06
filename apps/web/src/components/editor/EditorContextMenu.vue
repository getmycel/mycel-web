<script setup lang="ts">
/**
 * The document's context menu (right-click, Shift+F10 or the Menu key):
 * clipboard, a block below the one clicked (through the block menu), turn
 * the block into another kind, text formatting for a selection, duplicate
 * and delete. "Turn into…" and "Format…" swap the list in place. Shift+right-click,
 * a touch long-press and right-clicks in source editors keep the browser's menu.
 */
import { blockAt, deleteBlock, duplicateBlock, insertBlockBelow } from "@mycel/editor";
import type { Editor } from "@tiptap/vue-3";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { computed, nextTick, onScopeDispose, ref, useTemplateRef } from "vue";
import { menuPoint } from "../../utils/menuPoint";
import ActionMenu, { type MenuItem } from "../ui/ActionMenu.vue";

const props = defineProps<{ editor: Editor | undefined }>();

const menu = useTemplateRef<InstanceType<typeof ActionMenu>>("menu");
type View = "main" | "turn" | "format";
const view = ref<View>("main");
/** Document position the menu acts on, and where it was opened. */
let pos = 0;
let point = { x: 0, y: 0 };
/** Bumped on every open, so the item lists read the editor's state afresh. */
const opened = ref(0);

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
  if (view.value === "format") {
    return [
      { id: "back", label: "‹ Back" },
      { id: "mark:bold", label: "Bold", keys: `${mod}B`, current: active("bold"), separatorBefore: true },
      { id: "mark:italic", label: "Italic", keys: `${mod}I`, current: active("italic") },
      { id: "mark:underline", label: "Underline", keys: `${mod}U`, current: active("underline") },
      { id: "mark:strike", label: "Strikethrough", keys: `${mod}Shift+X`, current: active("strike") },
      { id: "mark:highlight", label: "Highlight", current: active("highlight") },
      { id: "mark:code", label: "Code", keys: `${mod}E`, current: active("code") },
      { id: "clear", label: "Clear formatting", separatorBefore: true },
    ];
  }
  const { selection } = editor.state;
  const block = blockAt(editor.state.doc, pos);
  const text = editor.state.doc.resolve(Math.min(pos, editor.state.doc.content.size)).parent.isTextblock;
  return [
    ...(selection.empty
      ? []
      : [
          { id: "cut", label: "Cut", keys: `${mod}X` },
          { id: "copy", label: "Copy", keys: `${mod}C` },
        ]),
    { id: "paste", label: "Paste", keys: `${mod}V` },
    ...(selection.empty || !text ? [] : [{ id: "format", label: "Format…", separatorBefore: true }]),
    { id: "insert", label: "Insert block below…", separatorBefore: selection.empty || !text },
    ...(text ? [{ id: "turn", label: "Turn into…" }] : []),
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
  view.value = "main";
  opened.value++;
  menu.value?.openAt(point);
}
defineExpose({ open });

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
  if (id === "turn" || id === "format") return void reopen(id);
  if (id.startsWith("turn:")) return turnInto(editor, id.slice(5));
  if (id.startsWith("mark:")) {
    editor.chain().focus().toggleMark(id.slice(5)).run();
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
  <ActionMenu ref="menu" no-trigger dense label="Editor actions" :items="items" @select="onSelect" />
</template>
