<script setup lang="ts">
import {
  DocAttrsSync,
  RevealHighlight,
  SlashMenu,
  type SlashMenuState,
  type TemplateAttr,
  highlightBlock,
  mycelExtensions,
  revealBlock,
  runSlashItem,
  templateFunctionItem,
  unwrapContent,
} from "@mycel/editor";
import type { BlockDoc, Diagnostic, FunctionInfo, Jump, TemplateEntry } from "@mycel/engine";
import { type OpenPage, type PageMeta, Workspace, indexedDbStorage, memoryStorage } from "@mycel/store";
import Collaboration from "@tiptap/extension-collaboration";
import { Editor, EditorContent } from "@tiptap/vue-3";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { connectEngine } from "./connect";
import type { FromWorker, ToWorker } from "./protocol";
import { benchSize, runBench } from "./bench";
import ActionMenu, { type MenuItem } from "./ActionMenu.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import Icon from "./Icon.vue";
import Sidebar from "./Sidebar.vue";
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
let engineReady: (backend: "native" | "wasm") => void;
const engineBackend = new Promise<"native" | "wasm">((resolve) => (engineReady = resolve));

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

// ---- Pages: the local workspace (Yjs documents in IndexedDB) -------------

/** Benchmarks run in memory, so they don't leave a 5,000-block page behind. */
const workspaceReady = Workspace.open(benchSize ? memoryStorage() : indexedDbStorage());
const workspace = shallowRef<Workspace>();
const pageList = shallowRef<PageMeta[]>([]);
const currentId = ref<string>();
const currentPage = computed(() => pageList.value.find((p) => p.id === currentId.value));
/** Containers of the open page, outermost first (breadcrumbs, sidebar reveal). */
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
/** The open page's documents; the editor is built on them. */
let openPage: OpenPage | undefined;
const editor = shallowRef<Editor>();

const LAST_PAGE = "mycel:last-page";
/** Remembering the last page is a convenience; storage may be unavailable. */
function rememberPage(id: string) {
  try {
    localStorage.setItem(LAST_PAGE, id);
  } catch {}
}
function lastPage(): string | null {
  try {
    return localStorage.getItem(LAST_PAGE);
  } catch {
    return null;
  }
}

/** A title from the content: the template's `title`, else the first heading or text. */
function autoTitle(ed: Editor): string | undefined {
  const tpl = ed.state.doc.attrs.template as TemplateAttr | null;
  const titleArg = tpl?.args.find((a) => a.name === "title")?.value;
  const fromTemplate = titleArg ? unwrapContent(titleArg)?.replace(/[*_`\\]/g, "") : undefined;
  let fromText: string | undefined;
  ed.state.doc.descendants((node) => {
    if (fromText) return false;
    if (node.isTextblock && node.textContent.trim()) fromText = node.textContent.trim();
    return !node.isTextblock;
  });
  return (fromTemplate || fromText)?.slice(0, 80);
}

let touchTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleTouch() {
  clearTimeout(touchTimer);
  const id = currentId.value;
  touchTimer = setTimeout(() => {
    if (id && editor.value && id === currentId.value) workspace.value?.touch(id, autoTitle(editor.value));
  }, 500);
}

function createEditor(page: OpenPage): Editor {
  const created: Editor = new Editor({
    extensions: [
      ...mycelExtensions({ history: false }),
      Collaboration.configure({ fragment: page.fragment }),
      DocAttrsSync.configure({ map: page.attrs }),
      RevealHighlight,
      SlashMenu.configure({
        listboxId: "slash-menu",
        extraItems: () => templateItems.value,
        onChange: (state) => {
          slash.value = state;
          if (state) {
            const at = created.view.coordsAtPos(state.from);
            slashPos.value = { left: at.left, top: at.bottom + 4 };
          }
        },
      }),
    ],
    onUpdate: ({ transaction }) => {
      syncTemplate();
      scheduleRender();
      // Content and template changes count; Yjs-only bookkeeping doesn't.
      if (transaction.docChanged) scheduleTouch();
    },
  });
  return created;
}

/** Close the open page and open `id` in a fresh editor. */
async function switchTo(id: string) {
  const ws = workspace.value;
  // Folders have no document; the sidebar expands them instead.
  if (!ws || id === currentId.value || ws.get(id)?.kind !== "page") return;
  editor.value?.destroy();
  editor.value = undefined;
  // Saving continues in the background until the old page has let go.
  void openPage?.close();
  openPage = undefined;
  slash.value = undefined;
  pages.value = [];
  diagnostics.value = [];
  source.value = "";
  template.value = null;
  templateFunctions.value = [];
  currentId.value = id;
  rememberPage(id);
  const page = await ws.openPage(id);
  if (currentId.value !== id) return void page.close();
  openPage = page;
  editor.value = createEditor(page);
  // Document attributes arrive from Yjs right after the editor is built.
  await nextTick();
  syncTemplate();
  scheduleRender(0);
}

/** Content waiting for a page: `imported` fills the page it was meant for. */
let importTarget: string | undefined;

async function createPage(title?: string, parentId: string | null = null): Promise<string | undefined> {
  const ws = workspace.value;
  if (!ws) return undefined;
  const id = ws.create(title, { parentId });
  await switchTo(id);
  return id;
}

/** "+" and "New …" in the sidebar: a page opens right away, a folder appears in the tree. */
async function addNode(parentId: string | null, kind: "page" | "folder") {
  if (kind === "folder") {
    workspace.value?.createFolder("New folder", parentId);
    return;
  }
  await createPage(undefined, parentId);
  focusTitle();
}

/** Drag-and-drop and the Move commands; the status live region says where it went. */
function moveNode(id: string, parentId: string | null, beforeId: string | undefined) {
  const ws = workspace.value;
  const node = ws?.get(id);
  if (!ws || !node) return;
  if (!ws.move(id, parentId, beforeId)) {
    status.value = `Can't move ${node.title} into itself`;
    return;
  }
  const parent = parentId ? ws.get(parentId)?.title : undefined;
  const siblings = ws.children(parentId);
  const position = siblings.findIndex((p) => p.id === id) + 1;
  status.value = `Moved ${node.title} to ${parent ? `“${parent}”` : "the top level"}, position ${position} of ${siblings.length}`;
}

function renameNode(id: string, title: string) {
  workspace.value?.rename(id, title);
}

/** The document's title: a large heading above the content, renaming the page. */
const titleField = ref<HTMLTextAreaElement>();
/** Put the caret in the title (a new page's first stop); `select` alone doesn't focus. */
function focusTitle() {
  void nextTick(() => {
    titleField.value?.focus();
    titleField.value?.select();
  });
}
function fitTitle() {
  const field = titleField.value;
  if (!field) return;
  field.style.blockSize = "auto";
  field.style.blockSize = `${field.scrollHeight}px`;
}
watch([currentPage, titleField], () => nextTick(fitTitle));
function onTitleInput(event: Event) {
  fitTitle();
  const title = (event.target as HTMLTextAreaElement).value.replace(/\s+/g, " ").trim();
  if (currentId.value && title && title !== currentPage.value?.title) workspace.value?.rename(currentId.value, title);
}
function onTitleKeydown(event: KeyboardEvent) {
  // Enter or ArrowDown at the end moves into the document, like a heading.
  if (event.isComposing) return;
  if (event.key === "Enter" || (event.key === "ArrowDown" && (event.target as HTMLTextAreaElement).selectionStart === (event.target as HTMLTextAreaElement).value.length)) {
    event.preventDefault();
    // Synchronously: Tiptap's `focus` command waits a frame, and keys typed
    // meanwhile would still land in the title.
    const ed = editor.value;
    if (!ed) return;
    ed.view.focus();
    ed.commands.setTextSelection(1);
  }
}

const deleteDialog = ref<InstanceType<typeof ConfirmDialog>>();
/** What the delete confirmation is about. */
const deleting = ref<PageMeta>();
const deletingCount = computed(() => {
  const target = deleting.value;
  if (!target) return 0;
  const within = (p: PageMeta): boolean => {
    let parent = p.parentId;
    for (let i = 0; parent && i < 64; i++) {
      if (parent === target.id) return true;
      parent = pageList.value.find((q) => q.id === parent)?.parentId ?? null;
    }
    return false;
  };
  return pageList.value.filter(within).length;
});

/** Delete a page or folder with everything inside, after asking. */
async function removeNode(id: string) {
  const ws = workspace.value;
  const target = ws?.get(id);
  if (!ws || !target) return;
  deleting.value = target;
  const agreed = await deleteDialog.value?.ask();
  deleting.value = undefined;
  if (!agreed) return;
  const closesCurrent = !!currentId.value && ws.isWithin(currentId.value, id);
  if (closesCurrent) {
    editor.value?.destroy();
    editor.value = undefined;
    // The page's storage must let go before it can be deleted.
    await openPage?.close();
    openPage = undefined;
    currentId.value = undefined;
  }
  await ws.remove(id);
  if (!closesCurrent) return;
  const next = ws.recent(1)[0]?.id;
  if (next) await switchTo(next);
  else await createPage();
}

const pageActions = computed<MenuItem[]>(() => [
  ...(template.value ? [{ id: "options", label: "Template options" }] : []),
  { id: "pdf", label: "Export PDF" },
  { id: "star", label: currentPage.value?.starred ? "Remove from starred" : "Add to starred" },
  { id: "delete", label: "Delete page", danger: true },
]);
function onPageAction(action: string) {
  const id = currentId.value;
  if (action === "options") optionsDialog.value?.open();
  else if (action === "pdf") send({ type: "pdf" });
  else if (action === "star" && id) workspace.value?.setStarred(id, !currentPage.value?.starred);
  else if (action === "delete" && id) void removeNode(id);
}

/** The sidebar collapses with its button or Ctrl+\\ (remembered per viewer). */
const SIDEBAR = "mycel:sidebar";
const sidebarOpen = ref(
  (() => {
    try {
      return localStorage.getItem(SIDEBAR) !== "closed";
    } catch {
      return true;
    }
  })(),
);
function toggleSidebar() {
  sidebarOpen.value = !sidebarOpen.value;
  try {
    localStorage.setItem(SIDEBAR, sidebarOpen.value ? "open" : "closed");
  } catch {}
}
function onGlobalKeydown(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key === "\\") {
    event.preventDefault();
    toggleSidebar();
  }
}
onMounted(() => window.addEventListener("keydown", onGlobalKeydown));
onBeforeUnmount(() => window.removeEventListener("keydown", onGlobalKeydown));

onMounted(async () => {
  const ws = await workspaceReady;
  workspace.value = ws;
  pageList.value = ws.list();
  ws.observe(() => (pageList.value = ws.list()));
  if (benchSize) return;
  const remembered = lastPage();
  const first = ws.recent(1)[0]?.id;
  if (remembered && ws.get(remembered)) await switchTo(remembered);
  else if (first) await switchTo(first);
  else {
    // First run: a welcome page from the sample document.
    importTarget = await createPage("Welcome");
    await engineBackend;
    send({ type: "import", source: sample });
  }
});

// ---- Template ---------------------------------------------------------------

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
async function newFromTemplate(spec: string) {
  const name = /^@[^/]+\/([^:]+):/.exec(spec)?.[1];
  importTarget = await createPage(name);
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

// ---- Engine messages --------------------------------------------------------

async function onEngineMessage(message: FromWorker) {
  switch (message.type) {
    case "ready":
      status.value = message.backend === "native" ? "Engine ready (native)" : `Engine ready (${message.fonts} fonts)`;
      engineReady(message.backend);
      if (benchSize) {
        const ws = await workspaceReady;
        workspace.value = ws;
        await createPage("Benchmark");
        if (!editor.value) break;
        const compile = () =>
          new Promise<{ millis: number; source: string }>((resolve) => {
            onCompiled = resolve;
            scheduleRender(0);
          });
        void runBench({ editor: editor.value, backend: message.backend, compile }, benchSize).then((r) => {
          status.value = `Bench: keystroke p50 ${r.keystroke.p50} ms, p95 ${r.keystroke.p95} ms`;
        });
      }
      break;
    case "imported": {
      const target = importTarget;
      importTarget = undefined;
      if (target && target !== currentId.value) await switchTo(target);
      const template = (message.doc.attrs as { template?: unknown } | undefined)?.template ?? null;
      // `setContent` only replaces the content; document attributes (the
      // Typst template header) need their own step.
      editor.value
        ?.chain()
        .setContent(message.doc)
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
      link.download = `${currentPage.value?.title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "document"}.pdf`;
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

// ---- Preview: click-to-block ------------------------------------------------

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

onBeforeUnmount(() => {
  editor.value?.destroy();
  void openPage?.close();
  void workspace.value?.close();
  engine.close();
});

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
    <button
      type="button"
      class="icon-button sidebar-toggle"
      aria-controls="sidebar"
      :aria-expanded="sidebarOpen"
      aria-keyshortcuts="Control+Backslash"
      :aria-label="sidebarOpen ? 'Hide sidebar' : 'Show sidebar'"
      @click="toggleSidebar"
    >
      <Icon name="sidebar" />
    </button>
    <nav class="breadcrumbs" aria-label="Breadcrumbs">
      <ol>
        <li v-for="p in currentPath" :key="p.id">
          <button v-if="p.kind === 'page'" type="button" class="crumb" @click="switchTo(p.id)">{{ p.title }}</button>
          <span v-else class="crumb">{{ p.title }}</span>
        </li>
        <li v-if="currentPage"><span class="crumb" aria-current="page">{{ currentPage.title || "Untitled" }}</span></li>
      </ol>
    </nav>
    <!-- Outside the toolbar so announcements are reliable. -->
    <p class="status" role="status">{{ status }}</p>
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
    <ActionMenu v-if="currentPage" label="Page actions" :items="pageActions" @select="onPageAction" />
  </header>

  <div class="shell" :data-sidebar="sidebarOpen ? 'open' : 'closed'">
    <nav v-show="sidebarOpen" id="sidebar" class="sidebar" aria-label="Pages">
      <strong class="brand">Mycel</strong>
      <Sidebar
        :pages="pageList"
        :current-id="currentId"
        :path="currentPath"
        @open="switchTo"
        @add="addNode"
        @from-template="gallery?.open()"
        @rename="renameNode"
        @star="(id, starred) => workspace?.setStarred(id, starred)"
        @remove="removeNode"
        @move="moveNode"
      />
    </nav>

    <main id="workspace" class="workspace" :data-mode="mode">
      <section v-show="mode !== 'preview'" class="editor-pane" aria-label="Editor">
        <div class="document">
          <template v-if="currentPage">
            <label class="visually-hidden" for="page-title">Page title</label>
            <textarea
              id="page-title"
              ref="titleField"
              :key="currentPage.id"
              class="page-title"
              rows="1"
              placeholder="Untitled"
              :value="currentPage.title === 'Untitled' ? '' : currentPage.title"
              autocomplete="off"
              enterkeyhint="next"
              @input="onTitleInput"
              @keydown="onTitleKeydown"
            />
          </template>
          <EditorContent v-if="editor" :editor="editor" class="editor" />
          <details class="source">
            <summary>Generated Typst</summary>
            <pre>{{ source }}</pre>
          </details>
        </div>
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
  </div>
  <TemplateGallery ref="gallery" :templates="catalog" :error="catalogError" @open="loadCatalog" @choose="newFromTemplate" />
  <TemplateOptions
    v-if="template"
    ref="optionsDialog"
    :template="template"
    :signature="templateSignature"
    @save="saveTemplateArgs"
  />
  <ConfirmDialog
    ref="deleteDialog"
    :title="deleting?.kind === 'folder' ? 'Delete this folder?' : 'Delete this page?'"
    :confirm-label="deleting?.kind === 'folder' ? 'Delete folder' : 'Delete page'"
    :cancel-label="deleting?.kind === 'folder' ? 'Keep folder' : 'Keep page'"
  >
    <p>
      <strong>{{ deleting?.title || "Untitled" }}</strong>
      <template v-if="deletingCount"> and the {{ deletingCount }} {{ deletingCount === 1 ? "item" : "items" }} inside it</template>
      will be removed from this device.
    </p>
  </ConfirmDialog>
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
