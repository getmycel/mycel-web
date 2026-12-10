<script setup lang="ts">
/** Keyboard shortcuts and Typst typing shortcuts, opened with Ctrl+/ (⌘/) or the page menu. */
import { ref, useId } from "vue";
import { isTauriDesktop } from "../../connect";
import { canHideMenuBar } from "../../composables/useMenuBar";

const id = useId();
const dialog = ref<HTMLDialogElement>();
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const mod = mac ? "⌘" : "Ctrl";
const alt = mac ? "⌥" : "Alt";
const desktop = isTauriDesktop();

interface Shortcut {
  keys: string[];
  action: string;
}

const groups: { title: string; items: Shortcut[] }[] = [
  {
    title: "Formatting",
    items: [
      { keys: [mod, "B"], action: "Bold" },
      { keys: [mod, "I"], action: "Emphasis (italic)" },
      { keys: [mod, "U"], action: "Underline" },
      { keys: [mod, "Shift", "X"], action: "Strikethrough" },
      { keys: [mod, "E"], action: "Inline code" },
      { keys: [mod, "K"], action: "Add or edit a link" },
      { keys: ["Alt", "F10"], action: "Move to the formatting toolbar (Esc goes back)" },
    ],
  },
  {
    title: "Blocks",
    items: [
      { keys: [mod, alt, "1–6"], action: "Heading level 1–6" },
      { keys: [mod, "Shift", "7"], action: "Numbered list" },
      { keys: [mod, "Shift", "8"], action: "Bulleted list" },
      { keys: [mod, "Shift", "9"], action: "Task list" },
      { keys: [mod, "Shift", "B"], action: "Quote" },
      { keys: [mod, alt, "C"], action: "Code block" },
      { keys: ["Tab"], action: "Indent a list item (Shift+Tab outdents)" },
      { keys: ["Shift", "Enter"], action: "Line break inside a paragraph" },
    ],
  },
  {
    title: "Editing",
    items: [
      { keys: ["#"], action: "Insert a block (in an empty line; / works too)" },
      { keys: ["@"], action: "Insert a reference or citation" },
      { keys: [mod, alt, "R"], action: "Add a source (BibTeX, DOI or Zotero) and cite it" },
      { keys: ["[["], action: "Link to another page" },
      { keys: ["Enter"], action: "In an open menu, choose (Tab too); on selected math or Typst code, edit it" },
      { keys: [mod, "Enter"], action: "Finish editing math or Typst code (Enter for inline)" },
      { keys: [mod, "Z"], action: "Undo" },
      { keys: [mod, "Shift", "Z"], action: "Redo (or " + mod + "+Y)" },
      { keys: [mod, "V"], action: "Paste; Typst source becomes blocks" },
      { keys: [mod, "Shift", "V"], action: "Paste as plain text" },
    ],
  },
  {
    title: "Typing like Typst",
    items: [
      { keys: ["=", "Space"], action: "Heading (== for level 2, up to 6)" },
      { keys: ["-", "Space"], action: "Bulleted list" },
      { keys: ["+", "Space"], action: "Numbered list" },
      { keys: ["[ ]", "Space"], action: "Task list" },
      { keys: ["*text*"], action: "Bold" },
      { keys: ["_text_"], action: "Emphasis" },
      { keys: ["$x$"], action: "Inline math" },
      { keys: ["$$", "Space"], action: "Display math" },
      { keys: ["#image(\"a.png\")", "Enter"], action: "Typst code becomes a block when you leave the line" },
    ],
  },
  {
    title: "App",
    items: [
      { keys: [mod, "P"], action: "Find a command or page" },
      { keys: [mod, alt, "B"], action: "Show or hide the sidebar" },
      { keys: [mod, "\\"], action: "Split the editor; again focuses the other pane" },
      { keys: [mod, alt, "P"], action: "Show the caret's place in the preview" },
      { keys: [mod, alt, "S"], action: "Edit the page as Typst source, or as blocks again" },
      { keys: [mod, "+"], action: `Zoom the editor or preview in (the one with focus, or ${mod} + wheel over it)` },
      { keys: [mod, "−"], action: "Zoom it out" },
      { keys: [mod, "0"], action: "Editor back to 100%; preview fits its pane" },
      { keys: [mod, ","], action: "Settings (theme)" },
      { keys: [mod, "/"], action: "This list" },
    ],
  },
  ...(desktop
    ? [
        {
          title: "Files (desktop)",
          items: [
            { keys: [mod, "N"], action: "New page" },
            { keys: [mod, "O"], action: "Open a .typ file" },
            { keys: [mod, "S"], action: "Save to the linked file" },
            { keys: [mod, "Shift", "S"], action: "Save as…" },
            { keys: [mod, "W"], action: "Close the window" },
            { keys: [mod, "Q"], action: "Quit" },
          ],
        },
        ...(canHideMenuBar()
          ? [
              {
                title: "Menu bar (desktop)",
                items: [
                  { keys: [mod, "M"], action: "Hide or show the menu bar" },
                  { keys: ["Alt"], action: "Show a hidden menu bar once" },
                ],
              },
            ]
          : []),
      ]
    : []),
];

function open() {
  dialog.value?.showModal();
}

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    class="shortcuts-dialog m-auto max-h-[min(40rem,calc(100dvh-2rem))] w-[min(36rem,calc(100vw-2rem))] overflow-auto rounded-xl border border-line bg-surface p-5 text-ink [&:modal]:[overscroll-behavior:contain] [&::backdrop]:bg-black/40"
    :aria-labelledby="`${id}-title`"
    closedby="any"
  >
    <div class="mb-3 flex items-center justify-between gap-4">
      <h1 :id="`${id}-title`" class="m-0 text-[1.15rem]">Keyboard shortcuts</h1>
      <form method="dialog">
        <button
          class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 py-1 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          autofocus
        >
          Close
        </button>
      </form>
    </div>
    <section v-for="group in groups" :key="group.title" class="mb-4">
      <h2 class="m-0 mb-1 text-sm font-semibold text-muted">{{ group.title }}</h2>
      <dl class="m-0 grid grid-cols-[minmax(9rem,auto)_1fr] gap-x-6 gap-y-1">
        <template v-for="item in group.items" :key="item.action">
          <dt class="flex min-w-[9rem] flex-wrap items-center gap-1 whitespace-nowrap">
            <kbd
              v-for="key in item.keys"
              :key="key"
              class="rounded border border-line bg-canvas px-1.5 font-mono text-xs"
            >{{ key }}</kbd>
          </dt>
          <dd class="m-0">{{ item.action }}</dd>
        </template>
      </dl>
    </section>
  </dialog>
</template>
