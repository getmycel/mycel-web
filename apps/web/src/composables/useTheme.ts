/**
 * The colour theme: chosen in Settings, remembered per device in
 * `localStorage` (`mycel:theme`; without storage it follows the system with
 * Mycel's own themes), and applied as custom properties on `<html>` (see
 * `themes.ts`). One shared state for the whole app: `startTheme()` runs once
 * before the app mounts, and Settings changes it through `useTheme()`.
 */
import { computed, readonly, shallowRef, watchEffect } from "vue";
import { parseChoice } from "../theme-files";
import { DEFAULT_DARK, DEFAULT_LIGHT, THEMES, themeById, themeStyle, type Theme, type ThemeChoice } from "../themes";

const KEY = "mycel:theme";const DEFAULTS = { light: DEFAULT_LIGHT, dark: DEFAULT_DARK };

function load(): ThemeChoice {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {}
  return parseChoice(raw, THEMES, DEFAULTS);
}

const darkQuery = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : undefined;
const choice = shallowRef<ThemeChoice>(load());
const systemDark = shallowRef(darkQuery?.matches ?? false);
darkQuery?.addEventListener("change", (event) => (systemDark.value = event.matches));

/** The theme on screen now. */
const current = computed<Theme>(() => {
  const { mode, light, dark } = choice.value;
  const id = mode === "system" ? (systemDark.value ? dark : light) : mode;
  return themeById(id) ?? (themeById(systemDark.value ? DEFAULT_DARK : DEFAULT_LIGHT) as Theme);
});

let started = false;

/**
 * Apply the theme to `<html>` and keep it applied. Call once before the app
 * mounts. Not in `/embed`: the host's page decides its looks, and there it
 * keeps following the system.
 */
export function startTheme(root: HTMLElement = document.documentElement) {
  if (started) return;
  started = true;
  watchEffect(() => {
    const theme = current.value;
    for (const [name, value] of Object.entries(themeStyle(theme))) root.style.setProperty(name, value);
    root.dataset.theme = theme.id;
    // A black layer over each preview page (`PreviewPane.vue`): white paper
    // turns soft grey, and exports keep the real colours.
    root.style.setProperty("--preview-dim", theme.scheme === "dark" ? String(choice.value.previewDim / 100) : "0");
  });
}

export function useTheme() {
  function set(next: Partial<ThemeChoice>) {
    choice.value = { ...choice.value, ...next };
    try {
      localStorage.setItem(KEY, JSON.stringify(choice.value));
    } catch {}
  }
  return { choice: readonly(choice), current, set };
}
