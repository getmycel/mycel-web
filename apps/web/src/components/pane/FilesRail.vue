<script setup lang="ts">
/**
 * The page's files beside its editor (above it on phones): the main
 * document, the chapters it includes in reading order, the other `.typ`
 * files nothing includes, text sources (bibliographies, data) and assets.
 * Choosing a row asks the pane to show that file; the footer adds files and
 * removes the ones the last successful compile didn't read. The rail only
 * says what to do, the pane does it.
 */
import { parseBibtex } from "@mycel/editor";
import { computed, nextTick, shallowReactive, useId, useTemplateRef, watch } from "vue";
import type { PageFileEntry } from "../../composables/usePageFiles";
import { pickFiles } from "../../utils/pickFiles";
import { useStoredWidth } from "../../composables/useStoredWidth";
import ConfirmDialog from "../ui/ConfirmDialog.vue";
import Icon from "../ui/Icon.vue";
import ResizeHandle from "../ui/ResizeHandle.vue";

const props = defineProps<{
  entries: readonly PageFileEntry[];
  /** The `.typ` files the main document includes, in reading order. */
  includes: readonly string[];
  /** Paths the last settled compile read; `null` while the document has errors. */
  used: ReadonlySet<string> | null;
  /** The shown file's path; `null` for the main document. */
  current: string | null;
  /** Above the page (phones) instead of beside it. */
  top: boolean;
  read: (path: string) => Promise<Uint8Array<ArrayBuffer> | undefined>;
}>();
/** The rail's width beside the editor, dragged from its edge (shared by the panes). */
const railWidth = useStoredWidth("mycel:files-rail-width", 224, 160, 480);

const emit = defineEmits<{
  /** Show a file (`null`: the main document). */
  show: [path: string | null];
  add: [files: File[]];
  remove: [paths: string[]];
}>();
const folded = defineModel<boolean>("folded", { required: true });

const id = useId();
const bodyId = `${id}-body`;
const nav = useTemplateRef<HTMLElement>("nav");
const confirm = useTemplateRef<InstanceType<typeof ConfirmDialog>>("confirm");
/** What the open confirmation is about: file paths, or package specs. */
const confirming = shallowReactive<{ labels: string[]; used: boolean }>({ labels: [], used: false });

const isTypst = (path: string) => path.toLowerCase().endsWith(".typ");
const isBib = (path: string) => path.toLowerCase().endsWith(".bib");

interface Row {
  /** The file's path, or a bundled package's folder. */
  path: string;
  /** What the row shows: the path, or the package's spec. */
  label: string;
  /** The files the row stands for: its own path, or every file of the package. */
  files: string[];
  /** A bundled package: not a file to open. */
  package: boolean;
  /** Not read by the last compile (known only while it had no errors). */
  unused: boolean;
  detail: string;
}
interface Group {
  id: "chapters" | "not-included" | "sources" | "assets" | "packages";
  label: string;
  dimmed: boolean;
  rows: Row[];
}

/** Entry counts of the page's bibliographies, refreshed after each compile. */
const bibEntries = shallowReactive(new Map<string, number>());
watch(
  () => [props.entries, props.used] as const,
  async ([entries]) => {
    const decoder = new TextDecoder();
    for (const entry of entries) {
      if (entry.kind !== "source" || !isBib(entry.path)) continue;
      const data = await props.read(entry.path);
      if (data) bibEntries.set(entry.path, parseBibtex(decoder.decode(data)).length);
    }
  },
  { immediate: true },
);

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const entryCount = (n: number) => (n === 1 ? "1 entry" : `${n} entries`);

/**
 * The package a bundled file belongs to: `packages/<namespace>/<name>/<version>/…`
 * (the `typst --package-path` layout a `.mycel` file uses).
 */
function packageOf(path: string): { dir: string; spec: string } | undefined {
  const match = /^packages\/([^/]+)\/([^/]+)\/([^/]+)\//.exec(path);
  return match ? { dir: match[0].slice(0, -1), spec: `@${match[1]}/${match[2]}:${match[3]}` } : undefined;
}

const groups = computed<Group[]>(() => {
  const used = props.used;
  const row = (entry: PageFileEntry, chapter: boolean): Row => ({
    path: entry.path,
    label: entry.path,
    files: [entry.path],
    package: false,
    // A chapter the document includes is used by definition.
    unused: !chapter && !!used && !used.has(entry.path),
    detail: isBib(entry.path) && bibEntries.has(entry.path) ? entryCount(bibEntries.get(entry.path) ?? 0) : "",
  });
  // A bundled package is one row, not its files: they aren't the document's to edit.
  const packages = new Map<string, Row>();
  const own: PageFileEntry[] = [];
  for (const entry of props.entries) {
    const pkg = packageOf(entry.path);
    if (!pkg) {
      own.push(entry);
      continue;
    }
    const found = packages.get(pkg.dir) ?? {
      path: pkg.dir,
      label: pkg.spec,
      files: [],
      package: true,
      unused: !!used,
      detail: "bundled",
    };
    found.files.push(entry.path);
    // Used when the compile read any of its files.
    if (used?.has(entry.path)) found.unused = false;
    packages.set(pkg.dir, found);
  }
  const byPath = new Map(own.map((entry) => [entry.path, entry]));
  const typSources = (entry: PageFileEntry | undefined): entry is PageFileEntry =>
    !!entry && entry.kind === "source" && isTypst(entry.path);
  const chapters = [...new Set(props.includes)].map((path) => byPath.get(path)).filter(typSources);
  const chapterPaths = new Set(chapters.map((entry) => entry.path));
  const rest = own.filter((entry) => typSources(entry) && !chapterPaths.has(entry.path));
  const sources = own.filter((entry) => entry.kind === "source" && !isTypst(entry.path));
  const assets = own.filter((entry) => entry.kind === "asset");
  return [
    { id: "chapters", label: "Chapters", dimmed: false, rows: chapters.map((entry) => row(entry, true)) },
    { id: "not-included", label: "Not included", dimmed: true, rows: rest.map((entry) => row(entry, false)) },
    { id: "sources", label: "Sources", dimmed: false, rows: sources.map((entry) => row(entry, false)) },
    { id: "assets", label: "Assets", dimmed: false, rows: assets.map((entry) => row(entry, false)) },
    { id: "packages", label: "Packages", dimmed: false, rows: [...packages.values()].sort((a, b) => a.label.localeCompare(b.label)) },
  ].filter((group): group is Group => group.rows.length > 0);
});

const rowsByPath = computed(() => new Map(groups.value.flatMap((group) => group.rows.map((r) => [r.path, r] as const))));
const unusedRows = computed(() => groups.value.flatMap((group) => group.rows.filter((r) => r.unused)));
const info = computed(() => {
  if (props.used === null) return "Whether files are used shows once the document compiles without errors.";
  return unusedRows.value.length
    ? `${plural(unusedRows.value.length, "file")} not used.`
    : "A file is used when the document reads it.";
});

/** Ask before deleting `rows` (a package row deletes all its files). */
async function ask(rows: readonly Row[], isUsed: boolean) {
  if (!rows.length) return;
  confirming.labels = rows.map((r) => r.label);
  confirming.used = isUsed;
  if (await confirm.value?.ask()) emit("remove", rows.flatMap((r) => r.files));
}

/** Ask before deleting the row at `path`. */
function askFor(path: string, isUsed: boolean) {
  const found = rowsByPath.value.get(path);
  if (found) void ask([found], isUsed);
}

const confirmTitle = computed(() =>
  confirming.labels.length === 1 ? "Delete this file?" : `Delete ${confirming.labels.length} files?`,
);

async function addFiles() {
  const files = await pickFiles({ multiple: true });
  if (files.length) emit("add", files);
}

/** Arrow keys walk the rows; Delete asks to delete the focused file. */
function onKeydown(event: KeyboardEvent) {
  const row = (event.target as HTMLElement).closest<HTMLElement>("[data-rail-item]");
  const items = Array.from(nav.value?.querySelectorAll<HTMLElement>("[data-rail-item]") ?? []);
  if (!row) return;
  const at = items.indexOf(row);
  const target =
    event.key === "ArrowDown" ? items[at + 1]
    : event.key === "ArrowUp" ? items[at - 1]
    : event.key === "Home" ? items[0]
    : event.key === "End" ? items[items.length - 1]
    : undefined;
  if (target) {
    event.preventDefault();
    target.focus();
  } else if (event.key === "Delete" && row.dataset.path && row.dataset.path !== "main.typ") {
    event.preventDefault();
    askFor(row.dataset.path, row.dataset.usage !== "unused");
  }
}

/** Unfold the rail and focus the shown file's row. */
async function focus() {
  folded.value = false;
  await nextTick();
  const items = nav.value?.querySelectorAll<HTMLElement>("[data-rail-item]");
  const shown = nav.value?.querySelector<HTMLElement>("[data-rail-item][aria-current=true]");
  (shown ?? items?.[0])?.focus();
}

defineExpose({ focus });

const rowClass =
  "files-rail-row flex min-h-target min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm border-0 bg-transparent py-0.5 ps-2 pe-1 text-start text-sm text-ink [font:inherit] hover:bg-ink/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent aria-[current=true]:bg-accent/15 aria-[current=true]:font-semibold";
const buttonClass =
  "min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 py-1 text-sm text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
</script>

<template>
  <aside
    class="files-rail relative flex min-h-0 min-w-0 flex-col bg-surface"
    :class="[
      props.top ? 'border-b border-line' : 'border-e border-line',
      props.top && !folded ? 'max-h-[45dvh]' : '',
    ]"
    :style="!props.top && !folded ? { width: `${railWidth.width.value}px` } : undefined"
    :data-folded="folded"
  >
    <ResizeHandle v-if="!props.top && !folded" :size="railWidth" label="Resize the files list" />
    <button
      type="button"
      class="files-rail-toggle flex min-h-target shrink-0 cursor-pointer items-center gap-2 border-0 bg-transparent px-1.5 text-start text-muted [font:inherit] hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      :aria-expanded="!folded"
      :aria-controls="bodyId"
      :aria-label="folded ? 'Show files' : 'Hide files'"
      :title="folded ? 'Show files' : 'Hide files'"
      @click="folded = !folded"
    >
      <Icon name="sidebar" />
      <span v-if="props.top || !folded" aria-hidden="true" class="text-xs font-semibold tracking-wide uppercase">Files</span>
    </button>

    <div :id="bodyId" v-show="!folded" class="flex min-h-0 flex-1 flex-col">
      <nav ref="nav" aria-label="Page files" class="min-h-0 flex-1 overflow-y-auto pb-1" @keydown="onKeydown">
        <section class="files-rail-group" data-group="document" :aria-labelledby="`${id}-document`">
          <!-- One row under its own heading: the heading is for screen readers. -->
          <h2 :id="`${id}-document`" class="sr-only">Document</h2>
          <ul class="m-0 list-none p-0">
            <li class="flex items-center">
              <button
                type="button"
                data-rail-item
                data-path="main.typ"
                :class="rowClass"
                :aria-current="props.current === null ? 'true' : undefined"
                @click="emit('show', null)"
              >
                <span class="truncate font-mono">main.typ</span>
                <!-- A word, not a dot: a dot next to a file name reads as "unsaved". -->
                <span
                  class="entry-dot ms-auto shrink-0 rounded border border-line px-1 text-[0.65rem] uppercase tracking-wide text-muted"
                  title="The file Typst compiles; it includes the others"
                >entry</span>
              </button>
            </li>
          </ul>
        </section>

        <section
          v-for="group in groups"
          :key="group.id"
          class="files-rail-group"
          :data-group="group.id"
          :aria-labelledby="`${id}-${group.id}`"
        >
          <h2 :id="`${id}-${group.id}`" class="m-0 px-2 pt-2 text-xs font-semibold tracking-wide text-muted uppercase">{{ group.label }}</h2>
          <!-- Rows dim, not the heading: dimmed small text would be too faint to read. -->
          <ul class="m-0 list-none p-0" :class="group.dimmed ? 'opacity-70' : ''">
            <li v-for="row in group.rows" :key="row.path" class="group/row flex items-center">
              <!-- A bundled package isn't opened: its files are the package's, not the document's. -->
              <div
                v-if="row.package"
                data-rail-item
                tabindex="0"
                :data-path="row.path"
                :data-usage="props.used === null ? 'unknown' : row.unused ? 'unused' : 'used'"
                :class="[rowClass, 'cursor-default hover:bg-transparent']"
                :title="`${row.label}: a package that comes with this document, so it compiles offline and as written`"
              >
                <span class="truncate font-mono">{{ row.label }}</span>
                <span class="shrink-0 text-xs text-muted">{{ row.detail }}</span>
                <span v-if="row.unused" class="file-usage shrink-0 text-xs text-warn">Not used</span>
              </div>
              <button
                v-else
                type="button"
                data-rail-item
                :data-path="row.path"
                :data-usage="props.used === null ? 'unknown' : row.unused ? 'unused' : 'used'"
                :class="rowClass"
                :title="row.path"
                :aria-current="props.current === row.path ? 'true' : undefined"
                @click="emit('show', row.path)"
              >
                <span class="truncate font-mono">{{ row.label }}</span>
                <span v-if="row.detail" class="shrink-0 text-xs text-muted">{{ row.detail }}</span>
                <span v-if="row.unused" class="file-usage shrink-0 text-xs text-warn">Not used</span>
              </button>
              <button
                type="button"
                class="icon-button files-rail-delete opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 pointer-coarse:opacity-100 min-h-target min-w-target"
                :aria-label="`Delete ${row.label}`"
                :title="`Delete ${row.label}`"
                @click="ask([row], !row.unused)"
              >
                <Icon name="close" />
              </button>
            </li>
          </ul>
        </section>
      </nav>

      <div class="files-rail-footer flex shrink-0 flex-col gap-1.5 border-t border-line p-2">
        <p class="files-rail-info m-0 text-xs text-muted">{{ info }}</p>
        <button
          v-if="unusedRows.length"
          type="button"
          class="remove-unused"
          :class="buttonClass"
          @click="ask(unusedRows, false)"
        >
          Remove unused ({{ unusedRows.length }})
        </button>
        <button type="button" class="add-files" :class="buttonClass" @click="addFiles">Add files…</button>
      </div>
    </div>

    <ConfirmDialog ref="confirm" :title="confirmTitle" confirm-label="Delete" cancel-label="Keep">
      <p v-if="confirming.labels.length === 1" class="font-mono text-sm">{{ confirming.labels[0] }}</p>
      <ul v-else class="max-h-40 overflow-auto font-mono text-sm">
        <li v-for="label in confirming.labels" :key="label">{{ label }}</li>
      </ul>
      <p v-if="confirming.used">
        The document uses this file; after deleting it, the document shows an error where it's used.
      </p>
      <p>Deleted files can't be brought back with undo.</p>
    </ConfirmDialog>
  </aside>
</template>
