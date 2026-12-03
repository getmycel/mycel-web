import type { BlockDoc } from "@mycel/engine";

/** A ProseMirror JSON node, as far as the title needs it. */
interface JsonNode {
  type?: string;
  text?: string;
  attrs?: { level?: unknown; template?: { args?: { name?: string | null; value?: string }[] } };
  content?: JsonNode[];
}

/**
 * The plain text of a template argument (Typst code): a string `"…"`, or
 * content `[…]` with only simple markup (`*bold*`, `_emph_`, `#emph[a]`, a
 * label). Anything else (a variable, `none`, a call with arguments, math)
 * gives "": better no name than a wrong one.
 */
export function typstText(code: string): string {
  const value = code.trim();
  let text: string;
  if (/^"([^"\\]|\\.)*"$/s.test(value)) text = value.slice(1, -1).replace(/\\(.)/g, "$1");
  else if (/^\[.*\]$/s.test(value)) {
    const inner = value.slice(1, -1);
    if (/[$(]|#[^\p{L}_]/u.test(inner)) return "";
    text = inner
      .replace(/<[\p{L}\p{N}_.:-]+>/gu, "") // labels
      .replace(/#[\p{L}_][\p{L}\p{N}_.-]*/gu, "") // `#emph[a]`: its content stays
      .replace(/\\(.)/g, "$1")
      .replace(/[[\]*_]/g, "");
  } else return "";
  return text.replace(/\s+/g, " ").trim();
}

/**
 * The document's title, as a file name should follow it: its template's
 * `title:` argument; for a document without a template, the text of its
 * first top-level `= heading`. A template without a title gives "": its
 * first heading is usually a section ("Introduction"), not the title.
 */
export function documentTitle(doc: BlockDoc | undefined): string {
  const template = (doc as JsonNode | undefined)?.attrs?.template;
  if (template) {
    const title = template.args?.find((arg) => arg.name === "title");
    return title?.value ? typstText(title.value) : "";
  }
  return headingTitle(doc);
}

function textOf(node: JsonNode): string {
  return node.type === "text" ? (node.text ?? "") : (node.content ?? []).map(textOf).join("");
}

/** The text of `doc`'s first top-level `= heading` (level 1), whitespace collapsed; "" without one. */
export function headingTitle(doc: BlockDoc | undefined): string {
  const blocks = (doc as JsonNode | undefined)?.content ?? [];
  const heading = blocks.find((block) => block.type === "heading" && block.attrs?.level === 1);
  return heading ? textOf(heading).replace(/\s+/g, " ").trim() : "";
}
