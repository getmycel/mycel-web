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
import CommandPalette, { type PaletteCommand, type PalettePage } from "./components/dialogs/CommandPalette.vue";
import WorkspaceDialog from "./components/dialogs/WorkspaceDialog.vue";
import AppHeader from "./components/layout/AppHeader.vue";
import BlockedHostPrompt from "./components/layout/BlockedHostPrompt.vue";
import MissingFontsNotice from "./components/layout/MissingFontsNotice.vue";
import UpdateNotice from "./components/layout/UpdateNotice.vue";
import EmbedDocuments from "./components/page-tree/EmbedDocuments.vue";
import SidebarPanel from "./components/page-tree/SidebarPanel.vue";
import DesktopLayout from "./layouts/DesktopLayout.vue";
import MobileLayout from "./layouts/MobileLayout.vue";
import { layoutKind } from "./composables/useLayoutKind";
import { type PaneHandle, WorkspaceContextKey } from "./components/pane/context";
import PageView from "./components/pane/PageView.vue";
import SplitDivider from "./components/pane/SplitDivider.vue";
import type { MenuItem } from "./components/ui/ActionMenu.vue";
import ToastStack from "./components/ui/ToastStack.vue";
import { useAnnouncer } from "./composables/useAnnouncer";
import { useToasts } from "./composables/useToasts";
import { useDesktop } from "./composables/useDesktop";
import { useAppUpdate } from "./composables/useAppUpdate";
import { canHideMenuBar, useMenuBar } from "./composables/useMenuBar";
import { useEmbedHost } from "./composables/useEmbedHost";
import { embedded } from "./embed";
import { useFileDropGuard } from "./composables/useFileDropGuard";
import { useLibrary } from "./composables/useLibrary";
import { useLocalFolders } from "./composables/useLocalFolders";
import { useWebFolderFiles } from "./composables/useWebFolderFiles";
import { useOnline } from "./composables/useOnline";
import { usePlugins } from "./composables/usePlugins";
import { useOpenPages } from "./composables/useOpenPages";
import { useSidebarVisibility } from "./composables/useSidebarVisibility";
import { useSplitLayout } from "./composables/useSplitLayout";
import { useTemplateCatalog } from "./composables/useTemplateCatalog";
import { useWorkspace } from "./composables/useWorkspace";
import { useWorkspaceActions } from "./composables/useWorkspaceActions";
import { type Command, COMMANDS, FILE_MENU, PAGE_MENU, PALETTE, WORKSPACE_MENU, menuItems } from "./commands";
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
const toasts = useToasts();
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
/** Whether the status counts the focused pane's compile errors (and can reveal them). */
const statusFailed = computed(() => focusedPane.value?.engine.failed.value ?? false);

/** A message worth hearing: shown in the status line and as a toast, and announced. */
function notify(text: string) {
  appStatus.value = text;
  const pane = focusedPane.value;
  if (pane) {
    pane.engine.status.value = text;
    pane.engine.failed.value = false;
  }
  announcer.announce(text);
  toasts.show(text);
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
const workspaceDialog = useTemplateRef<InstanceType<typeof WorkspaceDialog>>("workspaceDialog");

async function saveExport(name: string, bytes: Uint8Array<ArrayBuffer>, type: string) {
  const pdf = type === "application/pdf";
  if (desktop.active) {
    if (await desktop.saveBytes(name, bytes)) notify(pdf ? "Exported PDF" : `Exported ${name}`);
    return;
  }
  try {
    if (!(await downloadFile(bytes, name, type))) return;
  } catch (error) {
    notify(`Couldn't export ${name}: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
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
    const doc = pane?.shown.mainDoc();
    if (!pane || !doc) throw new Error("no page is open");
    return pane.engine.serialize(doc);
  },
  confirm: (message, ok, title) => dialogs.value?.confirm(message, ok, title) ?? Promise.resolve(false),
  choose: (message, ok, alternative, title) =>
    dialogs.value?.choose(message, ok, alternative, title) ?? Promise.resolve("cancel" as const),
  removePage: (id) => actions.deleteNode(id),
  command: onMenuCommand,
  notify,
});
// Desktop app updates: a quiet check after start, Help › Check for Updates….
const appUpdate = useAppUpdate({ confirmUnsaved: (action) => desktop.confirmUnsaved(action), notify });
const menuBar = useMenuBar({ run: (id) => desktop.menuItem(id) });

// Local folders (desktop paths, or Chromium's folder handles) and, in the
// browser, pages saved back into them.
const localFolders = useLocalFolders({ desktop, webFiles: () => webFiles, notify });
const webFiles = useWebFolderFiles({
  pane: () => focusedPane.value,
  workspace,
  serialize: async () => {
    const pane = focusedPane.value;
    const doc = pane?.shown.mainDoc();
    if (!pane || !doc) throw new Error("no page is open");
    return pane.engine.serialize(doc);
  },
  handle: (id) => localFolders.handle(id),
  confirm: (message, ok, title) => dialogs.value?.confirm(message, ok, title) ?? Promise.resolve(false),
  notify,
});
// Embed mode (`embed.ts`): one file from the framing page, saved through it.
const embedHost = useEmbedHost({
  pane: () => focusedPane.value,
  workspace,
  readOnly: () => setFocusedMode("preview"),
  notify,
});
// A read-only file can't be edited, whichever view shows it (editors are made per page and view).
watch(
  () => [focusedPane.value?.editor.value, embedHost.readOnly.value] as const,
  ([editor, readOnly]) => {
    if (embedded && editor && editor.isEditable === readOnly) editor.setEditable(!readOnly);
  },
);
/** Whether the focused page is a file's working copy with unsaved changes. */
const fileDirty = computed(() => desktop.dirty.value || webFiles.dirty.value || embedHost.dirty.value);

// An opened file isn't in the page tree: show the workspace that holds it.
watch(
  () => focusedPage.value?.file,
  (file) => {
    if (!file || localFolders.space.value !== "mycel") return;
    const folder = localFolders.folders.value.find((f) =>
      f.path ? file.startsWith(`${f.path.replace(/[\\/]+$/, "")}/`) : file.startsWith(`${f.name}/`),
    );
    localFolders.show(folder?.id ?? "files");
  },
);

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
      // The first workspace starts with the samples; a new one with an empty page.
      if (workspace.entry.value?.prefix) await first.documents.createPage("Untitled");
      else await first.documents.createSamples();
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
const optionsOwnLayout = computed(() => focusedPane.value?.templates.ownLayout.value ?? false);

/** In the embed, New items when the host keeps documents (it creates and opens them). */
const embedNewItems = computed<MenuItem[]>(() =>
  embedded && embedHost.documents.value
    ? [
        { id: "embed-new-typ", label: "New Typst document" },
        { id: "embed-new-mycel", label: "New Mycel document" },
      ]
    : [],
);
/** Whether the sidebar toggle does something: in the embed only with the host's documents. */
const hasSidebar = computed(() => !embedded || !!embedHost.documents.value);

/** The page menu (⋯) and the workspace menu (Mycel ▾), from `commands.ts`. */
/** An open file's menu has Close instead of Delete: closing never touches the file. */
const pageActions = computed<MenuItem[]>(() =>
  embedded
    ? // The framing page opens and closes the file; it saves through "save".
      [...embedNewItems.value, ...menuItems(FILE_MENU, (command) => command.desktop === true && command.id !== "save")]
    : focusedPage.value?.file
    ? // The browser can't show a folder; it saves from this menu (the desktop app from its menu bar).
      menuItems(FILE_MENU, (command) => (desktop.active ? command.id === "save" : command.id === "show-in-folder"))
    : menuItems(PAGE_MENU, (command) => command.id === "export-to-folder" && !localFolders.supported),
);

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
  // A bare name (the embed's file) has no folder to show.
  const folder = cut < 0 ? "" : path.slice(0, cut) || "/";
  return { path, name: path.slice(cut + 1), folder, dirty: fileDirty.value };
});

/**
 * Whether the header's file name renames the file: in the embed the host does
 * it (unless the file is read-only); on desktop the app renames it on disk. A
 * browser folder's files can't be renamed here.
 */
const canRenameFile = computed(() => !!fileBadge.value && (embedded ? !embedHost.readOnly.value : desktop.active));

function renameFile(name: string) {
  if (embedded) embedHost.rename(name);
  else if (desktop.active) void desktop.renameFile(name);
}

function onFileAction(id: string, action: "close-file" | "show-in-folder" | "copy-into-workspace") {
  if (action === "close-file") void (desktop.active ? desktop.closeFile(id) : closeWebFile(id));
  else if (action === "show-in-folder") void desktop.showInFolder(id);
  else void desktop.copyIntoWorkspace(id);
}

/** Close a page that is a working copy of a folder's file (browser): the file stays. */
async function closeWebFile(id: string) {
  const meta = workspace.get(id);
  if (!meta?.file) return;
  const name = meta.file.slice(meta.file.lastIndexOf("/") + 1);
  if (id === focusedPageId.value && webFiles.dirty.value) {
    const choice = await (dialogs.value?.choose(`${name} has changes that aren't saved. Save them before closing?`, "Save", "Don't save", "Close file") ??
      Promise.resolve("cancel" as const));
    if (choice === "cancel") return;
    if (choice === "confirm") await webFiles.save();
    if (webFiles.dirty.value && choice === "confirm") return;
  }
  await actions.deleteNode(id);
  webFiles.forget(id);
  notify(`Closed ${name}`);
}
const workspaceActions: MenuItem[] = menuItems(
  WORKSPACE_MENU,
  (command) => (command.id === "show-menu-bar" && !canHideMenuBar()) || (command.id === "settings" && embedded),
);

// ---- The command palette --------------------------------------------------------

const palette = useTemplateRef<InstanceType<typeof CommandPalette>>("palette");
/** Exports work on any page; the page's other commands are the ones its menu offers. */
const ANY_PAGE = new Set(["export-pdf", "export-html", "export-typst", "export-mycel", "star"]);

/** The palette's commands: `PALETTE`, less what doesn't apply here and now. */
const paletteCommands = computed<PaletteCommand[]>(() => {
  const inPageMenu = new Set(pageActions.value.map((item) => item.id));
  const source = focusedPane.value?.source.open.value ?? false;
  return PALETTE.map((id): Command => COMMANDS[id])
    .filter((command) => {
      switch (command.scope) {
        case "page":
          return !!focusedPage.value && (inPageMenu.has(command.id) || (ANY_PAGE.has(command.id) && !embedded));
        case "workspace":
          return !embedded;
        case "app":
          if (command.id === "show-menu-bar") return desktop.active && canHideMenuBar();
          // The embed follows the system: its host's page decides its looks.
          if (command.id === "settings") return !embedded;
          return !command.desktop || desktop.active;
        case "view":
          if (command.id === "toggle-sidebar") return hasSidebar.value;
          if (command.id === "open-to-side") return !embedded && !!focusedPage.value;
          return true;
      }
    })
    .map((command) => ({
      id: command.id,
      label: command.id === "toggle-source" ? (source ? "Edit as blocks" : "Edit as Typst source") : command.label,
      keys: command.keys,
    }));
});

/** The pages the palette finds, with the folders they are in. */
const palettePages = computed<PalettePage[]>(() => {
  if (embedded) return [];
  const list = workspace.pageList.value;
  const byId = new Map(list.map((p) => [p.id, p]));
  const location = (parentId: string | null) => {
    const names: string[] = [];
    for (let id = parentId; id && byId.has(id) && names.length < 8; id = byId.get(id)?.parentId ?? null) {
      names.unshift(byId.get(id)?.title ?? "");
    }
    return names.join(" / ") || undefined;
  };
  return list.filter((p) => p.kind === "page").map((p) => ({ id: p.id, title: p.title, location: location(p.parentId) }));
});

// ---- Workspaces ----------------------------------------------------------------

/**
 * Show workspace `id`: the open pages are closed (their last edits written),
 * the stores closed, and the app reloads into it.
 */
async function switchWorkspace(id: string) {
  for (const slot of slots.value) await (await paneHandle(slot.key))?.documents.close();
  await workspace.leaveFor(id);
  location.reload();
}

async function newWorkspace() {
  const choice = await workspaceDialog.value?.open();
  if (!choice || choice === "delete") return;
  const made = workspace.createWorkspace(choice.name);
  if (made) await switchWorkspace(made.id);
}

async function editWorkspace() {
  const shown = workspace.entry.value;
  if (!shown) return;
  const choice = await workspaceDialog.value?.open(
    { name: shown.name, settings: workspace.settings.value },
    workspace.workspaces.value.length > 1,
  );
  if (choice === "delete") await deleteWorkspace();
  else if (choice) workspace.update(choice.name, choice.settings);
}

/** Delete the shown workspace after asking, and reload into the next one. */
async function deleteWorkspace() {
  const shown = workspace.entry.value;
  if (!shown) return;
  const pages = workspace.pageList.value.filter((p) => p.kind === "page" && !p.file).length;
  const agreed = await dialogs.value?.confirm(
    `“${shown.name}” and its ${pages} ${pages === 1 ? "page" : "pages"} will be removed from this device. This can't be undone.`,
    "Delete workspace",
    "Delete this workspace?",
  );
  if (!agreed) return;
  for (const slot of slots.value) await (await paneHandle(slot.key))?.documents.close();
  if (await workspace.deleteWorkspace()) location.reload();
}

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
    case "embed-new-typ":
      embedHost.create("typ");
      break;
    case "embed-new-mycel":
      embedHost.create("mycel");
      break;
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
      if (embedded) await embedHost.save();
      else if (desktop.active) await desktop.save();
      else if (page && webFiles.linked(page)) await webFiles.save();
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
    case "export-to-folder": {
      const doc = pane?.shown.mainDoc();
      if (!pane || !doc) break;
      try {
        const source = await pane.engine.serialize(doc);
        const files = await pane.pageFiles.list();
        const written = await localFolders.exportProject(fileStem(focusedPage.value?.title), source, files);
        if (written) notify(`Exported to ${written}/main.typ`);
      } catch (error) {
        notify(`Couldn't export to the folder: ${error instanceof Error ? error.message : String(error)}`);
      }
      break;
    }
    case "export-typst": {
      // The main document, even while the pane shows one of its chapters.
      const doc = pane?.shown.mainDoc();
      if (doc) pane?.engine.send({ type: "typst", doc });
      break;
    }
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
    case "add-source":
      addSource();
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
      // The page's files live in a rail beside the editor.
      await pane?.revealFiles();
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
      notify(`Mycel ${__APP_VERSION__} (${__APP_BUILD__}), a Typst-native workspace.`);
      break;
    case "star":
      if (page) workspace.setStarred(page, !focusedPage.value?.starred);
      break;
    case "delete":
      if (page) await deletePage(page);
      break;
    case "close-file":
    case "show-in-folder":
    case "copy-into-workspace":
      if (page) onFileAction(page, id);
      break;
    case "shortcuts":
      dialogs.value?.openShortcuts();
      break;
    case "settings":
      if (!embedded) dialogs.value?.openSettings();
      break;
    case "toggle-source":
      toggleSource();
      break;
    case "command-palette":
      palette.value?.open();
      break;
    case "show-menu-bar":
      await menuBar.show();
      break;
    case "check-updates":
      await appUpdate.check(true);
      break;
  }
}

/** The focused pane shows its document as Typst source, or as blocks again. */
function toggleSource() {
  const pane = focusedPane.value;
  if (pane) void pane.source.setOpen(!pane.source.open.value);
}

/** "Add a source" at the caret: in the blocks editor only (the Typst source has no `@` menu). */
function addSource() {
  const pane = focusedPane.value;
  if (pane && !pane.source.open.value) pane.addSource();
}

/**
 * Ctrl+/ (⌘/) opens the shortcut list; Ctrl+P (⌘P, also with Shift) the command
 * palette; Ctrl+Alt+S (⌘⌥S) switches the source editor; Ctrl+Alt+P (⌘⌥P) shows
 * the caret in the preview; Ctrl+Alt+R (⌘⌥R) adds a source and cites it.
 */
function onKeydown(event: KeyboardEvent) {
  const mod = event.ctrlKey || event.metaKey;
  // By character for "/" (Shift+7 on Nordic layouts); "\" also by physical key
  // (the US key; on layouts where "\" needs AltGr the character still matches).
  if (mod && !event.altKey && event.key === "/") {
    event.preventDefault();
    dialogs.value?.openShortcuts();
  } else if (mod && !event.altKey && !event.shiftKey && event.key === "," && !embedded) {
    event.preventDefault();
    dialogs.value?.openSettings();
  } else if (mod && !event.altKey && event.code === "KeyP") {
    // Instead of the browser's Print: exporting a PDF is in the palette.
    event.preventDefault();
    palette.value?.open();
  } else if (mod && !event.altKey && !event.shiftKey && event.code === "KeyS" && !desktop.active) {
    // The desktop app's menu bar has its own Ctrl+S; the browser saves folder files here.
    const page = focusedPageId.value;
    if (embedded) {
      // Never the browser's "Save page as" inside the host.
      event.preventDefault();
      void embedHost.save();
    } else if (page && webFiles.linked(page)) {
      event.preventDefault();
      void webFiles.save();
    }
  } else if (mod && event.altKey && !event.shiftKey && event.code === "KeyS") {
    event.preventDefault();
    toggleSource();
  } else if (mod && event.altKey && !event.shiftKey && event.code === "KeyP") {
    event.preventDefault();
    focusedPane.value?.preview.showCaret();
  } else if (mod && event.altKey && !event.shiftKey && event.code === "KeyR" && !event.repeat) {
    event.preventDefault();
    addSource();
  } else if (mod && ((!event.altKey && !event.shiftKey && event.code === "Backslash") || event.key === "\\")) {
    event.preventDefault();
    toggleSplit();
  }
}

onMounted(async () => {
  window.addEventListener("keydown", onKeydown);
  if (embedded) {
    // The host's `load` opens the page: wait for the workspace, the pane and its
    // engine first, so `ready` means the file can be opened right away.
    await ready();
    const pane = slots.value[0] ? await paneHandle(slots.value[0].key) : undefined;
    await pane?.engine.backend;
    embedHost.start();
    return;
  }
  // Benchmarks use their own in-memory page, created when the engine is ready.
  if (!benchSize) {
    await startPanes();
    // Files handed over at launch open last, so they win over the last page.
    await desktop.openPending();
  }
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
  embedHost.stop();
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
        : { sidebarOpen: hasSidebar && sidebar.open.value }
    "
  >
    <template #header>
      <AppHeader
          :sidebar-open="hasSidebar && sidebar.open.value"
          :has-sidebar="hasSidebar"
          :path="focusedPath"
          :current-page="focusedPage"
          :file="fileBadge"
          :can-rename-file="canRenameFile"
          :status="status"
          :status-failed="statusFailed"
          :offline="!online"
          :page-actions="pageActions"
          :split="split"
          :mode="shownMode(layout.focused.value.mode)"
          @toggle-sidebar="sidebar.toggle"
          @open-page="openPage"
          @action="(id) => void onMenuCommand(id)"
          @toggle-star="void onMenuCommand('star')"
          @rename-file="renameFile"
          @split="toggleSplit"
          @update:mode="setFocusedMode"
          @show-errors="focusedPane?.revealErrors()"
        />
    </template>
    <template #notices>
      <BlockedHostPrompt />
      <MissingFontsNotice :missing="missingFonts" @add-font="void onMenuCommand('fonts')" />
      <UpdateNotice
        v-if="appUpdate.available.value && appUpdate.phase.value"
        :version="appUpdate.available.value.version"
        :phase="appUpdate.phase.value"
        @update="void appUpdate.update()"
        @later="appUpdate.later"
      />
    </template>
    <template #sidebar>
      <EmbedDocuments
            v-if="embedded"
            :visible="!!embedHost.documents.value && (mobile || sidebar.open.value)"
            :class="mobile ? 'max-h-none! flex-1 border-b-0!' : ''"
            :items="embedHost.documents.value ?? []"
            @open="embedHost.open"
            @create="embedHost.create"
          />
      <SidebarPanel
            v-else
            :visible="mobile || sidebar.open.value"
            :class="mobile ? 'max-h-none! flex-1 border-b-0!' : ''"
            :pages="workspacePages"
            :files="openFiles"
            :dirty-id="fileDirty ? focusedPageId : undefined"
            :local="localFolders"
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
            :workspaces="workspace.workspaces.value"
            :workspace="workspace.entry.value"
            @switch-workspace="(id) => void switchWorkspace(id)"
            @new-workspace="void newWorkspace()"
            @workspace-settings="void editWorkspace()"
            :app-actions="embedded ? [] : workspaceActions"
            @action="(id) => void onMenuCommand(id)"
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

  <WorkspaceDialog ref="workspaceDialog" />
  <CommandPalette
    ref="palette"
    :commands="paletteCommands"
    :pages="palettePages"
    @run="(id) => void onMenuCommand(id)"
    @open-page="openPage"
  />
  <AppDialogs
    ref="dialogs"
    @export="(format) => void onMenuCommand(format)"
    :pages="workspace.pageList.value"
    :templates="catalog.catalog.value"
    :catalog-error="catalog.error.value"
    :catalog-saved-at="catalog.savedAt.value"
    :template="optionsTemplate"
    :signature="optionsSignature"
    :own-layout="optionsOwnLayout"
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
  />
  <ToastStack :toasts="toasts.list.value" @dismiss="toasts.dismiss" />
  <!-- The one live region (useAnnouncer): rendered from the start, so changes are announced. -->
  <p class="announcer sr-only" role="status">{{ announcer.message.value }}</p>
</template>
