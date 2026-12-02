<script setup lang="ts">
/**
 * "Insert image": the page's own images (its `assets/` and other image
 * files) as thumbnails to pick from, plus "Upload…" for new ones. Opened by
 * the block menu's Image item when the page has images; `open` resolves with
 * the chosen paths, `"upload"`, or `null` when cancelled.
 */
import { nextTick, ref, shallowRef, useId } from "vue";

const props = defineProps<{
  /** A URL showing a page file (an object URL of its bytes). */
  resolve: (path: string) => Promise<string | undefined>;
}>();

export type ImagePick = readonly string[] | "upload" | null;

const id = useId();
const dialog = ref<HTMLDialogElement>();
const images = shallowRef<readonly { path: string; url: string | undefined }[]>([]);
let answer: ((pick: ImagePick) => void) | undefined;

/** Show `paths` (the page's image files) and wait for a choice. */
async function open(paths: readonly string[]): Promise<ImagePick> {
  answer?.(null);
  images.value = await Promise.all(paths.map(async (path) => ({ path, url: await props.resolve(path) })));
  // Rendered first, so the modal's initial focus lands on the first image (`autofocus`).
  await nextTick();
  dialog.value?.showModal();
  return new Promise((resolve) => (answer = resolve));
}

function finish(pick: ImagePick) {
  const done = answer;
  answer = undefined;
  dialog.value?.close();
  done?.(pick);
}

/** Arrow keys move between the thumbnails (a grid of buttons). */
function onGridKey(event: KeyboardEvent) {
  const buttons = [...((event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>("button"))];
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (index < 0 || !step) return;
  event.preventDefault();
  buttons[(index + step + buttons.length) % buttons.length]?.focus();
}

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    class="image-picker m-auto max-h-[min(36rem,calc(100dvh-2rem))] w-[min(36rem,calc(100vw-2rem))] overflow-auto rounded-xl border border-line bg-surface p-5 text-ink [&:modal]:[overscroll-behavior:contain] [&::backdrop]:bg-black/40"
    :aria-labelledby="`${id}-title`"
    closedby="any"
    @close="finish(null)"
  >
    <div class="mb-3 flex items-center justify-between gap-4">
      <h1 :id="`${id}-title`" class="m-0 text-[1.15rem]">Insert image</h1>
      <button
        type="button"
        class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 py-1 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        @click="finish(null)"
      >
        Cancel
      </button>
    </div>
    <p class="m-0 mb-3 text-sm text-muted">Images already stored with this page:</p>
    <ul class="image-choices m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2 p-0" @keydown="onGridKey">
      <li v-for="(image, i) in images" :key="image.path">
        <button
          type="button"
          class="image-choice flex w-full cursor-pointer flex-col items-stretch gap-1 rounded-lg border border-line bg-canvas p-1.5 text-start text-ink [font:inherit] hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          :data-path="image.path"
          :autofocus="i === 0"
          @click="finish([image.path])"
        >
          <span class="flex aspect-[4/3] items-center justify-center overflow-hidden rounded bg-white">
            <img v-if="image.url" :src="image.url" alt="" class="max-h-full max-w-full object-contain" />
          </span>
          <span class="truncate font-mono text-xs" :title="image.path">{{ image.path }}</span>
        </button>
      </li>
    </ul>
    <div class="mt-4 flex justify-end">
      <button
        type="button"
        class="upload-image min-h-target cursor-pointer rounded-md border-0 bg-accent px-4 py-2 text-on-accent [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        @click="finish('upload')"
      >
        Upload new…
      </button>
    </div>
  </dialog>
</template>
