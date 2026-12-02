// SPDX-License-Identifier: MIT OR Apache-2.0
// Mycel's default template: a page that looks like the editor.
//
// Used when a document has no template. Plain, portable Typst: it compiles
// with the `typst` CLI given the Inter font (SIL OFL, from the font store),
// and falls back to Typst's default fonts without it. The editor follows the
// font, line height and justification options.
//
// The editor's document styles in `apps/web/src/style.css` mirror these
// numbers (1rem in the editor = `text-size` here), so lines break in the
// same places: keep the two in sync. The options form describes the
// parameters in `default-template.ts`.

/// The line length in units of the text size; the editor's `max-width: 44rem`.
#let line-length = 44
/// The narrowest side margin; on small paper the line gets shorter instead.
#let min-margin = 1.5cm
#let ink = rgb("#1d1d1f")
#let muted = rgb("#5f5f64")
#let rule = rgb("#d9d7d2")
#let tint = rgb(135, 131, 120, 15%)

/// Lays out `body` with lines as tall as CSS `line-height: height`: text
/// edges at the font's ascender and descender plus half the leftover on each
/// side, as the browser does. The font's metrics are measured, so this works
/// for any font; set `leading` to 0 alongside.
#let css-lines(height, body) = context {
  let probe(top, bottom) = measure(text(top-edge: top, bottom-edge: bottom)[x]).height / text.size
  let ascender = probe("ascender", "baseline")
  let descender = probe("baseline", "descender")
  let half = (height - ascender - descender) / 2
  set text(top-edge: (ascender + half) * 1em, bottom-edge: -(descender + half) * 1em)
  body
}

/// A list marker in a fixed-width column, so nested markers line up.
#let marker(glyph) = box(width: 0.6em, glyph)

/// Mycel's default page: looks like the editor.
///
/// - paper: The paper size, e.g. `"a4"` or `"us-letter"`.
/// - text-size: The body text size; everything else scales with it.
/// - font: The body font, or a list of fallbacks.
/// - heading-font: The headings' font; `auto` is the body font.
/// - code-font: The font of code.
/// - line-height: The body's line height, in units of the text size.
/// - justify: Whether to justify paragraphs.
/// - page-numbers: Whether to number pages in the footer.
/// - heading-numbering: A numbering pattern for headings, e.g. `"1.1"`.
/// - lang: The text language (quotes, hyphenation patterns).
#let mycel-default(
  paper: "a4",
  text-size: 11pt,
  font: "Inter",
  heading-font: auto,
  code-font: "DejaVu Sans Mono",
  line-height: 1.55,
  justify: false,
  page-numbers: false,
  heading-numbering: none,
  lang: "en",
  body,
) = {
  let base = text-size
  set page(
    paper: paper,
    margin: (y: 2.5cm),
    numbering: if page-numbers { "1" },
    footer-descent: 40%,
  )
  // The text column is `line-length` long, centred, whatever the paper.
  show: body => context {
    let x = calc.max((page.width - line-length * base) / 2, min-margin)
    set page(margin: (x: x, y: 2.5cm))
    body
  }
  set text(font: font, size: base, fill: ink, lang: lang, hyphenate: false)
  show: css-lines.with(line-height)
  // Line boxes already carry the line height; lines are broken greedily,
  // like the browser.
  set par(leading: 0pt, spacing: 0.75 * base, justify: justify, linebreaks: "simple")
  set block(spacing: 0.75 * base)

  set heading(numbering: heading-numbering)
  show heading: set text(font: if heading-font == auto { font } else { heading-font }, weight: 600)
  show heading: set par(justify: false)
  show heading: it => css-lines(1.3, it)
  show heading.where(level: 1): set text(size: 1.875 * base, weight: 700)
  show heading.where(level: 1): set block(above: 2 * base)
  show heading.where(level: 2): set text(size: 1.5 * base)
  show heading.where(level: 2): set block(above: 1.75 * base)
  show heading.where(level: 3): set text(size: 1.25 * base)
  show heading.where(level: 3): set block(above: 1.5 * base)
  show heading.where(level: 4): set block(above: 1.25 * base)
  show heading.where(level: 5): set block(above: 1.25 * base)
  show heading.where(level: 6): set block(above: 1.25 * base)

  // Bodies start 1.5em in: marker column, then the gap.
  set list(
    indent: 0.4em,
    body-indent: 0.5em,
    spacing: 0.25 * base,
    marker: (marker[•], marker[◦], marker[▪]),
  )
  set enum(
    indent: 0em,
    body-indent: 0.5em,
    spacing: 0.25 * base,
    numbering: n => box(width: 1em, align(end)[#n.]),
  )

  // Typst spaces block quotes by 2.4em/1.8em; the editor by the paragraph gap.
  show quote.where(block: true): set block(spacing: 0.75 * base)
  show quote.where(block: true): it => block(
    stroke: (left: 0.1875 * base + ink),
    inset: (left: 0.875 * base),
    it.body,
  )

  show raw: set text(font: code-font)
  show raw.where(block: false): it => box(
    fill: tint,
    radius: 0.25 * base,
    inset: (x: 0.4em),
    outset: (y: 0.2em),
    text(fill: rgb("#c4554d"), it),
  )
  show raw.where(block: true): it => block(
    width: 100%,
    fill: tint,
    radius: 0.25 * base,
    inset: base,
    it,
  )

  show link: underline.with(stroke: 0.06em + muted, offset: 0.15em)
  // The editor's divider: a 1px rule with a 1rem margin.
  set line(stroke: 0.0625 * base + rule)
  show line.where(length: 100%): it => block(spacing: base, it)

  body
}
