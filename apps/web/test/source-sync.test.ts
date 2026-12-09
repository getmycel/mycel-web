import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { highlightTypst, initEngine } from "@mycel/engine";
import { highlightRanges } from "../src/source/highlight";
import { getSchema } from "@tiptap/core";
import { mycelExtensions } from "@mycel/editor";
import { blocksToTypst, typstToBlocks } from "@mycel/engine";
import { blockEdit, comparableBlocks, planBlocks, rebaseBlockEdit, textEdit } from "../src/source/sync";
import { DEFAULT_ARGS_ATTR } from "../src/default-template";

beforeAll(async () => {
  await initEngine(readFileSync(join(import.meta.dir, "../../../core/packages/engine/pkg/mycel_engine_wasm_bg.wasm")));
});

describe("highlightRanges", () => {
  test("ranges cover the source as the engine highlights it, with every surrounding class", () => {
    const source = '= Title\n#let x = "a<b" // note\n*bold* and é😀 $x^2$';
    const ranges = highlightRanges(highlightTypst(source));
    expect(ranges).not.toBeNull();
    const at = (text: string) => ranges!.find((r) => source.slice(r.from, r.to) === text);
    expect(at('"a<b"')?.classes).toContain("typ-str");
    expect(at("// note")?.classes).toContain("typ-comment");
    expect(at("#let")?.classes).toContain("typ-key");
    // Offsets count UTF-16 units: the emoji before the equation doesn't shift it.
    expect(ranges!.find((r) => r.classes.includes("typ-math-delim"))?.from).toBe(source.indexOf("$"));
    expect(Math.max(...ranges!.map((r) => r.to))).toBeLessThanOrEqual(source.length);
    for (const range of ranges!) expect(range.from).toBeLessThan(range.to);
  });

  test("an equation's inside highlights as math (the math fields' mode)", () => {
    const source = "sum_(i=1)^n i / 2";
    const ranges = highlightRanges(highlightTypst(source, true));
    expect(ranges).not.toBeNull();
    const classes = ranges!.map((r) => r.classes).join(" ");
    expect(classes).toContain("typ-math");
    // As markup the same text has no math spans: the mode matters.
    expect((highlightRanges(highlightTypst(source)) ?? []).map((r) => r.classes).join(" ")).not.toContain("typ-math");
    for (const range of ranges!) expect(range.to).toBeLessThanOrEqual(source.length);
  });

  test("joins text and entities in the same spans into one range", () => {
    expect(highlightRanges('<code><span class="typ-str">&quot;a&amp;b&quot;</span></code>')).toEqual([
      { from: 0, to: 5, classes: "typ-str" },
    ]);
  });

  test("refuses markup it doesn't understand", () => {
    expect(highlightRanges('<code><span class="typ-str">x</code>')).toBeNull();
    expect(highlightRanges("<code><b>x</b></code>")).toBeNull();
  });
});

describe("textEdit", () => {
  test("is the one changed stretch between two texts", () => {
    expect(textEdit("hello world", "hello brave world")).toEqual({ from: 6, to: 6, insert: "brave " });
    expect(textEdit("abcabc", "abc")).toEqual({ from: 3, to: 6, insert: "" });
    expect(textEdit("same", "same")).toBeNull();
  });

  test("doesn't split a surrogate pair", () => {
    const edit = textEdit("a😀b", "a😃b")!;
    expect(edit).toEqual({ from: 1, to: 3, insert: "😃" });
  });
});

describe("blockEdit", () => {
  const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

  test("replaces only the blocks that differ", () => {
    expect(blockEdit([p("a"), p("b"), p("c")], [p("a"), p("B"), p("c")])).toEqual({ from: 1, to: 2, insert: [p("B")] });
    expect(blockEdit([p("a"), p("c")], [p("a"), p("b"), p("c")])).toEqual({ from: 1, to: 1, insert: [p("b")] });
    expect(blockEdit([p("a"), p("b")], [p("a")])).toEqual({ from: 1, to: 2, insert: [] });
  });

  test("is null when the blocks are the same", () => {
    expect(blockEdit([p("a")], [p("a")])).toBeNull();
  });
});

describe("rebaseBlockEdit", () => {
  const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

  test("moves a typed edit past blocks added elsewhere meanwhile", () => {
    const base = [p("a"), p("b"), p("c")];
    const current = [p("new"), p("a"), p("b"), p("c")];
    // Typed: b → B. Someone added a block at the top meanwhile.
    const typed = blockEdit(base, [p("a"), p("B"), p("c")])!;
    expect(rebaseBlockEdit(typed, base, current)).toEqual({ from: 2, to: 3, insert: [p("B")] });
    const after = [p("a"), p("b"), p("c"), p("end")];
    expect(rebaseBlockEdit(typed, base, after)).toEqual({ from: 1, to: 2, insert: [p("B")] });
  });

  test("keeps an edit made elsewhere in other blocks", () => {
    const base = [p("a"), p("b"), p("c"), p("d")];
    // Elsewhere: d → D. Typed: a → A.
    const current = [p("a"), p("b"), p("c"), p("D")];
    const typed = blockEdit(base, [p("A"), p("b"), p("c"), p("d")])!;
    expect(rebaseBlockEdit(typed, base, current)).toEqual({ from: 0, to: 1, insert: [p("A")] });
  });
});

test("rebaseBlockEdit gives up when the typed blocks were changed elsewhere too", () => {
  const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
  const base = [p("a"), p("b"), p("c")];
  const typed = blockEdit(base, [p("a"), p("B"), p("c")])!;
  expect(rebaseBlockEdit(typed, base, [p("a"), p("b!"), p("c")])).toBeNull();
});

describe("comparableBlocks", () => {
  const schema = getSchema(mycelExtensions());

  test("the editor's blocks and the same blocks parsed from their source compare equal", () => {
    for (const file of ["../src/sample.typ", "../src/sample-ieee.typ"]) {
      const parsed = typstToBlocks(readFileSync(join(import.meta.dir, file), "utf8"));
      // As the editor holds it: the schema's JSON, with block ids.
      const editor = schema.nodeFromJSON(parsed).toJSON();
      editor.content[0].attrs = { ...editor.content[0].attrs, id: "block-1" };
      const reparsed = typstToBlocks(blocksToTypst(editor).source);
      expect(blockEdit(comparableBlocks(schema, editor), comparableBlocks(schema, reparsed))).toBeNull();
    }
  });

  test("one edited paragraph is the only difference", () => {
    const source = readFileSync(join(import.meta.dir, "../src/sample.typ"), "utf8");
    const edited = source.replace("Mycel keeps documents", "Mycel stores documents");
    const before = comparableBlocks(schema, typstToBlocks(source));
    const after = comparableBlocks(schema, typstToBlocks(edited));
    const edit = blockEdit(before, after)!;
    expect(edit.to - edit.from).toBe(1);
    expect(edit.insert).toHaveLength(1);
  });
});

describe("planBlocks", () => {
  const schema = getSchema(mycelExtensions());
  const source = readFileSync(join(import.meta.dir, "../src/sample.typ"), "utf8");
  /** The sample as the editor holds it: schema JSON, block ids, and a default-template option outside the source. */
  const editorDoc = () => {
    const doc = schema.nodeFromJSON(typstToBlocks(source)).toJSON();
    doc.content.forEach((block: { attrs?: Record<string, unknown> }, i: number) => {
      if (block.attrs && "id" in block.attrs) block.attrs.id = `block-${i}`;
    });
    doc.attrs = { ...doc.attrs, [DEFAULT_ARGS_ATTR]: { paper: "a5" } };
    return doc;
  };

  test("typing in one paragraph replaces only that block and leaves attributes the source doesn't hold", () => {
    const edited = source.replace("Mycel keeps documents", "Mycel stores documents");
    const plan = planBlocks(schema, editorDoc(), typstToBlocks(edited), typstToBlocks(source))!;
    expect(plan.edit!.to - plan.edit!.from).toBe(1);
    expect(plan.edit!.insert).toHaveLength(1);
    expect(plan.attrs).toEqual({});
  });

  test("source in step with the blocks changes nothing", () => {
    expect(planBlocks(schema, editorDoc(), typstToBlocks(source), typstToBlocks(source))).toBeNull();
  });

  test("a typed edit lands where its block now is after blocks were added above it elsewhere", () => {
    const current = editorDoc();
    current.content.unshift({ type: "paragraph", content: [{ type: "text", text: "Added in another pane" }] });
    const edited = source.replace("Mycel keeps documents", "Mycel stores documents");
    const plan = planBlocks(schema, current, typstToBlocks(edited), typstToBlocks(source))!;
    const unshifted = planBlocks(schema, editorDoc(), typstToBlocks(edited), typstToBlocks(source))!;
    expect(plan.edit!.from).toBe(unshifted.edit!.from + 1);
    expect(plan.edit!.to - plan.edit!.from).toBe(1);
  });
});
