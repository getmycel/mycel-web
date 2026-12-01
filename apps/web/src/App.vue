<script setup lang="ts">
import {
  type LinkablePage,
  type ReferenceTarget,
  parseBibtex,
  refreshPageLinks,
  setBlockDiagnostics,
  setBlockRenders,
  setCitations,
  setHeadingLooks,
  setRenderedReferences,
  headingNumber,
} from "@mycel/editor";
import { type BlockDoc, type LocatedDiagnostic, locateDiagnostics } from "@mycel/engine";
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import AppDialogs from "./components/dialogs/AppDialogs.vue";
import EditorPane from "./components/editor/EditorPane.vue";
import FormatBubble from "./components/editor/FormatBubble.vue";
import FrontMatter from "./components/editor/FrontMatter.vue";
import PageBacklinks from "./components/editor/PageBacklinks.vue";
import SlashMenu from "./components/editor/SlashMenu.vue";
import AppHeader from "./components/layout/AppHeader.vue";
import SidebarPanel from "./components/page-tree/SidebarPanel.vue";
import PreviewPane from "./components/preview/PreviewPane.vue";
import ActionMenu, { type MenuItem } from "./components/ui/ActionMenu.vue";
import { benchSize } from "./bench";
import { useAnnouncer } from "./composables/useAnnouncer";
import { useBenchmark } from "./composables/useBenchmark";
import { useDesktop } from "./composables/useDesktop";
import { useDocumentSession } from "./composables/useDocumentSession";
import { useDocumentOutline } from "./composables/useDocumentOutline";
import { useEditorSession } from "./composables/useEditorSession";
import { useEngineClient } from "./composables/useEngineClient";
import { useFileDropGuard } from "./composables/useFileDropGuard";
import { useFormatBubble } from "./composables/useFormatBubble";
import { useLibrary } from "./composables/useLibrary";
import { useOnline } from "./composables/useOnline";
import { usePageFiles } from "./composables/usePageFiles";
import { usePreviewJump } from "./composables/usePreviewJump";
import { useSidebarVisibility } from "./composables/useSidebarVisibility";
import { useTemplateState } from "./composables/useTemplateState";
import { useWorkspace } from "./composables/useWorkspace";
import { defaultTemplateEditorStyle } from "./default-template";
import { loadDocumentFonts } from "./document-fonts";
import type { FromWorker } from "./protocol";
import type { ViewMode } from "./types";
import { downloadFile } from "./utils/download";
import { type ImportEntry, exportArchive, fileStem } from "./utils/projectFiles";
import { localStores } from "./storage";

const mode = ref<ViewMode>("split");
const engine = useEngineClient();
const { status, pages, source } = engine;
const workspace = useWorkspace(Boolean(benchSize));
const templates = useTemplateState(engine.send);
const sidebar = useSidebarVisibility();
const announcer = useAnnouncer();
const online = useOnline();
useFileDropGuard();

/** A message worth hearing: shown in the status line and announced. */
function notify(text: string) {
  status.value = text;
  announcer.announce(text);
}
watch(online, (now) =>
  announcer.announce(now ? "Back online." : "Offline. Edits are saved on this device."),
);

function render(delay = 120) {
  engine.scheduleRender(
    () => editor.value?.getJSON() as BlockDoc | undefined,
    delay,
  );
}

const library = useLibrary({ assets: localStores(Boolean(benchSize)).assets, send: engine.send });

const pageFiles = usePageFiles({
  send: engine.send,
  changed: () => render(0),
  workspace: () => workspace.workspace.value,
  inMemory: Boolean(benchSize),
});

const editorSession = useEditorSession({
  currentId: workspace.currentId,
  templateItems: templates.slashItems,
  getTemplate: () => templates.template.value,
  onTemplateSync: () => templates.sync(editor.value),
  render,
  touch: (id, title) => workspace.workspace.value?.touch(id, title),
  resolveImage: pageFiles.resolve,
  addImages: pageFiles.addImages,
  parseTypst: engine.parse,
  onLinkRequest: () => bubble.editLink(),
  onReferenceJump: (path) => void preview.reveal(path),
  linkablePages,
  openPage: openLinkedPage,
  createLinkedPage: (title) => workspace.create(title, workspace.currentPage.value?.parentId ?? null),
  focusToolbar: () => bubble.requestFocus(),
});
const { editor, slash, slashPos } = editorSession;
const bubble = useFormatBubble(editor);
const outline = useDocumentOutline(editor);
/** The contents list with the numbers Typst gave the headings. */
const numberedOutline = computed(() => {
  const printed = new Map(engine.headingLooks.value.headings.map((h) => [h.path.join("."), h.text]));
  return outline.value.map((entry) => ({ ...entry, number: headingNumber(printed.get(entry.path.join(".")) ?? "", entry.text) }));
});

/** The last compile's errors, with the block each points at (for the preview's list). */
const located = shallowRef<LocatedDiagnostic[]>([]);
const previewErrors = computed(() => located.value.filter((d) => d.diagnostic.severity === "error"));

/** Show the compile's diagnostics on their blocks in the editor. */
function showDiagnostics(message: Extract<FromWorker, { type: "rendered" }>) {
  located.value = locateDiagnostics(message.diagnostics, message.spans);
  const ed = editor.value;
  if (!ed) return;
  // While packages or fonts are still arriving, errors may be transient.
  const settled = message.pending === 0;
  setBlockDiagnostics(
    ed,
    settled
      ? located.value.flatMap(({ diagnostic, path }) =>
          path ? [{ path, severity: diagnostic.severity, message: diagnostic.message }] : [],
        )
      : [],
  );
}

// References: `@key` shows the cited work from the page's .bib files.
const citations = shallowRef<readonly ReferenceTarget[]>([]);
watch(
  () => pageFiles.entries.value.filter((file) => file.path.toLowerCase().endsWith(".bib")),
  async (bibs) => {
    const decoder = new TextDecoder();
    const parsed = await Promise.all(
      bibs.map(async (file) => {
        const data = await pageFiles.read(file.path);
        return data ? parseBibtex(decoder.decode(data)) : [];
      }),
    );
    citations.value = parsed.flat();
  },
  { immediate: true },
);
watch([citations, editor], ([list, ed]) => {
  if (ed) setCitations(ed, list);
});

// Headings look as the template sets them (number, font, size); references read as Typst printed them.
watch([engine.headingLooks, editor], ([looks, ed]) => {
  if (ed) setHeadingLooks(ed, looks);
  void loadDocumentFonts([...new Set(looks.headings.flatMap((h) => (h.style ? [h.style.family] : [])))]);
});
watch([engine.renderedReferences, editor], ([refs, ed]) => {
  if (ed) setRenderedReferences(ed, refs);
});

// Math, raw Typst and body-less calls show their part of the page render.
watch([engine.blockRenders, editor], ([renders, ed]) => {
  if (ed) setBlockRenders(ed, renders);
});

/** Ctrl+/ (⌘/) opens the shortcut list; Ctrl+Alt+P (⌘⌥P) shows the caret in the preview. */
function onKeydown(event: KeyboardEvent) {
  const mod = event.ctrlKey || event.metaKey;
  if (mod && !event.altKey && event.key === "/") {
    event.preventDefault();
    dialogs.value?.openShortcuts();
  } else if (mod && event.altKey && !event.shiftKey && event.code === "KeyP") {
    event.preventDefault();
    preview.showCaret();
  }
}

const documentSession = useDocumentSession({
  engine,
  workspace,
  editor: editorSession,
  templates,
  pageFiles,
  library,
  render,
  notify,
});
const preview = usePreviewJump({ mode, editor, send: engine.send, notify, openPage: openLinkedPage });

// ---- Links between pages ----------------------------------------------------

/** Every other page, with where it is, for the `[[` menu. */
function linkablePages(): LinkablePage[] {
  const list = workspace.pageList.value;
  const byId = new Map(list.map((p) => [p.id, p]));
  const location = (parentId: string | null) => {
    const names: string[] = [];
    for (let id = parentId; id && byId.has(id) && names.length < 8; id = byId.get(id)?.parentId ?? null) {
      names.unshift(byId.get(id)?.title ?? "");
    }
    return names.join(" / ") || undefined;
  };
  return list
    .filter((p) => p.kind === "page" && p.id !== workspace.currentId.value)
    .map((p) => ({ id: p.id, title: p.title, location: location(p.parentId) }));
}

/** Open the page a page link points at. */
function openLinkedPage(id: string) {
  if (workspace.get(id)?.kind !== "page") return notify("That page no longer exists.");
  void documentSession.switchTo(id);
}

// Titles and deleted pages show on the links in the open page.
watch([workspace.pageList, editor], ([, ed]) => {
  if (ed) refreshPageLinks(ed);
});
const benchmark = useBenchmark(status, render);
const dialogs = useTemplateRef<InstanceType<typeof AppDialogs>>("dialogs");

const desktop = useDesktop({
  documents: documentSession,
  workspace,
  pageFiles,
  source: engine.source,
  serialize: async () => {
    const ed = editor.value;
    if (!ed) throw new Error("no page is open");
    return engine.serialize(ed.getJSON() as BlockDoc);
  },
  command: onMenuCommand,
  notify,
});

/** File/Edit/View/Page menu items, doing what the same action does in the UI. */
async function onMenuCommand(id: string) {
  const current = workspace.currentId.value;
  const ed = editor.value;
  switch (id) {
    case "new-page":
      await documentSession.addNode(null, "page");
      break;
    case "new-folder":
      await documentSession.addNode(null, "folder");
      break;
    case "new-from-template":
      dialogs.value?.openGallery();
      break;
    case "open":
      await desktop.open();
      break;
    case "import":
      await desktop.importCopy();
      break;
    case "save":
      await desktop.save();
      break;
    case "save-as":
      await desktop.saveAs();
      break;
    case "export-pdf":
      engine.send({ type: "pdf" });
      break;
    case "export-typst":
      if (ed) engine.send({ type: "typst", doc: ed.getJSON() as BlockDoc });
      break;
    case "undo":
      ed?.chain().focus().undo().run();
      break;
    case "redo":
      ed?.chain().focus().redo().run();
      break;
    case "view-edit":
      mode.value = "edit";
      break;
    case "view-split":
      mode.value = "split";
      break;
    case "view-preview":
      mode.value = "preview";
      break;
    case "toggle-sidebar":
      sidebar.toggle();
      break;
    case "show-caret":
      preview.showCaret();
      break;
    case "template-options":
      dialogs.value?.openOptions();
      break;
    case "files":
      dialogs.value?.openFiles();
      break;
    case "fonts":
      dialogs.value?.openFonts();
      break;
    case "star":
      if (current)
        workspace.setStarred(current, !workspace.currentPage.value?.starred);
      break;
    case "delete":
      if (current) await deletePage(current);
      break;
    case "shortcuts":
      dialogs.value?.openShortcuts();
      break;
  }
}

/**
 * The editor's text follows the document: without a template, the default
 * template's options; with one, the body font Typst used (headings follow
 * the template through `HeadingLookExtension`).
 */
const documentLook = computed(() => {
  if (!templates.template.value) return defaultTemplateEditorStyle(templates.optionsTemplate.value.args);
  const family = engine.bodyStyle.value?.family;
  return family ? { style: { "--doc-font": JSON.stringify(family) }, fonts: [family] } : { style: {}, fonts: [] };
});
watch(
  () => documentLook.value.fonts,
  (fonts) => void loadDocumentFonts(fonts),
  { immediate: true },
);

const pageActions = computed<MenuItem[]>(() => [
  { id: "options", label: "Template options" },
  { id: "pdf", label: "Export PDF" },
  { id: "typst", label: "Export .typ" },
  ...(desktop.active
    ? [
        { id: "save", label: "Save to file" },
        { id: "save-as", label: "Save as…" },
      ]
    : []),
  { id: "files", label: "Files…" },
  { id: "fonts", label: "Fonts…" },
  {
    id: "star",
    label: workspace.currentPage.value?.starred
      ? "Remove from starred"
      : "Add to starred",
  },
  { id: "shortcuts", label: "Keyboard shortcuts" },
  { id: "delete", label: "Delete page", danger: true },
]);

async function deletePage(id: string) {
  const target = workspace.get(id);
  if (!target) return;
  if (await dialogs.value?.confirmDelete(target)) await documentSession.deleteNode(id);
}

function onPageAction(action: string) {
  const id = workspace.currentId.value;
  if (action === "options") dialogs.value?.openOptions();
  else if (action === "pdf") engine.send({ type: "pdf" });
  else if (action === "typst" && editor.value)
    engine.send({ type: "typst", doc: editor.value.getJSON() as BlockDoc });
  else if (action === "save") void desktop.save();
  else if (action === "save-as") void desktop.saveAs();
  else if (action === "shortcuts") dialogs.value?.openShortcuts();
  else if (action === "files") dialogs.value?.openFiles();
  else if (action === "fonts") dialogs.value?.openFonts();
  else if (action === "star" && id)
    workspace.setStarred(id, !workspace.currentPage.value?.starred);
  else if (action === "delete" && id) void deletePage(id);
}

// ---- My templates and fonts -----------------------------------------------------

const myTemplates = computed(() =>
  library.packages.value.map((pkg) => ({
    spec: pkg.spec,
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    thumbnailUrl: library.thumbnails.value.get(pkg.spec),
    isTemplate: pkg.isTemplate,
  })),
);

/** Font families the open page names that no loaded font provides (Typst warns about each). */
const missingFonts = computed(() => {
  const prefix = "unknown font family: ";
  const names = engine.diagnostics.value
    .filter((d) => d.message.startsWith(prefix))
    .map((d) => d.message.slice(prefix.length));
  return [...new Set(names)];
});

async function uploadTemplate(entries: ImportEntry[]): Promise<string> {
  const { pkg, skipped } = await library.uploadPackage(entries);
  const left = skipped ? ` (${plural(skipped, "file")} left out)` : "";
  const how = pkg.isTemplate ? "Choose it below to start a page" : `Use it with #import "${pkg.spec}"`;
  // Pages already using it compile again with the new copy.
  render(0);
  return `Added ${pkg.name} ${pkg.version}${left}. ${how}.`;
}

async function addFonts(files: File[]): Promise<string> {
  const added = await library.uploadFonts(files);
  if (!added) throw new Error("none of the files is a .ttf, .otf or .ttc font");
  render(0);
  return `Added ${plural(added, "font file")}.`;
}

// ---- Page files ---------------------------------------------------------------

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

async function removeFiles(paths: string[]) {
  try {
    await pageFiles.remove(paths);
    notify(`Deleted ${paths.length === 1 ? paths[0] : plural(paths.length, "file")}`);
  } catch (error) {
    notify(`Couldn't delete the files: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function addFiles(files: File[]) {
  const paths = await pageFiles.addUploads(files);
  notify(paths.length === 1 ? `Added ${paths[0]}` : `Added ${plural(paths.length, "file")}`);
}

async function downloadPageFile(path: string) {
  const data = await pageFiles.read(path);
  if (data) downloadFile(data, path.split("/").pop() ?? path, "application/octet-stream");
}

// ---- Engine messages --------------------------------------------------------

async function onEngineMessage(message: FromWorker) {
  switch (message.type) {
    case "ready":
      status.value =
        message.backend === "native"
          ? "Engine ready (native)"
          : `Engine ready (${message.fonts} fonts)`;
      engine.markReady(message.backend);
      if (await benchmark.start(message.backend, async () => {
        await documentSession.init();
        await documentSession.createPage("Benchmark");
        return editor.value;
      })) break;
      break;
    case "imported":
      await documentSession.applyImport(message.doc, message.files);
      break;
    case "rendered":
      if (!engine.handleRendered(message)) return;
      showDiagnostics(message);
      benchmark.handleRendered(message);
      break;
    case "catalog":
      templates.handleCatalog(message);
      break;
    case "functions":
      templates.handleFunctions(message);
      break;
    case "typst": {
      const file = exportArchive(workspace.currentPage.value?.title, message.source, await pageFiles.list());
      if (desktop.active) {
        if (await desktop.saveBytes(file.name, file.bytes)) notify(`Exported ${file.name}`);
        break;
      }
      downloadFile(file.bytes, file.name, file.type);
      notify(`Exported ${file.name}`);
      break;
    }
    case "pdf": {
      const title = fileStem(workspace.currentPage.value?.title);
      if (desktop.active) {
        if (await desktop.saveBytes(`${title}.pdf`, message.bytes)) notify(`Exported PDF`);
        break;
      }
      downloadFile(message.bytes, `${title}.pdf`, "application/pdf");
      notify(`Exported PDF (${Math.round(message.bytes.byteLength / 1024)} KB)`);
      break;
    }
    case "jumped":
      void preview.follow(message);
      break;
    case "cursorJumped":
      void preview.caretFound(message);
      break;
    case "error":
      documentSession.cancelTemplate();
      notify(`Error: ${message.message}`);
      break;
  }
}
engine.subscribe(onEngineMessage);

onMounted(async () => {
  window.addEventListener("keydown", onKeydown);
  // Benchmarks use their own in-memory page, created when the engine is ready.
  if (!benchSize) {
    await documentSession.start();
    // Files handed over at launch open last, so they win over the last page.
    await desktop.openPending();
  }
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
  documentSession.dispose();
  library.dispose();
  void workspace.close();
  engine.close();
});
</script>

<template>
  <AppHeader
    v-model:mode="mode"
    :sidebar-open="sidebar.open.value"
    :path="workspace.currentPath.value"
    :current-page="workspace.currentPage.value"
    :status="status"
    :offline="!online"
    :page-actions="pageActions"
    @toggle-sidebar="sidebar.toggle"
    @open-page="documentSession.switchTo"
    @action="onPageAction"
  />

  <div
    class="shell grid min-h-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] shell:grid-cols-[16rem_minmax(0,1fr)] shell:grid-rows-1"
    :class="{ 'shell:grid-cols-[minmax(0,1fr)]': !sidebar.open.value }"
    :data-sidebar="sidebar.open.value ? 'open' : 'closed'"
  >
    <SidebarPanel
      :visible="sidebar.open.value"
      :pages="workspace.pageList.value"
      :current-id="workspace.currentId.value"
      :path="workspace.currentPath.value"
      @open="documentSession.switchTo"
      @add="documentSession.addNode"
      @from-template="dialogs?.openGallery()"
      @import="documentSession.importEntries"
      @rename="documentSession.renameNode"
      @star="(id, starred) => workspace.setStarred(id, starred)"
      @remove="deletePage"
      @move="documentSession.moveNode"
    />

    <main
      id="workspace"
      class="workspace grid min-h-0 grid-cols-1 shell:grid-rows-1"
      :class="mode === 'split' ? 'grid-rows-2 shell:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]' : ''"
      :data-mode="mode"
    >
      <EditorPane
        :editor="editor"
        :source="source"
        :visible="mode !== 'preview'"
        :document-style="documentLook.style"
      >
        <template #before>
          <FrontMatter
            v-if="templates.template.value && editor"
            :template="templates.template.value"
            :outline="numberedOutline"
            :parse="engine.parse"
            :serialize="engine.serialize"
            @save="(args) => templates.saveArgs(args, editor)"
            @jump="preview.reveal"
            @open-options="dialogs?.openOptions()"
          />
        </template>
        <template #after>
          <PageBacklinks :pages="workspace.linkedFrom.value" @open="documentSession.switchTo" />
        </template>
      </EditorPane>

      <!-- Clicking a page jumps to its block; keyboard users have the editor itself. -->
      <PreviewPane
        ref="previewPane"
        :pages="pages"
        :errors="previewErrors"
        :visible="mode !== 'edit'"
        @jump="preview.jump"
        @reveal="preview.reveal"
      />
    </main>
  </div>

  <AppDialogs
    ref="dialogs"
    :pages="workspace.pageList.value"
    :templates="templates.catalog.value"
    :catalog-error="templates.catalogError.value"
    :catalog-saved-at="templates.catalogSavedAt.value"
    :template="templates.optionsTemplate.value"
    :signature="templates.optionsSignature.value"
    :my-templates="myTemplates"
    :upload-template="uploadTemplate"
    :fonts="library.fonts.value"
    :missing-fonts="missingFonts"
    :add-fonts="addFonts"
    @load-catalog="templates.loadCatalog"
    @choose="documentSession.newFromTemplate"
    @remove-template="library.removePackage"
    @remove-font="library.removeFont"
    @save="(args) => templates.saveArgs(args, editor)"
    :files="pageFiles.entries.value"
    :files-used="engine.filesRead.value"
    :resolve-file="pageFiles.resolve"
    :read-file="pageFiles.read"
    @remove-files="removeFiles"
    @add-files="addFiles"
    @download-file="downloadPageFile"
  />
  <!-- Outside the panes: their `contain: strict` would clip a fixed popup. -->
  <SlashMenu
    v-if="slash && editor"
    :state="slash"
    :position="slashPos"
    :editor="editor"
  />
  <FormatBubble
    :bubble="bubble"
    :page-title="(id) => workspace.get(id)?.title"
    @open-page="openLinkedPage"
  />
  <!-- The one live region (useAnnouncer): rendered from the start, so changes are announced. -->
  <p class="announcer sr-only" role="status">{{ announcer.message.value }}</p>
</template>
