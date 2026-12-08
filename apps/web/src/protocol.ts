/** Messages between the UI thread and the engine worker. */
import type { BlockDoc, BlockSpan, Diagnostic, FunctionInfo, Jump, PagePoint, PageRect, PluginManifest, SnippetPage, TemplateChoice, TemplateEntry, TextStyle } from "@mycel/engine";

/** Where a block's output is on the pages (one rectangle per page it reaches). */
export interface BlockRegion {
  path: number[];
  rects: PageRect[];
  /**
   * For a block cropped to one column of a multi-column page: its rects in
   * the document laid out in one column (pages in `layoutPages`), which the
   * editor shows instead, at the text's full width.
   */
  layout?: PageRect[];
}

/** A block rendered on its own, before the next full compile (see "blockRenders"). */
export interface BlockSnippet {
  path: number[];
  pages: SnippetPage[];
}

/** A project file next to `/doc.typ`; `path` is relative (`assets/photo.png`). */
export interface ProjectFile {
  path: string;
  data: Uint8Array<ArrayBuffer>;
}

/**
 * A project file as the engine gets it: bytes, or the blocks of a chapter
 * edited in the block editor, which the engine serializes itself.
 */
export type EngineFile = ProjectFile | { path: string; doc: BlockDoc };

/**
 * Which file the editor shows when it isn't the page's main document: a
 * `.typ` chapter (project-relative `path`) edited as blocks. The render's
 * `doc` is then that chapter, and `main` the page's main document.
 */
export interface ShownFile {
  path: string;
  main: BlockDoc;
}

/** What a render compiles: the document the editor shows, and which file it is. */
export interface RenderInput {
  doc: BlockDoc;
  shown?: ShownFile;
  /**
   * The shown file's Typst as the source editor holds it: compiled as it is
   * instead of `doc` serialized, so diagnostics and jumps point into that text.
   * `doc` is then what it parses to (for the template around it).
   */
  source?: string;
}

/** A "cursor" lookup for the editor's scroll position: where to put the point, and which request it answers. */
export interface CursorAlign {
  /** Pixels below the preview's top, as far as the point is below the editor's. */
  offset: number;
  /** Increases with each lookup, so an answer to an older one is dropped. */
  seq: number;
}

export type ToWorker =
  | { type: "import"; source: string }
  /** Import pasted Typst source into blocks (answered with "parsed"; no page is made). */
  | { type: "parse"; id: number; source: string }
  /**
   * The editor's column width in points at the editor's scale (CSS pixels
   * over `RENDER_PT`), in steps: rendered blocks are laid out to fit it.
   * A change lays the last render out again.
   */
  | { type: "editorWidth"; width: number }
  /** Hosts documents may fetch from besides built-in plugins' (installed plugins' and user-allowed). */
  | { type: "permissions"; hosts: string[] }
  /** Read a package's plugin manifest (answered with "plugin"; fetches the package first if needed). */
  | { type: "plugin"; id: number; spec: string }
  /** The manifests of the plugins that come with Mycel (answered with "builtinPlugins"). */
  | { type: "builtinPlugins" }
  /** Highlight Typst source for a source field (answered with "highlighted"); `math` for an equation's inside. */
  | { type: "highlight"; id: number; source: string; math: boolean }
  | ({ type: "render"; seq: number } & RenderInput)
  /**
   * Render the rendered blocks (math, raw Typst, calls) that changed since
   * the last full compile, each on its own; answered with "blockRenders".
   */
  | ({ type: "blockRenders"; seq: number } & RenderInput)
  /** A click on preview page `page` (zero-based) at `x`/`y` points. */
  | { type: "jump"; page: number; x: number; y: number }
  /**
   * Find the editor's caret in the preview (answered with "cursorJumped"):
   * `path` is the block it is in, down to its textblock, and `text` that
   * textblock's text before it. `reveal` is echoed back, and so is `align`:
   * set when the point is the editor's scroll position (the block at its top)
   * rather than the caret, so the host lines the preview up with it.
   */
  | { type: "cursor"; path: number[]; text: string; reveal: boolean; align?: CursorAlign }
  /** List the functions a package exports (the template's). */
  | { type: "functions"; spec: string }
  /** Export the last successful compile as PDF. */
  | { type: "pdf" }
  /** Export the current sources through Typst's HTML target. */
  | { type: "html" }
  /** The last compile's source and the packages it used, for a `.mycel` file ("bundle"). */
  | { type: "bundle" }
  /** List Universe's templates for the gallery. */
  | { type: "catalog" }
  /** Start over from a template's starter (answered with "imported"). */
  /** Start a page from template `spec`; `entrypoint` picks one of several starters (else "templateStarters" asks). */
  | { type: "newFromTemplate"; spec: string; entrypoint?: string }
  /**
   * The open page's other project files (images, bibliographies, chapters),
   * replacing the previous page's. Later renders compile with them.
   */
  | { type: "files"; files: EngineFile[] }
  /** Add, replace (`file`) or remove (`file: null`) one project file at `path`. */
  | { type: "file"; path: string; file: EngineFile | null }
  /**
   * The document as portable Typst, for "Export .typ" (answered with
   * "typst"). With `id`, the answer is a reply to a caller waiting for it
   * (`EngineClient.serialize`); without, an export the root handles.
   */
  | { type: "typst"; doc: BlockDoc; id?: number }
  /**
   * Library packages (`@local/…` archives) and fonts to load, before any
   * render that may use them. Only ones not sent before; the engine keeps
   * what it loaded (a removed font stays until the app reloads).
   */
  | {
      type: "library";
      packages: { spec: string; archive: Uint8Array<ArrayBuffer> }[];
      fonts: { key: string; data: Uint8Array<ArrayBuffer> }[];
    };

export type FromWorker =
  /** The engine is ready: `native` (Tauri desktop) or `wasm` (worker). */
  | { type: "ready"; fonts: number; backend: "native" | "wasm" }
  /** `files`: a template starter's other files, to keep with the new page. */
  | { type: "imported"; doc: BlockDoc; files?: ProjectFile[] }
  /** A template with several starters: ask which (then "newFromTemplate" with its entrypoint). */
  | { type: "templateStarters"; spec: string; starters: TemplateChoice[] }
  | { type: "typst"; source: string; id?: number }
  /** Blocks for a "parse"; `null` when the source couldn't be imported. */
  | { type: "parsed"; id: number; doc: BlockDoc | null }
  /** A document asked to fetch from `host`, which isn't allowed (once per host until it is). */
  | { type: "blocked"; host: string }
  /** The manifest for a "plugin" request, or why the package isn't a usable plugin. */
  | { type: "plugin"; id: number; manifest: PluginManifest | null; error: string | null }
  /** Answer to "builtinPlugins". */
  | { type: "builtinPlugins"; manifests: PluginManifest[] }
  /** HTML for a "highlight" (escaped text, `typ-…` spans); `null` if it failed. */
  | { type: "highlighted"; id: number; html: string | null }
  | {
      type: "rendered";
      seq: number;
      ok: boolean;
      /**
       * One SVG per page, or `null` for a page the previous successful
       * "rendered" message already carried under the same key.
       */
      pages: (string | null)[];
      /** A key per page that changes with its content. */
      pageKeys: string[];
      /**
       * The page's files (paths relative to the document, as in its `files`
       * map) that this compile read. Complete only when `ok` and nothing is
       * `pending`.
       */
      filesRead: string[];
      /**
       * The page's `.typ` files the document includes, in reading order
       * (depth first through `#include`s, each once; project paths).
       */
      includes: string[];
      diagnostics: Diagnostic[];
      /** The main document's Typst source (what a save writes), whatever the editor shows. */
      source: string;
      /** The shown file's blocks' spans (the main document's when no chapter is shown), in `shownFile`. */
      spans: BlockSpan[];
      /** The shown file as an engine path (`/doc.typ` for the main document), where `spans` point. */
      shownFile: string;
      /** Requests still being fetched (the preview shows placeholders). */
      pending: number;
      /**
       * What the compile gave up on (package specs, `font …`, URLs): it
       * stopped fetching with these unresolved, so `pending` is 0 and
       * nothing more will arrive until the next compile.
       */
      unresolved: string[];
      millis: number;
    }
  /**
   * Where a preview click leads. `path` is the clicked block in the document
   * of the last successful render, when the click hit the document itself.
   */
  | {
      type: "jumped";
      jump: Jump | null;
      /**
       * The page file the click landed in when it is a block document other
       * than the one the editor shows: `""` for the main document, else a
       * chapter's project path. `null` when it is the shown one (or none).
       */
      file: string | null;
      path: number[] | null;
      /** The block's Typst source up to the clicked point, to place the caret. */
      prefix: string | null;
    }
  /**
   * Where the blocks that show their rendering in the editor (math, raw Typst,
   * calls without a body) are on the pages of a successful "rendered" pass;
   * sent right after it. `pageKeys` are that pass's, to find the page SVGs.
   */
  /** Changed blocks rendered on their own; the next "regions" replaces them. */
  | { type: "blockRenders"; seq: number; blocks: BlockSnippet[] }
  | {
      type: "regions";
      seq: number;
      pageKeys: string[];
      blocks: BlockRegion[];
      /**
       * Pages whose crops (other than whole pages) come from this SVG instead
       * of the preview's: without the boxes around blocks in a call's body.
       */
      plainPages: { page: number; svg: string }[];
      /** The pages of the one-column layout that `BlockRegion.layout` rects are on. */
      layoutPages: { page: number; svg: string }[];
      /** Every heading as Typst set it: its text with the number, and its style. */
      /** `text` as printed (number included); `own`, the heading's text in the compiled document. */
      headings: { path: number[]; text: string; own: string; style: TextStyle | null }[];
      /** Every `@reference`, the `index`-th in the block at `path`, as Typst printed it. */
      references: { path: number[]; index: number; text: string }[];
      /** How body text is set (the first paragraph's longest run), to match the editor's text and scale headings. */
      body: TextStyle | null;
    }
  /** Where the caret of a "cursor" message is in the preview; empty when it isn't shown. */
  | { type: "cursorJumped"; points: PagePoint[]; reveal: boolean; align?: CursorAlign }
  | { type: "functions"; spec: string; functions: FunctionInfo[] }
  /**
   * Universe's templates; empty when the index couldn't be loaded.
   * `refreshing`: the cached copy, sent at once; another `catalog` follows
   * from the network. `savedAt` (ms since the epoch) on the final message
   * means the network failed and this is the copy cached then (offline).
   */
  | { type: "catalog"; templates: TemplateEntry[]; error?: string; savedAt?: number; refreshing?: boolean }
  /** The PDF's bytes (transferred, not copied). */
  | { type: "pdf"; bytes: Uint8Array<ArrayBuffer> }
  /** The source and packages of a `.mycel` file (package file bytes transferred). */
  | { type: "bundle"; packages: { spec: string; files: { path: string; data: Uint8Array<ArrayBuffer> }[] }[] }
  /** The HTML page (`null` if export failed) and what Typst reported. */
  | { type: "html"; html: string | null; diagnostics: Diagnostic[] }
  | { type: "error"; message: string };
