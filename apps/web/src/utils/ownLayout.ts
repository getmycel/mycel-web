/** Whether a document lays itself out, so Mycel's default template stays out of it. */

/** A top-level block as far as `ownsLayout` looks at it. */
export interface TopBlock {
  type: string;
  attrs?: Record<string, unknown> | null;
}

/**
 * Whether a document without a recognised template sets up its own layout,
 * so Mycel's default template must stay out: a raw Typst block sets the page
 * (`#set page(...)`), or applies a `#show:` everything-rule in a document
 * that imports something (a template Mycel didn't recognise as the header,
 * e.g. `#show: doc => conf(doc)`). A plain `#show: columns.with(2)` in a
 * document that imports nothing keeps the default template.
 */
export function ownsLayout(blocks: Iterable<TopBlock>): boolean {
  let imports = false;
  let showsAll = false;
  for (const block of blocks) {
    if (block.type !== "rawTypst") continue;
    const source = block.attrs?.source;
    if (typeof source !== "string") continue;
    if (/^[ \t]*#set[ \t]+page[ \t]*\(/m.test(source)) return true;
    imports ||= /^[ \t]*#import\b/m.test(source);
    showsAll ||= /^[ \t]*#show[ \t]*:/m.test(source);
  }
  return imports && showsAll;
}
