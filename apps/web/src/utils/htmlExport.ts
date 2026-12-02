/**
 * Finishing touches for a page exported through Typst's HTML target: a
 * readable stylesheet (Typst's HTML carries none) and a short summary of
 * what the export left out.
 */
import type { Diagnostic } from "@mycel/engine";

/** Plain reading styles, light and dark; Typst's own markup is left as is. */
const STYLE = `<style>
:root { color-scheme: light dark; }
body { max-width: 46rem; margin: 2.5rem auto; padding: 0 1rem; font: 1.05rem/1.6 system-ui, sans-serif; }
h1, h2, h3, h4 { line-height: 1.25; margin: 1.6em 0 .5em; }
img, svg { max-width: 100%; height: auto; }
pre, code { font-family: ui-monospace, monospace; font-size: .92em; }
pre { overflow-x: auto; padding: .75rem 1rem; border-radius: 6px; background: color-mix(in srgb, currentColor 7%, transparent); }
table { border-collapse: collapse; } td, th { border: 1px solid color-mix(in srgb, currentColor 25%, transparent); padding: .3rem .6rem; }
blockquote { margin-inline: 0; padding-inline-start: 1rem; border-inline-start: 3px solid color-mix(in srgb, currentColor 25%, transparent); }
math[display="block"] { margin: 1em 0; }
</style>`;

/** `html` with Mycel's stylesheet at the end of its head (Typst's rules come first, so they don't lose to ours by order). */
export function withStyle(html: string): string {
  const at = html.indexOf("</head>");
  return at < 0 ? STYLE + html : html.slice(0, at) + STYLE + html.slice(at);
}

const IGNORED = / was ignored during HTML export$/;

/**
 * What HTML export dropped, from its warnings ("page set rule was ignored
 * during HTML export" → "page set rule"), each named once.
 */
export function ignoredInHtml(diagnostics: readonly Diagnostic[]): string[] {
  const names = diagnostics
    .filter((d) => d.severity === "warning" && IGNORED.test(d.message))
    .map((d) => d.message.replace(IGNORED, ""));
  return [...new Set(names)];
}
