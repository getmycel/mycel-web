<script setup lang="ts">
/**
 * The workspace's own fonts: font files uploaded once and available to
 * every page (a university template's house font, for example). Lists the
 * families the open document asks for but no font provides, so it's clear
 * what to add.
 */
import type { LibraryFont } from "@mycel/store";
import { ref, useId } from "vue";
import { FONT_ACCEPT } from "../../composables/useLibrary";
import { pickFiles } from "../../utils/pickFiles";

const props = defineProps<{
  fonts: readonly LibraryFont[];
  /** Families the open document names that no loaded font provides. */
  missing: readonly string[];
  /** Store font files; resolves with a message for the user. */
  add: (files: File[]) => Promise<string>;
}>();
const emit = defineEmits<{ remove: [key: string] }>();

const id = useId();
const dialog = ref<HTMLDialogElement>();
/** The last action's outcome, shown in the dialog (the app's live region is outside the modal). */
const status = ref<{ text: string; error: boolean }>();
const busy = ref(false);

function open() {
  status.value = undefined;
  dialog.value?.showModal();
}

async function addFonts() {
  const files = await pickFiles({ accept: FONT_ACCEPT, multiple: true });
  if (!files.length) return;
  busy.value = true;
  try {
    status.value = { text: await props.add(files), error: false };
  } catch (error) {
    status.value = { text: `Couldn't add the fonts: ${error instanceof Error ? error.message : String(error)}`, error: true };
  } finally {
    busy.value = false;
  }
}

function remove(font: LibraryFont) {
  emit("remove", font.key);
  status.value = { text: `Removed ${font.fileName}. Pages stop using it after the app reloads.`, error: false };
}

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    class="fonts-dialog m-auto max-h-[min(40rem,calc(100dvh-2rem))] w-[min(36rem,calc(100vw-2rem))] overflow-auto rounded-xl border border-line bg-surface p-5 text-ink [&:modal]:[overscroll-behavior:contain] [&::backdrop]:bg-black/40"
    :aria-labelledby="`${id}-title`"
    closedby="any"
  >
    <div class="mb-3 flex items-center justify-between gap-4">
      <h1 :id="`${id}-title`" class="m-0 text-[1.15rem]">Fonts</h1>
      <form method="dialog">
        <button
          class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 py-1 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          autofocus
        >
          Close
        </button>
      </form>
    </div>
    <p class="m-0 mb-3 text-sm text-muted">
      Font files you add here (.ttf, .otf) can be used by every page, for example a template's house font.
    </p>
    <p v-if="props.missing.length" class="fonts-missing m-0 mb-3 text-sm text-warn">
      This page asks for {{ props.missing.join(", ") }}, which {{ props.missing.length === 1 ? "isn't" : "aren't" }}
      available. Add the font files to use {{ props.missing.length === 1 ? "it" : "them" }}.
    </p>

    <p v-if="!props.fonts.length" class="my-6 text-center text-muted">No fonts added yet.</p>
    <ul v-else class="m-0 flex list-none flex-col gap-1 p-0">
      <li
        v-for="font in props.fonts"
        :key="font.key"
        class="library-font flex items-center justify-between gap-3 rounded-md px-1 py-1 hover:bg-canvas"
      >
        <span class="min-w-0 truncate font-mono text-sm" :title="font.fileName">{{ font.fileName }}</span>
        <button
          type="button"
          class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-2 py-1 text-sm text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          :aria-label="`Remove ${font.fileName}`"
          @click="remove(font)"
        >
          Remove
        </button>
      </li>
    </ul>

    <p
      v-if="status"
      role="status"
      class="fonts-status m-0 mt-3 text-sm"
      :class="status.error ? 'text-danger' : 'text-muted'"
    >{{ status.text }}</p>
    <div class="mt-4 flex justify-end">
      <button
        type="button"
        class="add-fonts min-h-target cursor-pointer rounded-md border-0 bg-accent px-4 py-2 text-on-accent [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60"
        :disabled="busy"
        @click="addFonts"
      >
        Add fonts…
      </button>
    </div>
  </dialog>
</template>
