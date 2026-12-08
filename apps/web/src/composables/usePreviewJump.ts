/**
 * Navigation between the editor and the rendered preview, both ways. Owns
 * the preview ref, the reduced-motion choice, and the sequence number that
 * discards a stale smooth scroll before it highlights a block.
 *
 * - Preview → editor: a click selects and highlights its block.
 * - Editor → preview: in split view the preview follows the caret when it
 *   moves out of view; `showCaret` (Ctrl/⌘+Alt+P) centres and marks it.
 * - Editor scroll → preview: in split view, with Follow on, a pause in the
 *   editor's scrolling lines the preview up with the block at the editor's
 *   top (a "cursor" lookup with `align`). Scrolls the app makes itself (a
 *   preview click revealing its block) aren't followed, or the preview would
 *   move away from what was clicked.
 */
import { caretLocation, highlightBlock, pageLinkId, revealBlock } from "@mycel/editor";
import type { Editor } from "@tiptap/vue-3";
import { Selection, type Transaction } from "@tiptap/pm/state";
import { nextTick, onBeforeUnmount, useTemplateRef, watch, type Ref, type ShallowRef } from "vue";
import type PreviewPane from "../components/preview/PreviewPane.vue";
import type { FromWorker, ToWorker } from "../protocol";
import type { ViewMode } from "../types";

type JumpedMessage = Extract<FromWorker, { type: "jumped" }>;
type CursorJumpedMessage = Extract<FromWorker, { type: "cursorJumped" }>;

/** How long the caret rests before the preview follows it. */
const FOLLOW_DELAY = 200;

export interface PreviewJump {
  /** Bind this as `ref="previewPane"` on `PreviewPane`. */
  pane: ShallowRef<InstanceType<typeof PreviewPane> | null>;
  jump(page: number, x: number, y: number): void;
  follow(message: JumpedMessage): Promise<void>;
  /** Select, scroll to and highlight the block at `path` (a diagnostic's block). */
  reveal(path: readonly number[]): Promise<void>;
  /** Centre and mark the editor caret's place in the preview, opening the preview if needed. */
  showCaret(): void;
  /** Handle the engine's answer to a caret lookup. */
  caretFound(message: CursorJumpedMessage): Promise<void>;
}

export interface PreviewJumpOptions {
  mode: Ref<ViewMode>;
  editor: ShallowRef<Editor | undefined>;
  send: (message: ToWorker) => void;
  /** Tell the user something (status line and announcement). */
  notify: (text: string) => void;
  /** A click on a link to another page (`mycel://page/<id>`) in the preview. */
  openPage: (id: string) => void;
  /** The pane's body: scrolls of the editor inside it are listened for. */
  root: Readonly<ShallowRef<HTMLElement | null>>;
  /** The Follow toggle: the preview follows the editor's scroll. */
  followScroll: Readonly<Ref<boolean>>;
  /** Whether the block editor is what shows (not the source editor or a file). */
  blocksShown: () => boolean;
}

/** How long the editor's scrolling rests before the preview follows. */
const SCROLL_IDLE = 120;
/** How far below the editor's top the block to line up is looked for (past the strip's shadow of text). */
const PROBE_TOP = 48;

export function usePreviewJump(options: PreviewJumpOptions): PreviewJump {
  const pane = useTemplateRef<InstanceType<typeof PreviewPane>>("previewPane");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let seq = 0;

  function jump(page: number, x: number, y: number) {
    options.send({ type: "jump", page, x, y });
  }

  async function follow(message: JumpedMessage) {
    const behavior: ScrollBehavior = reducedMotion.matches ? "instant" : "smooth";
    const id = ++seq;
    const { jump: target, path, prefix } = message;
    if (target?.type === "url") {
      const page = pageLinkId(target.url);
      if (page) options.openPage(page);
      else window.open(target.url, "_blank", "noopener");
      return;
    }
    if (target?.type === "position") {
      pane.value?.scrollToPosition(target.page, target.y, behavior);
      return;
    }
    if (!path) return;
    await reveal(path, prefix ?? undefined, id);
  }

  async function reveal(path: readonly number[], prefix?: string, id = ++seq) {
    const behavior: ScrollBehavior = reducedMotion.matches ? "instant" : "smooth";
    if (!options.editor.value) return;
    if (options.mode.value === "preview") {
      options.mode.value = "split";
      await nextTick();
    }
    const block = revealBlock(options.editor.value, path, prefix);
    if (!block) return;
    // The editor scrolls to the block; the preview mustn't follow it away from the click.
    quietUntil = Infinity;
    clearTimeout(scrollTimer);
    try {
      // Highlight once the block is in view. Where scroll promises aren't
      // supported this resolves at once, which is fine for a highlight.
      await block.dom.scrollIntoView({ block: "center", behavior });
    } finally {
      // Where it resolved at once, a smooth scroll is still going.
      quietUntil = performance.now() + 700;
    }
    if (id !== seq || !options.editor.value) return;
    highlightBlock(options.editor.value, block.pos);
  }

  function findCaret(reveal: boolean) {
    const editor = options.editor.value;
    if (!editor) return;
    const { path, text } = caretLocation(editor.state.selection);
    options.send({ type: "cursor", path, text, reveal });
  }

  function showCaret() {
    if (options.mode.value === "edit") options.mode.value = "split";
    findCaret(true);
  }

  async function caretFound(message: CursorJumpedMessage) {
    const point = message.points[0];
    if (message.align) {
      // Only the newest scroll lookup counts, and not while the app scrolls the editor itself.
      if (!point || message.align.seq !== alignSeq || performance.now() < quietUntil) return;
      pane.value?.alignPoint(point, message.align.offset, reducedMotion.matches ? "instant" : "smooth");
      return;
    }
    if (!point) {
      if (message.reveal) options.notify("The caret's text isn't in the preview.");
      return;
    }
    // The preview may have just been shown.
    await nextTick();
    const behavior: ScrollBehavior = reducedMotion.matches || !message.reveal ? "instant" : "smooth";
    pane.value?.showPoint(point, message.reveal, behavior);
  }

  // ---- Following the editor's scroll ----------------------------------------

  /** Until when scrolls of the editor are the app's own, not followed. */
  let quietUntil = 0;
  /** The newest scroll lookup. */
  let alignSeq = 0;
  let scrollTimer: ReturnType<typeof setTimeout> | undefined;

  const following = () =>
    options.followScroll.value && options.mode.value === "split" && options.blocksShown();

  /** Line the preview up with the block at the top of the editor `scroller`. */
  function followTop(scroller: HTMLElement) {
    const editor = options.editor.value;
    if (!editor || editor.isDestroyed || !following() || performance.now() < quietUntil) return;
    // At the very top, the preview goes to its top too.
    if (scroller.scrollTop <= 0) {
      alignSeq++;
      pane.value?.scrollToPosition(0, 0, reducedMotion.matches ? "instant" : "smooth");
      return;
    }
    const view = editor.view;
    const column = view.dom.closest<HTMLElement>(".document");
    if (!column) return;
    // The document column has a CSS zoom, which throws client coordinates of
    // what is inside it off (`getBoundingClientRect`, `posAtCoords`). Offsets
    // inside it are unzoomed: scale them by the zoom from the column's own box.
    const zoom = Number.parseFloat(getComputedStyle(column).zoom) || 1;
    const columnTop = column.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    const topOf = (el: HTMLElement) => {
      let y = 0;
      let node: HTMLElement | null = el;
      while (node && node !== column) {
        y += node.offsetTop;
        node = node.offsetParent as HTMLElement | null;
      }
      return node === column ? columnTop + y * zoom : undefined;
    };
    // The first top-level block reaching below the line.
    for (const child of Array.from(view.dom.children)) {
      if (!(child instanceof HTMLElement) || !child.offsetHeight) continue;
      const top = topOf(child);
      if (top === undefined || top + child.offsetHeight * zoom <= PROBE_TOP) continue;
      let pos: number;
      try {
        pos = view.posAtDOM(child, 0);
      } catch {
        continue;
      }
      const { path, text } = caretLocation(Selection.near(view.state.doc.resolve(pos)));
      // Its start sits where it sits in the editor (above the top when it began further up).
      options.send({ type: "cursor", path, text, reveal: false, align: { offset: top, seq: ++alignSeq } });
      return;
    }
  }

  function onScroll(event: Event) {
    const scroller = event.target;
    if (!(scroller instanceof HTMLElement) || !scroller.classList.contains("editor-pane")) return;
    if (!following() || performance.now() < quietUntil) return;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => followTop(scroller), SCROLL_IDLE);
  }

  // Scroll events don't bubble: listen on the pane's body in the capture phase.
  watch(
    options.root,
    (root, _old, onCleanup) => {
      if (!root) return;
      root.addEventListener("scroll", onScroll, { capture: true, passive: true });
      onCleanup(() => root.removeEventListener("scroll", onScroll, { capture: true }));
    },
    { immediate: true },
  );
  // Turning Follow on (or showing the preview beside the editor) lines them up at once.
  watch(
    () => following(),
    async (on) => {
      if (!on) return;
      await nextTick();
      const scroller = options.root.value?.querySelector<HTMLElement>(".editor-pane");
      if (scroller) followTop(scroller);
    },
  );
  onBeforeUnmount(() => clearTimeout(scrollTimer));

  // Follow caret moves (clicks, arrow keys) in split view. Edits aren't
  // followed: their render arrives later and the paths may not match yet.
  let followTimer: ReturnType<typeof setTimeout> | undefined;
  function onTransaction({ transaction }: { transaction: Transaction }) {
    if (transaction.docChanged || !transaction.selectionSet || options.mode.value !== "split") return;
    clearTimeout(followTimer);
    followTimer = setTimeout(() => findCaret(false), FOLLOW_DELAY);
  }
  watch(
    options.editor,
    (editor, _old, onCleanup) => {
      if (!editor) return;
      editor.on("transaction", onTransaction);
      onCleanup(() => editor.off("transaction", onTransaction));
    },
    { immediate: true },
  );
  onBeforeUnmount(() => clearTimeout(followTimer));

  return { pane, jump, follow, reveal: (path) => reveal(path), showCaret, caretFound };
}
