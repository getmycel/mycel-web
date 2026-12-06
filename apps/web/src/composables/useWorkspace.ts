/**
 * The local workspace: page metadata, breadcrumbs and the small CRUD helpers
 * shared by the root and sidebar. Editor/page lifecycle stays in the root,
 * because closing a document is a coordinated action.
 *
 * Also the device's list of workspaces (`WorkspaceRegistry`): the one shown
 * is the one chosen last (`workspace-choice.ts`); switching reloads the app.
 */
import { type PageMeta, Workspace, type WorkspaceEntry, WorkspaceRegistry, type WorkspaceSettings } from "@mycel/store";
import { computed, ref, shallowRef, type ComputedRef, type Ref, type ShallowRef } from "vue";
import { embedded } from "../embed";
import { localStores } from "../storage";
import { chooseWorkspace, chosenWorkspaceId, forgetWorkspace, workspaceKey } from "../workspace-choice";

const LAST_PAGE = workspaceKey("mycel:last-page");

export interface WorkspaceState {
  ready: Promise<Workspace>;
  workspace: ShallowRef<Workspace | undefined>;
  pageList: ShallowRef<PageMeta[]>;
  currentId: Ref<string | undefined>;
  currentPage: ComputedRef<PageMeta | undefined>;
  /** Containers of the open page, outermost first. */
  currentPath: ComputedRef<PageMeta[]>;
  /** Pages whose content links to the open page, by title. */
  linkedFrom: ComputedRef<PageMeta[]>;
  /** Open storage, publish the first page list and start observing changes. */
  init(): Promise<Workspace>;
  refresh(): void;
  select(id: string): void;
  get(id: string): PageMeta | undefined;
  children(parentId: string | null): PageMeta[];
  recent(limit?: number): PageMeta[];
  lastPage(): string | null;
  create(title?: string, parentId?: string | null): string | undefined;
  createFolder(title?: string, parentId?: string | null): string | undefined;
  move(id: string, parentId: string | null, beforeId?: string): boolean;
  rename(id: string, title: string): void;
  followContent(id: string, autoTitle?: string): void;
  setStarred(id: string, starred: boolean): void;
  /** Make a page the working copy of a file on disk (it leaves the tree), or a workspace page again (`null`). */
  setFile(id: string, path: string | null): void;
  remove(id: string): Promise<void>;
  close(): Promise<void>;
  /** The workspace shown (absent in the embed and benchmarks, which have one in memory). */
  entry: ShallowRef<WorkspaceEntry | undefined>;
  /** Every workspace on this device, oldest first. */
  workspaces: ShallowRef<WorkspaceEntry[]>;
  settings: ShallowRef<WorkspaceSettings>;
  /** Rename the shown workspace and change its settings. */
  update(name: string, settings: WorkspaceSettings): void;
  /** Add an empty workspace; returns it (switch to it with `leaveFor`). */
  createWorkspace(name: string): WorkspaceEntry | undefined;
  /**
   * Make workspace `id` the one to show and close the stores; the caller
   * closes its open pages first and reloads the app after.
   */
  leaveFor(id: string): Promise<void>;
  /**
   * Delete the shown workspace: its pages and settings on this device. The
   * next one becomes the one to show; like `leaveFor`, the caller closes its
   * open pages first and reloads after. Does nothing for the last workspace;
   * returns whether it deleted.
   */
  deleteWorkspace(): Promise<boolean>;
  /**
   * Every asset key the other workspaces on this device use: their bytes
   * share one store, so collecting this workspace's leftovers must keep them.
   */
  otherWorkspacesAssets(): Promise<Set<string>>;
}

const DEFAULT_SETTINGS: WorkspaceSettings = { editorLook: "template" };

/** Create workspace state; benchmarks pass `inMemory` to avoid stored data. */
export function useWorkspace(inMemory = false): WorkspaceState {
  const stores = localStores(inMemory);
  // The embed and benchmarks keep one workspace in memory: no registry.
  const registryReady = inMemory || embedded ? undefined : WorkspaceRegistry.open(stores.docs);
  const entryReady = registryReady?.then((registry) => {
    const chosen = chosenWorkspaceId();
    const shown = (chosen ? registry.get(chosen) : undefined) ?? registry.first();
    // Remembered from now on, so per-workspace keys match from the next start.
    if (shown.id !== chosen) chooseWorkspace(shown);
    return shown;
  });
  const ready = (entryReady ?? Promise.resolve(undefined)).then((shown) =>
    Workspace.open(stores.docs, Date.now, shown?.prefix ?? ""),
  );
  const workspace = shallowRef<Workspace>();
  const entry = shallowRef<WorkspaceEntry>();
  const workspaces = shallowRef<WorkspaceEntry[]>([]);
  const settings = shallowRef<WorkspaceSettings>(DEFAULT_SETTINGS);
  let registry: WorkspaceRegistry | undefined;
  const pageList = shallowRef<PageMeta[]>([]);
  const currentId = ref<string>();

  const currentPage = computed(() =>
    pageList.value.find((p) => p.id === currentId.value),
  );
  const currentPath = computed(() => {
    const byId = new Map(pageList.value.map((p) => [p.id, p]));
    const path: PageMeta[] = [];
    let parent = currentPage.value?.parentId ?? null;
    while (parent && byId.has(parent) && path.length < 64) {
      const node = byId.get(parent) as PageMeta;
      path.unshift(node);
      parent = node.parentId;
    }
    return path;
  });

  // `pageList` is replaced whenever pages or the links between them change.
  const linkedFrom = computed(() => {
    void pageList.value;
    const id = currentId.value;
    return id ? (workspace.value?.linkedFrom(id) ?? []) : [];
  });

  let unobserve: (() => void) | undefined;
  function refresh() {
    pageList.value = workspace.value?.list() ?? [];
  }

  async function init() {
    const ws = await ready;
    workspace.value = ws;
    refresh();
    unobserve = ws.observe(refresh);
    settings.value = ws.settings();
    const stopSettings = ws.observeSettings(() => (settings.value = ws.settings()));
    registry = await registryReady;
    const shown = await entryReady;
    let stopRegistry: (() => void) | undefined;
    if (registry && shown) {
      const list = registry;
      const listed = () => {
        workspaces.value = list.list();
        entry.value = list.get(shown.id);
      };
      listed();
      stopRegistry = list.observe(listed);
    }
    const stopPages = unobserve;
    unobserve = () => {
      stopPages();
      stopSettings();
      stopRegistry?.();
    };
    // Pages not opened since links were indexed are read once, in the background,
    // after startup has opened (or created) the first page.
    setTimeout(() => {
      if (workspace.value === ws) void ws.indexLinks().catch((error) => console.warn("Couldn't index page links", error));
    }, 1500);
    return ws;
  }

  function select(id: string) {
    currentId.value = id;
    // The embed's pages live in memory: the normal app mustn't look for them.
    if (embedded) return;
    try {
      localStorage.setItem(LAST_PAGE, id);
    } catch {}
  }

  function get(id: string) {
    return workspace.value?.get(id);
  }

  function children(parentId: string | null) {
    return workspace.value?.children(parentId) ?? [];
  }

  function recent(limit = 5) {
    return workspace.value?.recent(limit) ?? [];
  }

  function lastPage(): string | null {
    try {
      return localStorage.getItem(LAST_PAGE);
    } catch {
      return null;
    }
  }

  function create(title?: string, parentId: string | null = null) {
    return workspace.value?.create(title, { parentId });
  }

  function createFolder(title = "New folder", parentId: string | null = null) {
    return workspace.value?.createFolder(title, parentId);
  }

  function move(id: string, parentId: string | null, beforeId?: string) {
    return workspace.value?.move(id, parentId, beforeId) ?? false;
  }

  function rename(id: string, title: string) {
    workspace.value?.rename(id, title);
  }

  function followContent(id: string, autoTitle?: string) {
    workspace.value?.followContent(id, autoTitle);
  }

  function setStarred(id: string, starred: boolean) {
    workspace.value?.setStarred(id, starred);
  }

  function setFile(id: string, path: string | null) {
    workspace.value?.setFile(id, path);
  }

  async function remove(id: string) {
    await workspace.value?.remove(id);
  }

  async function close() {
    unobserve?.();
    await workspace.value?.close();
  }

  function update(name: string, next: WorkspaceSettings) {
    const ws = workspace.value;
    if (!ws) return;
    if (entry.value) registry?.rename(entry.value.id, name);
    for (const key of Object.keys(next) as (keyof WorkspaceSettings)[]) {
      if (ws.settings()[key] !== next[key]) ws.setSetting(key, next[key]);
    }
  }

  function createWorkspace(name: string) {
    return registry?.create(name);
  }

  async function leaveFor(id: string) {
    const next = registry?.get(id);
    if (!next) return;
    chooseWorkspace(next);
    await close();
    await registry?.close();
  }

  async function deleteWorkspace() {
    const doomed = entry.value;
    const next = registry?.list().find((other) => other.id !== doomed?.id);
    if (!registry || !doomed || !next) return false;
    chooseWorkspace(next);
    await close();
    // Off the list first: if erasing stops halfway, what's left is unreachable, not half a workspace.
    registry.remove(doomed.id);
    await Workspace.erase(stores.docs, doomed.prefix);
    forgetWorkspace(doomed);
    await registry.close();
    return true;
  }

  async function otherWorkspacesAssets() {
    const used = new Set<string>();
    if (!registry || !entry.value) return used;
    for (const other of registry.list()) {
      if (other.id === entry.value.id) continue;
      const ws = await Workspace.open(stores.docs, Date.now, other.prefix);
      try {
        for (const key of await ws.usedAssets()) used.add(key);
      } finally {
        await ws.close();
      }
    }
    return used;
  }

  return {
    ready,
    workspace,
    pageList,
    currentId,
    currentPage,
    currentPath,
    linkedFrom,
    init,
    refresh,
    select,
    get,
    children,
    recent,
    lastPage,
    create,
    createFolder,
    move,
    rename,
    followContent,
    setStarred,
    setFile,
    remove,
    close,
    entry,
    workspaces,
    settings,
    update,
    createWorkspace,
    leaveFor,
    deleteWorkspace,
    otherWorkspacesAssets,
  };
}
