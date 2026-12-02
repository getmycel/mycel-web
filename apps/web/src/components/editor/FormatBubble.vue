<script setup lang="ts">
/**
 * Floating toolbar over selected text (marks and link), the link at the
 * caret (open, edit, remove) and the link editor. Alt+F10 in the editor
 * moves focus here; Escape goes back.
 */
import { FORMAT_MARKS, type FormatMark, TYPST_COLORS, pageLinkId, typstColorCss } from "@mycel/editor";
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";
import type { FormatBubble } from "../../composables/useFormatBubble";
import { useRovingToolbar } from "../../composables/useRovingToolbar";

const props = defineProps<{
  bubble: FormatBubble;
  /** The title of a page a `mycel://page/<id>` link points at; `undefined` if it's gone. */
  pageTitle?: (id: string) => string | undefined;
}>();
const emit = defineEmits<{ openPage: [id: string] }>();

const root = useTemplateRef<HTMLElement>("root");
const bar = useTemplateRef<HTMLElement>("bar");
const input = useTemplateRef<HTMLInputElement>("input");
const draft = ref("");

const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
const markButtons: Record<FormatMark, { label: string; glyph: string; keys: string; class: string }> = {
  bold: { label: "Bold", glyph: "B", keys: `${mod}B`, class: "font-bold" },
  italic: { label: "Italic", glyph: "I", keys: `${mod}I`, class: "italic font-serif" },
  underline: { label: "Underline", glyph: "U", keys: `${mod}U`, class: "underline" },
  strike: { label: "Strikethrough", glyph: "S", keys: `${mod}Shift+X`, class: "line-through" },
  highlight: { label: "Highlight", glyph: "H", keys: "", class: "bg-[rgba(255,253,17,0.63)] text-black rounded-sm" },
  code: { label: "Code", glyph: "</>", keys: `${mod}E`, class: "font-mono text-xs" },
};

const mode = computed(() => props.bubble.mode.value);
const state = computed(() => props.bubble.state.value);

/** Above the selection, or below it near the top of the window. */
const position = computed(() => {
  const { left, top, bottom } = props.bubble.anchor.value;
  const below = top < 56;
  return {
    left: `${Math.max(8, Math.min(left, innerWidth - 320))}px`,
    top: `${below ? bottom + 6 : top - 6}px`,
    transform: below ? "none" : "translateY(-100%)",
  };
});

useRovingToolbar(bar);

// The editor opened the link editor: start from the current link.
watch(mode, async (now, before) => {
  if (now !== "edit" || before === "edit") return;
  draft.value = state.value?.link ?? "";
  await nextTick();
  input.value?.focus();
  input.value?.select();
});

watch(props.bubble.focusRequests, async () => {
  await nextTick();
  root.value?.querySelector<HTMLElement>("button, input")?.focus();
});

function onFocusOut(event: FocusEvent) {
  const next = event.relatedTarget as Node | null;
  if (!next || !root.value?.contains(next)) props.bubble.setBubbleFocus(false);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape") return;
  event.preventDefault();
  props.bubble.cancel();
}

function save() {
  props.bubble.saveLink(draft.value);
}

/** A link to another page reads as that page's title. */
const linkText = computed(() => {
  const href = state.value?.link;
  const page = pageLinkId(href);
  if (!page) return href;
  const title = props.pageTitle?.(page);
  return title === undefined ? "Deleted page" : `Page: ${title || "Untitled"}`;
});

function openLink() {
  const href = state.value?.link;
  const page = pageLinkId(href);
  if (page) emit("openPage", page);
  else if (href) window.open(href, "_blank", "noopener");
}
</script>

<template>
  <div
    v-if="mode && state"
    ref="root"
    class="format-bubble fixed z-10 rounded-lg border border-line bg-surface p-1 text-ink shadow-lg"
    :style="position"
    @focusin="props.bubble.setBubbleFocus(true)"
    @focusout="onFocusOut"
    @keydown="onKeydown"
  >
    <div
      v-if="mode === 'format'"
      ref="bar"
      class="flex gap-0.5"
      role="toolbar"
      aria-label="Format text"
      v-bind="{ focusgroup: 'toolbar' }"
    >
      <button
        v-for="mark in FORMAT_MARKS"
        :key="mark"
        type="button"
        class="format-button"
        :class="markButtons[mark].class"
        :aria-label="markButtons[mark].label"
        :aria-keyshortcuts="markButtons[mark].keys.replace('⌘', 'Meta+') || undefined"
        :aria-pressed="state.active[mark]"
        @mousedown.prevent
        @click="props.bubble.toggle(mark)"
      >
        {{ markButtons[mark].glyph }}
      </button>
      <button
        type="button"
        class="format-button"
        aria-label="Text colour"
        :aria-pressed="Boolean(state.color)"
        :style="state.color ? { color: typstColorCss(state.color) } : undefined"
        @mousedown.prevent
        @click="props.bubble.pickColor()"
      >
        <span class="font-bold underline decoration-2 underline-offset-2">A</span>
      </button>
      <button
        type="button"
        class="format-button px-2"
        :aria-keyshortcuts="`${mod.replace('⌘', 'Meta+')}K`"
        :aria-pressed="Boolean(state.link)"
        @mousedown.prevent
        @click="props.bubble.editLink()"
      >
        Link
      </button>
    </div>

    <div
      v-else-if="mode === 'color'"
      ref="bar"
      class="flex max-w-80 flex-wrap items-center gap-0.5"
      role="toolbar"
      aria-label="Text colour"
      v-bind="{ focusgroup: 'toolbar wrap' }"
    >
      <button
        v-for="color in TYPST_COLORS"
        :key="color"
        type="button"
        class="format-button"
        :aria-label="color"
        :title="`#text(${color})`"
        :aria-pressed="state.color === color"
        @mousedown.prevent
        @click="props.bubble.setColor(color)"
      >
        <span class="block size-4 rounded-full border border-line" :style="{ background: typstColorCss(color) }" />
      </button>
      <button type="button" class="format-button px-2" @mousedown.prevent @click="props.bubble.setColor(null)">None</button>
    </div>

    <div v-else-if="mode === 'link'" ref="bar" class="flex items-center gap-1" role="toolbar" aria-label="Link">
      <a
        class="max-w-64 truncate px-2 text-sm text-accent underline"
        :href="state.link ?? undefined"
        target="_blank"
        rel="noopener"
        @mousedown.prevent
        @click.prevent="openLink"
      >{{ linkText }}</a>
      <button type="button" class="format-button px-2" @mousedown.prevent @click="props.bubble.editLink()">Edit</button>
      <button type="button" class="format-button px-2" @mousedown.prevent @click="props.bubble.removeLink()">Remove</button>
    </div>

    <form v-else class="flex items-center gap-1" @submit.prevent="save">
      <label class="sr-only" for="link-href">Link address</label>
      <input
        id="link-href"
        ref="input"
        v-model="draft"
        class="w-64 rounded border border-line bg-canvas px-2 py-1 text-sm"
        type="text"
        inputmode="url"
        enterkeyhint="done"
        placeholder="https://… (empty removes the link)"
        autocomplete="off"
        spellcheck="false"
      >
      <button type="submit" class="format-button px-2">Save</button>
      <button type="button" class="format-button px-2" @click="props.bubble.cancel()">Cancel</button>
    </form>
  </div>
</template>
