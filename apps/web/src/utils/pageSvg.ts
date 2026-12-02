/**
 * Page SVGs as Typst writes them, adapted for block crops in the editor.
 *
 * Typst draws the page's paper as the first element of a page SVG: a path
 * filling the whole page (`page.fill`, white unless a template sets one).
 */

/** The paper path right after the opening `<svg>` tag, when it is plain white. */
const WHITE_PAPER = /^(<svg[^>]*>)<path fill="#ffffff" fill-rule="nonzero" d="M 0 0v [\d.e-]+h [\d.e-]+v -[\d.e-]+Z "\/>/;

/**
 * `svg` without its white paper, so a crop of it is transparent and shows
 * the editor's own background (no blending needed, which WebKitGTK doesn't
 * always do right). `transparent` is false when the page has another fill
 * (a template's coloured paper), which is then kept.
 */
export function withoutWhitePaper(svg: string): { svg: string; transparent: boolean } {
  const stripped = svg.replace(WHITE_PAPER, "$1");
  return { svg: stripped, transparent: stripped !== svg };
}
