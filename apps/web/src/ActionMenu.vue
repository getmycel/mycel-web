<script setup lang="ts">
/**
 * A popup menu of commands behind a "⋯" (or labelled) trigger, following
 * the menu pattern: the trigger toggles a `popover="auto"` (invoker
 * commands, or `popovertarget` where unsupported), items sit in a
 * `focusgroup="menu"` (with a script fallback), keyboard opens enter the
 * menu, pointer opens leave focus on the trigger, and the menu is anchored
 * to its trigger with CSS anchor positioning (script fallback).
 */
import { onMounted, ref, useId } from "vue";
import Icon from "./Icon.vue";

export interface MenuItem {
  id: string;
  label: string;
  /** Destructive commands are styled as such. */
  danger?: boolean;
}

const props = defineProps<{
  /** The trigger's accessible name, e.g. "Page actions". */
  label: string;
  items: readonly MenuItem[];
  /** Visible trigger text; without it the trigger shows "⋯". */
  text?: string;
}>();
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

function onToggle(event: ToggleEvent) {
  expanded.value = event.newState === "open";
  if (event.newState !== "open") {
    enterOnOpen = false;
    return;
  }
  if (!anchored) placeByScript();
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
    :id="`${id}-trigger`"
    ref="trigger"
    type="button"
    class="menu-trigger"
    :class="{ 'icon-button': !props.text }"
    aria-haspopup="menu"
    :aria-expanded="expanded"
    :aria-label="props.text ? undefined : props.label"
    v-bind="invokers ? { commandfor: `${id}-menu`, command: 'toggle-popover' } : { popovertarget: `${id}-menu` }"
    @keydown="onTriggerKeydown"
  >
    <template v-if="props.text">{{ props.text }}</template>
    <Icon v-else name="more" />
  </button>
  <div :id="`${id}-menu`" ref="menu" class="action-menu" popover="auto" @toggle="onToggle">
    <div ref="group" v-bind="{ focusgroup: 'menu nomemory' }" :aria-labelledby="`${id}-trigger`" @keydown="onMenuKeydown">
      <button
        v-for="item in props.items"
        :key="item.id"
        type="button"
        :data-action="item.id"
        :class="{ danger: item.danger }"
        @click="choose(item)"
        @pointermove="($event.currentTarget as HTMLButtonElement).focus({ preventScroll: true })"
      >
        {{ item.label }}
      </button>
    </div>
  </div>
</template>
