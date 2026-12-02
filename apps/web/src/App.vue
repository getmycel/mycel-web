<script setup lang="ts">
/**
 * The app shell: one workspace, one sidebar and header, and one or two editor
 * panes side by side. Each pane owns its page, engine and view mode; the
 * header, dialogs and menus act on the focused pane.
 */
import type { BlockDoc } from "@mycel/engine";
import type { PageMeta } from "@mycel/store";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  onUnmounted,
  provide,
  shallowRef,
  useTemplateRef,
  watch,
} from "vue";
import { benchSize } from "./bench";
import AppDialogs from "./components/dialogs/AppDialogs.vue";
import AppHeader from "./components/layout/AppHeader.vue";
import BlockedHostPrompt from "./components/layout/BlockedHostPrompt.vue";
import MissingFontsNotice from "./components/layout/MissingFontsNotice.vue";
import SidebarPanel from "./components/page-tree/SidebarPanel.vue";
import DesktopLayout from "./layouts/DesktopLayout.vue";
import MobileLayout from "./layouts/MobileLayout.vue";
import { layoutKind } from "./composables/useLayoutKind";
import { type PaneHandle, WorkspaceContextKey } from "./components/pane/context";
import PageView from "./components/pane/PageView.vue";
import SplitDivider from "./components/pane/SplitDivider.vue";
import type { MenuItem } from "./components/ui/ActionMenu.vue";
import { useAnnouncer } from "./composables/useAnnouncer";
import { useDesktop } from "./composables/useDesktop";
import { useFileDropGuard } from "./composables/useFileDropGuard";
import { useLibrary } from "./composables/useLibrary";
import { useOnline } from "./composables/useOnline";
import { usePlugins } from "./composables/usePlugins";
import { useOpenPages } from "./composables/useOpenPages";
import { useSidebarVisibility } from "./composables/useSidebarVisibility";
import { useSplitLayout } from "./composables/useSplitLayout";
import { useTemplateCatalog } from "./composables/useTemplateCatalog";
import { useWorkspace } from "./composables/useWorkspace";
import { useWorkspaceActions } from "./composables/useWorkspaceActions";
import { FILE_MENU, PAGE_MENU, WORKSPACE_MENU, menuItems } from "./commands";
import { defaultTemplateAttr } from "./default-template";
import { localStores } from "./storage";
import type { ViewMode } from "./types";
import { downloadFile } from "./utils/download";
import { type ImportEntry, fileStem } from "./utils/projectFiles";

const workspace = useWorkspace(Boolean(benchSize));
const library = useLibrary({ assets: localStores(Boolean(benchSize)).assets });
// Fetches a document was refused are retried once permissions change.
const plugins = usePlugins({ onChange: () => renderAll() });
const openPages = useOpenPages();
const layout = useSplitLayout();
const { panes: slots, focusedKey, ratio, split } = layout;
const catalog = useTemplateCatalog((message) => focusedPane.value?.engine.send(message));
const sidebar = useSidebarVisibility();
/** Phone or desktop chrome, chosen once (see `useLayoutKind`). */
const mobile = layoutKind() === "mobile";
document.documentElement.dataset.layout = mobile ? "mobile" : "desktop";
/** On a phone there's no room for split mode: a page left in it shows its editor. */
const shownMode = (mode: ViewMode): ViewMode => (mobile && mode === "split" ? "edit" : mode);
const announcer = useAnnouncer();
const online = useOnline();
useFileDropGuard();

/** The panes that have mounted, by layout key. */
const handles = shallowRef(new Map<number, PaneHandle>());
const focusedPane = computed(() => handles.value.get(layout.focused.value.key));
const focusedPageId = computed(() => focusedPane.value?.documents.pageId.value);
const focusedPage = computed(() => {
  const id = focusedPageId.value;
  // Read the list, not the workspace map: titles change with page content.
  return id ? workspace.pageList.value.find((page) => page.id === id) : undefined;
});
/** Containers of the focused pane's page, outermost first. */
const focusedPath = computed(() => {
  const byId = new Map(workspace.pageList.value.map((page) => [page.id, page]));
  const path: PageMeta[] = [];
  let parent = focusedPage.value?.parentId ?? null;
  while (parent && byId.has(parent) && path.length < 64) {
    const node = byId.get(parent);
    if (!node) break;
    path.unshift(node);
    parent = node.parentId;
  }
  return path;
});

/** The status line shows the focused pane's compile; startup uses the fallback. */
const appStatus = shallowRef("Loading engine…");
const status = computed(() => focusedPane.value?.engine.status.value ?? appStatus.value);

/** A message worth hearing: shown in the status line and announced. */
function notify(text: string) {
  appStatus.value = text;
  const pane = focusedPane.value;
  if (pane) pane.engine.status.value = text;
  announcer.announce(text);
}
watch(online, (now) =>
  announcer.announce(now ? "Back online." : "Offline. Edits are saved on this device."),
);

function register(key: number, pane: PaneHandle): () => void {
  handles.value = new Map(handles.value).set(key, pane);
  return () => {
    const next = new Map(handles.value);
    next.delete(key);
    handles.value = next;
  };
}

/** The workspace and its library, for anything that can run before startup ends. */
let readyPromise: Promise<void> | undefined;
function ready(): Promise<void> {
  readyPromise ??= (async () => {
    const ws = await workspace.init();
    plugins.attach(ws);
    await library
      .attach(ws)
      .catch((error) => notify(`Couldn't load My templates: ${String(error)}`));
  })();
  return readyPromise;
}

/** Compile every pane again (the library changed). */
function renderAll(delay = 0) {
  for (const pane of handles.value.values()) pane.render(delay);
}

const actions = useWorkspaceActions({
  workspace,
  focused: () => focusedPane.value,
  panes: () => [...handles.value.values()],
  notify,
});

/** The pane the user is working in; the header and tree follow it. */
function focusPane(key: number) {
  layout.focus(key);
  const page = handles.value.get(key)?.documents.pageId.value;
  if (page) workspace.select(page);
}

function setPaneMode(key: number, mode: ViewMode) {
  layout.setMode(key, mode);
}

function setFocusedMode(mode: ViewMode) {
  layout.setMode(layout.focused.value.key, mode);
}

/** Open a page in the focused pane (sidebar, breadcrumbs, Recent). */
function openPage(id: string) {
  if (workspace.get(id)?.kind !== "page") return;
  void focusedPane.value?.documents.open(id);
}

/** The second pane, mounted and ready for its page. */
async function paneHandle(key: number): Promise<PaneHandle | undefined> {
  for (let i = 0; i < 4; i++) {
    const pane = handles.value.get(key);
    if (pane) return pane;
    await nextTick();
  }
  return handles.value.get(key);
}

/** Open `id` beside the focused pane (or in the other pane when split). */
async function openToSide(id: string) {
  if (workspace.get(id)?.kind !== "page") return;
  const key = layout.openSecond();
  layout.focus(key);
  await nextTick();
  const pane = await paneHandle(key);
  if (pane) await pane.documents.open(id);
}

/**
 * Ctrl/⌘+\: split the view (the current page on both sides); when already
 * split, move to the other pane.
 */
function toggleSplit() {
  if (split.value) {
    const other = slots.value.find((pane) => pane.key !== focusedKey.value);
    if (other) focusPane(other.key);
    return;
  }
  const id = focusedPane.value?.documents.pageId.value;
  if (id) {
    void openToSide(id);
    return;
  }
  const key = layout.openSecond();
  layout.focus(key);
}

function closePane(key: number) {
  const others = slots.value.filter((pane) => pane.key !== key);
  if (!others.length) return;
  layout.close(key);
  const next = others[0];
  if (!next) return;
  if (layout.focusedKey.value !== next.key) layout.focus(next.key);
  const page = handles.value.get(next.key)?.documents.pageId.value;
  if (page) workspace.select(page);
}

function importEntries(entries: ImportEntry[]) {
  void focusedPane.value?.documents.importEntries(entries);
}

const dialogs = useTemplateRef<InstanceType<typeof AppDialogs>>("dialogs");

async function saveExport(name: string, bytes: Uint8Array<ArrayBuffer>, type: string) {
  const pdf = type === "application/pdf";
  if (desktop.active) {
    if (await desktop.saveBytes(name, bytes)) notify(pdf ? "Exported PDF" : `Exported ${name}`);
    return;
  }
  downloadFile(bytes, name, type);
  notify(pdf ? `Exported PDF (${Math.round(bytes.byteLength / 1024)} KB)` : `Exported ${name}`);
}

function openOptions() {
  dialogs.value?.openOptions();
}

provide(WorkspaceContextKey, {
  workspace,
  library,
  plugins,
  openPages,
  catalog,
  ready,
  notify,
  saveExport,
  chooseStarter: (spec, starters) => dialogs.value?.chooseStarter(spec, starters) ?? Promise.resolve(null),
  openOptions,
  register,
});

const desktop = useDesktop({
  pane: () => focusedPane.value,
  panes: () => [...handles.value.values()],
  workspace,
  ready,
  serialize: async () => {
    const pane = focusedPane.value;
    const editor = pane?.editor.value;
    if (!pane || !editor) throw new Error("no page is open");
    return pane.engine.serialize(editor.getJSON() as BlockDoc);
  },
  confirm: (message, ok, title) => dialogs.value?.confirm(message, ok, title) ?? Promise.resolve(false),
  choose: (message, ok, alternative, title) =>
    dialogs.value?.choose(message, ok, alternative, title) ?? Promise.resolve("cancel" as const),
  removePage: (id) => actions.deleteNode(id),
  command: onMenuCommand,
  notify,
});

// Follow the focused pane's page in the workspace (the sidebar and title use it).
watch(
  focusedPageId,
  (id) => {
    if (id) workspace.select(id);
  },
  { immediate: true },
);

// ---- Startup and the remembered layout ---------------------------------------

const started = shallowRef(false);

function saveLayout() {
  if (!started.value) return;
  const pages = new Map<number, string | undefined>();
  for (const [key, pane] of handles.value) pages.set(key, pane.documents.pageId.value);
  layout.save(pages);
}

watch(
  () => [
    slots.value.map((pane) => `${pane.key}:${pane.mode}`).join(","),
    focusedKey.value,
    [...handles.value]
      .map(([key, pane]) => `${key}:${pane.documents.pageId.value ?? ""}`)
      .join(","),
  ],
  () => saveLayout(),
);

/** Restore the panes' pages, or start the first run with the sample pages. */
async function startPanes() {
  await ready();
  const ws = workspace.workspace.value;
  if (!ws) return;
  const shown = slots.value;

  const first = shown[0] ? await paneHandle(shown[0].key) : undefined;
  if (first && !first.documents.pageId.value) {
    const saved = layout.saved?.panes[0]?.page;
    const candidates = [saved, workspace.lastPage(), workspace.recent(1)[0]?.id];
    const remembered = candidates.find(
      (id): id is string => !!id && ws.get(id)?.kind === "page",
    );
    if (remembered) await first.documents.open(remembered);
    else if (!workspace.pageList.value.some((page) => page.kind === "page")) {
      await first.documents.createSamples();
    } else {
      const recent = workspace.recent(1)[0]?.id;
      if (recent) await first.documents.open(recent);
    }
  }

  if (shown[1]) {
    const second = await paneHandle(shown[1].key);
    if (second && !second.documents.pageId.value) {
      const saved = layout.saved?.panes[1]?.page;
      const page = saved && ws.get(saved)?.kind === "page" ? saved : first?.documents.pageId.value;
      if (page) await second.documents.open(page);
    }
  }

  started.value = true;
  saveLayout();
}

// ---- Page files and the library ---------------------------------------------

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const pageFileEntries = computed(() => focusedPane.value?.pageFiles.entries.value ?? []);
const filesUsed = computed(() => focusedPane.value?.engine.filesRead.value ?? null);

async function removeFiles(paths: string[]) {
  const pane = focusedPane.value;
  if (!pane) return;
  try {
    await pane.pageFiles.remove(paths);
    notify(`Deleted ${paths.length === 1 ? paths[0] : plural(paths.length, "file")}`);
  } catch (error) {
    notify(`Couldn't delete the files: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function addFiles(files: File[]) {
  const pane = focusedPane.value;
  if (!pane) return;
  const paths = await pane.pageFiles.addUploads(files);
  notify(paths.length === 1 ? `Added ${paths[0]}` : `Added ${plural(paths.length, "file")}`);
}

async function downloadPageFile(path: string) {
  const data = await focusedPane.value?.pageFiles.read(path);
  if (data) downloadFile(data, path.split("/").pop() ?? path, "application/octet-stream");
}

/** The files dialog's readers: empty answers while no pane is focused. */
function resolvePageFile(path: string) {
  return focusedPane.value ? focusedPane.value.pageFiles.resolve(path) : Promise.resolve(undefined);
}
function readPageFile(path: string) {
  return focusedPane.value ? focusedPane.value.pageFiles.read(path) : Promise.resolve(undefined);
}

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

/** Font families the focused page names that no loaded font provides. */
const missingFonts = computed(() => {
  const prefix = "unknown font family: ";
  const names = (focusedPane.value?.engine.diagnostics.value ?? [])
    .filter((d) => d.message.startsWith(prefix))
    .map((d) => d.message.slice(prefix.length));
  return [...new Set(names)];
});

async function uploadTemplate(entries: ImportEntry[]): Promise<string> {
  const { pkg, skipped } = await library.uploadPackage(entries);
  const left = skipped ? ` (${plural(skipped, "file")} left out)` : "";
  const how = pkg.isTemplate ? "Start a page from it with From template" : `Use it with #import "${pkg.spec}"`;
  // Pages already using it compile again with the new copy.
  renderAll(0);
  return `Added ${pkg.name} ${pkg.version}${left}. ${how}.`;
}

async function addFonts(files: File[]): Promise<string> {
  const added = await library.uploadFonts(files);
  if (!added) throw new Error("none of the files is a .ttf, .otf or .ttc font");
  renderAll(0);
  return `Added ${plural(added, "font file")}.`;
}

// ---- Header and menus --------------------------------------------------------

const optionsTemplate = computed(
  () => focusedPane.value?.templates.optionsTemplate.value ?? defaultTemplateAttr([]),
);
const optionsSignature = computed(() => focusedPane.value?.templates.optionsSignature.value);

/** The page menu (⋯) and the workspace menu (Mycel ▾), from `commands.ts`. */
/** An open file's menu has Close instead of Delete: closing never touches the file. */
const pageActions = computed<MenuItem[]>(() => menuItems(focusedPage.value?.file ? FILE_MENU : PAGE_MENU));

/** The workspace's own pages (the tree) and the files on disk open as pages. */
const workspacePages = computed(() => workspace.pageList.value.filter((page) => !page.file));
const openFiles = computed(() => {
  const name = (path: string | null) => (path ?? "").slice((path ?? "").lastIndexOf("/") + 1);
  return workspace.pageList.value.filter((page) => page.file).sort((a, b) => name(a.file).localeCompare(name(b.file)));
});
/** What the header shows about the open file: its name, folder and whether it's saved. */
const fileBadge = computed(() => {
  const path = focusedPage.value?.file;
  if (!path) return undefined;
  const cut = path.lastIndexOf("/");
  return { path, name: path.slice(cut + 1), folder: path.slice(0, cut) || "/", dirty: desktop.dirty.value };
});

function onFileAction(id: string, action: "close-file" | "show-in-folder" | "move-into-workspace") {
  if (action === "close-file") void desktop.closeFile(id);
  else if (action === "show-in-folder") void desktop.showInFolder(id);
  else void desktop.moveIntoWorkspace(id);
}
const workspaceActions: MenuItem[] = menuItems(WORKSPACE_MENU);

async function deletePage(id: string) {
  const target = workspace.get(id);
  if (!target) return;
  if (await dialogs.value?.confirmDelete(target)) await actions.deleteNode(id);
}

/**
 * Every command, by its id (`commands.ts`, the desktop menu's ids): from
 * the page and workspace menus, the star button and the desktop menu bar.
 */
async function onMenuCommand(id: string) {
  const pane = focusedPane.value;
  const editor = pane?.editor.value;
  const page = focusedPageId.value;
  switch (id) {
    case "new-page":
      await actions.addNode(null, "page");
      break;
    case "new-folder":
      await actions.addNode(null, "folder");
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
      // A deferred compile (edit mode) goes first; the host waits for it.
      pane?.engine.flushRender();
      pane?.engine.send({ type: "pdf" });
      break;
    case "export":
      dialogs.value?.openExport();
      break;
    case "export-mycel":
      pane?.engine.flushRender();
      pane?.engine.send({ type: "bundle" });
      break;
    case "export-html":
      pane?.engine.flushRender();
      pane?.engine.send({ type: "html" });
      break;
    case "export-typst":
      if (editor) pane?.engine.send({ type: "typst", doc: editor.getJSON() as BlockDoc });
      break;
    case "undo":
      editor?.chain().focus().undo().run();
      break;
    case "redo":
      editor?.chain().focus().redo().run();
      break;
    case "view-edit":
      setFocusedMode("edit");
      break;
    case "view-split":
      setFocusedMode("split");
      break;
    case "view-preview":
      setFocusedMode("preview");
      break;
    case "toggle-sidebar":
      sidebar.toggle();
      break;
    case "show-caret":
      pane?.preview.showCaret();
      break;
    case "toggle-split":
      toggleSplit();
      break;
    case "open-to-side":
      if (focusedPageId.value) await openToSide(focusedPageId.value);
      break;
    case "template-options":
      dialogs.value?.openOptions();
      break;
    case "files":
      dialogs.value?.openFiles();
      break;
    case "library":
      dialogs.value?.openLibrary();
      break;
    case "fonts":
      dialogs.value?.openFonts();
      break;
    case "plugins":
      dialogs.value?.openPlugins();
      break;
    case "about":
      notify(`Mycel ${__APP_VERSION__}, a Typst-native workspace.`);
      break;
    case "star":
      if (page) workspace.setStarred(page, !focusedPage.value?.starred);
      break;
    case "delete":
      if (page) await deletePage(page);
      break;
    case "close-file":
    case "show-in-folder":
    case "move-into-workspace":
      if (page) onFileAction(page, id);
      break;
    case "shortcuts":
      dialogs.value?.openShortcuts();
      break;
  }
}

/** Ctrl+/ (⌘/) opens the shortcut list; Ctrl+Alt+P (⌘⌥P) shows the caret in the preview. */
function onKeydown(event: KeyboardEvent) {
  const mod = event.ctrlKey || event.metaKey;
  // By character for "/" (Shift+7 on Nordic layouts); "\" also by physical key
  // (the US key; on layouts where "\" needs AltGr the character still matches).
  if (mod && !event.altKey && event.key === "/") {
    event.preventDefault();
    dialogs.value?.openShortcuts();
  } else if (mod && event.altKey && !event.shiftKey && event.code === "KeyP") {
    event.preventDefault();
    focusedPane.value?.preview.showCaret();
  } else if (mod && ((!event.altKey && !event.shiftKey && event.code === "Backslash") || event.key === "\\")) {
    event.preventDefault();
    toggleSplit();
  }
}

onMounted(async () => {
  window.addEventListener("keydown", onKeydown);
  // Benchmarks use their own in-memory page, created when the engine is ready.
  if (!benchSize) {
    await startPanes();
    // Files handed over at launch open last, so they win over the last page.
    await desktop.openPending();
  }
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
});

onUnmounted(() => {
  library.dispose();
  void workspace.close();
});

/** The grid columns: one pane, or two with the divider between them. */
const workspaceStyle = computed(() =>
  split.value
    ? {
        gridTemplateColumns: `minmax(0, ${ratio.value}fr) auto minmax(0, ${1 - ratio.value}fr)`,
      }
    : undefined,
);
</script>

<template>
  <component
    :is="mobile ? MobileLayout : DesktopLayout"
    v-bind="
      mobile
        ? {
            currentPage: focusedPage,
            status,
            offline: !online,
            pageActions,
            workspaceActions,
            mode: shownMode(layout.focused.value.mode),
            'onUpdate:mode': setFocusedMode,
            onAction: (id: string) => void onMenuCommand(id),
            onToggleStar: () => void onMenuCommand('star'),
          }
        : { sidebarOpen: sidebar.open.value }
    "
  >
    <template #header>
      <AppHeader
          :sidebar-open="sidebar.open.value"
          :path="focusedPath"
          :current-page="focusedPage"
          :file="fileBadge"
          :status="status"
          :offline="!online"
          :page-actions="pageActions"
          :workspace-actions="workspaceActions"
          :split="split"
          :mode="shownMode(layout.focused.value.mode)"
          @toggle-sidebar="sidebar.toggle"
          @open-page="openPage"
          @action="(id) => void onMenuCommand(id)"
          @toggle-star="void onMenuCommand('star')"
          @split="toggleSplit"
          @update:mode="setFocusedMode"
        />
    </template>
    <template #notices>
      <BlockedHostPrompt />
      <MissingFontsNotice :missing="missingFonts" @add-font="void onMenuCommand('fonts')" />
    </template>
    <template #sidebar>
      <SidebarPanel
            :visible="mobile || sidebar.open.value"
            :class="mobile ? 'max-h-none! flex-1 border-b-0!' : ''"
            :pages="workspacePages"
            :files="openFiles"
            :dirty-id="desktop.dirty.value ? focusedPageId : undefined"
            :current-id="focusedPageId"
            :path="focusedPath"
            @open="openPage"
            @file-action="onFileAction"
            @open-to-side="openToSide"
            @add="actions.addNode"
            @from-template="dialogs?.openGallery()"
            @import="importEntries"
            @rename="actions.renameNode"
            @star="(id, starred) => workspace.setStarred(id, starred)"
            @remove="deletePage"
            @move="actions.moveNode"
          />
    </template>
      <main
        id="workspace"
        class="workspace grid min-h-0 min-w-0 grid-cols-1"
        :class="split ? 'max-shell:flex max-shell:flex-col' : ''"
        :style="workspaceStyle"
        :data-panes="slots.length"
      >
        <template v-for="(pane, index) in slots" :key="pane.key">
          <PageView
            :pane-key="pane.key"
            :split="split"
            :focused="focusedKey === pane.key"
            :benchmark="Boolean(benchSize) && pane.key === 0"
            :mode="shownMode(pane.mode)"
            :class="
              split
                ? focusedKey === pane.key
                  ? 'max-shell:order-2 max-shell:flex-1'
                  : 'max-shell:order-1'
                : ''
            "
            @update:mode="setPaneMode(pane.key, $event)"
            @focus="focusPane(pane.key)"
            @close="closePane(pane.key)"
          />
          <SplitDivider
            v-if="split && index === 0"
            v-model="ratio"
            @commit="saveLayout"
          />
        </template>
      </main>
  </component>

  <AppDialogs
    ref="dialogs"
    @export="(format) => void onMenuCommand(format)"
    :pages="workspace.pageList.value"
    :templates="catalog.catalog.value"
    :catalog-error="catalog.error.value"
    :catalog-saved-at="catalog.savedAt.value"
    :template="optionsTemplate"
    :signature="optionsSignature"
    :my-templates="myTemplates"
    :upload-template="uploadTemplate"
    :fonts="library.fonts.value"
    :missing-fonts="missingFonts"
    :add-fonts="addFonts"
    @load-catalog="catalog.load"
    @choose="(spec) => focusedPane?.documents.newFromTemplate(spec)"
    @remove-template="library.removePackage"
    @remove-font="library.removeFont"
    @save="
      (args) => {
        const pane = focusedPane;
        if (pane?.editor.value) pane.templates.saveArgs(args, pane.editor.value);
      }
    "
    :files="pageFileEntries"
    :files-used="filesUsed"
    :resolve-file="resolvePageFile"
    :read-file="readPageFile"
    @remove-files="removeFiles"
    @add-files="addFiles"
    @download-file="downloadPageFile"
  />
  <!-- The one live region (useAnnouncer): rendered from the start, so changes are announced. -->
  <p class="announcer sr-only" role="status">{{ announcer.message.value }}</p>
</template>
