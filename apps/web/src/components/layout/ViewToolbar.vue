<script setup lang="ts">
/** View-mode toolbar with a roving tabindex where native focusgroup is absent. */
import { onMounted, useTemplateRef } from "vue";
import type { ViewMode } from "../../types";

const mode = defineModel<ViewMode>({ required: true });
const bar = useTemplateRef<HTMLElement>("bar");

const modes = [
  { value: "edit", label: "Edit" },
  { value: "split", label: "Split" },
  { value: "preview", label: "Preview" },
] as const satisfies readonly { value: ViewMode; label: string }[];

onMounted(() => {
  const el = bar.value;
  if (!el || "focusGroup" in HTMLElement.prototype) return;
  const items = () => [...el.querySelectorAll<HTMLButtonElement>("button")];
  items().forEach((b, i) => (b.tabIndex = i ? -1 : 0));
  el.addEventListener("focusin", ({ target }) => {
    for (const b of items()) b.tabIndex = b === target ? 0 : -1;
  });
  el.addEventListener("keydown", (event) => {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    const rtl = getComputedStyle(el).direction === "rtl";
    const steps: Record<string, number> = {
      ArrowRight: rtl ? -1 : 1,
      ArrowLeft: rtl ? 1 : -1,
    };
    let next: number | undefined;
    if (event.key in steps)
      next = (index + steps[event.key] + list.length) % list.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = list.length - 1;
    if (next === undefined) return;
    event.preventDefault();
    list[next].focus();
  });
});
</script>

<template>
  <div
    ref="bar"
    class="modes flex gap-0.5 rounded-lg border border-line p-0.5"
    role="toolbar"
    aria-label="View mode"
    aria-controls="workspace"
    v-bind="{ focusgroup: 'toolbar wrap' }"
  >
    <button
      v-for="m in modes"
      :key="m.value"
      type="button"
      class="min-h-target min-w-target rounded-md border border-transparent px-3 py-1 text-inherit hover:border-line aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-on-accent focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
      :aria-pressed="mode === m.value"
      @click="mode = m.value"
    >
      {{ m.label }}
    </button>
  </div>
</template>
