/** Which raw Typst blocks only set the document up, so they get no preview crop. */
import { describe, expect, test } from "bun:test";
import { isSetupSource } from "../src/utils/setupSource";

describe("isSetupSource", () => {
  test("isSetupSource should be true for imports, rules and bindings with comments", () => {
    const source = '// Setup\n#import "@preview/x:0.1.0": y\n#set text(lang: "en")\n#show heading: set text(blue)\n#let n = 2';
    expect(isSetupSource(source)).toBe(true);
  });

  test("isSetupSource should follow statements over several lines", () => {
    expect(isSetupSource("#show: conf.with(\n  title: [T],\n)\n/* a\nnote */")).toBe(true);
  });

  test("isSetupSource should be true for comments alone", () => {
    expect(isSetupSource("// just a note")).toBe(true);
  });

  test("isSetupSource should be false when the block draws something", () => {
    expect(isSetupSource("#set text(red)\n#box[hi]")).toBe(false);
    expect(isSetupSource("#figure(image(\"a.png\"))")).toBe(false);
    expect(isSetupSource("Some *markup*")).toBe(false);
  });

  test("isSetupSource should be false for an indented line with no statement above", () => {
    expect(isSetupSource("  #let x = 1")).toBe(false);
  });
});
