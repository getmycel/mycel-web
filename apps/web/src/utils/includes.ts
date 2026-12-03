/**
 * Which of a page's `.typ` files its main document includes, and in what
 * order: the Files rail lists chapters that way. Read from the text with a
 * pattern, so only literal paths count (`#include "intro.typ"`), not ones
 * Typst computes.
 */

/** `#include "…"` / `include "…"` with a literal path. */
const INCLUDE = /\binclude\s*\(?\s*"([^"\\]+)"/g;

/**
 * `text` without line and block comments. Strings are skipped over, so a URL
 * (`"https://…"`) doesn't start a comment.
 */
function withoutComments(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const two = text.slice(i, i + 2);
    if (two === "//") {
      const end = text.indexOf("\n", i);
      i = end < 0 ? text.length : end;
    } else if (two === "/*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (text[i] === '"') {
      // Copy the whole string literal, escapes included.
      let j = i + 1;
      while (j < text.length && text[j] !== '"' && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else {
      out += text[i];
      i++;
    }
  }
  return out;
}

/** Resolve `target` as Typst does from file `from` (both engine paths). */
function resolveFrom(from: string, target: string): string | undefined {
  const base = target.startsWith("/") ? [] : from.split("/").slice(1, -1);
  for (const part of target.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (!base.length) return undefined;
      base.pop();
    } else base.push(part);
  }
  return `/${base.join("/")}`;
}

/**
 * The `.typ` files the main document includes, in reading order (depth
 * first, each once), as project paths. `texts` holds every Typst file's
 * text by engine path.
 */
export function includeOrder(texts: ReadonlyMap<string, string>, main = "/doc.typ"): string[] {
  const order: string[] = [];
  const seen = new Set([main]);
  const visit = (path: string) => {
    const text = texts.get(path);
    if (text === undefined) return;
    for (const match of withoutComments(text).matchAll(INCLUDE)) {
      const target = resolveFrom(path, match[1] ?? "");
      if (!target || seen.has(target) || !texts.has(target)) continue;
      seen.add(target);
      order.push(target.slice(1));
      visit(target);
    }
  };
  visit(main);
  return order;
}
