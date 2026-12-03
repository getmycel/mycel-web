<script setup lang="ts">
/**
 * A binary file of the page: an image as a preview, anything else by name
 * and size, with a way to download it.
 */
import { computed, shallowRef, watch } from "vue";
import { downloadFile } from "../../utils/download";

const props = defineProps<{
  path: string;
  /** A URL showing an image file, if the page has it. */
  resolve: (path: string) => Promise<string | undefined>;
  read: (path: string) => Promise<Uint8Array<ArrayBuffer> | undefined>;
}>();

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
const url = shallowRef<string>();
const size = shallowRef<number>();
const missing = shallowRef(false);
const name = computed(() => props.path.split("/").pop() ?? props.path);

watch(
  () => props.path,
  async (path) => {
    url.value = undefined;
    size.value = undefined;
    missing.value = false;
    const [data, shown] = await Promise.all([props.read(path), IMAGE.test(path) ? props.resolve(path) : undefined]);
    // The pane may have moved on to another file while this one loaded.
    if (path !== props.path) return;
    missing.value = !data;
    size.value = data?.byteLength;
    url.value = shown;
  },
  { immediate: true },
);

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function download() {
  const data = await props.read(props.path);
  if (data) await downloadFile(data, name.value, "application/octet-stream");
}
</script>

<template>
  <section
    class="asset-file-view grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)] border-e border-line bg-surface [contain:strict]"
    aria-label="Asset file"
  >
    <header class="flex min-h-target items-center gap-2 border-b border-line ps-3 pe-1">
      <h2 class="m-0 min-w-0 flex-1 truncate font-mono text-sm font-semibold" :title="props.path">{{ props.path }}</h2>
      <span v-if="size !== undefined" class="asset-size shrink-0 text-xs text-muted">{{ formatSize(size) }}</span>
      <button
        type="button"
        class="asset-download min-h-target shrink-0 cursor-pointer rounded-md border border-line bg-transparent px-3 py-1 text-sm text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        :disabled="missing"
        @click="download"
      >
        Download
      </button>
    </header>
    <div class="grid min-h-0 place-items-center overflow-auto p-4">
      <p v-if="missing" class="m-0 text-muted">This file is no longer on the page.</p>
      <img v-else-if="url" :src="url" :alt="name" class="asset-preview max-h-full max-w-full object-contain" />
      <p v-else-if="IMAGE.test(props.path)" class="m-0 text-muted">Loading…</p>
      <p v-else class="m-0 text-muted">No preview for this kind of file.</p>
    </div>
  </section>
</template>
