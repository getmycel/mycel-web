<script setup lang="ts">
/**
 * The open page's files (images, bibliographies, chapters): what each is,
 * whether the document uses it, and ways to download, add or delete them.
 * "Used" comes from the last successful compile: a file it didn't read isn't
 * used, whatever refers to it (image blocks, raw Typst, the template).
 */
import { computed, ref, shallowReactive, useId, watch } from "vue";
import type { PageFileEntry } from "../../composables/usePageFiles";
import ConfirmDialog from "../ui/ConfirmDialog.vue";

const props = defineProps<{
  entries: readonly PageFileEntry[];
  /** Paths the last settled compile read; `null` while the document has errors. */
  used: ReadonlySet<string> | null;
  /** A URL showing an image file, if the page has it. */
  resolve: (path: string) => Promise<string | undefined>;
  read: (path: string) => Promise<Uint8Array<ArrayBuffer> | undefined>;
}>();
const emit = defineEmits<{
  remove: [paths: string[]];
  add: [files: File[]];
  download: [path: string];
}>();

type Usage = "used" | "unused" | "unknown";

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
const USAGE_LABEL: Record<Usage, string> = { used: "Used", unused: "Not used", unknown: "Unknown" };

const id = useId();
const dialog = ref<HTMLDialogElement>();
const picker = ref<HTMLInputElement>();
const confirm = ref<InstanceType<typeof ConfirmDialog>>();
const isOpen = ref(false);
/** Sizes and thumbnail URLs by asset key, loaded while the dialog is open. */
const sizes = shallowReactive(new Map<string, number>());
const thumbnails = shallowReactive(new Map<string, string>());
/** The paths the confirmation is about. */
const confirming = ref<{ paths: string[]; used: boolean }>();

const rows = computed(() =>
  props.entries.map((entry) => {
    const usage: Usage = !props.used ? "unknown" : props.used.has(entry.path) ? "used" : "unused";
    return { ...entry, usage, size: sizes.get(entry.key), thumbnail: thumbnails.get(entry.key) };
  }),
);
const unused = computed(() => rows.value.filter((row) => row.usage === "unused").map((row) => row.path));

/** Load sizes and thumbnails of files not seen yet. */
async function load(entries: readonly PageFileEntry[]) {
  for (const entry of entries) {
    if (!sizes.has(entry.key)) {
      const data = await props.read(entry.path);
      if (data) sizes.set(entry.key, data.byteLength);
    }
    if (IMAGE.test(entry.path) && !thumbnails.has(entry.key)) {
      const url = await props.resolve(entry.path);
      if (url) thumbnails.set(entry.key, url);
    }
  }
}
watch(
  () => isOpen.value && props.entries,
  (entries) => entries && void load(entries),
);

function open() {
  dialog.value?.showModal();
  isOpen.value = true;
}

function formatSize(bytes: number | undefined) {
  if (bytes === undefined) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function ask(paths: string[], used: boolean) {
  if (!paths.length) return;
  confirming.value = { paths, used };
  const agreed = await confirm.value?.ask();
  confirming.value = undefined;
  if (agreed) emit("remove", paths);
}

function onPicked() {
  const files = Array.from(picker.value?.files ?? []);
  if (picker.value) picker.value.value = "";
  if (files.length) emit("add", files);
}

const confirmTitle = computed(() => {
  const paths = confirming.value?.paths ?? [];
  return paths.length === 1 ? "Delete this file?" : `Delete ${paths.length} files?`;
});

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    class="page-files-dialog m-auto max-h-[min(40rem,calc(100dvh-2rem))] w-[min(40rem,calc(100vw-2rem))] overflow-auto rounded-xl border border-line bg-surface p-5 text-ink [&:modal]:[overscroll-behavior:contain] [&::backdrop]:bg-black/40"
    :aria-labelledby="`${id}-title`"
    closedby="any"
    @close="isOpen = false"
  >
    <div class="mb-3 flex items-center justify-between gap-4">
      <h1 :id="`${id}-title`" class="m-0 text-[1.15rem]">Files</h1>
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
      Images and other files kept with this page.
      <template v-if="props.used === null">
        Whether each is used shows once the document compiles without errors.
      </template>
      <template v-else>A file is used when the document reads it.</template>
    </p>

    <p v-if="!rows.length" class="my-6 text-center text-muted">This page has no files.</p>
    <ul v-else class="m-0 flex list-none flex-col gap-1 p-0">
      <li
        v-for="row in rows"
        :key="row.path"
        class="page-file grid grid-cols-[2.5rem_1fr_auto] items-center gap-3 rounded-md px-1 py-1 hover:bg-canvas"
      >
        <span class="grid size-10 place-items-center overflow-hidden rounded border border-line bg-canvas text-xs text-muted">
          <img v-if="row.thumbnail" :src="row.thumbnail" alt="" class="size-full object-contain" />
          <template v-else>{{ row.path.split(".").pop()?.slice(0, 4) }}</template>
        </span>
        <span class="min-w-0">
          <span class="block truncate font-mono text-sm" :title="row.path">{{ row.path }}</span>
          <span class="text-xs text-muted">
            {{ formatSize(row.size) }}<template v-if="row.size !== undefined"> · </template>
            <span :class="{ 'text-warn': row.usage === 'unused' }" class="file-usage">{{ USAGE_LABEL[row.usage] }}</span>
          </span>
        </span>
        <span class="flex gap-1">
          <button
            type="button"
            class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-2 py-1 text-sm text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            :aria-label="`Download ${row.path}`"
            @click="emit('download', row.path)"
          >
            Download
          </button>
          <button
            type="button"
            class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-2 py-1 text-sm text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            :aria-label="`Delete ${row.path}`"
            @click="ask([row.path], row.usage !== 'unused')"
          >
            Delete
          </button>
        </span>
      </li>
    </ul>

    <div class="mt-4 flex flex-wrap justify-end gap-2">
      <input ref="picker" type="file" multiple hidden @change="onPicked" />
      <button
        v-if="unused.length"
        type="button"
        class="remove-unused min-h-target cursor-pointer rounded-md border border-line bg-transparent px-4 py-2 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        @click="ask(unused, false)"
      >
        Remove unused ({{ unused.length }})
      </button>
      <button
        type="button"
        class="add-files primary min-h-target cursor-pointer rounded-md border border-accent bg-accent px-4 py-2 text-on-accent [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        @click="picker?.click()"
      >
        Add files…
      </button>
    </div>

    <ConfirmDialog ref="confirm" :title="confirmTitle" confirm-label="Delete" cancel-label="Keep">
      <p v-if="confirming?.paths.length === 1" class="font-mono text-sm">{{ confirming.paths[0] }}</p>
      <ul v-else class="max-h-40 overflow-auto font-mono text-sm">
        <li v-for="path in confirming?.paths" :key="path">{{ path }}</li>
      </ul>
      <p v-if="confirming?.used">
        The document uses this file; after deleting it, the document shows an error where it's used.
      </p>
      <p>Deleted files can't be brought back with undo.</p>
    </ConfirmDialog>
  </dialog>
</template>
