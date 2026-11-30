<script setup lang="ts">
import {
  RevealHighlight,
  SlashMenu,
  type SlashMenuState,
  type TemplateAttr,
  highlightBlock,
  mycelExtensions,
  revealBlock,
  runSlashItem,
  templateFunctionItem,
} from "@mycel/editor";
import type { BlockDoc, Diagnostic, FunctionInfo, Jump, TemplateEntry } from "@mycel/engine";
import { EditorContent, useEditor } from "@tiptap/vue-3";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { connectEngine } from "./connect";
import type { FromWorker, ToWorker } from "./protocol";
import { benchSize, runBench } from "./bench";
import sample from "./sample.typ?raw";
import TemplateGallery from "./TemplateGallery.vue";
import TemplateOptions from "./TemplateOptions.vue";

type Mode = "split" | "edit" | "preview";
const mode = ref<Mode>("split");
const status = ref("Loading engine…");
const pages = ref<string[]>([]);
const diagnostics = ref<Diagnostic[]>([]);
const source = ref("");
const pending = ref(0);
const millis = ref(0);
const errors = computed(() => diagnostics.value.filter((d) => d.severity === "error"));

const engine = connectEngine(onEngineMessage);
const send = (message: ToWorker) => engine.send(message);

let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
/** Benchmark only: resolved by the next settled compile. */
let onCompiled: ((result: { millis: number; source: string }) => void) | undefined;

/** Debounced: serialize + compile shortly after the user stops typing. */
function scheduleRender(delay = 120) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (editor.value) send({ type: "render", seq: ++seq, doc: editor.value.getJSON() as BlockDoc });
  }, delay);
}

/**
 * The document's template header and the functions its package exports.
 * Shallow: the header goes back into the ProseMirror doc, and Vue's deep
 * proxies would make the next render's `postMessage` fail (DataCloneError).
 */
const template = shallowRef<TemplateAttr | null>(null);
const templateFunctions = shallowRef<FunctionInfo[]>([]);
const templateSignature = computed(() => templateFunctions.value.find((f) => f.name === template.value?.name));
/** Template helpers for the slash menu: everything but the template function and `_private` names. */
const templateItems = computed(() =>
  templateFunctions.value
    .filter((f) => f.name !== template.value?.name && !f.name.startsWith("_"))
    .map(templateFunctionItem),
);

/** Track the template attribute; list the package's functions when it changes. */
function syncTemplate() {
  const next = (editor.value?.state.doc.attrs.template as TemplateAttr | null | undefined) ?? null;
  const previous = template.value?.package;
  template.value = next;
  if (next?.package === previous) return;
  templateFunctions.value = [];
  if (next) send({ type: "functions", spec: next.package });
}

/** The template gallery: the catalog loads the first time it opens. */
const gallery = ref<InstanceType<typeof TemplateGallery>>();
const catalog = shallowRef<TemplateEntry[]>();
const catalogError = ref<string>();
function loadCatalog() {
  if (catalog.value || catalogError.value) return;
  send({ type: "catalog" });
}
function newFromTemplate(spec: string) {
  status.value = `Loading ${spec}…`;
  send({ type: "newFromTemplate", spec });
}

const optionsDialog = ref<InstanceType<typeof TemplateOptions>>();
function saveTemplateArgs(args: TemplateAttr["args"]) {
  if (!template.value) return;
  const updated: TemplateAttr = { ...template.value, args };
  editor.value
    ?.chain()
    .command(({ tr }) => {
      tr.setDocAttribute("template", updated);
      return true;
    })
    .run();
}

/** Slash menu popup: state from the plugin, positioned at the `/` (viewport coordinates). */
const slash = ref<SlashMenuState>();
const slashPos = ref({ left: 0, top: 0 });
// Keep the highlighted item visible while arrowing through a scrolled list.
watch(
  () => slash.value?.active,
  (active) =>
    nextTick(() => document.getElementById(`slash-menu-${active}`)?.scrollIntoView({ block: "nearest" })),
);

const editor = useEditor({
  extensions: [
    ...mycelExtensions(),
    RevealHighlight,
    SlashMenu.configure({
      listboxId: "slash-menu",
      extraItems: () => templateItems.value,
      onChange: (state) => {
        slash.value = state;
        if (state && editor.value) {
          const at = editor.value.view.coordsAtPos(state.from);
          slashPos.value = { left: at.left, top: at.bottom + 4 };
        }
      },
    }),
  ],
  content: "",
  onUpdate: () => {
    syncTemplate();
    scheduleRender();
  },
});

function onEngineMessage(message: FromWorker) {
  switch (message.type) {
    case "ready":
      status.value = message.backend === "native" ? "Engine ready (native)" : `Engine ready (${message.fonts} fonts)`;
      if (benchSize && editor.value) {
        const compile = () =>
          new Promise<{ millis: number; source: string }>((resolve) => {
            onCompiled = resolve;
            scheduleRender(0);
          });
        void runBench({ editor: editor.value, backend: message.backend, compile }, benchSize).then((r) => {
          status.value = `Bench: keystroke p50 ${r.keystroke.p50} ms, p95 ${r.keystroke.p95} ms`;
        });
        break;
      }
      send({ type: "import", source: sample });
      break;
    case "imported": {
      const template = (message.doc.attrs as { template?: unknown } | undefined)?.template ?? null;
      // `setContent` only replaces the content; document attributes (the
      // Typst template header) need their own step.
      editor.value
        ?.chain()
        .setContent(message.doc, { emitUpdate: false })
        .command(({ tr }) => {
          tr.setDocAttribute("template", template);
          return true;
        })
        .run();
      syncTemplate();
      scheduleRender(0);
      break;
    }
    case "rendered":
      if (message.seq !== seq) return;
      // Keep the last good preview while the document has errors.
      if (message.ok) pages.value = message.pages;
      diagnostics.value = message.diagnostics;
      source.value = message.source;
      pending.value = message.pending;
      millis.value = message.millis;
      status.value = message.pending > 0 ? `Fetching ${message.pending}…` : `Compiled in ${message.millis} ms`;
      if (message.pending === 0 && onCompiled) {
        const resolve = onCompiled;
        onCompiled = undefined;
        resolve({ millis: message.millis, source: message.source });
      }
      break;
    case "catalog":
      if (message.error) catalogError.value = message.error;
      else catalog.value = message.templates;
      break;
    case "functions":
      if (message.spec === template.value?.package) templateFunctions.value = message.functions;
      break;
    case "pdf": {
      // Download through a temporary link; revoke once the click has started it.
      const url = URL.createObjectURL(new Blob([message.bytes], { type: "application/pdf" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "document.pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      status.value = `Exported PDF (${Math.round(message.bytes.byteLength / 1024)} KB)`;
      break;
    }
    case "jumped":
      void followJump(message.jump, message.path, message.prefix);
      break;
    case "error":
      status.value = `Error: ${message.message}`;
      break;
  }
}

/**
 * Click-to-block: a click on a preview page goes to the worker in page
 * points (the SVG's `viewBox` units); the answer comes back as "jumped".
 */
const previewPane = ref<HTMLElement>();
function onPreviewClick(event: MouseEvent) {
  // Leave text selection in the preview alone.
  if (!document.getSelection()?.isCollapsed) return;
  const pageEl = (event.target as Element).closest<HTMLElement>(".page");
  const svg = pageEl?.querySelector("svg");
  if (!pageEl || !svg) return;
  const page = [...(previewPane.value?.querySelectorAll(".page") ?? [])].indexOf(pageEl);
  const box = svg.viewBox.baseVal;
  const rect = svg.getBoundingClientRect();
  if (page < 0 || !box.width || !rect.width) return;
  send({
    type: "jump",
    page,
    x: ((event.clientX - rect.left) / rect.width) * box.width,
    y: ((event.clientY - rect.top) / rect.height) * box.height,
  });
}

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
/** Newest jump; a superseded smooth scroll must not highlight. */
let jumpSeq = 0;

async function followJump(jump: Jump | null, path: number[] | null, prefix: string | null) {
  const behavior: ScrollBehavior = reducedMotion.matches ? "instant" : "smooth";
  const id = ++jumpSeq;
  if (jump?.type === "url") {
    window.open(jump.url, "_blank", "noopener");
    return;
  }
  if (jump?.type === "position") {
    const pageEl = previewPane.value?.querySelectorAll<HTMLElement>(".page")[jump.page];
    const svg = pageEl?.querySelector("svg");
    if (!pageEl || !svg || !previewPane.value) return;
    const pane = previewPane.value;
    const svgRect = svg.getBoundingClientRect();
    const scale = svgRect.height / (svg.viewBox.baseVal.height || 1);
    const top = svgRect.top - pane.getBoundingClientRect().top + pane.scrollTop + jump.y * scale;
    pane.scrollTo({ top: Math.max(0, top - 24), behavior });
    return;
  }
  if (!path || !editor.value) return;
  if (mode.value === "preview") {
    mode.value = "split";
    await nextTick();
  }
  const target = revealBlock(editor.value, path, prefix ?? undefined);
  if (!target) return;
  // Highlight once the block is in view (resolves at once where scroll
  // promises aren't supported, which is fine for a highlight).
  await target.dom.scrollIntoView({ block: "center", behavior });
  if (id !== jumpSeq || !editor.value) return;
  highlightBlock(editor.value, target.pos);
}

onBeforeUnmount(() => engine.close());

/**
 * Roving tabindex for the view-mode toolbar, only where the browser lacks
 * native `focusgroup` (one tab stop, arrow keys move between buttons).
 */
const modesBar = ref<HTMLElement>();
onMounted(() => {
  const bar = modesBar.value;
  if (!bar || "focusGroup" in HTMLElement.prototype) return;
  const items = () => [...bar.querySelectorAll<HTMLButtonElement>("button")];
  items().forEach((b, i) => (b.tabIndex = i ? -1 : 0));
  bar.addEventListener("focusin", ({ target }) => {
    for (const b of items()) b.tabIndex = b === target ? 0 : -1;
  });
  bar.addEventListener("keydown", (event) => {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    const rtl = getComputedStyle(bar).direction === "rtl";
    const steps: Record<string, number> = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 };
    let next: number | undefined;
    if (event.key in steps) next = (index + steps[event.key] + list.length) % list.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = list.length - 1;
    if (next === undefined) return;
    event.preventDefault();
    list[next].focus();
  });
});
</script>

<template>
  <header class="appbar">
    <strong class="brand">Mycel</strong>
    <div
      ref="modesBar"
      class="modes"
      role="toolbar"
      aria-label="View mode"
      aria-controls="workspace"
      v-bind="{ focusgroup: 'toolbar wrap' }"
    >
      <button
        v-for="m in (['edit', 'split', 'preview'] as const)"
        :key="m"
        type="button"
        :aria-pressed="mode === m"
        @click="mode = m"
      >
        {{ m === "edit" ? "Edit" : m === "split" ? "Split" : "Preview" }}
      </button>
    </div>
    <button type="button" class="bar-button gallery-button" @click="gallery?.open()">New from template</button>
    <button type="button" class="bar-button pdf-button" :disabled="!pages.length" @click="send({ type: 'pdf' })">
      Export PDF
    </button>
    <button v-if="template" type="button" class="bar-button template-button" @click="optionsDialog?.open()">
      Template options
    </button>
    <!-- Outside the toolbar so announcements are reliable. -->
    <p class="status" role="status">{{ status }}</p>
  </header>

  <main id="workspace" class="workspace" :data-mode="mode">
    <section v-show="mode !== 'preview'" class="editor-pane" aria-label="Editor">
      <EditorContent :editor="editor" class="editor" />
      <details class="source">
        <summary>Generated Typst</summary>
        <pre>{{ source }}</pre>
      </details>
    </section>

    <!-- Clicking a page jumps to its block; keyboard users have the editor itself. -->
    <section
      v-show="mode !== 'edit'"
      ref="previewPane"
      class="preview-pane"
      aria-label="Preview"
      @click="onPreviewClick"
    >
      <ul v-if="errors.length" class="diagnostics">
        <li v-for="(d, i) in errors" :key="i">{{ d.message }} <small v-if="d.file">({{ d.file }})</small></li>
      </ul>
      <!-- SVG produced by our own Typst engine. -->
      <div v-for="(page, i) in pages" :key="i" class="page" v-html="page" />
      <p v-if="!pages.length" class="empty">Rendering…</p>
    </section>
  </main>
  <TemplateGallery
    ref="gallery"
    :templates="catalog"
    :error="catalogError"
    :should-confirm="() => !editor?.isEmpty"
    @open="loadCatalog"
    @choose="newFromTemplate"
  />
  <TemplateOptions
    v-if="template"
    ref="optionsDialog"
    :template="template"
    :signature="templateSignature"
    @save="saveTemplateArgs"
  />
  <!-- Outside the panes: their `contain: strict` would clip a fixed popup. -->
  <ul
    v-if="slash && editor"
    id="slash-menu"
    class="slash-menu"
    role="listbox"
    aria-label="Insert block"
    :style="{ left: `${slashPos.left}px`, top: `${slashPos.top}px` }"
  >
    <li
      v-for="(item, i) in slash.items"
      :id="`slash-menu-${i}`"
      :key="item.id"
      role="option"
      :aria-selected="i === slash.active"
      @mousedown.prevent="runSlashItem(editor, item)"
    >
      <span>{{ item.label }}</span><kbd>{{ item.hint }}</kbd>
    </li>
  </ul>
</template>
