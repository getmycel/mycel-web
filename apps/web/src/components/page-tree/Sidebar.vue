<script setup lang="ts">
/**
 * The sidebar: new page / folder / from template / import, then Starred, Recent and
 * the page tree. Expanded tree nodes are remembered per viewer; the
 * containers of the open page are always expanded.
 *
 * Tree items move by dragging (mouse and pen) or with the "⋯" menu's Move
 * commands. A drag doesn't reorder anything until release: a marker shows
 * the spot (before or after a row, or inside it), Escape cancels, and the
 * list scrolls near its edges.
 */
import { workspaceKey } from "../../workspace-choice";
import type { PageMeta } from "@mycel/store";
import {
  computed,
  onBeforeUnmount,
  provide,
  ref,
  toRef,
  useTemplateRef,
  watch,
} from "vue";
import { canPickFolders, pickFiles } from "../../utils/pickFiles";
import { IMPORT_ACCEPT, type ImportEntry, entriesFromFiles } from "../../utils/projectFiles";
import { menuPoint, whenReleased } from "../../utils/menuPoint";
import ActionMenu, { type MenuItem } from "../ui/ActionMenu.vue";
import Icon from "../ui/Icon.vue";
import { PageTreeKey } from "./context";
import TreeNode from "./TreeNode.vue";

// A right-click on a Starred or Recent row. These pages are also in the tree
// below, where the full "⋯" menu is; here they get the quick actions.
const shortcutMenu = useTemplateRef<InstanceType<typeof ActionMenu>>("shortcutMenu");
const shortcutFor = ref<PageMeta>();
const shortcutItems = computed<MenuItem[]>(() => {
  const page = shortcutFor.value;
  if (!page) return [];
  return [
    { id: "open", label: "Open" },
    ...(page.kind === "folder" ? [] : [{ id: "side", label: "Open to the side" }]),
    { id: "star", label: page.starred ? "Remove from starred" : "Add to starred" },
  ];
});
function onShortcutContextMenu(event: MouseEvent, page: PageMeta) {
  event.preventDefault();
  shortcutFor.value = page;
  whenReleased(event, () => shortcutMenu.value?.openAt(menuPoint(event)));
}
function onShortcut(id: string) {
  const page = shortcutFor.value;
  if (!page) return;
  if (id === "open") emit("open", page.id);
  else if (id === "side") emit("openToSide", page.id);
  else if (id === "star") emit("star", page.id, !page.starred);
}

const importItems: MenuItem[] = [
  { id: "typst", label: "Typst document, .mycel or .zip…" },
  { id: "word", label: "Word document (.docx)…" },
  { id: "markdown", label: "Markdown…" },
  ...(canPickFolders() ? [{ id: "folder", label: "Folder…" }] : []),
];

/**
 * The chooser opens within the menu click (browsers require a user action),
 * offering only the kind picked. A Word document comes alone; Typst and
 * Markdown may bring the files they use.
 */
async function onImport(kind: string) {
  const files = await pickFiles(
    kind === "folder"
      ? { directory: true }
      : kind === "word"
        ? { accept: IMPORT_ACCEPT.word }
        : { accept: kind === "markdown" ? IMPORT_ACCEPT.markdown : IMPORT_ACCEPT.typst, multiple: true },
  );
  if (files.length) emit("import", entriesFromFiles(files));
}

const props = defineProps<{
  pages: readonly PageMeta[];
  currentId: string | undefined;
  /** Containers of the open page, outermost first. */
  path: readonly PageMeta[];
}>();
const emit = defineEmits<{
  open: [id: string];
  /** Open `id` in the other pane (creating it), leaving this one as it is. */
  openToSide: [id: string];
  add: [parentId: string | null, kind: "page" | "folder"];
  fromTemplate: [];
  /** Files chosen with "Import…", to import as a new page. */
  import: [entries: ImportEntry[]];
  rename: [id: string, title: string];
  star: [id: string, starred: boolean];
  remove: [id: string];
  /** Put `id` inside `parentId` (`null`: top level), before `beforeId` or at the end. */
  move: [id: string, parentId: string | null, beforeId: string | undefined];
}>();

const EXPANDED = workspaceKey("mycel:expanded");
function loadExpanded(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(EXPANDED) ?? "[]"));
  } catch {
    return new Set();
  }
}
const expanded = ref(loadExpanded());
function saveExpanded() {
  try {
    localStorage.setItem(EXPANDED, JSON.stringify([...expanded.value]));
  } catch {}
}
function toggle(id: string) {
  const next = new Set(expanded.value);
  if (!next.delete(id)) next.add(id);
  expanded.value = next;
  saveExpanded();
}
// Reveal the open page: expand everything that contains it.
watch(
  () => props.path.map((p) => p.id),
  (ids) => {
    if (ids.every((id) => expanded.value.has(id))) return;
    expanded.value = new Set([...expanded.value, ...ids]);
    saveExpanded();
  },
  { immediate: true },
);
const isExpanded = (id: string) => expanded.value.has(id);

/** Children by parent, in order (recomputed when the page list changes). */
const byParent = computed(() => {
  const map = new Map<string | null, PageMeta[]>();
  for (const p of props.pages) {
    const list = map.get(p.parentId) ?? [];
    list.push(p);
    map.set(p.parentId, list);
  }
  for (const list of map.values())
    list.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  return map;
});
const children = (id: string | null) => byParent.value.get(id) ?? [];
const starred = computed(() =>
  props.pages
    .filter((p) => p.starred)
    .sort((a, b) => a.title.localeCompare(b.title)),
);
/** Shown once the tree is too long to scan; below that it only repeats Pages. */
const RECENT_FROM = 8;
const recent = computed(() => {
  const pages = props.pages.filter((p) => p.kind === "page");
  return pages.length > RECENT_FROM ? pages.slice(0, 5) : [];
});

// ---- Moving ----------------------------------------------------------------

const byId = computed(() => new Map(props.pages.map((p) => [p.id, p])));
/** Whether `id` is `ancestor` or inside it (no moving into one's own subtree). */
function isWithin(id: string | null, ancestor: string): boolean {
  for (let at = id, i = 0; at && i < 256; i++) {
    if (at === ancestor) return true;
    at = byId.value.get(at)?.parentId ?? null;
  }
  return false;
}

/** The sibling after `id` in its parent, skipping `moving` (the item being moved). */
function nextSibling(id: string, moving: string): string | undefined {
  const parent = byId.value.get(id)?.parentId ?? null;
  const list = children(parent).filter((p) => p.id !== moving);
  return list[list.findIndex((p) => p.id === id) + 1]?.id;
}

/** The "⋯" menu's Move commands. */
function moveStep(id: string, step: "up" | "down" | "out") {
  const node = byId.value.get(id);
  if (!node) return;
  const list = children(node.parentId);
  const index = list.findIndex((p) => p.id === id);
  if (step === "up" && index > 0)
    emit("move", id, node.parentId, list[index - 1].id);
  if (step === "down" && index < list.length - 1)
    emit("move", id, node.parentId, list[index + 2]?.id);
  if (step === "out" && node.parentId) {
    const parent = byId.value.get(node.parentId);
    emit("move", id, parent?.parentId ?? null, nextSibling(node.parentId, id));
  }
}

type Spot =
  | { target: string; where: "before" | "after" | "inside" }
  | { target: null; where: "end" };
const tree = useTemplateRef<HTMLElement>("tree");
const pagesHeading = useTemplateRef<HTMLElement>("pagesHeading");
/** The item being dragged, while a drag is on. */
const dragging = ref<string>();
const spot = ref<Spot>();
let pending:
  | {
      id: string;
      pointerId: number;
      x: number;
      y: number;
      row: HTMLElement;
      cancelled?: boolean;
    }
  | undefined;
let lastY = 0;
let scrollFrame = 0;
/**
 * The click that ends a drag must not also open the page. It comes right
 * after `pointerup` if at all (a drop that re-renders the row has none),
 * so the flag only lives until the next task.
 */
let swallowClick = false;
function swallowNextClick() {
  swallowClick = true;
  setTimeout(() => (swallowClick = false));
}

function onPointerDown(event: PointerEvent) {
  // Mouse and pen only: on touch a drag would fight scrolling (touch users
  // have the Move commands). Primary button, one pointer at a time.
  if (
    event.pointerType === "touch" ||
    event.button !== 0 ||
    pending ||
    dragging.value
  )
    return;
  const target = event.target as HTMLElement;
  if (target.closest(".tree-actions, .disclosure, .tree-rename")) return;
  const row = target.closest<HTMLElement>(".tree-row[data-id]");
  if (!row?.dataset.id) return;
  pending = {
    id: row.dataset.id,
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    row,
  };
  document.addEventListener("pointermove", onPointerMove);
  document.addEventListener("pointerup", onPointerUp);
  document.addEventListener("pointercancel", cancelDrag);
}

function onPointerMove(event: PointerEvent) {
  if (!pending || pending.cancelled || event.pointerId !== pending.pointerId)
    return;
  lastY = event.clientY;
  if (!dragging.value) {
    // A few pixels of movement turn a press into a drag; less is a click.
    if (Math.hypot(event.clientX - pending.x, event.clientY - pending.y) < 5)
      return;
    dragging.value = pending.id;
    pending.row.setPointerCapture(event.pointerId);
    pending.row.classList.add("drag-source");
    document.documentElement.classList.add("tree-dragging");
    document.addEventListener("keydown", onDragKey, true);
    scrollFrame = requestAnimationFrame(autoScroll);
  }
  event.preventDefault();
  spot.value = findSpot(event.clientY);
  drawMarker();
}

/** The drop spot from layout: the visible row under the pointer and where in it. */
function findSpot(y: number): Spot | undefined {
  const moving = dragging.value;
  if (!moving || !tree.value) return undefined;
  const heading = pagesHeading.value?.getBoundingClientRect();
  if (heading && y >= heading.top && y <= heading.bottom)
    return { target: null, where: "end" };
  const rows = [
    ...tree.value.querySelectorAll<HTMLElement>(".tree-row[data-id]"),
  ].filter((r) => r.checkVisibility());
  if (!rows.length) return undefined;
  const clampedY = Math.min(
    Math.max(y, rows[0].getBoundingClientRect().top),
    rows.at(-1)!.getBoundingClientRect().bottom - 1,
  );
  const row = rows.find((r) => {
    const rect = r.getBoundingClientRect();
    return clampedY >= rect.top && clampedY < rect.bottom;
  });
  const target = row?.dataset.id;
  if (!row || !target || isWithin(target, moving)) return undefined;
  const rect = row.getBoundingClientRect();
  const at = (clampedY - rect.top) / rect.height;
  const where = at < 0.25 ? "before" : at > 0.75 ? "after" : "inside";
  // Dropping into the slot the item already has is no move.
  const node = byId.value.get(moving);
  if (
    where === "before" &&
    nextSibling(moving, "") === target &&
    node?.parentId === byId.value.get(target)?.parentId
  )
    return undefined;
  if (where === "after" && nextSibling(target, "") === moving) return undefined;
  if (where === "inside" && node?.parentId === target) return undefined;
  return { target, where };
}

/** The marker: a line between rows, or an outline around the row it goes into. */
function drawMarker() {
  const list = tree.value;
  if (!list) return;
  for (const r of list.querySelectorAll(".drop-inside"))
    r.classList.remove("drop-inside");
  const s = spot.value;
  if (!s) return list.removeAttribute("data-drop");
  if (s.target === null) {
    const heading = pagesHeading.value?.getBoundingClientRect();
    if (heading) setLine(heading.left, heading.bottom, heading.width);
    return;
  }
  const row = list.querySelector<HTMLElement>(
    `.tree-row[data-id="${s.target}"]`,
  );
  if (!row) return;
  if (s.where === "inside") {
    list.removeAttribute("data-drop");
    row.classList.add("drop-inside");
    return;
  }
  const rect = row.getBoundingClientRect();
  setLine(rect.left, s.where === "before" ? rect.top : rect.bottom, rect.width);
}

function setLine(left: number, top: number, width: number) {
  const list = tree.value;
  if (!list) return;
  list.dataset.drop = "line";
  list.style.setProperty("--drop-x", `${left}px`);
  list.style.setProperty("--drop-y", `${top}px`);
  list.style.setProperty("--drop-w", `${width}px`);
}

/** Scroll the sidebar while the pointer is near its top or bottom edge. */
function autoScroll() {
  const scroller = tree.value?.closest<HTMLElement>(".sidebar");
  if (scroller && dragging.value) {
    const rect = scroller.getBoundingClientRect();
    const zone = Math.min(48, rect.height / 3);
    const speed =
      lastY < rect.top + zone
        ? -(rect.top + zone - lastY)
        : lastY > rect.bottom - zone
          ? lastY - (rect.bottom - zone)
          : 0;
    if (speed) {
      scroller.scrollTop += Math.max(-20, Math.min(20, speed / 3));
      spot.value = findSpot(lastY);
      drawMarker();
    }
    scrollFrame = requestAnimationFrame(autoScroll);
  }
}

function onPointerUp(event: PointerEvent) {
  if (!pending || event.pointerId !== pending.pointerId) return;
  if (pending.cancelled) {
    // Escaped drag: its release must not click the row either.
    swallowNextClick();
    return endDrag();
  }
  const moving = dragging.value;
  const s = spot.value;
  if (moving) swallowNextClick();
  endDrag();
  if (!moving || !s) return;
  if (s.target === null) return emit("move", moving, null, undefined);
  const target = byId.value.get(s.target);
  if (!target) return;
  if (s.where === "inside") {
    if (!expanded.value.has(target.id)) toggle(target.id);
    emit("move", moving, target.id, undefined);
  } else if (s.where === "before") {
    emit("move", moving, target.parentId, target.id);
  } else {
    emit("move", moving, target.parentId, nextSibling(target.id, moving));
  }
}

function onDragKey(event: KeyboardEvent) {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  if (!pending || !dragging.value) return;
  // Stop showing the drag, but keep watching this pointer until its release.
  pending.cancelled = true;
  pending.row.classList.remove("drag-source");
  dragging.value = undefined;
  spot.value = undefined;
  cancelAnimationFrame(scrollFrame);
  drawMarker();
  document.documentElement.classList.remove("tree-dragging");
}

function cancelDrag() {
  endDrag();
}

function endDrag() {
  pending?.row.classList.remove("drag-source");
  if (pending?.row.hasPointerCapture(pending.pointerId))
    pending.row.releasePointerCapture(pending.pointerId);
  pending = undefined;
  dragging.value = undefined;
  spot.value = undefined;
  cancelAnimationFrame(scrollFrame);
  drawMarker();
  document.documentElement.classList.remove("tree-dragging");
  document.removeEventListener("pointermove", onPointerMove);
  document.removeEventListener("pointerup", onPointerUp);
  document.removeEventListener("pointercancel", cancelDrag);
  document.removeEventListener("keydown", onDragKey, true);
}

function onClickCapture(event: MouseEvent) {
  if (!swallowClick) return;
  swallowClick = false;
  event.preventDefault();
  event.stopPropagation();
}

onBeforeUnmount(endDrag);

function onAdd(parentId: string | null, kind: "page" | "folder") {
  // Show the new item: open its container.
  if (parentId && !expanded.value.has(parentId)) toggle(parentId);
  emit("add", parentId, kind);
}

// Recursive rows use the context instead of forwarding every action upward.
provide(PageTreeKey, {
  currentId: toRef(props, "currentId"),
  children,
  isExpanded,
  open: (id) => emit("open", id),
  openToSide: (id) => emit("openToSide", id),
  toggle,
  add: onAdd,
  rename: (id, title) => emit("rename", id, title),
  star: (id, starred) => emit("star", id, starred),
  remove: (id) => emit("remove", id),
  moveStep,
});
</script>

<template>
  <div class="sidebar-actions flex flex-col gap-px">
    <button
      type="button"
      class="side-button new-page flex min-h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-start text-muted"
      @click="onAdd(null, 'page')"
    >
      <Icon name="plus" /> New page
    </button>
    <button
      type="button"
      class="side-button new-folder flex min-h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-start text-muted"
      @click="onAdd(null, 'folder')"
    >
      <Icon name="folder" /> New folder
    </button>
    <button
      type="button"
      class="side-button gallery-button flex min-h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-start text-muted"
      @click="emit('fromTemplate')"
    >
      <Icon name="template" /> From template
    </button>
    <ActionMenu
      label="Import"
      :items="importItems"
      trigger-class="side-button import-button flex min-h-8 w-full min-w-0 justify-start gap-2 rounded-md px-2 py-1 text-start text-muted"
      @select="onImport"
    >
      <template #trigger><Icon name="open" /> Import…</template>
    </ActionMenu>
  </div>

  <!-- One menu for the Starred and Recent rows (right-click). -->
  <ActionMenu ref="shortcutMenu" no-trigger :label="`Actions for ${shortcutFor?.title || 'Untitled'}`" :items="shortcutItems" @select="onShortcut" />

  <section
    v-if="starred.length"
    class="side-section flex flex-col gap-px"
    aria-labelledby="starred-heading"
  >
    <h2
      id="starred-heading"
      class="side-heading mb-1 mt-1 px-2 text-xs font-semibold uppercase tracking-wide text-muted"
    >
      Starred
    </h2>
    <ul class="flat-list m-0 list-none p-0">
      <li v-for="p in starred" :key="p.id" @contextmenu="onShortcutContextMenu($event, p)">
        <button
          type="button"
          class="tree-link flex min-h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-start"
          @click="emit('open', p.id)"
        >
          <Icon :name="p.kind === 'folder' ? 'folder' : 'page'" />
          <span class="tree-title truncate">{{ p.title || "Untitled" }}</span>
        </button>
      </li>
    </ul>
  </section>

  <section
    v-if="recent.length"
    class="side-section flex flex-col gap-px"
    aria-labelledby="recent-heading"
  >
    <h2
      id="recent-heading"
      class="side-heading mb-1 mt-1 px-2 text-xs font-semibold uppercase tracking-wide text-muted"
    >
      Recent
    </h2>
    <ul class="flat-list m-0 list-none p-0">
      <li v-for="p in recent" :key="p.id" @contextmenu="onShortcutContextMenu($event, p)">
        <button
          type="button"
          class="tree-link recent-link flex min-h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 text-start"
          @click="emit('open', p.id)"
        >
          <Icon name="page" />
          <span class="tree-title truncate">{{ p.title || "Untitled" }}</span>
        </button>
      </li>
    </ul>
  </section>

  <section
    class="side-section flex flex-col gap-px"
    aria-labelledby="pages-heading"
  >
    <h2
      id="pages-heading"
      ref="pagesHeading"
      class="side-heading mb-1 mt-1 px-2 text-xs font-semibold uppercase tracking-wide text-muted"
    >
      Pages
    </h2>
    <ul
      ref="tree"
      class="tree m-0 list-none p-0"
      :data-dragging="dragging"
      @pointerdown="onPointerDown"
      @click.capture="onClickCapture"
    >
      <TreeNode
        v-for="node in children(null)"
        :key="node.id"
        :node="node"
        :level="0"
      />
    </ul>
  </section>
</template>
