/**
 * Navigation between the editor and the rendered preview, both ways. Owns
 * the preview ref, the reduced-motion choice, and the sequence number that
 * discards a stale smooth scroll before it highlights a block.
 *
 * - Preview → editor: a click selects and highlights its block.
 * - Editor → preview: in split view the preview follows the caret when it
 *   moves out of view; `showCaret` (Ctrl/⌘+Alt+P) centres and marks it.
 */
import { caretLocation, highlightBlock, pageLinkId, revealBlock } from "@mycel/editor";
import type { Editor } from "@tiptap/vue-3";
import type { Transaction } from "@tiptap/pm/state";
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
}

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
    // Highlight once the block is in view. Where scroll promises aren't
    // supported this resolves at once, which is fine for a highlight.
    await block.dom.scrollIntoView({ block: "center", behavior });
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
    if (!point) {
      if (message.reveal) options.notify("The caret's text isn't in the preview.");
      return;
    }
    // The preview may have just been shown.
    await nextTick();
    const behavior: ScrollBehavior = reducedMotion.matches || !message.reveal ? "instant" : "smooth";
    pane.value?.showPoint(point, message.reveal, behavior);
  }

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
