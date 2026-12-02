<script setup lang="ts">
/**
 * One "Export…" for the page: choose the format here instead of four menu
 * items. Remembers the last choice. Emits the command id of the export
 * (`export-pdf`, …), which the root runs like the menu items it replaces.
 */
import { ref, useId } from "vue";

export type ExportFormat = "export-pdf" | "export-mycel" | "export-html" | "export-typst";

const emit = defineEmits<{ export: [format: ExportFormat] }>();

const id = useId();
const dialog = ref<HTMLDialogElement>();
const LAST = "mycel:export-format";

const formats: { id: ExportFormat; label: string; detail: string }[] = [
  { id: "export-pdf", label: "PDF", detail: "To read, print or send." },
  {
    id: "export-mycel",
    label: "Mycel document (.mycel)",
    detail: "One file with the Typst source, its files and the packages it uses; opens in Mycel anywhere.",
  },
  { id: "export-html", label: "Web page (.html)", detail: "Typst's HTML export; page layout is left out." },
  {
    id: "export-typst",
    label: "Typst source (.typ, or .zip with its files)",
    detail: "Plain Typst for the typst command line.",
  },
];

function loadLast(): ExportFormat {
  try {
    const saved = localStorage.getItem(LAST);
    if (formats.some((f) => f.id === saved)) return saved as ExportFormat;
  } catch {}
  return "export-pdf";
}

const chosen = ref<ExportFormat>(loadLast());

function open() {
  chosen.value = loadLast();
  dialog.value?.showModal();
}

function onSubmit() {
  try {
    localStorage.setItem(LAST, chosen.value);
  } catch {}
  emit("export", chosen.value);
}

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    class="export-dialog m-auto w-[min(30rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-5 text-ink [&::backdrop]:bg-black/40"
    :aria-labelledby="`${id}-title`"
  >
    <form method="dialog" class="flex flex-col gap-4" @submit="onSubmit">
      <h1 :id="`${id}-title`" class="m-0 text-[1.15rem]">Export</h1>
      <fieldset class="m-0 flex flex-col gap-1 border-0 p-0">
        <legend class="sr-only">Format</legend>
        <label
          v-for="format in formats"
          :key="format.id"
          class="export-format flex cursor-pointer gap-3 rounded-lg border border-transparent p-2 has-[:checked]:border-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent"
        >
          <input v-model="chosen" type="radio" name="format" :value="format.id" class="mt-1 accent-accent" />
          <span class="flex flex-col">
            <span class="font-medium">{{ format.label }}</span>
            <span class="text-sm text-muted">{{ format.detail }}</span>
          </span>
        </label>
      </fieldset>
      <div class="dialog-actions flex justify-end gap-2">
        <button
          type="button"
          class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-4 py-2 text-ink [font:inherit]"
          @click="dialog?.close()"
        >
          Cancel
        </button>
        <button
          type="submit"
          class="primary min-h-target cursor-pointer rounded-md border border-accent bg-accent px-4 py-2 text-on-accent [font:inherit]"
          autofocus
        >
          Export
        </button>
      </div>
    </form>
  </dialog>
</template>
