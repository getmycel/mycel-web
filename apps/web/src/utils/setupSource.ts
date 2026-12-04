/** Raw Typst that only sets up the document and draws nothing of its own. */

const SETUP_LINE = /^#(import|let|set|show)\b/;
const CLOSING_LINE = /^[)\]}]/;

/**
 * Whether raw Typst holds only setup statements (`#import`, `#let`, `#set`,
 * `#show`) and comments, so a preview crop of it would show nothing of its
 * own (at most the start of the page the rules apply to). Lines indented or
 * starting with a closing bracket continue the statement above.
 */
export function isSetupSource(source: string): boolean {
  let statements = 0;
  let inBlockComment = false;
  for (const line of source.split("\n")) {
    const trimmed = line.trim();
    if (inBlockComment) {
      if (trimmed.includes("*/")) inBlockComment = false;
      continue;
    }
    if (!trimmed || trimmed.startsWith("//")) continue;
    if (trimmed.startsWith("/*")) {
      inBlockComment = !trimmed.includes("*/");
      continue;
    }
    if (/^\s/.test(line) || CLOSING_LINE.test(trimmed)) {
      if (!statements) return false;
      continue;
    }
    if (!SETUP_LINE.test(trimmed)) return false;
    statements += 1;
  }
  return true;
}
