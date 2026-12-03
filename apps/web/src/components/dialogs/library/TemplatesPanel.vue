<script setup lang="ts">
/**
 * The Library's Templates tab: the workspace's own templates ("My
 * templates"), Typst packages uploaded as a folder or .zip and available
 * to every page as `@local/name:version`. The template gallery only
 * chooses among them; uploading and removing happen here.
 */
import { ref } from "vue";
import { canPickFolders, pickFiles } from "../../../utils/pickFiles";
import { type ImportEntry, entriesFromFiles } from "../../../utils/projectFiles";
import type { MyTemplate } from "../../templates/TemplateGallery.vue";

const props = defineProps<{
  mine: readonly MyTemplate[];
  /** Store an uploaded package; resolves with a message for the user, rejects with what went wrong. */
  upload: (entries: ImportEntry[]) => Promise<string>;
}>();
const emit = defineEmits<{ remove: [spec: string] }>();

/** The last action's outcome, shown in the panel (the app's live region is outside the modal). */
const status = ref<{ text: string; error: boolean }>();
const uploading = ref(false);
const folders = canPickFolders();

async function upload(kind: "folder" | "zip") {
  const files = await pickFiles(kind === "folder" ? { directory: true } : { accept: ".zip" });
  if (!files.length) return;
  uploading.value = true;
  status.value = { text: "Uploading…", error: false };
  try {
    status.value = { text: await props.upload(entriesFromFiles(files)), error: false };
  } catch (error) {
    status.value = { text: `Couldn't upload: ${error instanceof Error ? error.message : String(error)}`, error: true };
  } finally {
    uploading.value = false;
  }
}

function remove(template: MyTemplate) {
  emit("remove", template.spec);
  status.value = { text: `Removed ${template.name} ${template.version}. Pages that use it keep their content.`, error: false };
}
</script>

<template>
  <p class="m-0 mb-3 text-sm text-muted">
    Upload a Typst package (a folder or .zip with a <code>typst.toml</code>) to use it in every page as
    <code>@local/name:version</code>. Packages with a <code>[template]</code> section also appear in New from template.
  </p>
  <div class="mb-3 flex flex-wrap gap-2">
    <button
      v-if="folders"
      type="button"
      class="upload-folder min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 text-ink [font:inherit] hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-60"
      :disabled="uploading"
      @click="upload('folder')"
    >
      Upload folder…
    </button>
    <button
      type="button"
      class="upload-zip min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 text-ink [font:inherit] hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-60"
      :disabled="uploading"
      @click="upload('zip')"
    >
      Upload .zip…
    </button>
  </div>
  <p
    v-if="status"
    role="status"
    class="templates-status m-0 mb-3 text-sm"
    :class="status.error ? 'text-danger' : 'text-muted'"
  >{{ status.text }}</p>

  <p v-if="!props.mine.length" class="my-6 text-center text-muted">No templates of your own yet.</p>
  <ul v-else class="m-0 flex list-none flex-col gap-2 p-0">
    <li
      v-for="t in props.mine"
      :key="t.spec"
      class="library-template flex items-start gap-3 rounded-md border border-line px-3 py-2"
      :data-spec="t.spec"
    >
      <img
        v-if="t.thumbnailUrl"
        :src="t.thumbnailUrl"
        alt=""
        width="200"
        height="283"
        class="aspect-[200/283] h-auto w-14 shrink-0 rounded-sm bg-white object-cover object-top [color-scheme:only_light]"
      />
      <span
        v-else
        class="grid aspect-[200/283] h-auto w-14 shrink-0 place-items-center rounded-sm bg-white text-xl text-[#888] [color-scheme:only_light]"
        aria-hidden="true"
      >{{ t.name.slice(0, 1) }}</span>
      <div class="min-w-0 flex-1">
        <p class="m-0 truncate"><strong>{{ t.name }}</strong> <small class="text-muted">{{ t.version }}</small></p>
        <p class="m-0 truncate font-mono text-xs text-muted" :title="t.spec">{{ t.spec }}</p>
        <p class="m-0 line-clamp-2 text-sm text-muted">
          {{ t.isTemplate ? t.description : `A package without a starter: use it with #import "${t.spec}"` }}
        </p>
      </div>
      <button
        type="button"
        class="min-h-target shrink-0 cursor-pointer rounded-md border border-line bg-transparent px-2 py-1 text-sm text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        :aria-label="`Remove ${t.name} ${t.version} from My templates`"
        @click="remove(t)"
      >
        Remove
      </button>
    </li>
  </ul>
</template>
