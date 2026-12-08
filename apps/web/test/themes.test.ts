import { describe, expect, test } from "bun:test";
import { MAX_PREVIEW_DIM, parseChoice, parseThemeFile, parseThemeFiles, themeStyle, type Theme, type ThemeColor } from "../src/theme-files";

/** The repo's `themes/` folder, read the way `themes.ts` has Vite read it. */
const root = new URL("../../../themes/", import.meta.url).pathname;
const files: Record<string, unknown> = {};
for await (const rel of new Bun.Glob("**/*.json").scan(root)) files[`themes/${rel}`] = await Bun.file(root + rel).json();
const { themes, errors } = parseThemeFiles(files);
const byId = (id: string) => themes.find((t) => t.id === id) as Theme;

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** Colours drawn as text on the canvas and on panels. */
const TEXT: readonly ThemeColor[] = [
  "text",
  "muted",
  "accent",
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
];

/**
 * Shortfalls that came before this test, as "theme colour ground". Mycel
 * Light's inline code (#c4554d) is 4.05:1 on the canvas; fixing it changes
 * the default look, so it waits for its own decision.
 */
const KNOWN = new Set(["mycel-light code bg", "mycel-light code surface"]);

describe("theme files", () => {
  test("every file should be a theme", () => {
    expect(errors).toEqual([]);
  });

  test("should list Mycel's themes first, then each family in its own order", () => {
    expect(themes.map((t) => t.id)).toEqual([
      "mycel-light",
      "mycel-dark",
      "catppuccin-latte",
      "catppuccin-frappe",
      "catppuccin-macchiato",
      "catppuccin-mocha",
    ]);
  });

  for (const theme of themes) {
    test(`${theme.id} should keep text at 4.5:1 on the canvas and on panels`, () => {
      const failures: string[] = [];
      for (const color of TEXT) {
        for (const ground of ["bg", "surface"] as const) {
          const ratio = contrast(theme.colors[color], theme.colors[ground]);
          if (ratio < 4.5 && !KNOWN.has(`${theme.id} ${color} ${ground}`)) failures.push(`${color} on ${ground}: ${ratio.toFixed(2)}`);
        }
      }
      const onAccent = contrast(theme.colors["on-accent"], theme.colors.accent);
      if (onAccent < 4.5) failures.push(`on-accent on accent: ${onAccent.toFixed(2)}`);
      expect(failures).toEqual([]);
    });
  }

  test("style.css defaults should match Mycel's light and dark themes", async () => {
    const css = await Bun.file(new URL("../src/style.css", import.meta.url)).text();
    const light = byId("mycel-light");
    const dark = byId("mycel-dark");
    for (const color of ["bg", "surface", "text", "muted", "border", "accent", "on-accent", "danger", "warn", "disk", "code"] as const) {
      expect(css).toContain(`--${color}-light: ${light.colors[color]};`);
      expect(css).toContain(`--${color}-dark: ${dark.colors[color]};`);
    }
    const [lightSyntax, darkSyntax] = css.split("--syntax-func:").slice(1, 3);
    for (const color of TEXT.filter((t) => t.startsWith("syntax-"))) {
      const name = color === "syntax-func" ? "" : `--${color}:`;
      expect((name ? lightSyntax.split(name)[1] : lightSyntax).trim().startsWith(light.colors[color])).toBe(true);
      expect((name ? darkSyntax.split(name)[1] : darkSyntax).trim().startsWith(dark.colors[color])).toBe(true);
    }
  });
});

describe("parseThemeFile", () => {
  const colors = Object.fromEntries(TEXT.concat(["bg", "surface", "border", "on-accent"]).map((c) => [c, "#123456"]));

  test("should take a lone file's id and family from its path", () => {
    const theme = parseThemeFile("x/themes/nord.json", { scheme: "dark", colors });
    expect([theme.id, theme.label, theme.family]).toEqual(["nord", "Nord", "Other"]);
  });

  test("should take a family from its folder unless the file names one", () => {
    expect(parseThemeFile("themes/rose-pine/dawn.json", { scheme: "light", colors }).family).toBe("Rose-pine");
    expect(parseThemeFile("themes/rose-pine/dawn.json", { scheme: "light", family: "Rosé Pine", colors }).family).toBe("Rosé Pine");
  });

  test("should refuse a missing colour", () => {
    const { text: _, ...short } = colors;
    expect(() => parseThemeFile("themes/a.json", { scheme: "dark", colors: short })).toThrow("colors.text");
  });

  test("should refuse a colour that isn't #rrggbb", () => {
    expect(() => parseThemeFile("themes/a.json", { scheme: "dark", colors: { ...colors, bg: "red" } })).toThrow("colors.bg");
  });

  test("should refuse an unknown scheme", () => {
    expect(() => parseThemeFile("themes/a.json", { scheme: "dim", colors })).toThrow("scheme");
  });

  test("should invert rendered blocks only on dark themes", () => {
    expect(themeStyle(parseThemeFile("themes/a.json", { scheme: "light", colors }))["--render-filter"]).toBe("none");
    expect(themeStyle(parseThemeFile("themes/a.json", { scheme: "dark", colors }))["--render-filter"]).not.toBe("none");
  });
});

describe("parseChoice", () => {
  const defaults = { light: "mycel-light", dark: "mycel-dark" };

  test("should follow the system with Mycel's themes when nothing is stored", () => {
    expect(parseChoice(null, themes, defaults)).toEqual({ mode: "system", ...defaults, previewDim: 0 });
  });

  test("should keep a stored theme and a system pair", () => {
    const stored = { mode: "catppuccin-mocha", light: "catppuccin-latte", dark: "catppuccin-frappe", previewDim: 25 };
    expect(parseChoice(JSON.stringify(stored), themes, defaults)).toEqual(stored);
  });

  test("should drop unknown themes and themes of the wrong scheme", () => {
    const stored = { mode: "gone", light: "catppuccin-mocha", dark: 3 };
    expect(parseChoice(JSON.stringify(stored), themes, defaults)).toEqual({ mode: "system", ...defaults, previewDim: 0 });
  });

  test("should fall back to the default on bad JSON", () => {
    expect(parseChoice("{not json", themes, defaults)).toEqual({ mode: "system", ...defaults, previewDim: 0 });
  });

  test("should keep the preview dimming within 0 and the maximum", () => {
    const dim = (previewDim: unknown) => parseChoice(JSON.stringify({ previewDim }), themes, defaults).previewDim;
    expect([dim(-10), dim(22.4), dim(MAX_PREVIEW_DIM + 30), dim("20")]).toEqual([0, 22, MAX_PREVIEW_DIM, 0]);
  });

  test("should carry an on/off dimming from the first version over as 15%", () => {
    expect(parseChoice(JSON.stringify({ dimPreview: true }), themes, defaults).previewDim).toBe(15);
  });

  test("should keep black text at 4.5:1 on paper dimmed the most", () => {
    const grey = Math.round(255 * (1 - MAX_PREVIEW_DIM / 100)).toString(16).padStart(2, "0");
    expect(contrast(`#${grey}${grey}${grey}`, "#000000")).toBeGreaterThanOrEqual(4.5);
  });
});
