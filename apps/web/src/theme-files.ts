/**
 * Colour themes as files: what a theme is, how a theme file is read, and how
 * a stored choice is read. No Vite here, so the tests can load the files
 * themselves (`themes.ts` does it for the app with `import.meta.glob`).
 *
 * A theme file is `themes/<name>.json`, or `themes/<family>/<name>.json` for
 * a family of themes (Catppuccin's flavours). Its id is its path
 * (`catppuccin-latte`); the format is in `themes/theme.schema.json`.
 */

/** Every colour a theme file sets, without the leading `--`. */
export const THEME_COLORS = [
  "bg",
  "surface",
  "text",
  "muted",
  "border",
  "accent",
  "on-accent",
  "danger",
  "warn",
  "disk",
  "code",
  "syntax-func",
  "syntax-key",
  "syntax-str",
  "syntax-num",
  "syntax-comment",
  "syntax-punct",
  "syntax-op",
  "syntax-ref",
  "syntax-var",
] as const;

export type ThemeColor = (typeof THEME_COLORS)[number];

export interface Theme {
  /** From the file's path: `catppuccin-latte`, `mycel-light`. */
  id: string;
  label: string;
  /** The group it is listed under in Settings: the folder's name, or the file's `family`. */
  family: string;
  scheme: "light" | "dark";
  /** Its place in the family (lower first); then by label. */
  order: number;
  colors: Record<ThemeColor, string>;
}

const HEX = /^#[0-9a-f]{6}$/i;
/** Rendered blocks are ink on transparent: inverted on a dark canvas. */
const INVERT = "invert(1) hue-rotate(180deg)";

const titleCase = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/**
 * Read one theme file. `path` ends in `themes/<name>.json` or
 * `themes/<family>/<name>.json`.
 *
 * # Errors
 * Throws when the path or content doesn't make a theme: a missing colour, a
 * colour that isn't `#rrggbb`, a scheme other than `light` or `dark`.
 */
export function parseThemeFile(path: string, data: unknown): Theme {
  const match = /themes\/(?:([a-z0-9-]+)\/)?([a-z0-9-]+)\.json$/.exec(path);
  if (!match) throw new Error(`${path}: not themes/<name>.json or themes/<family>/<name>.json`);
  const [, folder, name] = match;
  if (!data || typeof data !== "object") throw new Error(`${path}: not a JSON object`);
  const file = data as Record<string, unknown>;
  if (file.scheme !== "light" && file.scheme !== "dark") throw new Error(`${path}: scheme must be "light" or "dark"`);
  const given = (file.colors ?? {}) as Record<string, unknown>;
  const colors = {} as Record<ThemeColor, string>;
  for (const color of THEME_COLORS) {
    const value = given[color];
    if (typeof value !== "string" || !HEX.test(value)) throw new Error(`${path}: colors.${color} must be "#rrggbb"`);
    colors[color] = value.toLowerCase();
  }
  return {
    id: folder ? `${folder}-${name}` : name,
    label: typeof file.name === "string" ? file.name : titleCase(name),
    family: typeof file.family === "string" ? file.family : folder ? titleCase(folder) : "Other",
    scheme: file.scheme,
    order: typeof file.order === "number" ? file.order : 0,
    colors,
  };
}

/**
 * Every theme in `files` (path → parsed JSON), in Settings order: the
 * `first` family, then the others by name, each by `order` then label. A
 * file that isn't a theme is left out and its problem returned in `errors`.
 */
export function parseThemeFiles(files: Record<string, unknown>, first = "Mycel"): { themes: Theme[]; errors: string[] } {
  const themes: Theme[] = [];
  const errors: string[] = [];
  for (const [path, data] of Object.entries(files)) {
    if (path.endsWith(".schema.json")) continue;
    try {
      const theme = parseThemeFile(path, data);
      if (themes.some((t) => t.id === theme.id)) errors.push(`${path}: a second theme "${theme.id}"`);
      else themes.push(theme);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  const rank = (t: Theme) => (t.family === first ? "" : t.family);
  themes.sort((a, b) => rank(a).localeCompare(rank(b)) || a.order - b.order || a.label.localeCompare(b.label));
  return { themes, errors };
}

/** A theme as CSS custom properties (`{"--bg": "#…"}`), for `<html>` or a preview swatch. */
export function themeStyle(theme: Theme): Record<string, string> {
  const style: Record<string, string> = {
    "color-scheme": theme.scheme,
    "--render-filter": theme.scheme === "dark" ? INVERT : "none",
  };
  for (const color of THEME_COLORS) style[`--${color}`] = theme.colors[color];
  return style;
}

export interface ThemeChoice {
  /** `system`: the light or dark theme by the system's setting; otherwise one theme's id. */
  mode: string;
  /** Used while `mode` is `system`. */
  light: string;
  dark: string;
  /** How much to dim the preview's white pages while a dark theme is on, in percent (0 is off). */
  previewDim: number;
}

/** The most a preview page can be dimmed, in percent: past this, black text loses too much contrast. */
export const MAX_PREVIEW_DIM = 50;

/**
 * A stored choice, with anything unknown (a removed theme, one of the wrong
 * scheme, bad JSON) put back to the defaults.
 */
export function parseChoice(raw: string | null, themes: readonly Theme[], defaults: { light: string; dark: string }): ThemeChoice {
  let value: Partial<ThemeChoice> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === "object") value = parsed;
  } catch {}
  const find = (id: unknown) => (typeof id === "string" ? themes.find((t) => t.id === id) : undefined);
  return {
    mode: value.mode === "system" || find(value.mode) ? (value.mode as string) : "system",
    light: find(value.light)?.scheme === "light" ? (value.light as string) : defaults.light,
    dark: find(value.dark)?.scheme === "dark" ? (value.dark as string) : defaults.dark,
    previewDim: readDim(value),
  };
}

function readDim(value: Partial<ThemeChoice> & { dimPreview?: unknown }): number {
  if (typeof value.previewDim === "number" && Number.isFinite(value.previewDim)) {
    return Math.round(Math.min(MAX_PREVIEW_DIM, Math.max(0, value.previewDim)));
  }
  // The first version stored an on/off `dimPreview`, which dimmed by 15%.
  return value.dimPreview === true ? 15 : 0;
}
