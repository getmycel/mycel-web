<script setup lang="ts">
/**
 * New from template: a modal gallery with the workspace's own templates
 * ("My templates", uploaded as packages) above Typst Universe's, and a
 * search field over both. Choosing one starts a new page from its starter.
 */
import type { TemplateEntry } from "@mycel/engine";
import { computed, reactive, ref, useId } from "vue";
import { pickFiles } from "../../utils/pickFiles";
import { type ImportEntry, entriesFromFiles } from "../../utils/projectFiles";

/** A package in the workspace's library, as the gallery shows it. */
export interface MyTemplate {
  spec: string;
  name: string;
  version: string;
  description: string;
  thumbnailUrl: string | undefined;
  /** Packages without a `[template]` section can only be imported, not started from. */
  isTemplate: boolean;
}

const props = defineProps<{
  /** `undefined` while the catalog loads. */
  templates: readonly TemplateEntry[] | undefined;
  error: string | undefined;
  /** When the catalog was saved, if it's the offline copy. */
  savedAt: number | undefined;
  mine: readonly MyTemplate[];
  /** Store an uploaded package; resolves with a message for the user, rejects with what went wrong. */
  upload: (entries: ImportEntry[]) => Promise<string>;
}>();
const emit = defineEmits<{ open: []; choose: [spec: string]; remove: [spec: string] }>();

/** Enough cards to browse without building ~900 at once; search narrows the rest. */
const LIMIT = 120;

const id = useId();
const dialog = ref<HTMLDialogElement>();
const query = ref("");

const matches = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean);
  return (props.templates ?? []).filter((t) => {
    const haystack = `${t.name} ${t.description} ${t.keywords.join(" ")} ${t.categories.join(" ")}`.toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
});
const shown = computed(() => matches.value.slice(0, LIMIT));
const mineShown = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean);
  return props.mine.filter((t) => words.every((w) => `${t.name} ${t.description}`.toLowerCase().includes(w)));
});
/** The last upload's outcome, shown in the dialog (the app's live region is outside the modal). */
const uploadStatus = ref<{ text: string; error: boolean }>();
const uploading = ref(false);

async function upload(kind: "folder" | "zip") {
  const files = await pickFiles(kind === "folder" ? { directory: true } : { accept: ".zip" });
  if (!files.length) return;
  uploading.value = true;
  uploadStatus.value = { text: "Uploading…", error: false };
  try {
    uploadStatus.value = { text: await props.upload(entriesFromFiles(files)), error: false };
  } catch (error) {
    uploadStatus.value = { text: `Couldn't upload: ${error instanceof Error ? error.message : String(error)}`, error: true };
  } finally {
    uploading.value = false;
  }
}

function remove(template: MyTemplate) {
  emit("remove", template.spec);
  uploadStatus.value = { text: `Removed ${template.name} ${template.version}. Pages that use it keep their content.`, error: false };
}
const savedOn = computed(() =>
  props.savedAt === undefined ? undefined : new Date(props.savedAt).toLocaleDateString(undefined, { dateStyle: "medium" }),
);
/** Templates whose thumbnail failed (e.g. offline): they get the letter placeholder. */
const brokenThumbnails = reactive(new Set<string>());

function open() {
  uploadStatus.value = undefined;
  emit("open");
  dialog.value?.showModal();
}

function choose(template: { spec: string }) {
  dialog.value?.close();
  emit("choose", template.spec);
}

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    class="template-gallery m-auto h-[min(48rem,calc(100dvh-2rem))] w-[min(64rem,calc(100vw-2rem))] rounded-xl border border-line bg-surface p-5 text-ink open:flex open:flex-col open:gap-2 [&:modal]:[overscroll-behavior:contain] [&::backdrop]:overflow-hidden [&::backdrop]:bg-black/40 [&::backdrop]:[overscroll-behavior:contain]"
    closedby="any"
    :aria-labelledby="`${id}-title`"
  >
    <header class="gallery-header flex items-center justify-between gap-4">
      <h1 :id="`${id}-title`" class="m-0 text-xl">New from template</h1>
      <button
        type="button"
        class="gallery-close min-h-target min-w-target cursor-pointer rounded-md border border-line bg-transparent text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        aria-label="Close"
        @click="dialog?.close()"
      >
        ✕
      </button>
    </header>
    <p class="hint m-0 text-[0.85rem] text-muted">
      Your own templates and those from Typst Universe. Choosing one starts a new page from its starter.
    </p>
    <search class="flex flex-col gap-1">
      <label :for="`${id}-search`" class="font-semibold">Search templates</label>
      <input
        :id="`${id}-search`"
        v-model="query"
        type="search"
        autofocus
        autocapitalize="none"
        autocorrect="off"
        spellcheck="false"
        enterkeyhint="search"
        class="min-h-target rounded-md border border-muted bg-canvas px-2 py-2 text-[max(1rem,1em)] text-ink [font-family:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      />
    </search>
    <div class="gallery-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-1">
    <section class="my-templates flex flex-col gap-2" :aria-labelledby="`${id}-mine`">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 :id="`${id}-mine`" class="m-0 text-base">My templates</h2>
        <div class="flex gap-2">
          <button type="button" class="gallery-upload-folder min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 text-ink [font:inherit] hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-60" :disabled="uploading" @click="upload('folder')">Upload folder…</button>
          <button type="button" class="gallery-upload-zip min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 text-ink [font:inherit] hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-60" :disabled="uploading" @click="upload('zip')">Upload .zip…</button>
        </div>
      </div>
      <p
        v-if="uploadStatus"
        role="status"
        class="gallery-upload-status m-0 text-[0.85rem]"
        :class="uploadStatus.error ? 'text-danger' : 'text-muted'"
      >{{ uploadStatus.text }}</p>
      <p v-if="!props.mine.length" class="m-0 text-[0.85rem] text-muted">
        Upload a Typst package (a folder or .zip with a <code>typst.toml</code>) to use it here and in every page as
        <code>@local/name:version</code>.
      </p>
      <ul v-else class="gallery-grid m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] content-start gap-3 p-0">
        <li v-for="t in mineShown" :key="t.spec" class="flex flex-col gap-1">
          <button
            type="button"
            class="gallery-card flex h-full w-full cursor-pointer flex-col items-start gap-1 rounded-lg border border-line bg-canvas p-2 text-start text-ink [font:inherit] hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:hover:border-line"
            :data-spec="t.spec"
            :disabled="!t.isTemplate"
            @click="choose(t)"
          >
            <img
              v-if="t.thumbnailUrl"
              :src="t.thumbnailUrl"
              alt=""
              width="200"
              height="283"
              class="aspect-[200/283] h-auto w-full rounded-sm bg-white object-cover object-top [color-scheme:only_light]"
            />
            <span
              v-else
              class="gallery-placeholder grid aspect-[200/283] h-auto w-full place-items-center rounded-sm bg-white text-[2rem] text-[#888] [color-scheme:only_light]"
              aria-hidden="true"
            >{{ t.name.slice(0, 1) }}</span>
            <strong>{{ t.name }}</strong>
            <small class="text-muted">@local · {{ t.version }}</small>
            <span class="gallery-description line-clamp-3 text-[0.85rem] text-muted">{{
              t.isTemplate ? t.description : `A package without a starter: use it with #import "${t.spec}"`
            }}</span>
          </button>
          <button
            type="button"
            class="gallery-remove min-h-target cursor-pointer self-start rounded-md border-0 bg-transparent px-1 text-[0.85rem] text-muted underline [font:inherit] hover:text-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            :aria-label="`Remove ${t.name} ${t.version} from My templates`"
            @click="remove(t)"
          >Remove</button>
        </li>
      </ul>
    </section>
    <h2 class="m-0 text-base">Typst Universe</h2>
    <p role="status" class="hint m-0 text-[0.85rem] text-muted">
      <template v-if="error">Couldn't load templates: {{ error }}</template>
      <template v-else-if="!templates">Loading templates…</template>
      <template v-else-if="matches.length > LIMIT">
        Showing {{ LIMIT }} of {{ matches.length }} templates; search to narrow them down.
      </template>
      <template v-else>{{ matches.length }} templates</template>
    </p>
    <p v-if="savedOn" class="gallery-offline m-0 text-[0.85rem] text-muted">
      Offline: this is the template list saved on {{ savedOn }}. Templates you haven't used on this
      device need a connection to start.
    </p>
    <ul class="gallery-grid universe-grid m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] content-start gap-3 p-0">
      <li v-for="t in shown" :key="t.spec">
        <button
          type="button"
          class="gallery-card flex h-full w-full cursor-pointer flex-col items-start gap-1 rounded-lg border border-line bg-canvas p-2 text-start text-ink [font:inherit] hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          :data-spec="t.spec"
          @click="choose(t)"
        >
          <img
            v-if="t.thumbnailUrl && !brokenThumbnails.has(t.spec)"
            :src="t.thumbnailUrl"
            alt=""
            loading="lazy"
            width="200"
            height="283"
            class="aspect-[200/283] h-auto w-full rounded-sm bg-white object-cover object-top [color-scheme:only_light]"
            @error="brokenThumbnails.add(t.spec)"
          />
          <span
            v-else
            class="gallery-placeholder grid aspect-[200/283] h-auto w-full place-items-center rounded-sm bg-white text-[2rem] text-[#888] [color-scheme:only_light]"
            aria-hidden="true"
          >{{ t.name.slice(0, 1) }}</span>
          <strong>{{ t.name }}</strong>
          <small class="text-muted">{{ t.version }}</small>
          <span class="gallery-description line-clamp-3 text-[0.85rem] text-muted">{{ t.description }}</span>
        </button>
      </li>
    </ul>
    </div>
  </dialog>
</template>
