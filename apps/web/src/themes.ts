/**
 * The app's colour themes: every JSON file under the repo's `themes/`
 * folder, bundled at build time (`theme-files.ts` reads them). Adding a
 * theme is adding a file there; `test/themes.test.ts` checks each one.
 *
 * `useTheme` applies the chosen one as properties on `<html>`. `style.css`
 * keeps Mycel's own light and dark values as its defaults, so the app looks
 * right before any script runs (the test checks they match the files).
 *
 * The preview's pages stay white paper in every theme: they show the
 * document as it prints.
 */
import { parseThemeFiles, type Theme } from "./theme-files";

export { THEME_COLORS, themeStyle, type Theme, type ThemeChoice, type ThemeColor } from "./theme-files";

const files = import.meta.glob<unknown>("../../../themes/**/*.json", { eager: true, import: "default" });
const parsed = parseThemeFiles(files);
for (const error of parsed.errors) console.warn(`theme left out: ${error}`);

export const THEMES: readonly Theme[] = parsed.themes;

export const DEFAULT_LIGHT = "mycel-light";
export const DEFAULT_DARK = "mycel-dark";

export function themeById(id: string): Theme | undefined {
  return THEMES.find((theme) => theme.id === id);
}
