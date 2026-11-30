/**
 * Click-to-block navigation from the rendered preview. Owns the preview ref,
 * the reduced-motion choice, and the sequence number that discards a stale
 * smooth scroll before it highlights a block.
 */
import { highlightBlock, revealBlock } from "@mycel/editor";
import type { Editor } from "@tiptap/vue-3";
import { nextTick, useTemplateRef, type Ref, type ShallowRef } from "vue";
import type PreviewPane from "../components/preview/PreviewPane.vue";
import type { FromWorker, ToWorker } from "../protocol";
import type { ViewMode } from "../types";

type JumpedMessage = Extract<FromWorker, { type: "jumped" }>;

export interface PreviewJump {
  /** Bind this as `ref="previewPane"` on `PreviewPane`. */
  pane: ShallowRef<InstanceType<typeof PreviewPane> | null>;
  jump(page: number, x: number, y: number): void;
  follow(message: JumpedMessage): Promise<void>;
  /** Select, scroll to and highlight the block at `path` (a diagnostic's block). */
  reveal(path: readonly number[]): Promise<void>;
}

export interface PreviewJumpOptions {
  mode: Ref<ViewMode>;
  editor: ShallowRef<Editor | undefined>;
  send: (message: ToWorker) => void;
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
      window.open(target.url, "_blank", "noopener");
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

  return { pane, jump, follow, reveal: (path) => reveal(path) };
}
