<script setup lang="ts">
/**
 * One editor pane: a page in its editor and live preview, with its own
 * engine, view mode and compile state. The app shows one or two side by
 * side; shared services come from `WorkspaceContext`, and the pane
 * registers a `PaneHandle` so the app's header, dialogs and menus can act
 * on it while it is focused.
 */
import {
  type LinkablePage,
  type ReferenceTarget,
  headingNumber,
  pluginCommandItem,
  parseBibtex,
  refreshPageLinks,
  setBlockDiagnostics,
  setBlockRenders,
  setCitations,
  setHeadingLooks,
  setRenderedReferences,
} from "@mycel/editor";
import { type BlockDoc, type LocatedDiagnostic, locateDiagnostics } from "@mycel/engine";
import { computed, inject, onBeforeUnmount, shallowRef, useTemplateRef, watch } from "vue";
import type { ImageAttrs } from "@mycel/editor";
import { pickFiles } from "../../utils/pickFiles";
import { useBenchmark } from "../../composables/useBenchmark";
import { useDocumentOutline } from "../../composables/useDocumentOutline";
import { useDocumentSession } from "../../composables/useDocumentSession";
import { useEditorSession } from "../../composables/useEditorSession";
import { type RenderedMessage, useEngineClient } from "../../composables/useEngineClient";
import { useFormatBubble } from "../../composables/useFormatBubble";
import { usePageFiles } from "../../composables/usePageFiles";
import { usePreviewJump } from "../../composables/usePreviewJump";
import { useTemplateState } from "../../composables/useTemplateState";
import { defaultTemplateEditorStyle } from "../../default-template";
import { loadDocumentFonts } from "../../document-fonts";
import type { FromWorker } from "../../protocol";
import type { ViewMode } from "../../types";
import { exportArchive, exportBundle, fileStem } from "../../utils/projectFiles";
import { ignoredInHtml, withStyle } from "../../utils/htmlExport";
import EditorPane from "../editor/EditorPane.vue";
import FormatBubble from "../editor/FormatBubble.vue";
import FrontMatter from "../editor/FrontMatter.vue";
import PageBacklinks from "../editor/PageBacklinks.vue";
import ImagePicker from "../editor/ImagePicker.vue";
import SlashMenu from "../editor/SlashMenu.vue";
import PreviewPane from "../preview/PreviewPane.vue";
import Icon from "../ui/Icon.vue";
import { WorkspaceContextKey } from "./context";

const props = defineProps<{
  /** The pane's stable key in the layout. */
  paneKey: number;
  /** Whether two panes are shown: each then has a header with its title. */
  split: boolean;
  focused: boolean;
  /** In-memory benchmark runs happen in the first pane only. */
  benchmark: boolean;
}>();
const emit = defineEmits<{
  /** The pointer or keyboard focus entered the pane. */
  focus: [];
  close: [];
}>();
const mode = defineModel<ViewMode>("mode", { required: true });

const injected = inject(WorkspaceContextKey);
if (!injected) throw new Error("PageView must be rendered inside the app's workspace context");
const context = injected;
const { workspace, notify } = context;

const engine = useEngineClient();
const library = context.library.connect(engine.send);
const pluginConnection = context.plugins.connect(engine.send);

/** With no preview shown (edit mode), the full compile waits for a pause in typing. */
const IDLE_RENDER_MS = 1_500;

/**
 * Compile after an edit. While the preview is hidden only the blocks the
 * editor shows rendered need to keep up, so those render on their own right
 * away and the full compile waits for a pause; an explicit `delay` (opening a
 * page, changed files) compiles as asked.
 */
function render(delay?: number) {
  const getDoc = () => editor.value?.getJSON() as BlockDoc | undefined;
  if (delay === undefined && mode.value === "edit") {
    engine.scheduleBlockRenders(getDoc);
    engine.scheduleRender(getDoc, IDLE_RENDER_MS);
  } else {
    engine.scheduleRender(getDoc, delay ?? 120);
  }
}
// The preview needs the full compile now.
watch(mode, (next) => {
  if (next !== "edit") engine.flushRender();
});

const pageFiles = usePageFiles({
  send: engine.send,
  changed: () => render(0),
  workspace: () => workspace.workspace.value,
  inMemory: props.benchmark,
});
const templates = useTemplateState(engine.send);

/** This pane's page; set by the document session. */
const pageId = computed(() => documents.pageId.value);

/**
 * A page opened without saved looks stays hidden (its layout kept) until its
 * first compile gives it its template's look, or briefly at most, so it
 * doesn't show the editor's default look and then change.
 */
const REVEAL_WAIT_MS = 400;
const revealed = shallowRef(true);
let revealTimer: ReturnType<typeof setTimeout> | undefined;
watch(
  () => engine.looksReady.value,
  (ready) => {
    clearTimeout(revealTimer);
    if (ready) {
      revealed.value = true;
      return;
    }
    revealed.value = false;
    revealTimer = setTimeout(() => (revealed.value = true), REVEAL_WAIT_MS);
  },
);
onBeforeUnmount(() => clearTimeout(revealTimer));
const page = computed(() => workspace.pageList.value.find((p) => p.id === pageId.value));

/** The block menu popup's id; the first pane keeps the plain one. */
const listboxId = props.paneKey === 0 ? "slash-menu" : `slash-menu-pane${props.paneKey}`;

const imagePicker = useTemplateRef<InstanceType<typeof ImagePicker>>("imagePicker");
const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg)$/i;

async function uploadImages(): Promise<ImageAttrs[]> {
  const files = await pickFiles({ accept: "image/*", multiple: true });
  return files.length ? pageFiles.addImages(files) : [];
}

/**
 * The block menu's Image item: the page's images to pick from (with
 * "Upload new…"), or straight to uploading when the page has none.
 */
async function pickImages(): Promise<ImageAttrs[]> {
  const paths = pageFiles.entries.value.map((f) => f.path).filter((path) => IMAGE_FILE.test(path));
  if (!paths.length || !imagePicker.value) return uploadImages();
  const pick = await imagePicker.value.open(paths);
  if (pick === "upload") return uploadImages();
  return pick ? pick.map((src) => ({ src, alt: null })) : [];
}

const editorSession = useEditorSession({
  listboxId,
  currentId: pageId,
  // The template's functions, then the plugins' commands.
  templateItems: computed(() => [
    ...templates.slashItems.value,
    ...context.plugins.commands.value.map(({ spec, command }) => pluginCommandItem(spec, command)),
  ]),
  getTemplate: () => templates.template.value,
  onTemplateSync: () => templates.sync(editor.value),
  render,
  touch: (id, title) => workspace.workspace.value?.touch(id, title),
  resolveImage: pageFiles.resolve,
  addImages: pageFiles.addImages,
  pickImages,
  parseTypst: engine.parse,
  highlightTypst: engine.highlight,
  onLinkRequest: () => bubble.editLink(),
  onReferenceJump: (path) => void preview.reveal(path),
  linkablePages,
  openPage: openLinkedPage,
  createLinkedPage: (title) => workspace.create(title, page.value?.parentId ?? null),
  focusToolbar: () => bubble.requestFocus(),
});
const { editor, slash, slashPos } = editorSession;
const bubble = useFormatBubble(editor);

const documents = useDocumentSession({
  engine,
  workspace,
  openPages: context.openPages,
  editor: editorSession,
  templates,
  pageFiles,
  libraryReady: library.ready,
  render,
  notify,
});
const preview = usePreviewJump({ mode, editor, send: engine.send, notify, openPage: openLinkedPage });

// ---- Links between pages ----------------------------------------------------

/** Every other page, with where it is, for the `[[` menu. */
function linkablePages(): LinkablePage[] {
  const list = workspace.pageList.value;
  const byId = new Map(list.map((p) => [p.id, p]));
  const location = (parentId: string | null) => {
    const names: string[] = [];
    for (let id = parentId; id && byId.has(id) && names.length < 8; id = byId.get(id)?.parentId ?? null) {
      names.unshift(byId.get(id)?.title ?? "");
    }
    return names.join(" / ") || undefined;
  };
  return list
    .filter((p) => p.kind === "page" && p.id !== pageId.value)
    .map((p) => ({ id: p.id, title: p.title, location: location(p.parentId) }));
}

/** Open the page a page link points at, in this pane. */
function openLinkedPage(id: string) {
  if (workspace.get(id)?.kind !== "page") return notify("That page no longer exists.");
  void documents.open(id);
}

/** Pages whose content links to this pane's page. */
const linkedFrom = computed(() => {
  // `pageList` is replaced whenever pages or the links between them change.
  void workspace.pageList.value;
  const id = pageId.value;
  return id ? (workspace.workspace.value?.linkedFrom(id) ?? []) : [];
});

// Titles and deleted pages show on the links in the open page.
watch([workspace.pageList, editor], ([, ed]) => {
  if (ed) refreshPageLinks(ed);
});

// ---- What the engine found ----------------------------------------------------

const outline = useDocumentOutline(editor);
/** The contents panel's list: the headings with the numbers Typst gave them. */
const numberedOutline = computed(() => {
  // The number is the printed heading minus its text as compiled (not as typed since).
  const printed = new Map(engine.headingLooks.value.headings.map((h) => [h.path.join("."), h]));
  return outline.value.map((entry) => {
    const look = printed.get(entry.path.join("."));
    return { ...entry, number: look ? headingNumber(look.text, look.own ?? entry.text) : "" };
  });
});

/** The last compile's errors, with the block each points at (for the preview's list). */
const located = shallowRef<LocatedDiagnostic[]>([]);
const previewErrors = computed(() => located.value.filter((d) => d.diagnostic.severity === "error"));

/** Show the compile's diagnostics on their blocks in the editor. */
function showDiagnostics(message: RenderedMessage) {
  located.value = locateDiagnostics(message.diagnostics, message.spans);
  const ed = editor.value;
  if (!ed) return;
  // While packages or fonts are still arriving, errors may be transient.
  const settled = message.pending === 0;
  setBlockDiagnostics(
    ed,
    settled
      ? located.value.flatMap(({ diagnostic, path }) =>
          path ? [{ path, severity: diagnostic.severity, message: diagnostic.message }] : [],
        )
      : [],
  );
}

// References: `@key` shows the cited work from the page's .bib files.
const citations = shallowRef<readonly ReferenceTarget[]>([]);
watch(
  () => pageFiles.entries.value.filter((file) => file.path.toLowerCase().endsWith(".bib")),
  async (bibs) => {
    const decoder = new TextDecoder();
    const parsed = await Promise.all(
      bibs.map(async (file) => {
        const data = await pageFiles.read(file.path);
        return data ? parseBibtex(decoder.decode(data)) : [];
      }),
    );
    citations.value = parsed.flat();
  },
  { immediate: true },
);
watch([citations, editor], ([list, ed]) => {
  if (ed) setCitations(ed, list);
});

// Headings look as the template sets them (number, font, size); references read as Typst printed them.
watch([engine.headingLooks, editor], ([looks, ed]) => {
  if (ed) setHeadingLooks(ed, looks);
  void loadDocumentFonts([...new Set(looks.headings.flatMap((h) => (h.style ? [h.style.family] : [])))]);
});
watch([engine.renderedReferences, editor], ([refs, ed]) => {
  if (ed) setRenderedReferences(ed, refs);
});

// Math, raw Typst and body-less calls show their part of the page render.
watch([engine.blockRenders, editor], ([renders, ed]) => {
  if (ed) setBlockRenders(ed, renders);
});

/**
 * The editor's text follows the document: without a template, the default
 * template's options; with one, the body font Typst used (headings follow
 * the template through `HeadingLookExtension`).
 */
const documentLook = computed(() => {
  if (!templates.template.value) return defaultTemplateEditorStyle(templates.optionsTemplate.value.args);
  const family = engine.bodyStyle.value?.family;
  return family ? { style: { "--doc-font": JSON.stringify(family) }, fonts: [family] } : { style: {}, fonts: [] };
});
watch(
  () => documentLook.value.fonts,
  (fonts) => void loadDocumentFonts(fonts),
  { immediate: true },
);

// ---- Engine messages --------------------------------------------------------

const benchmark = useBenchmark(engine.status, render);

async function onEngineMessage(message: FromWorker) {
  if (context.plugins.handle(message)) return;
  switch (message.type) {
    case "ready":
      engine.status.value =
        message.backend === "native" ? "Engine ready (native)" : `Engine ready (${message.fonts} fonts)`;
      engine.markReady(message.backend);
      if (props.benchmark) {
        await benchmark.start(message.backend, async () => {
          await context.ready();
          await documents.createPage("Benchmark");
          return editor.value;
        });
      }
      break;
    case "imported":
      await documents.applyImport(message.doc, message.files);
      break;
    case "templateStarters": {
      const entrypoint = await context.chooseStarter(message.spec, message.starters);
      const choice = message.starters.find((starter) => starter.entrypoint === entrypoint);
      if (choice) documents.newFromTemplate(message.spec, choice.entrypoint, choice.name);
      else {
        documents.cancelTemplate();
        engine.status.value = "";
      }
      break;
    }
    case "rendered":
      if (!engine.handleRendered(message)) return;
      showDiagnostics(message);
      benchmark.handleRendered(message);
      break;
    case "catalog":
      context.catalog.handle(message);
      break;
    case "functions":
      templates.handleFunctions(message);
      break;
    case "typst": {
      const file = exportArchive(page.value?.title, message.source, await pageFiles.list());
      await context.saveExport(file.name, file.bytes, file.type);
      break;
    }
    case "pdf":
      await context.saveExport(`${fileStem(page.value?.title)}.pdf`, message.bytes, "application/pdf");
      break;
    case "bundle": {
      // The document as it is now (the last compile may have been an older, error-free one).
      const doc = editor.value?.getJSON() as BlockDoc | undefined;
      if (!doc) break;
      const file = exportBundle(page.value?.title, await engine.serialize(doc), await pageFiles.list(), message.packages);
      await context.saveExport(file.name, file.bytes, file.type);
      break;
    }
    case "html": {
      if (message.html === null) {
        const error = message.diagnostics.find((d) => d.severity === "error");
        context.notify(`HTML export failed${error ? `: ${error.message}` : ""}`);
        break;
      }
      const bytes = new TextEncoder().encode(withStyle(message.html));
      await context.saveExport(`${fileStem(page.value?.title)}.html`, bytes, "text/html");
      const ignored = ignoredInHtml(message.diagnostics);
      if (ignored.length) context.notify(`Exported HTML without what it can't express: ${ignored.join(", ")}`);
      break;
    }
    case "jumped":
      void preview.follow(message);
      break;
    case "cursorJumped":
      void preview.caretFound(message);
      break;
    case "error":
      documents.cancelTemplate();
      notify(`Error: ${message.message}`);
      break;
  }
}
engine.subscribe(onEngineMessage);

const unregister = context.register(props.paneKey, {
  documents,
  editor,
  engine,
  templates,
  pageFiles,
  preview,
  autoTitle: editorSession.autoTitle,
  render,
  startWithTitle: editorSession.startWithTitle,
});

onBeforeUnmount(() => {
  unregister();
  documents.dispose();
  library.disconnect();
  pluginConnection.disconnect();
  context.catalog.abandon();
  engine.close();
});

const title = computed(() => page.value?.title || "Untitled");
</script>

<template>
  <section
    class="page-view grid min-h-0 min-w-0"
    :class="props.split ? 'grid-rows-[auto_minmax(0,1fr)] max-shell:data-[focused=false]:grid-rows-[auto]' : 'grid-rows-[minmax(0,1fr)]'"
    :data-pane="props.paneKey"
    :data-focused="props.focused"
    :aria-label="props.split ? `${title} (${props.focused ? 'focused pane' : 'pane'})` : undefined"
    @focusin="emit('focus')"
    @pointerdown="emit('focus')"
  >
    <div
      v-if="props.split"
      class="pane-header flex min-w-0 items-center gap-1 border-b border-t-2 border-b-line bg-surface ps-2 pe-1"
      :class="props.focused ? 'border-t-accent' : 'border-t-transparent'"
    >
      <!-- On narrow screens only the focused pane shows; its header switches to the other. -->
      <button
        type="button"
        class="pane-title min-h-target min-w-0 flex-1 truncate rounded px-1 text-start text-sm"
        :class="props.focused ? 'font-semibold text-ink' : 'text-muted'"
        :aria-current="props.focused ? 'true' : undefined"
        @click="editor?.commands.focus()"
      >
        {{ title }}
      </button>
      <button
        type="button"
        class="icon-button pane-close"
        :aria-label="`Close ${title}`"
        @click.stop="emit('close')"
      >
        <Icon name="close" />
      </button>
    </div>

    <div
      class="pane-body grid min-h-0 grid-cols-1 shell:grid-rows-1"
      :class="[
        mode === 'split' ? 'grid-rows-2 shell:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]' : '',
        props.split && !props.focused ? 'max-shell:hidden' : '',
      ]"
      :data-mode="mode"
    >
      <EditorPane
        :class="{ 'opacity-0': !revealed }"
        :editor="editor"
        :source="engine.source.value"
        :visible="mode !== 'preview'"
        :document-style="documentLook.style"
        :outline="numberedOutline"
        @jump="preview.reveal"
      >
        <template #before>
          <FrontMatter
            v-if="templates.template.value && editor"
            :template="templates.template.value"
            :parse="engine.parse"
            :serialize="engine.serialize"
            @save="(args) => templates.saveArgs(args, editor)"
            @open-options="context.openOptions()"
          />
        </template>
        <template #after>
          <PageBacklinks :pages="linkedFrom" @open="documents.open" />
        </template>
      </EditorPane>

      <!-- Clicking a page jumps to its block; keyboard users have the editor itself. -->
      <PreviewPane
        ref="previewPane"
        :pages="engine.pages.value"
        :errors="previewErrors"
        :visible="mode !== 'edit'"
        @jump="preview.jump"
        @reveal="preview.reveal"
      />
    </div>

    <!-- Outside the panes: their `contain: strict` would clip a fixed popup. -->
    <SlashMenu
      v-if="slash && editor"
      :state="slash"
      :position="slashPos"
      :editor="editor"
      :listbox-id="listboxId"
    />
    <FormatBubble
      :bubble="bubble"
      :page-title="(id) => workspace.get(id)?.title"
      @open-page="openLinkedPage"
    />
    <ImagePicker ref="imagePicker" :resolve="pageFiles.resolve" />
  </section>
</template>
