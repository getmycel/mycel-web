/**
 * Mycel's default template (`default-template.typ`), used by documents
 * without a template. Its options live in the `defaultTemplateArgs` document
 * attribute and are edited with the same form as a template's; the editor
 * follows the ones that change how text looks (fonts, line height, justify).
 */
import type { TemplateAttr } from "@mycel/editor";
import type { FunctionInfo, ParamDoc } from "@mycel/engine";
import source from "./default-template.typ?raw";

export { source as defaultTemplateSource };

/** The document attribute holding the default template's arguments. */
export const DEFAULT_ARGS_ATTR = "defaultTemplateArgs";

/** The template function's name in `default-template.typ`. */
const NAME = "mycel-default";

/** A parameter with what the options form can say about it beyond its default. */
export interface OptionParam extends ParamDoc {
  /** One line on what it does. */
  docs?: string;
  /** Typical values (Typst code), offered while typing. */
  suggestions?: readonly string[];
}

const quoted = (names: string[]) => names.map((name) => JSON.stringify(name));
/** Text fonts Mycel can serve: the default fonts and the font store's. */
const TEXT_FONTS = quoted([
  "Inter",
  "Libertinus Serif",
  "New Computer Modern",
  "TeX Gyre Heros",
  "TeX Gyre Adventor",
  "TeX Gyre Termes",
  "TeX Gyre Pagella",
  "TeX Gyre Schola",
  "TeX Gyre Bonum",
]);
const CODE_FONTS = quoted(["DejaVu Sans Mono", "TeX Gyre Cursor"]);
const BOOLEAN = ["true", "false"];

/**
 * Its signature, for the options form. Written by hand because the template
 * isn't a package the engine can inspect: keep it in sync with the `.typ`.
 */
export const defaultTemplateSignature: FunctionInfo & { params: OptionParam[] } = {
  name: NAME,
  docs: "Mycel's default page: looks like the editor.",
  params: [
    {
      name: "paper",
      kind: "named",
      default: '"a4"',
      docs: "Paper size.",
      suggestions: quoted(["a4", "a5", "us-letter", "us-legal"]),
    },
    { name: "text-size", kind: "named", default: "11pt", docs: "Body text size; the rest scales with it.", suggestions: ["10pt", "11pt", "12pt"] },
    { name: "font", kind: "named", default: '"Inter"', docs: "Body font.", suggestions: TEXT_FONTS },
    { name: "heading-font", kind: "named", default: "auto", docs: "Heading font; auto uses the body font.", suggestions: ["auto", ...TEXT_FONTS] },
    { name: "code-font", kind: "named", default: '"DejaVu Sans Mono"', docs: "Code font.", suggestions: CODE_FONTS },
    { name: "line-height", kind: "named", default: "1.55", docs: "Line height, in text sizes.", suggestions: ["1.3", "1.45", "1.55", "1.7"] },
    { name: "justify", kind: "named", default: "false", docs: "Justify paragraphs.", suggestions: BOOLEAN },
    { name: "page-numbers", kind: "named", default: "false", docs: "Number pages (PDF only).", suggestions: BOOLEAN },
    {
      name: "heading-numbering",
      kind: "named",
      default: "none",
      docs: "Number headings (PDF only).",
      suggestions: ["none", ...quoted(["1.", "1.1", "I.1", "A.1"])],
    },
    { name: "lang", kind: "named", default: '"en"', docs: "Text language.", suggestions: quoted(["en", "fi", "sv", "de", "fr", "es"]) },
    { name: "body", kind: "positional", default: null },
  ],
};

type Args = TemplateAttr["args"] | null | undefined;

/** The default template as a template header, for the options form. */
export function defaultTemplateAttr(args: Args): TemplateAttr {
  return { package: "", items: [], name: NAME, args: args ?? [] };
}

/** The `#show` rule applying the default template with `args` (Typst code values). */
export function defaultTemplateShow(args: Args): string {
  const named = (args ?? []).filter((arg) => arg.name).map((arg) => `${arg.name}: ${arg.value}`);
  return named.length ? `#show: ${NAME}.with(${named.join(", ")})` : `#show: ${NAME}`;
}

/** The string literals in Typst code: `"A"` or `("A", "B")` → font families. */
function families(code: string | undefined): string[] {
  if (!code) return [];
  return [...code.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => (m[1] ?? "").replace(/\\(.)/g, "$1"));
}

const cssFamilies = (names: string[]) => names.map((name) => JSON.stringify(name)).join(", ");

/**
 * How the editor's document should look under these options: CSS custom
 * properties for `style.css`, and the font families it needs loaded.
 */
export function defaultTemplateEditorStyle(args: Args): { style: Record<string, string>; fonts: string[] } {
  const value = (name: string) => (args ?? []).find((arg) => arg.name === name)?.value.trim();
  const style: Record<string, string> = {};
  const fonts: string[] = [];
  const font = families(value("font"));
  const heading = families(value("heading-font"));
  const code = families(value("code-font"));
  if (font.length) style["--doc-font"] = cssFamilies(font);
  if (heading.length) style["--doc-heading-font"] = cssFamilies(heading);
  if (code.length) style["--doc-code-font"] = cssFamilies(code);
  fonts.push(...font, ...heading, ...code);
  const lineHeight = Number(value("line-height"));
  if (value("line-height") && Number.isFinite(lineHeight) && lineHeight > 0) style["--doc-line-height"] = String(lineHeight);
  if (value("justify") === "true") style["--doc-align"] = "justify";
  return { style, fonts };
}
