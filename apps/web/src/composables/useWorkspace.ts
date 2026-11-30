/**
 * The local workspace: page metadata, breadcrumbs and the small CRUD helpers
 * shared by the root and sidebar. Editor/page lifecycle stays in the root,
 * because closing a document is a coordinated action.
 */
import {
  type DocStorage,
  type PageMeta,
  Workspace,
  indexedDbStorage,
  memoryStorage,
} from "@mycel/store";
import { computed, ref, shallowRef, type ComputedRef, type Ref, type ShallowRef } from "vue";

const LAST_PAGE = "mycel:last-page";

export interface WorkspaceState {
  ready: Promise<Workspace>;
  workspace: ShallowRef<Workspace | undefined>;
  pageList: ShallowRef<PageMeta[]>;
  currentId: Ref<string | undefined>;
  currentPage: ComputedRef<PageMeta | undefined>;
  /** Containers of the open page, outermost first. */
  currentPath: ComputedRef<PageMeta[]>;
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
  remove(id: string): Promise<void>;
  close(): Promise<void>;
}

/** Create workspace state; benchmarks pass `inMemory` to avoid IndexedDB. */
export function useWorkspace(inMemory = false): WorkspaceState {
  const storage: DocStorage = inMemory ? memoryStorage() : indexedDbStorage();
  const ready = Workspace.open(storage);
  const workspace = shallowRef<Workspace>();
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

  let unobserve: (() => void) | undefined;
  function refresh() {
    pageList.value = workspace.value?.list() ?? [];
  }

  async function init() {
    const ws = await ready;
    workspace.value = ws;
    refresh();
    unobserve = ws.observe(refresh);
    return ws;
  }

  function select(id: string) {
    currentId.value = id;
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

  async function remove(id: string) {
    await workspace.value?.remove(id);
  }

  async function close() {
    unobserve?.();
    await workspace.value?.close();
  }

  return {
    ready,
    workspace,
    pageList,
    currentId,
    currentPage,
    currentPath,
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
    remove,
    close,
  };
}
