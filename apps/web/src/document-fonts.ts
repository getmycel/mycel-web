/**
 * Loads fonts the document names into the page, from the same files the
 * Typst engine uses: the default fonts (`/fonts/`) and the font store
 * (`/fonts/store/`). Then the editor shows a page's chosen font as the
 * preview does. Unknown families are ignored, and CSS falls back.
 */
import { appUrl } from "./app-url";

/** Families `style.css` declares with `@font-face` already. */
const DECLARED = new Set(["inter", "dejavu sans mono"]);

/** Default fonts by family (lowercase): their files under `/fonts/`. */
const DEFAULT_FONTS: Record<string, string[]> = {
  "libertinus serif": [
    "LibertinusSerif-Regular.otf",
    "LibertinusSerif-Italic.otf",
    "LibertinusSerif-Semibold.otf",
    "LibertinusSerif-SemiboldItalic.otf",
    "LibertinusSerif-Bold.otf",
    "LibertinusSerif-BoldItalic.otf",
  ],
  "new computer modern": ["NewCM10-Regular.otf", "NewCM10-Italic.otf", "NewCM10-Bold.otf", "NewCM10-BoldItalic.otf"],
  // Declared in `style.css`; listed for the store's aliases onto it (Consolas…).
  "dejavu sans mono": [
    "DejaVuSansMono.ttf",
    "DejaVuSansMono-Oblique.ttf",
    "DejaVuSansMono-Bold.ttf",
    "DejaVuSansMono-BoldOblique.ttf",
  ],
};

/** The store's index: a family's files, or the family that stands in for it. */
type StoreIndex = Record<string, string[] | string>;
let storeIndex: Promise<StoreIndex> | undefined;
/** Families already added (or being added), lowercase. */
const loaded = new Set<string>();

/** Weight and style from a file name like `texgyreheros-bolditalic.otf`. */
function descriptors(file: string): FontFaceDescriptors {
  const name = file.toLowerCase();
  const weight = name.includes("semibold") ? "600" : name.includes("bold") ? "700" : name.includes("medium") ? "500" : "400";
  const style = name.includes("italic") || name.includes("oblique") ? "italic" : "normal";
  return { weight, style, display: "swap" };
}

async function files(family: string, depth = 0): Promise<string[]> {
  const builtIn = DEFAULT_FONTS[family];
  if (builtIn) return builtIn.map((file) => appUrl(`fonts/${file}`));
  storeIndex ??= fetch(appUrl("fonts/store/index.json"))
    .then((r): Promise<StoreIndex> | StoreIndex => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  const entry = (await storeIndex)[family];
  // An alias draws with its stand-in's files (one hop is all the store uses).
  if (typeof entry === "string") return depth ? [] : files(entry.toLowerCase(), depth + 1);
  return (entry ?? []).map((file) => appUrl(`fonts/store/${encodeURIComponent(file)}`));
}

/**
 * Make `families` usable in CSS. Faces load lazily, when text uses them.
 * Safe to call repeatedly; each family is added once.
 */
export async function loadDocumentFonts(families: readonly string[]): Promise<void> {
  for (const family of families) {
    const key = family.toLowerCase();
    if (DECLARED.has(key) || loaded.has(key)) continue;
    loaded.add(key);
    for (const url of await files(key)) {
      document.fonts.add(new FontFace(family, `url("${url}")`, descriptors(url)));
    }
  }
}
