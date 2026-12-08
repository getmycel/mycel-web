<script setup lang="ts">
/**
 * Settings (Ctrl+, or ⌘,, the Mycel menu, the command palette). For now one
 * section, Appearance: the colour theme, or the system's light or dark
 * setting with a theme for each. Choices apply at once and are kept on this
 * device (`useTheme`).
 */
import { computed, useId, useTemplateRef } from "vue";
import { useTheme } from "../../../composables/useTheme";
import { MAX_PREVIEW_DIM } from "../../../theme-files";
import { THEMES, themeById, type Theme } from "../../../themes";
import ThemeSwatch from "./ThemeSwatch.vue";

const id = useId();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const { choice, set } = useTheme();

/** The themes grouped by family, in `THEMES` order. */
const families = computed(() => {
  const groups = new Map<string, Theme[]>();
  for (const theme of THEMES) groups.set(theme.family, [...(groups.get(theme.family) ?? []), theme]);
  return [...groups].map(([name, themes]) => ({ name, themes }));
});
const lightThemes = THEMES.filter((t) => t.scheme === "light");
const darkThemes = THEMES.filter((t) => t.scheme === "dark");
const systemPair = computed(() => [themeById(choice.value.light), themeById(choice.value.dark)].filter((t) => !!t));

const dimLabel = computed(() => (choice.value.previewDim ? `${choice.value.previewDim}%` : "Off"));

const optionName =(theme: Theme) => (theme.family === "Mycel" ? `Mycel ${theme.label}` : `${theme.family} ${theme.label}`);

function open() {
  dialog.value?.showModal();
}

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    class="settings-dialog m-auto max-h-[min(44rem,calc(100dvh-2rem))] w-[min(40rem,calc(100vw-2rem))] overflow-auto rounded-xl border border-line bg-surface p-5 text-ink [&:modal]:[overscroll-behavior:contain] [&::backdrop]:bg-black/40"
    :aria-labelledby="`${id}-title`"
    closedby="any"
  >
    <div class="mb-3 flex items-center justify-between gap-4">
      <h1 :id="`${id}-title`" class="m-0 text-[1.15rem]">Settings</h1>
      <form method="dialog">
        <button
          class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-3 py-1 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          autofocus
        >
          Close
        </button>
      </form>
    </div>

    <section :aria-labelledby="`${id}-appearance`">
      <h2 :id="`${id}-appearance`" class="m-0 mb-2 text-sm font-semibold text-muted">Appearance</h2>
      <fieldset class="m-0 border-0 p-0">
        <legend class="mb-2 p-0">Theme</legend>
        <div>
          <label
            class="flex w-[min(100%,20rem)] cursor-pointer flex-col gap-1.5 rounded-lg p-1.5 outline-offset-2 has-checked:outline-2 has-checked:outline-accent has-focus-visible:outline-2 has-focus-visible:outline-accent"
          >
            <div class="grid h-16 grid-cols-2 gap-1">
              <ThemeSwatch v-for="theme in systemPair" :key="theme.id" :theme="theme" />
            </div>
            <span class="flex items-center gap-1.5 text-sm">
              <input
                type="radio"
                :name="`${id}-theme`"
                value="system"
                class="m-0"
                :checked="choice.mode === 'system'"
                @change="set({ mode: 'system' })"
              />
              Match system
            </span>
          </label>
        </div>
        <template v-for="family in families" :key="family.name">
          <h3 class="m-0 mt-4 mb-2 text-xs font-semibold tracking-wide text-muted uppercase">{{ family.name }}</h3>
          <div class="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3">
            <label
              v-for="theme in family.themes"
              :key="theme.id"
              class="flex cursor-pointer flex-col gap-1.5 rounded-lg p-1.5 outline-offset-2 has-checked:outline-2 has-checked:outline-accent has-focus-visible:outline-2 has-focus-visible:outline-accent"
            >
              <ThemeSwatch :theme="theme" />
              <span class="flex items-center gap-1.5 text-sm">
                <input
                  type="radio"
                  :name="`${id}-theme`"
                  :value="theme.id"
                  class="m-0"
                  :aria-label="optionName(theme)"
                  :checked="choice.mode === theme.id"
                  @change="set({ mode: theme.id })"
                />
                {{ theme.label }}
              </span>
            </label>
          </div>
        </template>
      </fieldset>

      <div v-if="choice.mode === 'system'" class="mt-4 grid gap-3 sm:grid-cols-2">
        <label class="flex flex-col gap-1 text-sm">
          <span class="text-muted">When the system is light</span>
          <select
            class="min-h-target rounded-md border border-line bg-canvas px-2 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            :value="choice.light"
            @change="set({ light: ($event.target as HTMLSelectElement).value })"
          >
            <option v-for="theme in lightThemes" :key="theme.id" :value="theme.id">{{ optionName(theme) }}</option>
          </select>
        </label>
        <label class="flex flex-col gap-1 text-sm">
          <span class="text-muted">When the system is dark</span>
          <select
            class="min-h-target rounded-md border border-line bg-canvas px-2 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            :value="choice.dark"
            @change="set({ dark: ($event.target as HTMLSelectElement).value })"
          >
            <option v-for="theme in darkThemes" :key="theme.id" :value="theme.id">{{ optionName(theme) }}</option>
          </select>
        </label>
      </div>

      <div class="mt-4">
        <label :for="`${id}-dim`">Dim preview pages in dark themes</label>
        <div class="mt-1 flex max-w-sm items-center gap-3">
          <input
            :id="`${id}-dim`"
            type="range"
            min="0"
            :max="MAX_PREVIEW_DIM"
            step="5"
            class="m-0 min-w-0 flex-1"
            :value="choice.previewDim"
            :aria-valuetext="dimLabel"
            :aria-describedby="`${id}-dim-hint`"
            @input="set({ previewDim: Number(($event.target as HTMLInputElement).value) })"
          />
          <output :for="`${id}-dim`" class="w-10 text-end text-sm text-muted tabular-nums">{{ dimLabel }}</output>
        </div>
        <p :id="`${id}-dim-hint`" class="m-0 text-sm text-muted">
          Turns the white paper grey, easier on the eyes at night. Light themes and exports keep the real colours.
        </p>
      </div>
    </section>
  </dialog>
</template>
