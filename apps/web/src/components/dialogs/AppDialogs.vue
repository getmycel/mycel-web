<script setup lang="ts">
/** Global dialogs: template gallery, template options, delete confirmation, page files, fonts and shortcut help. */
import type { TemplateAttr } from "@mycel/editor";
import type { FunctionInfo, TemplateEntry } from "@mycel/engine";
import type { LibraryFont, PageMeta } from "@mycel/store";
import { computed, ref, useTemplateRef } from "vue";
import TemplateGallery, { type MyTemplate } from "../templates/TemplateGallery.vue";
import TemplateOptions from "../templates/TemplateOptions.vue";
import ConfirmDialog from "../ui/ConfirmDialog.vue";
import type { PageFileEntry } from "../../composables/usePageFiles";
import type { ImportEntry } from "../../utils/projectFiles";
import FontsDialog from "./FontsDialog.vue";
import PageFilesDialog from "./PageFilesDialog.vue";
import PluginsDialog from "./PluginsDialog.vue";
import ShortcutsDialog from "./ShortcutsDialog.vue";

const props = defineProps<{
  pages: readonly PageMeta[];
  templates: readonly TemplateEntry[] | undefined;
  catalogError: string | undefined;
  /** When the catalog was saved, if it's the offline copy. */
  catalogSavedAt: number | undefined;
  /** The workspace's own templates (see `TemplateGallery`). */
  myTemplates: readonly MyTemplate[];
  uploadTemplate: (entries: ImportEntry[]) => Promise<string>;
  /** The workspace's fonts and the families the open page lacks (see `FontsDialog`). */
  fonts: readonly LibraryFont[];
  missingFonts: readonly string[];
  addFonts: (files: File[]) => Promise<string>;
  /** The template the options form edits (Mycel's default one without a template). */
  template: TemplateAttr;
  signature: FunctionInfo | undefined;
  /** The open page's files and which the document uses (see `PageFilesDialog`). */
  files: readonly PageFileEntry[];
  filesUsed: ReadonlySet<string> | null;
  resolveFile: (path: string) => Promise<string | undefined>;
  readFile: (path: string) => Promise<Uint8Array<ArrayBuffer> | undefined>;
}>();
const emit = defineEmits<{
  loadCatalog: [];
  choose: [spec: string];
  removeTemplate: [spec: string];
  removeFont: [key: string];
  save: [args: TemplateAttr["args"]];
  removeFiles: [paths: string[]];
  addFiles: [files: File[]];
  downloadFile: [path: string];
}>();

const gallery = useTemplateRef<InstanceType<typeof TemplateGallery>>("gallery");
const optionsDialog = useTemplateRef<InstanceType<typeof TemplateOptions>>("optionsDialog");
const deleteDialog = useTemplateRef<InstanceType<typeof ConfirmDialog>>("deleteDialog");
const shortcutsDialog = useTemplateRef<InstanceType<typeof ShortcutsDialog>>("shortcutsDialog");
const filesDialog = useTemplateRef<InstanceType<typeof PageFilesDialog>>("filesDialog");
const fontsDialog = useTemplateRef<InstanceType<typeof FontsDialog>>("fontsDialog");
const pluginsDialog = useTemplateRef<InstanceType<typeof PluginsDialog>>("pluginsDialog");
const deleting = ref<PageMeta>();

/** Descendants of the page being deleted, plus the page itself. */
const deletingCount = computed(() => {
  const target = deleting.value;
  if (!target) return 0;
  const within = (p: PageMeta): boolean => {
    let parent = p.parentId;
    for (let i = 0; parent && i < 64; i++) {
      if (parent === target.id) return true;
      parent = props.pages.find((q) => q.id === parent)?.parentId ?? null;
    }
    return false;
  };
  return props.pages.filter(within).length;
});

function openGallery() {
  gallery.value?.open();
}

function openOptions() {
  optionsDialog.value?.open();
}

async function confirmDelete(target: PageMeta): Promise<boolean> {
  deleting.value = target;
  const agreed = await deleteDialog.value?.ask();
  deleting.value = undefined;
  return agreed ?? false;
}

function openShortcuts() {
  shortcutsDialog.value?.open();
}

function openFiles() {
  filesDialog.value?.open();
}

function openFonts() {
  fontsDialog.value?.open();
}

function openPlugins() {
  pluginsDialog.value?.open();
}

defineExpose({ openGallery, openOptions, openShortcuts, openFiles, openFonts, openPlugins, confirmDelete });
</script>

<template>
  <TemplateGallery
    ref="gallery"
    :templates="props.templates"
    :error="props.catalogError"
    :saved-at="props.catalogSavedAt"
    :mine="props.myTemplates"
    :upload="props.uploadTemplate"
    @open="emit('loadCatalog')"
    @choose="(spec) => emit('choose', spec)"
    @remove="(spec) => emit('removeTemplate', spec)"
  />
  <TemplateOptions
    ref="optionsDialog"
    :template="props.template"
    :signature="props.signature"
    @save="(args) => emit('save', args)"
  />
  <ConfirmDialog
    ref="deleteDialog"
    :title="deleting?.kind === 'folder' ? 'Delete this folder?' : 'Delete this page?'"
    :confirm-label="deleting?.kind === 'folder' ? 'Delete folder' : 'Delete page'"
    :cancel-label="deleting?.kind === 'folder' ? 'Keep folder' : 'Keep page'"
  >
    <p>
      <strong>{{ deleting?.title || "Untitled" }}</strong>
      <template v-if="deletingCount">
        and the {{ deletingCount }}
        {{ deletingCount === 1 ? "item" : "items" }} inside it</template
      >
      will be removed from this device.
    </p>
  </ConfirmDialog>
  <PageFilesDialog
    ref="filesDialog"
    :entries="props.files"
    :used="props.filesUsed"
    :resolve="props.resolveFile"
    :read="props.readFile"
    @remove="(paths) => emit('removeFiles', paths)"
    @add="(files) => emit('addFiles', files)"
    @download="(path) => emit('downloadFile', path)"
  />
  <FontsDialog
    ref="fontsDialog"
    :fonts="props.fonts"
    :missing="props.missingFonts"
    :add="props.addFonts"
    @remove="(key) => emit('removeFont', key)"
  />
  <ShortcutsDialog ref="shortcutsDialog" />
  <PluginsDialog ref="pluginsDialog" />
</template>
