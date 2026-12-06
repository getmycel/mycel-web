/**
 * The formatting bubble over the editor's selection: which marks are active,
 * the link at the caret, and the link editor's open state. The component
 * (`FormatBubble.vue`) owns the DOM; this owns when it shows and where.
 */
import { type FormatMark, type FormatState, applyLink, formatState } from "@mycel/editor";
import type { Editor } from "@tiptap/vue-3";
import { computed, onBeforeUnmount, ref, shallowRef, watch, type ComputedRef, type InjectionKey, type Ref, type ShallowRef } from "vue";

export type BubbleMode = "format" | "link" | "edit" | "color";

/** The page's bubble, for the editor's context menu (colour and link open in it). */
export const FormatBubbleKey: InjectionKey<FormatBubble> = Symbol("FormatBubble");

export interface FormatBubble {
  /** What the bubble shows, or `undefined` when it's hidden. */
  mode: ComputedRef<BubbleMode | undefined>;
  state: ShallowRef<FormatState | undefined>;
  /** Viewport coordinates of the selection: its top edge and its bottom edge. */
  anchor: Ref<{ left: number; top: number; bottom: number }>;
  /** Focus moved into the bubble (it stays open while the editor is blurred). */
  setBubbleFocus(inside: boolean): void;
  toggle(mark: FormatMark): void;
  /** Show the text colours (Typst's named colours). */
  pickColor(): void;
  /** Colour the selection (Typst code such as `purple`), or remove its colour with `null`. */
  setColor(color: string | null): void;
  /** Open the link editor (Mod-K, the Link button, Edit on a link). */
  editLink(): void;
  /** Set the link to `href`, or remove it when empty; back to the editor. */
  saveLink(href: string): void;
  removeLink(): void;
  /** Close the link editor or leave the bubble, returning focus to the editor. */
  cancel(): void;
  /** Ask the bubble to focus its first control (Alt+F10). */
  focusRequests: Ref<number>;
  requestFocus(): boolean;
}

export function useFormatBubble(editor: ShallowRef<Editor | undefined>): FormatBubble {
  const state = shallowRef<FormatState>();
  const anchor = ref({ left: 0, top: 0, bottom: 0 });
  const editorFocused = ref(false);
  const bubbleFocused = ref(false);
  const editing = ref(false);
  const picking = ref(false);
  const focusRequests = ref(0);

  function refresh() {
    const ed = editor.value;
    if (!ed || ed.isDestroyed) {
      state.value = undefined;
      return;
    }
    const next = formatState(ed);
    state.value = next;
    // A selection change elsewhere ends link editing.
    if (!next.canFormat && !next.link) editing.value = false;
    if (!next.canFormat) picking.value = false;
    const start = ed.view.coordsAtPos(next.from);
    const end = ed.view.coordsAtPos(next.to, -1);
    anchor.value = {
      left: Math.min(start.left, end.left),
      top: Math.min(start.top, end.top),
      bottom: Math.max(start.bottom, end.bottom),
    };
  }

  watch(
    editor,
    (ed, _old, onCleanup) => {
      state.value = undefined;
      editing.value = false;
      picking.value = false;
      if (!ed) return;
      editorFocused.value = ed.isFocused;
      const onFocus = () => {
        editorFocused.value = true;
        refresh();
      };
      const onBlur = () => {
        editorFocused.value = false;
      };
      ed.on("transaction", refresh);
      ed.on("focus", onFocus);
      ed.on("blur", onBlur);
      onCleanup(() => {
        ed.off("transaction", refresh);
        ed.off("focus", onFocus);
        ed.off("blur", onBlur);
      });
    },
    { immediate: true },
  );

  // On a touch screen the system's selection bar sits over the selection, so
  // the bubble doesn't show by itself: its marks, colour and link are in the
  // editor's menu (the block handle, Android's "Format…"), which opens the
  // colour list and the link editor here.
  const touchQuery = typeof matchMedia === "function" ? matchMedia("(pointer: coarse)") : undefined;
  const touch = ref(touchQuery?.matches ?? false);
  const onTouchChange = (event: MediaQueryListEvent) => (touch.value = event.matches);
  touchQuery?.addEventListener("change", onTouchChange);

  const mode = computed<BubbleMode | undefined>(() => {
    const s = state.value;
    if (!s || !(editorFocused.value || bubbleFocused.value)) return undefined;
    if (editing.value) return "edit";
    if (s.canFormat && picking.value) return "color";
    if (touch.value) return undefined;
    if (s.canFormat) return "format";
    if (s.link && s.empty) return "link";
    return undefined;
  });

  // The bubble is fixed; keep it next to the selection while panes scroll.
  function onScroll() {
    if (mode.value) refresh();
  }
  addEventListener("scroll", onScroll, { capture: true, passive: true });
  addEventListener("resize", onScroll, { passive: true });
  onBeforeUnmount(() => {
    touchQuery?.removeEventListener("change", onTouchChange);
    removeEventListener("scroll", onScroll, { capture: true });
    removeEventListener("resize", onScroll);
  });

  /** Back to the editor at once (Tiptap's `focus` command waits a frame, so keys typed right after would miss it). */
  function focusEditor() {
    const ed = editor.value;
    if (ed && !ed.isDestroyed) ed.view.focus();
  }

  function toggle(mark: FormatMark) {
    editor.value?.chain().focus().toggleMark(mark).run();
  }

  function pickColor() {
    if (state.value?.canFormat) picking.value = true;
  }

  function setColor(color: string | null) {
    picking.value = false;
    const chain = editor.value?.chain().focus();
    if (!chain) return;
    (color ? chain.setMark("color", { color }) : chain.unsetMark("color")).run();
  }

  function editLink() {
    if (!state.value?.canFormat && !state.value?.link) return;
    editing.value = true;
  }

  function saveLink(href: string) {
    editing.value = false;
    const ed = editor.value;
    if (ed) applyLink(ed, href);
    focusEditor();
  }

  function removeLink() {
    saveLink("");
  }

  function cancel() {
    editing.value = false;
    picking.value = false;
    focusEditor();
  }

  function requestFocus(): boolean {
    if (!mode.value) return false;
    focusRequests.value++;
    return true;
  }

  return {
    mode,
    state,
    anchor,
    setBubbleFocus: (inside) => {
      bubbleFocused.value = inside;
    },
    toggle,
    pickColor,
    setColor,
    editLink,
    saveLink,
    removeLink,
    cancel,
    focusRequests,
    requestFocus,
  };
}
