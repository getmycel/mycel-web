<script setup lang="ts">
/**
 * A text file of the page (a bibliography, data, a `.typ` the document
 * doesn't include) as plain text, bound to its `Y.Text`. Typing becomes one
 * delete and one insert of what changed, so collaborators' edits merge;
 * their edits move the text under the caret instead of resetting it. For a
 * `.bib`, the entries it defines are listed beside the text.
 */
import { type ReferenceTarget, parseBibtex } from "@mycel/editor";
import { onBeforeUnmount, shallowRef, useId, useTemplateRef, watchEffect } from "vue";
import type * as Y from "yjs";

const props = defineProps<{
  path: string;
  text: Y.Text;
}>();

const area = useTemplateRef<HTMLTextAreaElement>("area");
const labelId = useId();
const isBib = () => props.path.toLowerCase().endsWith(".bib");
const entries = shallowRef<readonly ReferenceTarget[]>([]);
/** Marks this view's own edits, so its observer doesn't write them back into the textarea. */
const origin = {};

/** Where `index` is after the edits in `delta` (a Y.Text event's change list). */
function mapIndex(delta: ReadonlyArray<{ insert?: unknown; delete?: number; retain?: number }>, index: number): number {
  let at = 0;
  let shift = 0;
  for (const op of delta) {
    if (op.retain) at += op.retain;
    else if (typeof op.insert === "string") {
      if (at < index) shift += op.insert.length;
    } else if (op.delete) {
      shift -= Math.max(0, Math.min(op.delete, index - at));
      at += op.delete;
    }
  }
  return index + shift;
}

let parseTimer: ReturnType<typeof setTimeout> | undefined;
/** The entry list follows the text after a pause in typing (a large file isn't parsed per key). */
function scheduleEntries(text: Y.Text) {
  clearTimeout(parseTimer);
  if (!isBib()) {
    entries.value = [];
    return;
  }
  parseTimer = setTimeout(() => (entries.value = parseBibtex(text.toString())), 200);
}
onBeforeUnmount(() => clearTimeout(parseTimer));

// Bind the textarea to the text file: load it, then follow other writers' edits.
watchEffect(
  (onCleanup) => {
    const el = area.value;
    const text = props.text;
    if (!el) return;
    el.value = text.toString();
    entries.value = isBib() ? parseBibtex(el.value) : [];
    const observer = (event: Y.YTextEvent, transaction: Y.Transaction) => {
      scheduleEntries(text);
      if (transaction.origin === origin) return;
      const [start, end] = [el.selectionStart, el.selectionEnd];
      el.value = text.toString();
      // A caret in the page must not jump to the end when someone else types above it.
      if (document.activeElement === el) el.setSelectionRange(mapIndex(event.delta, start), mapIndex(event.delta, end));
    };
    text.observe(observer);
    onCleanup(() => text.unobserve(observer));
  },
  { flush: "post" },
);

/** Write what the user changed: the text between the common start and end of the old and new value. */
function onInput() {
  const el = area.value;
  const text = props.text;
  if (!el) return;
  const before = text.toString();
  const after = el.value;
  if (before === after) return;
  let start = 0;
  const shortest = Math.min(before.length, after.length);
  while (start < shortest && before[start] === after[start]) start++;
  let end = 0;
  while (end < shortest - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  const apply = () => {
    if (before.length - start - end > 0) text.delete(start, before.length - start - end);
    if (after.length - start - end > 0) text.insert(start, after.slice(start, after.length - end));
  };
  if (text.doc) text.doc.transact(apply, origin);
  else apply();
}
</script>

<template>
  <section
    class="source-file-view grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)] border-e border-line bg-surface [contain:strict] [container-type:size]"
    aria-label="Source file"
  >
    <header class="flex min-h-target items-center gap-2 border-b border-line px-3">
      <h2 :id="labelId" class="m-0 truncate font-mono text-sm font-semibold" :title="props.path">{{ props.path }}</h2>
    </header>
    <div
      class="grid min-h-0 gap-3 p-3"
      :class="isBib() ? 'grid-rows-[minmax(0,1fr)_minmax(0,auto)] @min-[40rem]:grid-cols-[minmax(0,1fr)_16rem] @min-[40rem]:grid-rows-1' : 'grid-rows-1'"
    >
      <textarea
        ref="area"
        class="source-text block size-full min-h-0 resize-none rounded-md border border-line bg-canvas p-3 font-mono text-sm leading-relaxed text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        :aria-labelledby="labelId"
        spellcheck="false"
        autocapitalize="off"
        autocomplete="off"
        wrap="off"
        @input="onInput"
      ></textarea>
      <div v-if="isBib()" class="bib-entries min-h-0 overflow-y-auto" role="region" aria-label="Bibliography entries">
        <h3 class="m-0 mb-1 text-xs font-semibold tracking-wide text-muted uppercase">
          {{ entries.length === 1 ? "1 entry" : `${entries.length} entries` }}
        </h3>
        <p v-if="!entries.length" class="m-0 text-sm text-muted">No entries yet.</p>
        <ul v-else class="m-0 flex list-none flex-col gap-2 p-0">
          <li v-for="entry in entries" :key="entry.key" class="bib-entry text-sm">
            <span class="font-mono text-xs text-accent">{{ entry.key }}</span>
            <span class="block">{{ entry.text }}</span>
            <span v-if="entry.detail" class="block text-xs text-muted">{{ entry.detail }}</span>
          </li>
        </ul>
      </div>
    </div>
  </section>
</template>
