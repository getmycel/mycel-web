/**
 * Syntax highlighting for the source editor, from the engine's own parser:
 * `typst_syntax::highlight_html` writes the whole source as escaped text in
 * nested `<span class="typ-…">` elements inside one `<code>`. This turns that
 * into ranges of the source (UTF-16 offsets, as the editor counts), each with
 * the classes of every span around it, so the same `typ-…` styles apply as in
 * the block editor's source fields.
 */

/** A run of source text and the highlight classes it sits in. */
export interface HighlightRange {
  from: number;
  to: number;
  classes: string;
}

const ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&amp;": "&", "&#39;": "'", "&quot;": '"' };
const TOKEN = /<span class="([^"]*)">|<\/span>|<\/?code>|&(?:lt|gt|amp|#39|quot);|[^<&]+/g;

/**
 * The ranges `html` (as `highlight_html` writes it) highlights. Text outside
 * any span gets no range. `null` when the markup isn't what it should be.
 */
export function highlightRanges(html: string): HighlightRange[] | null {
  const ranges: HighlightRange[] = [];
  const stack: string[] = [];
  let at = 0;
  let consumed = 0;
  const text = (length: number) => {
    if (stack.length) {
      const classes = stack.join(" ");
      const last = ranges.at(-1);
      // Neighbouring runs in the same spans (text, then an entity) are one range.
      if (last && last.to === at && last.classes === classes) last.to += length;
      else ranges.push({ from: at, to: at + length, classes });
    }
    at += length;
  };
  for (const match of html.matchAll(TOKEN)) {
    if (match.index !== consumed) return null;
    consumed += match[0].length;
    const token = match[0];
    if (match[1] !== undefined) stack.push(match[1]);
    else if (token === "</span>") {
      if (!stack.pop()) return null;
    } else if (token === "<code>" || token === "</code>") continue;
    else text(token in ENTITIES ? 1 : token.length);
  }
  return consumed === html.length && !stack.length ? ranges : null;
}
