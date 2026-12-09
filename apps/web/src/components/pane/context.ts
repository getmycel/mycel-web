/**
 * What editor panes share with the app, and what each pane offers it back.
 * The app provides `WorkspaceContext`; each `PageView` registers a
 * `PaneHandle`, so the header, dialogs and menus act on the focused pane.
 */
import type { TemplateChoice } from "@mycel/engine";
import type { Editor } from "@tiptap/vue-3";
import type { ComputedRef, InjectionKey, ShallowRef } from "vue";
import type { DocumentSession } from "../../composables/useDocumentSession";
import type { EngineClient } from "../../composables/useEngineClient";
import type { Library } from "../../composables/useLibrary";
import type { OpenPages } from "../../composables/useOpenPages";
import type { PageFiles } from "../../composables/usePageFiles";
import type { PreviewJump } from "../../composables/usePreviewJump";
import type { ShownFile } from "../../composables/useShownFile";
import type { Plugins } from "../../composables/usePlugins";
import type { TemplateCatalog } from "../../composables/useTemplateCatalog";
import type { TemplateState } from "../../composables/useTemplateState";
import type { WorkspaceState } from "../../composables/useWorkspace";

/** One editor pane, as the app sees it. */
/** A pane's source mode: its block document as Typst text in a code editor. */
export interface PaneSource {
  /** Whether the source editor shows. */
  open: ComputedRef<boolean>;
  setOpen(on: boolean): Promise<void>;
}

export interface PaneHandle {
  /** The page open in the pane. */
  documents: DocumentSession;
  editor: ShallowRef<Editor | undefined>;
  /** The pane's own engine: its status, last source and diagnostics, exports. */
  engine: EngineClient;
  templates: TemplateState;
  pageFiles: PageFiles;
  preview: Pick<PreviewJump, "showCaret">;
  /** The open page's title as its content gives it (renaming to "" follows it again). */
  autoTitle(): string | undefined;
  /** Which of the page's files the pane shows, and the page's main document whatever it is. */
  shown: ShownFile;
  /** Show the document rail's Files tab and focus it (the page menu's "Files…"); a page without files offers to add some. */
  revealFiles(): Promise<void>;
  /** Show the last compile's first error: its block in the editor, or its message. */
  revealErrors(): void;
  /** Compile the pane's document again (after the library changed). */
  render(delay?: number): void;
  /** A brand-new page starts with an empty heading holding the caret. */
  startWithTitle(): void;
  /** The shown document as Typst source instead of blocks. */
  source: PaneSource;
  /** "Add a source" (Ctrl/⌘+Alt+R): pick a source and cite it at the selection. */
  addSource(): void;
}

export interface WorkspaceContext {
  workspace: WorkspaceState;
  library: Library;
  plugins: Plugins;
  openPages: OpenPages;
  catalog: TemplateCatalog;
  /** Resolves once the workspace and its library are open. */
  ready(): Promise<void>;
  /** Show `text` in the status line and announce it. */
  notify(text: string): void;
  /** Hand an export to the user: a save dialog on desktop, a download on the web. */
  saveExport(name: string, bytes: Uint8Array<ArrayBuffer>, type: string): Promise<void>;
  /** Open the template options dialog (for the focused pane). */
  openOptions(): void;
  /** Which of a template's starters to begin with; `null` when cancelled. */
  chooseStarter(spec: string, starters: readonly TemplateChoice[]): Promise<string | null>;
  /** Make the pane with `key` known to the app; returns the function that forgets it. */
  register(key: number, pane: PaneHandle): () => void;
}

export const WorkspaceContextKey: InjectionKey<WorkspaceContext> = Symbol("mycel:workspace-context");
