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
  type OutlineEntry,
  type ReferenceTarget,
  bibliographyFiles,
  headingNumber,
  insertReference,
  referenceMenuKey,
  referenceTargets,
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
import { computed, inject, nextTick, onBeforeUnmount, provide, shallowRef, useTemplateRef, watch } from "vue";
import type { ImageAttrs } from "@mycel/editor";
import { pickFiles } from "../../utils/pickFiles";
import { useBenchmark } from "../../composables/useBenchmark";
import { useDocumentOutline } from "../../composables/useDocumentOutline";
import { useDocumentSession } from "../../composables/useDocumentSession";
import { useEditorSession } from "../../composables/useEditorSession";
import { type RenderedMessage, useEngineClient } from "../../composables/useEngineClient";
import { useEditorWidth } from "../../composables/useEditorWidth";
import { usePreviewFollow } from "../../composables/usePreviewFollow";
import { useRailFolded } from "../../composables/useRailFolded";
import { FormatBubbleKey, useFormatBubble } from "../../composables/useFormatBubble";
import { layoutKind } from "../../composables/useLayoutKind";
import { usePageFiles } from "../../composables/usePageFiles";
import { usePreviewJump } from "../../composables/usePreviewJump";
import { useShownFile } from "../../composables/useShownFile";
import { type SourceMode, useSourceMode } from "../../composables/useSourceMode";
import { useTemplateState } from "../../composables/useTemplateState";
import { defaultTemplateEditorStyle } from "../../default-template";
import { loadDocumentFonts } from "../../document-fonts";
import type { FromWorker } from "../../protocol";
import type { ViewMode } from "../../types";
import { exportArchive, exportBundle, fileStem } from "../../utils/projectFiles";
import { pageThumbnail } from "../../utils/thumbnail";
import { ignoredInHtml, withStyle } from "../../utils/htmlExport";
import EditorPane from "../editor/EditorPane.vue";
import FormatBubble from "../editor/FormatBubble.vue";
import FrontMatter from "../editor/FrontMatter.vue";
import PageBacklinks from "../editor/PageBacklinks.vue";
import ImagePicker from "../editor/ImagePicker.vue";
import SourceDialog from "../editor/SourceDialog.vue";
import SourceEditor from "../editor/SourceEditor.vue";
import SlashMenu from "../editor/SlashMenu.vue";
import PreviewPane from "../preview/PreviewPane.vue";
import Icon from "../ui/Icon.vue";
import AssetFileView from "./AssetFileView.vue";
import ChapterEditor from "./ChapterEditor.vue";
import DocumentRail from "./DocumentRail.vue";
import SourceSwitch from "./SourceSwitch.vue";
import ResizeHandle from "../ui/ResizeHandle.vue";
import ZoomBar from "../ui/ZoomBar.vue";
import { useStoredWidth } from "../../composables/useStoredWidth";
import SourceFileView from "./SourceFileView.vue";
import { type PaneSource, WorkspaceContextKey } from "./context";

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

/** The shown document as Typst source; set once the editor and shown file exist. */
let source: SourceMode | undefined;

/** With no preview shown (edit mode), the full compile waits for a pause in typing. */
const IDLE_RENDER_MS = 1_500;

/**
 * Compile after an edit. While the preview is hidden only the blocks the
 * editor shows rendered need to keep up, so those render on their own right
 * away and the full compile waits for a pause; an explicit `delay` (opening a
 * page, changed files) compiles as asked.
 */
function render(delay?: number) {
  // The editor's document, and with a chapter shown, the main document around it.
  // In source mode, the text as typed.
  const getInput = () => (source && sourceShown.value ? source.renderInput(shown.renderInput()) : shown.renderInput());
  // The source editor shows no block renders: only the full compile.
  if (delay === undefined && mode.value === "edit" && !(source && sourceShown.value)) {
    engine.scheduleBlockRenders(getInput);
    engine.scheduleRender(getInput, IDLE_RENDER_MS);
  } else {
    engine.scheduleRender(getInput, delay ?? 120);
  }
}
// The preview needs the full compile now.
watch(mode, (next) => {
  if (next !== "edit") engine.flushRender();
});

const pageFiles = usePageFiles({
  send: engine.send,
  changed: () => render(0),
  serialize: engine.serialize,
  workspace: () => workspace.workspace.value,
  otherAssets: () => workspace.otherWorkspacesAssets(),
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
/** The workspace's "Mycel's own look" setting: the editor's text ignores the template's look. */
const ownLook = computed(() => workspace.settings.value.editorLook === "mycel");
watch(
  () => engine.looksReady.value || ownLook.value,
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

const sourceDialog = useTemplateRef<InstanceType<typeof SourceDialog>>("sourceDialog");

/**
 * The `@` menu's "Add a source…": ask for the source, add it to the page's
 * bibliography file and cite it where `@query` was typed (several sources are
 * cited one after another). Cancelling puts `@query` back. Without a
 * query (Ctrl/⌘+Alt+R) the source is cited at the selection, and cancelling
 * leaves the text alone.
 */
async function addSource(query?: string) {
  const ed = editor.value;
  if (!ed || !ed.isEditable || !sourceDialog.value) return;
  const added = await sourceDialog.value.open(referenceTargets(ed).map((t) => t.key));
  if (editor.value !== ed || ed.isDestroyed) return;
  if (!added && query === undefined) {
    ed.commands.focus();
    return;
  }
  if (!added) {
    // Back as typed, without opening the menu again.
    ed.chain().focus().command(({ tr }) => {
      tr.insertText(`@${query}`).setMeta(referenceMenuKey, { dismiss: true });
      return true;
    }).run();
    return;
  }
  // The file the document's bibliography reads, else the page's .bib, else a new refs.bib.
  const named = shown.isMain.value ? bibliographyFiles(ed.state.doc) : undefined;
  const isBib = (path: string) => path.toLowerCase().endsWith(".bib");
  const file = named?.find(isBib) ?? pageFiles.entries.value.map((f) => f.path).find(isBib) ?? "refs.bib";
  // Empty when every picked work was already on the page: it's only cited.
  if (added.text) await pageFiles.appendText(file, added.text);
  if (editor.value !== ed || ed.isDestroyed) return;
  // Every source is cited where the dialog was opened from.
  for (const key of added.keys) insertReference(ed, key);
  if (!added.text) return;
  // Nothing prints a bibliography yet: one at the end of the document.
  if (shown.isMain.value && !named) {
    ed.commands.insertContentAt(ed.state.doc.content.size, {
      type: "functionBlock",
      attrs: { name: "bibliography", args: [{ name: null, value: JSON.stringify(file) }], hasBody: false },
    });
  }
  notify(added.keys.length === 1 ? `Added @${added.keys[0]} to ${file}` : `Added ${added.keys.length} sources to ${file}`);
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
  // A chapter has no template of its own: the page's stays as the main document set it.
  onTemplateSync: () => {
    if (shown.isMain.value) templates.sync(editor.value);
  },
  render,
  touch: (id, title) => workspace.workspace.value?.touch(id, title),
  resolveImage: pageFiles.resolve,
  addImages: pageFiles.addImages,
  pickImages,
  addSource: (query) => void addSource(query),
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
useEditorWidth(editor, engine.send);
const bubble = useFormatBubble(editor);
// The editor's context menu opens the colour list and the link editor in it.
provide(FormatBubbleKey, bubble);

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
const shown = useShownFile({ documents, editor: editorSession, engine, pageFiles, render, notify });
const sourceMode = useSourceMode({
  editor,
  parse: engine.parse,
  serialize: engine.serialize,
  render: () => render(),
  // Another page, chapter or editor instance shows its own source.
  shownKey: () => [pageId.value, shown.path.value, editor.value],
  notify,
});
const sourceEditor = useTemplateRef<InstanceType<typeof SourceEditor>>("sourceEditor");
watch(sourceEditor, (view) => sourceMode.connect(view ?? undefined));
/** Source mode applies to block documents: the main document or a chapter, not text or asset files. */
const sourceShown = computed(
  () => sourceMode.open.value && (shown.kind.value === "main" || shown.kind.value === "blocks") && !shown.whole.value,
);
source = sourceMode;

const paneBody = useTemplateRef<HTMLElement>("paneBody");
const followScroll = usePreviewFollow();
const preview = usePreviewJump({
  mode,
  editor,
  send: engine.send,
  notify,
  openPage: openLinkedPage,
  root: paneBody,
  followScroll,
  blocksShown: () => !sourceShown.value && (shown.kind.value === "main" || shown.kind.value === "blocks"),
});
/**
 * Source mode as the header sees it: on only while the source editor shows,
 * and turning it on leaves the whole-document stack or a text file for the
 * block document it edits.
 */
const paneSource: PaneSource = {
  open: sourceShown,
  async setOpen(on) {
    if (on && shown.whole.value) await shown.setWhole(false);
    else if (on && shown.kind.value !== "main" && shown.kind.value !== "blocks") await shown.show(null);
    await sourceMode.setOpen(on);
  },
};
/** The editor strip's `Blocks | Typst` switch. */
const sourceSwitch = computed({
  get: () => sourceShown.value,
  set: (on: boolean) => void paneSource.setOpen(on),
});

// ---- The strips above the editor and the preview ------------------------------

const editorPane = useTemplateRef<InstanceType<typeof EditorPane>>("editorPane");
/** The editor's zoom, while the block editor shows (the source editor and files have none). */
const editorZoom = computed(() => (sourceShown.value ? undefined : editorPane.value?.zoom));
const previewZoom = computed(() => preview.pane.value?.zoom);

// ---- Split: the editor's share of the pane -----------------------------------

/** In tenths of a percent, so dragging moves smoothly; the preview takes the rest. */
const editorShare = useStoredWidth("mycel:split-share", 500, 200, 800);
const unitsPerPixel = () => 1000 / Math.max(1, paneBody.value?.clientWidth ?? 1000);
const shareText = (value: number) => `Editor ${Math.round(value / 10)}% of the pane`;

// ---- The document rail (contents and files) ------------------------------------

/** Phones have no room beside the editor: the rail sits above it, folded until opened. */
const railOnTop = layoutKind() === "mobile";
const railFolded = useRailFolded(railOnTop);
const rail = useTemplateRef<InstanceType<typeof DocumentRail>>("rail");

/**
 * Beside an editor side narrower than this (two panes, a narrow window) the
 * rail is shown folded, so the text keeps room; the remembered choice is left
 * alone, and opening it there opens it only until the side is wide again.
 */
const NARROW_SIDE_PX = 520;
const editorSide = useTemplateRef<HTMLElement>("editorSide");
const narrowSide = shallowRef(false);
const openWhileNarrow = shallowRef(false);
watch(editorSide, (el, _old, onCleanup) => {
  if (!el || railOnTop) return;
  const observer = new ResizeObserver(() => {
    // A hidden side (preview-only) measures 0: keep what it was.
    if (!el.clientWidth) return;
    const narrow = el.clientWidth < NARROW_SIDE_PX;
    if (!narrow) openWhileNarrow.value = false;
    narrowSide.value = narrow;
  });
  observer.observe(el);
  onCleanup(() => observer.disconnect());
});
/** The rail's fold as shown: the remembered one, or folded beside a narrow side. */
const railShownFolded = computed({
  get: () => railFolded.value || (narrowSide.value && !openWhileNarrow.value),
  set: (folded: boolean) => {
    if (narrowSide.value) openWhileNarrow.value = !folded;
    else railFolded.value = folded;
  },
});

/** The stacked chapters' editors in whole-document mode, by path. */
const chapterEditors = new Map<string, InstanceType<typeof ChapterEditor>>();
function chapterRef(path: string, el: unknown) {
  if (el) chapterEditors.set(path, el as InstanceType<typeof ChapterEditor>);
  else chapterEditors.delete(path);
}
/** Whether the page has chapters to stack (offered on the main document only). */
const canShowWhole = computed(() => shown.isMain.value && engine.includes.value.length > 0);
/** Whether the page has files besides its main document (the rail's Files tab). */
const hasFiles = computed(() => pageFiles.entries.value.length > 0);
/** The rail shows when it has a tab: files, or two headings or more. */
const hasRail = computed(() => hasFiles.value || numberedOutline.value.length >= 2);

/**
 * A contents entry was chosen: the block editor goes to the heading (back
 * from the source editor or another file first, since only blocks have headings to go to).
 */
async function jumpToHeading(entry: OutlineEntry) {
  if (sourceShown.value) {
    await paneSource.setOpen(false);
    await nextTick();
  } else if (shown.kind.value === "text" || shown.kind.value === "asset") {
    await shown.show(null);
    await nextTick();
  }
  editorPane.value?.jump(entry);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

async function addFiles(files: File[]) {
  const paths = await pageFiles.addUploads(files);
  notify(paths.length === 1 ? `Added ${paths[0]}` : `Added ${plural(paths.length, "file")}`);
}

async function removeFiles(paths: string[]) {
  try {
    // A deleted file can't stay in the editor.
    const open = shown.path.value;
    if (open !== null && paths.includes(open)) await shown.show(null);
    await pageFiles.remove(paths);
    notify(`Deleted ${paths.length === 1 ? paths[0] : plural(paths.length, "file")}`);
  } catch (error) {
    notify(`Couldn't delete the files: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The file someone else deleted (another tab, a collaborator) goes back to the main document. */
watch(pageFiles.entries, () => {
  const at = shown.path.value;
  const open = documents.page.value;
  // While another page loads the entries are briefly empty, but this page still has its files.
  if (at !== null && open && !open.sources.has(at) && !open.files.has(at)) void shown.show(null);
});

/**
 * The page menu's "Files…": bring the rail forward and focus it. A page
 * without files has no rail, so the command offers to add some.
 */
async function revealFiles() {
  if (!hasFiles.value) {
    const files = await pickFiles({ multiple: true });
    if (files.length) await addFiles(files);
    return;
  }
  // The rail belongs to the editor side, which a preview-only pane hides.
  if (mode.value === "preview") mode.value = railOnTop ? "edit" : "split";
  await nextTick();
  await rail.value?.focus("files");
}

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

/** The header's error count was clicked: go to the first error that has a block, or say it. */
function revealErrors() {
  const errors = previewErrors.value;
  const located = errors.find((d) => d.path);
  if (located?.path) void preview.reveal(located.path);
  else if (errors[0]) context.notify(errors[0].diagnostic.message);
}

/** Show the compile's diagnostics on their blocks in the editor. */
function showDiagnostics(message: RenderedMessage) {
  located.value = locateDiagnostics(message.diagnostics, message.spans, message.shownFile);
  sourceMode.showDiagnostics(message.diagnostics, message.shownFile, message.pending === 0);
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

// References: `@key` shows the cited work from the page's .bib files. A bibliography is
// text edited in place, so its entries are read again after each compile as well.
const citations = shallowRef<readonly ReferenceTarget[]>([]);
watch(
  () => [pageFiles.entries.value.filter((file) => file.path.toLowerCase().endsWith(".bib")), engine.filesRead.value] as const,
  async ([bibs]) => {
    const decoder = new TextDecoder();
    const parsed = await Promise.all(
      bibs.map(async (file) => {
        const data = await pageFiles.read(file.path);
        return data ? parseBibtex(decoder.decode(data)) : [];
      }),
    );
    const next = parsed.flat();
    // Most compiles leave the bibliography alone; the editor only hears about real changes.
    if (JSON.stringify(next) !== JSON.stringify(citations.value)) citations.value = next;
  },
  { immediate: true },
);
watch([citations, editor], ([list, ed]) => {
  if (ed) setCitations(ed, list);
});

// Headings look as the template sets them (number, font, size); references read as Typst printed them.
// With Mycel's own look, headings keep the template's numbers but not its styles.
watch([engine.headingLooks, editor, ownLook], ([printed, ed, own]) => {
  const looks = own
    ? { headings: printed.headings.map((heading) => ({ ...heading, style: null })), bodySize: null }
    : printed;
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
 * template's options; with one (or a layout of its own, `ownsLayout`), the
 * body font Typst used (headings follow the template through
 * `HeadingLookExtension`).
 */
const documentLook = computed(() => {
  // Mycel's own look: the editor's defaults (the default template's look with no options set).
  if (ownLook.value && (templates.template.value || templates.ownLayout.value)) return defaultTemplateEditorStyle([]);
  if (!templates.template.value && !templates.ownLayout.value) {
    return defaultTemplateEditorStyle(templates.optionsTemplate.value.args);
  }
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
      const doc = shown.mainDoc();
      if (!doc) break;
      const file = exportBundle(
        page.value?.title,
        await engine.serialize(doc),
        await pageFiles.list(),
        message.packages,
        await pageThumbnail(engine.pages.value),
      );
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
      // In source mode a click in the shown document puts the caret at that character.
      if (sourceShown.value && message.file === null && message.jump?.type === "file") {
        sourceEditor.value?.select(sourceMode.textOffset(message.jump.offset));
        break;
      }
      // In the whole document a click in a chapter scrolls to it (the main editor follows its own blocks).
      if (shown.whole.value && message.file) {
        chapterEditors.get(message.file)?.focus();
        break;
      }
      // A click in another file of the page shows that file first.
      if (message.file !== null) await shown.show(message.file === "" ? null : message.file);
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
  shown,
  revealFiles,
  revealErrors,
  render,
  startWithTitle: editorSession.startWithTitle,
  source: paneSource,
  addSource: () => void addSource(),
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
      ref="paneBody"
      class="pane-body relative grid min-h-0 grid-cols-1 shell:grid-rows-1"
      :class="[
        mode === 'split'
          ? 'grid-rows-2 shell:grid-cols-[minmax(0,calc(var(--editor-share)*100%))_minmax(0,1fr)]'
          : '',
        props.split && !props.focused ? 'max-shell:hidden' : '',
      ]"
      :style="{ '--editor-share': editorShare.width.value / 1000 }"
      :data-mode="mode"
    >
      <!-- Between editor and preview: a zero-width box at the editor's edge holds the handle (side by side only). -->
      <div
        v-if="mode === 'split'"
        class="pointer-events-none absolute inset-y-0 w-0 max-shell:hidden"
        :style="{ insetInlineStart: `${editorShare.width.value / 10}%` }"
      >
        <ResizeHandle
          class="pointer-events-auto"
          :size="editorShare"
          label="Resize the editor and preview"
          :units-per-pixel="unitsPerPixel"
          :step="20"
          :value-text="shareText"
        />
      </div>
      <!-- The editor's side of the pane: the document rail and the shown file (hidden in preview-only mode). -->
      <div
        v-show="mode !== 'preview'"
        ref="editorSide"
        class="editor-side grid min-h-0 min-w-0"
        :class="hasRail ? (railOnTop ? 'grid-rows-[auto_minmax(0,1fr)]' : 'grid-cols-[auto_minmax(0,1fr)]') : 'grid-cols-1'"
      >
        <DocumentRail
          v-if="hasRail"
          ref="rail"
          v-model:folded="railShownFolded"
          :outline="numberedOutline"
          :active="editorPane?.active ?? null"
          :entries="pageFiles.entries.value"
          :includes="engine.includes.value"
          :used="engine.filesRead.value"
          :current="shown.path.value"
          :top="railOnTop"
          :read="pageFiles.read"
          @jump="jumpToHeading"
          @show="(path) => shown.show(path)"
          @add="addFiles"
          @remove="removeFiles"
        />
        <div
          class="editor-column grid min-h-0 min-w-0"
          :class="shown.kind.value === 'blocks' || canShowWhole ? 'grid-rows-[auto_auto_minmax(0,1fr)]' : 'grid-rows-[auto_minmax(0,1fr)]'"
        >
          <!-- The editor strip: how the document is edited, and the editor's zoom. -->
          <div class="editor-strip flex min-h-7 min-w-0 items-center gap-2 border-b border-e border-line bg-surface ps-2 pe-1">
            <SourceSwitch v-model="sourceSwitch" />
            <span class="flex-1" />
            <ZoomBar v-if="editorZoom" :zoom="editorZoom" label="Editor zoom" />
          </div>
          <div
            v-if="canShowWhole"
            class="whole-bar flex min-h-target min-w-0 items-center gap-2 border-b border-e border-line bg-surface ps-3 pe-1 text-sm"
          >
            <span class="min-w-0 flex-1 truncate text-muted">
              <template v-if="shown.whole.value">Whole document · main.typ and {{ shown.chapters.value.length }} chapters</template>
              <template v-else><span class="font-mono text-ink">main.typ</span></template>
            </span>
            <button
              type="button"
              class="whole-toggle min-h-target shrink-0 cursor-pointer rounded-md border border-line bg-transparent px-3 py-1 text-sm text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              :aria-pressed="shown.whole.value"
              @click="shown.setWhole(!shown.whole.value)"
            >
              {{ shown.whole.value ? "main.typ only" : "Whole document" }}
            </button>
          </div>
          <div
            v-if="shown.kind.value === 'blocks'"
            class="chapter-bar flex min-h-target min-w-0 items-center gap-2 border-b border-e border-line bg-surface ps-3 pe-1 text-sm"
          >
            <span class="min-w-0 flex-1 truncate text-muted">
              Chapter · <span class="font-mono text-ink">{{ shown.path.value }}</span>
            </span>
            <button
              type="button"
              class="back-to-main min-h-target shrink-0 cursor-pointer rounded-md border border-line bg-transparent px-3 py-1 text-sm text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              @click="shown.show(null)"
            >
              Back to main.typ
            </button>
          </div>
          <SourceFileView
            v-if="shown.kind.value === 'text' && shown.text.value && shown.path.value"
            :key="shown.path.value"
            :path="shown.path.value"
            :text="shown.text.value"
          />
          <AssetFileView
            v-else-if="shown.kind.value === 'asset' && shown.path.value"
            :key="shown.path.value"
            :path="shown.path.value"
            :resolve="pageFiles.resolve"
            :read="pageFiles.read"
          />
          <SourceEditor
            v-else-if="sourceShown"
            ref="sourceEditor"
            :key="sourceMode.generation.value"
            :initial="sourceMode.initial.value"
            :highlight="(text) => engine.highlight(text, false)"
            :diagnostics="sourceMode.diagnostics.value"
            :label="`Typst source of ${shown.path.value ?? 'main.typ'}`"
            @change="sourceMode.changed"
            @blur="void sourceMode.flush()"
          />
          <!-- Kept while the source editor shows: source edits land in its document. -->
          <EditorPane
            ref="editorPane"
            v-if="!(shown.kind.value === 'text' && shown.text.value && shown.path.value) && !(shown.kind.value === 'asset' && shown.path.value)"
            v-show="!sourceShown"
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
                v-if="templates.template.value && editor && shown.isMain.value"
                :template="templates.template.value"
                :parse="engine.parse"
                :serialize="engine.serialize"
                @save="(args) => templates.saveArgs(args, editor)"
                @save-preamble="(setup) => templates.savePreamble(setup, editor)"
                @open-options="context.openOptions()"
              />
            </template>
            <template #after>
              <template v-if="shown.whole.value && shown.isMain.value">
                <ChapterEditor
                  v-for="chapter in shown.chapters.value"
                  :key="chapter.path"
                  :ref="(el) => chapterRef(chapter.path, el)"
                  :path="chapter.path"
                  :fragment="chapter.fragment"
                  :resolve-image="pageFiles.resolve"
                  @open="(path) => shown.show(path)"
                />
              </template>
              <PageBacklinks :pages="linkedFrom" @open="documents.open" />
            </template>
          </EditorPane>
        </div>
      </div>

      <!-- The preview's side: its strip (Follow, zoom) above the pages. -->
      <div v-show="mode !== 'edit'" class="preview-side grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)]">
        <div class="preview-strip flex min-h-7 min-w-0 items-center gap-2 border-b border-line bg-surface ps-2 pe-1">
          <button
            v-if="mode === 'split'"
            type="button"
            class="follow-toggle flex min-h-target cursor-pointer items-center gap-1.5 rounded border-0 bg-transparent px-2 text-xs text-muted [font-family:inherit] hover:text-ink aria-pressed:bg-ink/12 aria-pressed:font-medium aria-pressed:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            :aria-pressed="followScroll"
            :title="followScroll ? 'The preview follows the editor’s scrolling; click to stop' : 'Make the preview follow the editor’s scrolling'"
            @click="followScroll = !followScroll"
          >
            Follow
          </button>
          <span class="flex-1" />
          <ZoomBar v-if="previewZoom && engine.pages.value.length" :zoom="previewZoom" label="Preview zoom" />
        </div>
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
    <SourceDialog ref="sourceDialog" />
  </section>
</template>
