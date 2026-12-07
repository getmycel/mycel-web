<script setup lang="ts">
/**
 * A popup menu of commands behind a "⋯" (or labelled) trigger, following
 * the menu pattern: the trigger toggles a `popover="auto"` (invoker
 * commands, or `popovertarget` where unsupported), items sit in a
 * `focusgroup="menu"` (with a script fallback), keyboard opens enter the
 * menu, pointer opens leave focus on the trigger, and the menu is anchored
 * to its trigger with CSS anchor positioning (script fallback).
 *
 * `openAt` opens it at a point instead, as a context menu (right-click,
 * Shift+F10, the Menu key or a long press): placed by script at the point,
 * kept inside the window, with focus on the first item. Without a trigger
 * (`noTrigger`) that is the only way to open it.
 *
 * No fade on open: in WebKitGTK 2.50 (the Linux AppImage's WebKit) any
 * transition on a popover with `position-try-fallbacks` makes the web process
 * spin at 100% CPU and stop responding.
 */
import { onMounted, ref, useId } from "vue";
import Icon, { type IconName } from "./Icon.vue";

export interface MenuItem {
  id: string;
  label: string;
  /** Destructive commands are styled as such. */
  danger?: boolean;
  /** A shortcut hint shown after the label, e.g. `Ctrl+/`. */
  keys?: string;
  /** Starts a new group: a separator line above it. */
  separatorBefore?: boolean;
  /** The item is the current one of a set (the workspace shown): marked with a check. */
  current?: boolean;
  /** An icon before the label. */
  icon?: IconName;
  /** A second, quieter line under the label, e.g. a folder's path. */
  detail?: string;
  /** Starts a named group: a heading (and an optional hint line) above the item. */
  group?: { heading: string; hint?: string };
  /** Tints the icon and the check: `disk` for files and folders on disk. */
  tone?: "disk";
}

const props = defineProps<{
  /** The trigger's accessible name, e.g. "Page actions". */
  label: string;
  items: readonly MenuItem[];
  /** Visible trigger text; without it the trigger shows "⋯". */
  text?: string;
  /** Classes for a labelled trigger that should look like its neighbours (with `text` or the `trigger` slot). */
  triggerClass?: string;
  /** No trigger button: the menu opens only through `openAt` (the editor's context menu). */
  noTrigger?: boolean;
  /** Compact rows, like the editor's block menu (the editor's context menu). */
  dense?: boolean;
}>();
defineSlots<{ trigger?(): unknown }>();
const emit = defineEmits<{ select: [id: string] }>();

const id = useId();
const trigger = ref<HTMLButtonElement>();
const menu = ref<HTMLElement>();
const group = ref<HTMLElement>();
const expanded = ref(false);
/** Set by keyboard opens, so the `toggle` handler moves focus into the menu. */
let enterOnOpen = false;

const invokers = typeof HTMLButtonElement !== "undefined" && "commandForElement" in HTMLButtonElement.prototype;
const nativeFocusgroup = typeof HTMLElement !== "undefined" && "focusGroup" in HTMLElement.prototype;
const anchored = typeof CSS !== "undefined" && CSS.supports("position-area", "block-end");

const items = () => [...(group.value?.querySelectorAll<HTMLButtonElement>("button") ?? [])];

function onTriggerKeydown(event: KeyboardEvent) {
  if (event.key === "Enter" || event.key === " ") enterOnOpen = true;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    enterOnOpen = true;
    if (menu.value?.matches(":popover-open")) items()[0]?.focus();
    else trigger.value?.click();
  }
}

/** Without anchor positioning: below the trigger, flipped and clamped to the viewport. */
function placeByScript() {
  const t = trigger.value?.getBoundingClientRect();
  const m = menu.value;
  if (!t || !m) return;
  const { width, height } = m.getBoundingClientRect();
  const left = Math.min(Math.max(8, t.left), innerWidth - width - 8);
  const below = t.bottom + 4;
  const top = below + height > innerHeight - 8 ? Math.max(8, t.top - height - 4) : below;
  Object.assign(m.style, { left: `${left}px`, top: `${top}px` });
}

/** The point the menu was opened at by `openAt`, while it is open. */
let at: { x: number; y: number } | undefined;
const AT_PROPERTIES = ["position-area", "position-try-fallbacks", "position", "margin", "left", "top"];

/** At the point, below and after it, flipped where the window ends. */
function placeAt(point: { x: number; y: number }) {
  const m = menu.value;
  if (!m) return;
  m.style.setProperty("position-area", "none");
  m.style.setProperty("position-try-fallbacks", "none");
  Object.assign(m.style, { position: "fixed", margin: "0" });
  const { width, height } = m.getBoundingClientRect();
  const left = point.x + width > innerWidth - 8 ? Math.max(8, point.x - width) : point.x;
  const top = point.y + height > innerHeight - 8 ? Math.max(8, point.y - height) : point.y;
  Object.assign(m.style, { left: `${left}px`, top: `${top}px` });
}

/** Opens the menu at a point (viewport coordinates), focus on its first item. */
function openAt(point: { x: number; y: number }) {
  const m = menu.value;
  if (!m) return;
  at = point;
  enterOnOpen = true;
  if (m.matches(":popover-open")) {
    placeAt(point);
    items()[0]?.focus();
    enterOnOpen = false;
  } else m.showPopover();
}
defineExpose({ openAt });

function onToggle(event: ToggleEvent) {
  expanded.value = event.newState === "open" && !at;
  if (event.newState !== "open") {
    enterOnOpen = false;
    if (at) for (const property of AT_PROPERTIES) menu.value?.style.removeProperty(property);
    at = undefined;
    return;
  }
  if (at) placeAt(at);
  else if (!anchored) placeByScript();
  if (enterOnOpen) items()[0]?.focus();
  enterOnOpen = false;
}

function onMenuKeydown(event: KeyboardEvent) {
  const list = items();
  const index = list.indexOf(document.activeElement as HTMLButtonElement);
  if (index < 0) return;
  let next: number | undefined;
  if (event.key === "Home") next = 0;
  else if (event.key === "End") next = list.length - 1;
  else if (!nativeFocusgroup && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
    next = (index + (event.key === "ArrowUp" ? -1 : 1) + list.length) % list.length;
  }
  if (next === undefined) return;
  event.preventDefault();
  list[next].focus({ preventScroll: true });
}

function choose(item: MenuItem) {
  menu.value?.hidePopover();
  emit("select", item.id);
}

onMounted(() => {
  // Roles only where focusgroup can't infer them.
  if (nativeFocusgroup || !group.value) return;
  group.value.setAttribute("role", "menu");
  for (const item of items()) item.setAttribute("role", "menuitem");
});
</script>

<template>
  <button
    v-if="!props.noTrigger"
    :id="`${id}-trigger`"
    ref="trigger"
    type="button"
    class="menu-trigger inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-expanded:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] aria-expanded:text-ink"
    :class="
      props.triggerClass
        ? props.triggerClass
        : props.text
        ? 'min-h-target px-3 py-1'
        : 'icon-button p-0 text-muted hover:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:text-ink focus-visible:-outline-offset-2'
    "
    aria-haspopup="menu"
    :aria-expanded="expanded"
    :aria-label="props.text || $slots.trigger ? undefined : props.label"
    v-bind="invokers ? { commandfor: `${id}-menu`, command: 'toggle-popover' } : { popovertarget: `${id}-menu` }"
    @keydown="onTriggerKeydown"
  >
    <slot name="trigger">
      <template v-if="props.text">{{ props.text }}</template>
      <Icon v-else name="more" />
    </slot>
  </button>
  <div
    :id="`${id}-menu`"
    ref="menu"
    class="action-menu inset-auto m-0 min-w-48 rounded-lg border border-line bg-surface p-1 text-ink shadow-[0_6px_24px_rgb(0_0_0_/_0.18)] [@supports(position-area:block-end)]:mt-1 [@supports(position-area:block-end)]:[position-area:block-end_span-inline-start] [@supports(position-area:block-end)]:[position-try-fallbacks:flip-block,flip-inline,flip-block_flip-inline] [@supports_not_(position-area:block-end)]:fixed"
    popover="auto"
    @toggle="onToggle"
  >
    <div
      ref="group"
      v-bind="{ focusgroup: 'menu nomemory' }"
      class="flex flex-col"
      :aria-labelledby="props.noTrigger ? undefined : `${id}-trigger`"
      :aria-label="props.noTrigger ? props.label : undefined"
      @keydown="onMenuKeydown"
    >
      <template v-for="item in props.items" :key="item.id">
        <div v-if="item.separatorBefore" role="separator" class="mx-1 my-1 border-t border-line" />
        <div v-if="item.group" role="none" class="px-2.5 pb-1 pt-1.5">
          <div class="text-xs font-semibold uppercase tracking-wide text-muted">{{ item.group.heading }}</div>
          <div v-if="item.group.hint" class="text-xs text-muted">{{ item.group.hint }}</div>
        </div>
        <button
          type="button"
          :data-action="item.id"
          :aria-keyshortcuts="item.keys"
          :aria-current="item.current || undefined"
          class="flex cursor-pointer items-center justify-between gap-6 border-0 bg-transparent text-start text-ink [font:inherit] hover:bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] focus-visible:outline-none"
          :class="[props.dense ? 'rounded px-2 py-1' : 'min-h-target rounded-[5px] px-2.5 py-1.5', { 'text-danger': item.danger }]"
          @click="choose(item)"
          @pointermove="($event.currentTarget as HTMLButtonElement).focus({ preventScroll: true })"
        >
          <span v-if="item.icon || item.detail" class="flex min-w-0 items-center gap-2">
            <Icon v-if="item.icon" :name="item.icon" :class="item.tone === 'disk' ? 'text-disk' : 'text-muted'" />
            <span class="flex min-w-0 flex-col">
              <span>{{ item.label }}</span>
              <span v-if="item.detail" class="max-w-64 truncate text-xs text-muted" :title="item.detail">{{ item.detail }}</span>
            </span>
          </span>
          <span v-else>{{ item.label }}</span>
          <span v-if="item.current" :class="item.tone === 'disk' ? 'text-disk' : 'text-accent'" aria-hidden="true">✓</span>
          <span v-if="item.keys" class="text-sm text-muted" aria-hidden="true">{{ item.keys }}</span>
        </button>
      </template>
    </div>
  </div>
</template>
