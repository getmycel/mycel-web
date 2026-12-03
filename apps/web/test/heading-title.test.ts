/** The `= heading` text the embed sends a host as `title`. */
import { describe, expect, test } from "bun:test";
import type { BlockDoc } from "@mycel/engine";
import { documentTitle, headingTitle, typstText } from "../src/utils/headingTitle";

const doc = (...content: unknown[]) => ({ type: "doc", content }) as BlockDoc;
const heading = (level: number, ...content: unknown[]) => ({ type: "heading", attrs: { level }, content });
const text = (value: string, marks?: unknown[]) => ({ type: "text", text: value, marks });

describe("headingTitle", () => {
  test("should_return_the_first_level_1_heading_text_when_marks_split_it", () => {
    const d = doc(heading(2, text("Intro")), heading(1, text("Project "), text("plan", [{ type: "bold" }])), heading(1, text("Later")));
    expect(headingTitle(d)).toBe("Project plan");
  });

  test("should_return_empty_when_there_is_no_level_1_heading", () => {
    expect(headingTitle(doc({ type: "paragraph", content: [text("= not a heading")] }), heading(2, text("Sub")))).toBe("");
    expect(headingTitle(undefined)).toBe("");
  });

  test("should_collapse_whitespace", () => {
    expect(headingTitle(doc(heading(1, text("  A \n  title "))))).toBe("A title");
  });
});

describe("typstText", () => {
  test("should_read_strings_and_content_when_given_typst_code", () => {
    expect(typstText('"A \\"quoted\\" title"')).toBe('A "quoted" title');
    expect(typstText("[A *bold* #emph[new] title <t>]")).toBe("A bold new title");
    expect(typstText("[Line\\ break]")).toBe("Line break");
  });

  test("should_return_empty_when_the_value_is_code", () => {
    expect(typstText("none")).toBe("");
    expect(typstText("title-var")).toBe("");
    expect(typstText("[#text(fill: red)[Title]]")).toBe("");
    expect(typstText("[Energy $E = m c^2$]")).toBe("");
  });
});

describe("documentTitle", () => {
  const withTemplate = (args: { name?: string; value: string }[], ...content: unknown[]) =>
    ({ type: "doc", attrs: { template: { package: "@preview/charged-ieee:0.1.4", items: ["ieee"], name: "ieee", args } }, content }) as BlockDoc;

  test("should_use_the_template_title_argument_over_the_first_heading", () => {
    const d = withTemplate([{ name: "title", value: "[A Paper on Things]" }], heading(1, text("Introduction")));
    expect(documentTitle(d)).toBe("A Paper on Things");
  });

  test("should_return_empty_when_a_template_has_no_title_argument", () => {
    expect(documentTitle(withTemplate([{ name: "authors", value: "()" }], heading(1, text("Introduction"))))).toBe("");
  });

  test("should_use_the_first_heading_when_there_is_no_template", () => {
    expect(documentTitle(doc(heading(1, text("Notes"))))).toBe("Notes");
  });
});
