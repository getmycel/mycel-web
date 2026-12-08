<script setup lang="ts">
/**
 * A small picture of the app in a theme: a sidebar, a heading, text, a line
 * of Typst and the accent. The theme's tokens are set on the swatch itself,
 * so it shows that theme whatever theme the app is in.
 */
import { computed } from "vue";
import { themeStyle, type Theme } from "../../../themes";

const props = defineProps<{ theme: Theme }>();
const style = computed(() => themeStyle(props.theme));
</script>

<template>
  <div class="flex h-16 overflow-hidden rounded-md border border-line bg-canvas" :style="style" aria-hidden="true">
    <div class="flex w-1/4 flex-col gap-1 border-e border-line bg-surface p-1.5">
      <span class="h-1 w-full rounded-full bg-accent" />
      <span class="h-1 w-3/4 rounded-full bg-muted/60" />
      <span class="h-1 w-2/3 rounded-full bg-muted/60" />
    </div>
    <div class="flex flex-1 flex-col gap-1 p-1.5 font-mono text-[0.55rem] leading-none">
      <span class="h-1.5 w-1/2 rounded-full bg-ink" />
      <span class="h-1 w-5/6 rounded-full bg-muted" />
      <span class="whitespace-nowrap">
        <span class="text-[var(--syntax-key)]">#let</span>
        <span class="text-[var(--syntax-func)]"> f</span><span class="text-[var(--syntax-punct)]">(</span><span class="text-[var(--syntax-str)]">"a"</span><span class="text-[var(--syntax-punct)]">,</span>
        <span class="text-[var(--syntax-num)]">2</span><span class="text-[var(--syntax-punct)]">)</span>
      </span>
    </div>
  </div>
</template>
