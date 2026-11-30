<script setup lang="ts">
import type { BlockDoc } from "@mycel/engine";
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import AppDialogs from "./components/dialogs/AppDialogs.vue";
import EditorPane from "./components/editor/EditorPane.vue";
import SlashMenu from "./components/editor/SlashMenu.vue";
import AppHeader from "./components/layout/AppHeader.vue";
import SidebarPanel from "./components/page-tree/SidebarPanel.vue";
import PreviewPane from "./components/preview/PreviewPane.vue";
import ActionMenu, { type MenuItem } from "./components/ui/ActionMenu.vue";
import { benchSize } from "./bench";
import { useAnnouncer } from "./composables/useAnnouncer";
import { useBenchmark } from "./composables/useBenchmark";
import { useDocumentSession } from "./composables/useDocumentSession";
import { useEditorSession } from "./composables/useEditorSession";
import { useEngineClient } from "./composables/useEngineClient";
import { useFileDropGuard } from "./composables/useFileDropGuard";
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
import { exportArchive, fileStem } from "./utils/projectFiles";

const mode = ref<ViewMode>("split");
const engine = useEngineClient();
const { status, pages, errors, source } = engine;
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

const pageFiles = usePageFiles({
  send: engine.send,
  changed: () => render(0),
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
});
const { editor, slash, slashPos } = editorSession;

const documentSession = useDocumentSession({
  engine,
  workspace,
  editor: editorSession,
  templates,
  pageFiles,
  render,
  notify,
});
const preview = usePreviewJump({ mode, editor, send: engine.send });
const benchmark = useBenchmark(status, render);
const dialogs = useTemplateRef<InstanceType<typeof AppDialogs>>("dialogs");

/** Without a template, the editor follows the default template's text options. */
const documentLook = computed(() =>
  templates.template.value
    ? { style: {}, fonts: [] }
    : defaultTemplateEditorStyle(templates.optionsTemplate.value.args),
);
watch(
  () => documentLook.value.fonts,
  (fonts) => void loadDocumentFonts(fonts),
  { immediate: true },
);

const pageActions = computed<MenuItem[]>(() => [
  { id: "options", label: "Template options" },
  { id: "pdf", label: "Export PDF" },
  { id: "typst", label: "Export .typ" },
  {
    id: "star",
    label: workspace.currentPage.value?.starred
      ? "Remove from starred"
      : "Add to starred",
  },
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
  else if (action === "star" && id)
    workspace.setStarred(id, !workspace.currentPage.value?.starred);
  else if (action === "delete" && id) void deletePage(id);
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
      downloadFile(file.bytes, file.name, file.type);
      notify(`Exported ${file.name}`);
      break;
    }
    case "pdf": {
      const title = fileStem(workspace.currentPage.value?.title);
      downloadFile(message.bytes, `${title}.pdf`, "application/pdf");
      notify(`Exported PDF (${Math.round(message.bytes.byteLength / 1024)} KB)`);
      break;
    }
    case "jumped":
      void preview.follow(message);
      break;
    case "error":
      documentSession.cancelTemplate();
      notify(`Error: ${message.message}`);
      break;
  }
}
engine.subscribe(onEngineMessage);

onMounted(async () => {
  // Benchmarks use their own in-memory page, created when the engine is ready.
  if (!benchSize) await documentSession.start();
});

onBeforeUnmount(() => {
  documentSession.dispose();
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
      />

      <!-- Clicking a page jumps to its block; keyboard users have the editor itself. -->
      <PreviewPane
        ref="previewPane"
        :pages="pages"
        :errors="errors"
        :visible="mode !== 'edit'"
        @jump="preview.jump"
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
    @load-catalog="templates.loadCatalog"
    @choose="documentSession.newFromTemplate"
    @save="(args) => templates.saveArgs(args, editor)"
  />
  <!-- Outside the panes: their `contain: strict` would clip a fixed popup. -->
  <SlashMenu
    v-if="slash && editor"
    :state="slash"
    :position="slashPos"
    :editor="editor"
  />
  <!-- The one live region (useAnnouncer): rendered from the start, so changes are announced. -->
  <p class="announcer sr-only" role="status">{{ announcer.message.value }}</p>
</template>
