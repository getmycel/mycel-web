<script setup lang="ts">
/**
 * The "Zotero" tab of "Add a source": search a Zotero library and tick the
 * works to add. Libraries come from the Zotero app on this computer (desktop,
 * found by itself) and from zotero.org (connected once with an API key).
 * `picked` is the ticked works as entries for the page (or `null` with none
 * ticked); ticks survive new searches and other libraries.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, useId, watch } from "vue";
import { isTauriDesktop } from "../../connect";
import {
  connectZotero,
  connectZoteroApp,
  loadZotero,
  saveZotero,
  searchZotero,
  zoteroEntries,
  type ZoteroConnection,
  type ZoteroItem,
} from "../../utils/zotero";

const props = defineProps<{
  /** The page's citation keys and labels. */
  taken: ReadonlySet<string>;
}>();
const picked = defineModel<{ text: string; keys: string[] } | null>("picked", { required: true });

const id = useId();
const desktop = isTauriDesktop();
const web = shallowRef<ZoteroConnection | null>(loadZotero());
const app = shallowRef<ZoteroConnection | null>(null);
/** Why the Zotero app couldn't be reached (desktop), shown while nothing is connected. */
const appError = ref("");
const apiKey = ref("");
/** The chosen library as `source:path`. */
const library = ref("");
const query = ref("");
const results = shallowRef<ZoteroItem[]>([]);
const more = ref(false);
const status = reactive({ busy: false, error: "" });
/** Ticked works by library and Zotero item id, across searches. */
const ticked = shallowRef(new Map<string, ZoteroItem>());

/** Every library to choose from: the app's first. */
const libraries = computed(() =>
  [app.value, web.value].flatMap((conn) =>
    (conn?.libraries ?? []).map((lib) => ({
      value: `${conn!.source}:${lib.path}`,
      label: conn!.source === "app" ? `${lib.name} (Zotero app)` : `${lib.name} (zotero.org)`,
    })),
  ),
);
const connected = computed(() => libraries.value.length > 0);

let abort: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

function begin(): AbortController {
  abort?.abort();
  Object.assign(status, { busy: true, error: "" });
  return (abort = new AbortController());
}

function fail(run: AbortController, error: unknown) {
  if (!run.signal.aborted) status.error = error instanceof Error ? error.message : String(error);
}

function end(run: AbortController) {
  if (abort === run) status.busy = false;
}

/** Keep the chosen library if it's still there, else take the first. */
function chooseLibrary() {
  if (!libraries.value.some((lib) => lib.value === library.value)) library.value = libraries.value[0]?.value ?? "";
}

async function findApp() {
  if (!desktop) return;
  const run = begin();
  try {
    app.value = await connectZoteroApp(run.signal);
    appError.value = "";
    chooseLibrary();
  } catch (error) {
    if (!run.signal.aborted) appError.value = error instanceof Error ? error.message : String(error);
  } finally {
    end(run);
  }
}

async function connect() {
  if (!apiKey.value.trim() || status.busy) return;
  const run = begin();
  try {
    const found = await connectZotero(apiKey.value, run.signal);
    saveZotero(found);
    apiKey.value = "";
    web.value = found;
    library.value = `web:${found.libraries[0].path}`;
  } catch (error) {
    fail(run, error);
  } finally {
    end(run);
  }
}

function disconnect() {
  abort?.abort();
  saveZotero(null);
  web.value = null;
  status.error = "";
  chooseLibrary();
}

async function search() {
  const [source, path] = [library.value.slice(0, library.value.indexOf(":")), library.value.slice(library.value.indexOf(":") + 1)];
  const conn = source === "app" ? app.value : web.value;
  if (!conn) return;
  const run = begin();
  try {
    const found = await searchZotero(conn, path, query.value, run.signal);
    results.value = found.items;
    more.value = found.more;
  } catch (error) {
    fail(run, error);
    if (!run.signal.aborted) results.value = [];
  } finally {
    end(run);
  }
}

// Search as one types (after a pause), and at once on changing library.
watch(query, () => {
  clearTimeout(timer);
  timer = setTimeout(search, 300);
});
watch(library, search);
// The app first (desktop), so its library is the one chosen; choosing one searches it.
onMounted(async () => {
  await findApp();
  chooseLibrary();
});
onBeforeUnmount(() => {
  clearTimeout(timer);
  abort?.abort();
});

const tickId = (item: ZoteroItem) => `${library.value}/${item.id}`;

function toggle(item: ZoteroItem) {
  const next = new Map(ticked.value);
  if (next.has(tickId(item))) next.delete(tickId(item));
  else next.set(tickId(item), item);
  ticked.value = next;
}

watch(
  [ticked, () => props.taken],
  () => {
    const items = [...ticked.value.values()];
    picked.value = items.length ? zoteroEntries(items, props.taken) : null;
  },
  { immediate: true },
);

const statusText = computed(() => {
  if (status.error) return status.error;
  if (status.busy) return connected.value ? "Searching…" : "Connecting…";
  if (!connected.value) return "";
  if (!results.value.length) return query.value.trim() ? "Nothing matches." : "This library is empty.";
  const shown = more.value ? `Showing the first ${results.value.length}; type to narrow.` : "";
  const n = ticked.value.size;
  return [n ? `${n} ticked.` : "", shown].filter(Boolean).join(" ");
});
</script>

<template>
  <div class="zotero-picker flex flex-col gap-2">
    <template v-if="connected">
      <div class="flex items-center gap-2">
        <label :for="`${id}-library`" class="sr-only">Library</label>
        <select :id="`${id}-library`" v-model="library" class="field-input min-w-0 flex-1">
          <option v-for="lib in libraries" :key="lib.value" :value="lib.value">{{ lib.label }}</option>
        </select>
        <button
          v-if="web"
          type="button"
          class="zotero-disconnect cursor-pointer border-0 bg-transparent p-1 text-sm text-muted underline [font:inherit]"
          @click="disconnect"
        >
          Disconnect {{ web.username }}
        </button>
      </div>
      <label :for="`${id}-query`" class="sr-only">Search</label>
      <input
        :id="`${id}-query`"
        v-model="query"
        type="search"
        class="field-input"
        placeholder="Title, author or year"
        autocapitalize="none"
        spellcheck="false"
        autofocus
        @keydown.enter.prevent="search"
      />
      <ul v-if="results.length" class="zotero-results m-0 flex max-h-72 list-none flex-col gap-1 overflow-auto p-0">
        <li v-for="item in results" :key="item.id">
          <label class="flex cursor-pointer gap-2 rounded-md border border-line px-2 py-1 has-[:checked]:border-accent">
            <input type="checkbox" class="mt-1" :checked="ticked.has(tickId(item))" @change="toggle(item)" />
            <span class="min-w-0">
              <span class="block font-medium">{{ item.title }}</span>
              <span class="block text-sm text-muted">{{ [item.creators, item.year].filter(Boolean).join(", ") }}</span>
              <code class="block font-mono text-xs text-muted">
                @{{ item.key }}<template v-if="taken.has(item.key)"> · already on this page</template>
              </code>
            </span>
          </label>
        </li>
      </ul>
    </template>

    <template v-else>
      <div v-if="desktop" class="zotero-app flex flex-col items-start gap-1">
        <p class="m-0 text-sm" :class="appError ? 'text-danger' : 'text-muted'">
          {{ appError || "Looking for the Zotero app on this computer…" }}
        </p>
        <button
          v-if="appError"
          type="button"
          class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-4 py-2 text-ink [font:inherit]"
          :disabled="status.busy"
          @click="findApp"
        >
          Try again
        </button>
      </div>
      <label :for="`${id}-key`">{{ desktop ? "Or connect to zotero.org with an API key" : "Zotero API key" }}</label>
      <div class="flex gap-2">
        <input
          :id="`${id}-key`"
          v-model="apiKey"
          type="password"
          class="field-input min-w-0 flex-1 font-mono"
          autocomplete="off"
          autocapitalize="none"
          spellcheck="false"
          :autofocus="!desktop"
          :aria-describedby="`${id}-key-hint`"
          @keydown.enter.prevent="connect"
        />
        <button
          type="button"
          class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-4 py-2 text-ink [font:inherit] disabled:cursor-default disabled:opacity-50"
          :disabled="!apiKey.trim() || status.busy"
          @click="connect"
        >
          Connect
        </button>
      </div>
      <small :id="`${id}-key-hint`" class="block text-[0.85rem] text-muted">
        Make a read-only key at
        <a href="https://www.zotero.org/settings/keys/new" target="_blank" rel="noopener noreferrer">zotero.org/settings/keys</a>.
        It's kept on this device only.
      </small>
    </template>

    <p class="m-0 text-sm" :class="status.error ? 'text-danger' : 'text-muted'" role="status">{{ statusText }}</p>
  </div>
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
