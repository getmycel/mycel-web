<script setup lang="ts">
/** Global dialogs: template gallery, template options, delete confirmation, page files, the Library (templates, fonts, plugins) and shortcut help. */
import type { TemplateAttr } from "@mycel/editor";
import type { FunctionInfo, TemplateEntry } from "@mycel/engine";
import type { LibraryFont, PageMeta } from "@mycel/store";
import { computed, ref, useTemplateRef } from "vue";
import TemplateGallery, { type MyTemplate } from "../templates/TemplateGallery.vue";
import TemplateOptions from "../templates/TemplateOptions.vue";
import ConfirmDialog, { type Choice } from "../ui/ConfirmDialog.vue";
import type { PageFileEntry } from "../../composables/usePageFiles";
import type { ImportEntry } from "../../utils/projectFiles";
import LibraryDialog, { type LibraryTab } from "./LibraryDialog.vue";
import PageFilesDialog from "./PageFilesDialog.vue";
import ShortcutsDialog from "./ShortcutsDialog.vue";
import ExportDialog, { type ExportFormat } from "./ExportDialog.vue";
import StarterDialog from "./StarterDialog.vue";
import type { TemplateChoice } from "@mycel/engine";

const props = defineProps<{
  pages: readonly PageMeta[];
  templates: readonly TemplateEntry[] | undefined;
  catalogError: string | undefined;
  /** When the catalog was saved, if it's the offline copy. */
  catalogSavedAt: number | undefined;
  /** The workspace's own templates: chosen in `TemplateGallery`, managed in the Library. */
  myTemplates: readonly MyTemplate[];
  uploadTemplate: (entries: ImportEntry[]) => Promise<string>;
  /** The workspace's fonts and the families the open page lacks (see `LibraryDialog`). */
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
  /** The format chosen in the Export dialog, as its command id. */
  export: [format: ExportFormat];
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
const askDialog = useTemplateRef<InstanceType<typeof ConfirmDialog>>("askDialog");
const shortcutsDialog = useTemplateRef<InstanceType<typeof ShortcutsDialog>>("shortcutsDialog");
const exportDialog = useTemplateRef<InstanceType<typeof ExportDialog>>("exportDialog");
const starterDialog = useTemplateRef<InstanceType<typeof StarterDialog>>("starterDialog");

/** Which of a template's starters to begin with; `null` when cancelled. */
function chooseStarter(spec: string, starters: readonly TemplateChoice[]): Promise<string | null> {
  return starterDialog.value?.pick(spec, starters) ?? Promise.resolve(null);
}
const filesDialog = useTemplateRef<InstanceType<typeof PageFilesDialog>>("filesDialog");
const libraryDialog = useTemplateRef<InstanceType<typeof LibraryDialog>>("libraryDialog");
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

/** The question `askDialog` shows now. */
const question = ref<{ title: string; message: string; ok: string; alternative?: string }>({ title: "", message: "", ok: "" });
/** Questions wait for the one before them: a modal dialog can't be opened twice. */
let asking: Promise<unknown> = Promise.resolve();

/**
 * Ask a yes/no question in the app (the desktop app's "file changed on disk"
 * and "unsaved changes" prompts); `true` when the user chooses `ok`.
 */
function confirm(message: string, ok: string, title: string): Promise<boolean> {
  return choose(message, ok, undefined, title).then((choice) => choice === "confirm");
}

/** Like `confirm`, with a third button between the two (`"alternative"`), e.g. Save / Don't save / Cancel. */
function choose(message: string, ok: string, alternative: string | undefined, title: string): Promise<Choice> {
  const answer = asking.then(async () => {
    question.value = { title, message, ok, alternative };
    return (await askDialog.value?.choose()) ?? "cancel";
  });
  asking = answer.catch(() => undefined);
  return answer;
}

async function confirmDelete(target: PageMeta): Promise<boolean> {
  deleting.value = target;
  const agreed = await deleteDialog.value?.ask();
  deleting.value = undefined;
  return agreed ?? false;
}

function openExport() {
  exportDialog.value?.open();
}

function openShortcuts() {
  shortcutsDialog.value?.open();
}

function openFiles() {
  filesDialog.value?.open();
}

/** The Library on `tab`, or on the tab used last. */
function openLibrary(tab?: LibraryTab) {
  void libraryDialog.value?.open(tab);
}

function openFonts() {
  openLibrary("fonts");
}

function openPlugins() {
  openLibrary("plugins");
}

defineExpose({ chooseStarter, openGallery, openOptions, openExport, openShortcuts, openFiles, openLibrary, openFonts, openPlugins, confirmDelete, confirm, choose });
</script>

<template>
  <TemplateGallery
    ref="gallery"
    :templates="props.templates"
    :error="props.catalogError"
    :saved-at="props.catalogSavedAt"
    :mine="props.myTemplates"
    @open="emit('loadCatalog')"
    @choose="(spec) => emit('choose', spec)"
    @manage="openLibrary('templates')"
  />
  <TemplateOptions
    ref="optionsDialog"
    :template="props.template"
    :signature="props.signature"
    @save="(args) => emit('save', args)"
  />
  <ConfirmDialog
    ref="askDialog"
    class="ask-dialog"
    :title="question.title"
    :confirm-label="question.ok"
    :alternative-label="question.alternative"
  >
    <p class="m-0">{{ question.message }}</p>
  </ConfirmDialog>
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
  <LibraryDialog
    ref="libraryDialog"
    :my-templates="props.myTemplates"
    :upload-template="props.uploadTemplate"
    :fonts="props.fonts"
    :missing-fonts="props.missingFonts"
    :add-fonts="props.addFonts"
    @remove-template="(spec) => emit('removeTemplate', spec)"
    @remove-font="(key) => emit('removeFont', key)"
  />
  <ShortcutsDialog ref="shortcutsDialog" />
  <ExportDialog ref="exportDialog" @export="(format) => emit('export', format)" />
  <StarterDialog ref="starterDialog" />
</template>
