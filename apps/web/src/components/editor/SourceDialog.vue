<script setup lang="ts">
/**
 * "Add a source": a bibliography entry for the page, filled in as a form or
 * pasted (BibTeX, or a DOI looked up at doi.org), or picked from a Zotero
 * library. `open` resolves with the new entries as BibTeX text and the keys
 * to cite (Zotero works the page already has are cited, not added again), or
 * `null` when cancelled; the host writes the text to the page's `.bib` file.
 */
import { citationKey, findDoi, formatBibtex, pastedEntries, parseBibtex } from "@mycel/editor";
import { computed, nextTick, reactive, ref, shallowRef, useId } from "vue";
import { fetchDoiBibtex } from "../../utils/doi";
import ZoteroPicker from "./ZoteroPicker.vue";

export interface AddedSources {
  /** The new entries as BibTeX, separated by blank lines. */
  text: string;
  keys: string[];
}

type Mode = "form" | "paste" | "zotero";

const MODES: { value: Mode; label: string }[] = [
  { value: "form", label: "Fill in" },
  { value: "paste", label: "BibTeX or DOI" },
  { value: "zotero", label: "Zotero" },
];

/** Entry types offered by the form, with the field naming where each appeared. */
const TYPES = [
  { type: "article", label: "Journal article", container: "journal", containerLabel: "Journal", pages: true, volume: true },
  { type: "book", label: "Book", container: "publisher", containerLabel: "Publisher", pages: false, volume: false },
  { type: "inproceedings", label: "Conference paper", container: "booktitle", containerLabel: "Conference", pages: true, volume: false },
  { type: "incollection", label: "Book chapter", container: "booktitle", containerLabel: "Book", pages: true, volume: false },
  { type: "online", label: "Web page", container: "organization", containerLabel: "Site", pages: false, volume: false },
  { type: "phdthesis", label: "Thesis", container: "school", containerLabel: "University", pages: false, volume: false },
  { type: "techreport", label: "Report", container: "institution", containerLabel: "Institution", pages: false, volume: false },
  { type: "misc", label: "Other", container: "howpublished", containerLabel: "Published as", pages: false, volume: false },
] as const;

/** A key Typst accepts after `@`. */
const KEY = /^[\p{L}\p{N}_][\p{L}\p{N}_:.-]*$/u;

const id = useId();
const dialog = ref<HTMLDialogElement>();
const mode = ref<Mode>("form");
const taken = shallowRef<ReadonlySet<string>>(new Set());
const form = reactive({ type: "article", authors: "", title: "", year: "", container: "", volume: "", pages: "", url: "", doi: "", key: "" });
const pasted = ref("");
/** The works ticked in the Zotero tab. */
const zoteroPicked = shallowRef<AddedSources | null>(null);
/** Bumped on every open, so the Zotero tab starts afresh. */
const opened = ref(0);
const lookup = reactive({ busy: false, error: "" });
let lookupAbort: AbortController | undefined;
let answer: ((added: AddedSources | null) => void) | undefined;

const kind = computed(() => TYPES.find((t) => t.type === form.type) ?? TYPES[0]);
const autoKey = computed(() => citationKey(form.authors, form.year, form.title, taken.value));
const keyError = computed(() => {
  const key = form.key.trim();
  if (!key) return "";
  if (!KEY.test(key)) return "Use letters, digits and _ : . - (starting with a letter, digit or _).";
  return taken.value.has(key) ? `@${key} is already used on this page.` : "";
});
const entries = computed(() => pastedEntries(pasted.value, taken.value));
/** A DOI to look up: pasted text with one and no BibTeX entries. */
const doi = computed(() => (entries.value.length ? undefined : findDoi(pasted.value)));
/** The pasted entries as the `@` menu shows them. */
const shown = computed(() => entries.value.flatMap((e) => parseBibtex(e.text)));

const canAdd = computed(() => {
  if (mode.value === "zotero") return !!zoteroPicked.value?.keys.length;
  return mode.value === "form" ? !!form.title.trim() && !keyError.value : entries.value.length > 0 || !!doi.value;
});
const addLabel = computed(() => {
  if (mode.value === "paste" && !entries.value.length && doi.value) return "Look up DOI";
  const n = { form: 1, paste: entries.value.length, zotero: zoteroPicked.value?.keys.length ?? 0 }[mode.value];
  return n > 1 ? `Add ${n} sources` : "Add source";
});

/** Ask for a source; `keys` are the page's citation keys and labels (new keys avoid them). */
async function open(keys: Iterable<string>): Promise<AddedSources | null> {
  answer?.(null);
  taken.value = new Set(keys);
  Object.assign(form, { authors: "", title: "", year: "", container: "", volume: "", pages: "", url: "", doi: "", key: "" });
  pasted.value = "";
  zoteroPicked.value = null;
  opened.value++;
  Object.assign(lookup, { busy: false, error: "" });
  await nextTick();
  dialog.value?.showModal();
  return new Promise((resolve) => (answer = resolve));
}

function finish(added: AddedSources | null) {
  lookupAbort?.abort();
  const done = answer;
  answer = undefined;
  dialog.value?.close();
  done?.(added);
}

async function lookUp(found: string) {
  lookupAbort?.abort();
  const abort = (lookupAbort = new AbortController());
  Object.assign(lookup, { busy: true, error: "" });
  try {
    pasted.value = (await fetchDoiBibtex(found, abort.signal)).trim();
  } catch (error) {
    if (!abort.signal.aborted) lookup.error = error instanceof Error ? error.message : String(error);
  } finally {
    if (lookupAbort === abort) lookup.busy = false;
  }
}

function onSubmit() {
  if (!canAdd.value || lookup.busy) return;
  if (mode.value === "zotero") return void finish(zoteroPicked.value);
  if (mode.value === "paste") {
    if (!entries.value.length && doi.value) return void lookUp(doi.value);
    finish({ text: entries.value.map((e) => e.text).join("\n\n"), keys: entries.value.map((e) => e.key) });
    return;
  }
  const key = form.key.trim() || autoKey.value;
  const authors = form.authors
    .split("\n")
    .map((name) => name.trim())
    .filter(Boolean)
    .join(" and ");
  const t = kind.value;
  const text = formatBibtex(key, {
    type: t.type,
    fields: [
      ["author", authors],
      ["title", form.title],
      [t.container, form.container],
      ["year", form.year],
      ["volume", t.volume ? form.volume : ""],
      ["pages", t.pages ? form.pages : ""],
      ["doi", form.doi],
      ["url", form.url],
    ],
  });
  finish({ text, keys: [key] });
}

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    class="source-dialog m-auto max-h-[min(44rem,calc(100dvh-2rem))] w-[min(34rem,calc(100vw-2rem))] overflow-auto rounded-xl border border-line bg-surface p-5 text-ink [&:modal]:[overscroll-behavior:contain] [&::backdrop]:bg-black/40"
    :aria-labelledby="`${id}-title`"
    @close="finish(null)"
  >
    <form class="flex flex-col gap-4" @submit.prevent="onSubmit">
      <h1 :id="`${id}-title`" class="m-0 text-[1.15rem]">Add a source</h1>
      <fieldset class="m-0 flex gap-1 rounded-lg border border-line p-1">
        <legend class="sr-only">How</legend>
        <label
          v-for="choice in MODES"
          :key="choice.value"
          class="flex-1 cursor-pointer rounded-md px-3 py-1.5 text-center has-[:checked]:bg-accent has-[:checked]:text-on-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent"
        >
          <input v-model="mode" type="radio" name="mode" :value="choice.value" class="sr-only" />
          {{ choice.label }}
        </label>
      </fieldset>

      <div v-if="mode === 'form'" class="source-form grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
        <label :for="`${id}-type`">Type</label>
        <select :id="`${id}-type`" v-model="form.type" class="field-input">
          <option v-for="t in TYPES" :key="t.type" :value="t.type">{{ t.label }}</option>
        </select>
        <label :for="`${id}-authors`" class="self-start pt-1.5">Authors</label>
        <div>
          <textarea
            :id="`${id}-authors`"
            v-model="form.authors"
            rows="2"
            class="field-input w-full resize-y"
            :aria-describedby="`${id}-authors-hint`"
            autofocus
          />
          <small :id="`${id}-authors-hint`" class="block text-[0.85rem] text-muted">One per line, as "Last, First" or "First Last".</small>
        </div>
        <label :for="`${id}-title-field`">Title</label>
        <input :id="`${id}-title-field`" v-model="form.title" type="text" required class="field-input" />
        <label :for="`${id}-container`">{{ kind.containerLabel }}</label>
        <input :id="`${id}-container`" v-model="form.container" type="text" class="field-input" />
        <label :for="`${id}-year`">Year</label>
        <input :id="`${id}-year`" v-model="form.year" type="text" inputmode="numeric" size="6" class="field-input justify-self-start" />
        <template v-if="kind.volume">
          <label :for="`${id}-volume`">Volume</label>
          <input :id="`${id}-volume`" v-model="form.volume" type="text" size="6" class="field-input justify-self-start" />
        </template>
        <template v-if="kind.pages">
          <label :for="`${id}-pages`">Pages</label>
          <input :id="`${id}-pages`" v-model="form.pages" type="text" size="10" placeholder="12–34" class="field-input justify-self-start" />
        </template>
        <label :for="`${id}-url`">URL</label>
        <input :id="`${id}-url`" v-model="form.url" type="url" class="field-input" autocapitalize="none" spellcheck="false" />
        <label :for="`${id}-doi`">DOI</label>
        <input :id="`${id}-doi`" v-model="form.doi" type="text" placeholder="10.1000/xyz" class="field-input font-mono" autocapitalize="none" spellcheck="false" />
        <label :for="`${id}-key`" class="self-start pt-1.5">Key</label>
        <div>
          <input
            :id="`${id}-key`"
            v-model="form.key"
            type="text"
            :placeholder="autoKey"
            class="field-input w-full font-mono"
            autocapitalize="none"
            spellcheck="false"
            :aria-invalid="!!keyError"
            :aria-describedby="`${id}-key-hint`"
          />
          <small :id="`${id}-key-hint`" class="block text-[0.85rem]" :class="keyError ? 'text-danger' : 'text-muted'">
            {{ keyError || `Cited as @${form.key.trim() || autoKey}.` }}
          </small>
        </div>
      </div>

      <ZoteroPicker v-else-if="mode === 'zotero'" :key="opened" v-model:picked="zoteroPicked" :taken="taken" />

      <div v-else class="flex flex-col gap-2">
        <label :for="`${id}-paste`">BibTeX entries, or a DOI or doi.org link</label>
        <textarea
          :id="`${id}-paste`"
          v-model="pasted"
          rows="7"
          class="field-input resize-y font-mono text-sm"
          placeholder="@article{key, author = {…}, title = {…}, year = {…}}"
          autocapitalize="none"
          spellcheck="false"
          autofocus
          :aria-describedby="`${id}-paste-status`"
        />
        <p :id="`${id}-paste-status`" class="m-0 text-sm" :class="lookup.error ? 'text-danger' : 'text-muted'" role="status">
          <template v-if="lookup.busy">Looking up {{ doi }}…</template>
          <template v-else-if="lookup.error">{{ lookup.error }}</template>
          <template v-else-if="doi">DOI {{ doi }}: look it up at doi.org to get its BibTeX.</template>
          <template v-else-if="pasted.trim() && !entries.length">No BibTeX entries found.</template>
        </p>
        <ul v-if="shown.length" class="pasted-entries m-0 flex list-none flex-col gap-1 p-0">
          <li v-for="entry in shown" :key="entry.key" class="rounded-md border border-line px-2 py-1">
            <span class="font-medium">{{ entry.text }}</span>
            <span class="text-muted"> — {{ entry.detail || "untitled" }}</span>
            <code class="block font-mono text-xs text-muted">@{{ entry.key }}</code>
          </li>
        </ul>
      </div>

      <div class="dialog-actions flex justify-end gap-2">
        <button
          type="button"
          class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-4 py-2 text-ink [font:inherit]"
          @click="finish(null)"
        >
          Cancel
        </button>
        <button
          type="submit"
          class="primary min-h-target cursor-pointer rounded-md border border-accent bg-accent px-4 py-2 text-on-accent [font:inherit] disabled:cursor-default disabled:opacity-50"
          :disabled="!canAdd || lookup.busy"
        >
          {{ addLabel }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.field-input {
  min-height: var(--target-size);
  border: 1px solid var(--color-muted);
  border-radius: 0.375rem;
  background: var(--color-canvas);
  padding: 0.375rem 0.5rem;
  color: inherit;
  font: inherit;
}
.field-input:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}
</style>
