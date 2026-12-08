<script setup lang="ts">
/**
 * The command palette (Ctrl/⌘+P): a search box over the app's commands
 * (`commands.ts`, the ids `onMenuCommand` runs) and, once something is typed,
 * the workspace's pages. Every word typed must appear in a result's label.
 * Arrow keys move, Enter runs, Escape closes. A combobox with a listbox, the
 * active option named by `aria-activedescendant`.
 */
import { computed, nextTick, shallowRef, useId, useTemplateRef, watch } from "vue";

export interface PaletteCommand {
  id: string;
  label: string;
  keys?: string;
}
export interface PalettePage {
  id: string;
  title: string;
  /** The folders it is in ("Thesis / Drafts"). */
  location?: string;
}

const props = defineProps<{
  commands: readonly PaletteCommand[];
  pages: readonly PalettePage[];
}>();
const emit = defineEmits<{
  run: [id: string];
  openPage: [id: string];
}>();

/** How many pages a query lists at most. */
const MAX_PAGES = 8;

interface Result {
  key: string;
  kind: "command" | "page";
  id: string;
  label: string;
  detail?: string;
}

const id = useId();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const input = useTemplateRef<HTMLInputElement>("input");
const list = useTemplateRef<HTMLElement>("list");
const query = shallowRef("");
const active = shallowRef(0);

const matches = (label: string, words: readonly string[]) => {
  const text = label.toLowerCase();
  return words.every((word) => text.includes(word));
};

const results = computed<Result[]>(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean);
  const commands = props.commands
    .filter((c) => matches(c.label, words))
    .map((c): Result => ({ key: `c:${c.id}`, kind: "command", id: c.id, label: c.label, detail: c.keys }));
  if (!words.length) return commands;
  const pages = props.pages
    .filter((p) => matches(`${p.title || "Untitled"} ${p.location ?? ""}`, words))
    .slice(0, MAX_PAGES)
    .map((p): Result => ({ key: `p:${p.id}`, kind: "page", id: p.id, label: p.title || "Untitled", detail: p.location }));
  return [...commands, ...pages];
});
const firstPage = computed(() => results.value.findIndex((r) => r.kind === "page"));

watch(results, () => (active.value = 0));
watch(active, async (at) => {
  await nextTick();
  list.value?.querySelector(`[data-index="${at}"]`)?.scrollIntoView({ block: "nearest" });
});

function open() {
  query.value = "";
  active.value = 0;
  dialog.value?.showModal();
  input.value?.focus();
}

function choose(result: Result | undefined) {
  if (!result) return;
  dialog.value?.close();
  if (result.kind === "page") emit("openPage", result.id);
  else emit("run", result.id);
}

function onKeydown(event: KeyboardEvent) {
  const count = results.value.length;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (count) active.value = (active.value + (event.key === "ArrowDown" ? 1 : count - 1)) % count;
  } else if (event.key === "Home" && event.ctrlKey) {
    event.preventDefault();
    active.value = 0;
  } else if (event.key === "End" && event.ctrlKey) {
    event.preventDefault();
    active.value = Math.max(0, count - 1);
  } else if (event.key === "Enter") {
    event.preventDefault();
    choose(results.value[active.value]);
  }
}

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    class="command-palette mx-auto mt-[12vh] mb-auto flex max-h-[min(30rem,calc(100dvh-4rem))] w-[min(34rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-line bg-surface p-0 text-ink not-open:hidden [&::backdrop]:bg-black/30"
    aria-label="Commands and pages"
    closedby="any"
  >
    <input
      ref="input"
      v-model="query"
      type="text"
      role="combobox"
      class="palette-input w-full border-0 border-b border-line bg-transparent px-4 py-3 text-base text-ink outline-none [font:inherit] placeholder:text-muted"
      placeholder="Find a command or page…"
      aria-label="Find a command or page"
      aria-expanded="true"
      :aria-controls="`${id}-list`"
      :aria-activedescendant="results.length ? `${id}-option-${active}` : undefined"
      autocomplete="off"
      spellcheck="false"
      @keydown="onKeydown"
    />
    <ul :id="`${id}-list`" ref="list" role="listbox" aria-label="Results" class="m-0 min-h-0 flex-1 list-none overflow-y-auto p-1">
      <template v-for="(result, i) in results" :key="result.key">
        <li v-if="i === firstPage" role="presentation" class="px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-muted uppercase">
          Pages
        </li>
        <li
          :id="`${id}-option-${i}`"
          role="option"
          class="palette-option flex min-h-target cursor-pointer items-center gap-3 rounded-md px-3 py-1.5 text-sm aria-selected:bg-accent/15"
          :data-index="i"
          :data-kind="result.kind"
          :data-id="result.id"
          :aria-selected="i === active"
          @pointermove="active = i"
          @click="choose(result)"
        >
          <span class="min-w-0 flex-1 truncate">{{ result.label }}</span>
          <kbd v-if="result.kind === 'command' && result.detail" class="shrink-0 rounded border border-line bg-canvas px-1.5 font-mono text-xs text-muted">{{ result.detail }}</kbd>
          <span v-else-if="result.detail" class="shrink-0 truncate text-xs text-muted">{{ result.detail }}</span>
        </li>
      </template>
      <li v-if="!results.length" role="presentation" class="px-3 py-2 text-sm text-muted">Nothing matches.</li>
    </ul>
  </dialog>
</template>
