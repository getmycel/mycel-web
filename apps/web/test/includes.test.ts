/** Which `.typ` files a document includes, and in what reading order. */
import { describe, expect, test } from "bun:test";
import { includeOrder } from "../src/utils/includes";

/** Engine-path text map from `path: text` pairs (paths start with `/`). */
const files = (entries: Record<string, string>): Map<string, string> => new Map(Object.entries(entries));

describe("includeOrder", () => {
  test("includeOrder should list simple includes in the order they appear", () => {
    const texts = files({
      "/doc.typ": '#include "intro.typ"\n#include "summary.typ"',
      "/intro.typ": "= Intro",
      "/summary.typ": "= Summary",
    });
    expect(includeOrder(texts)).toEqual(["intro.typ", "summary.typ"]);
  });

  test("includeOrder should list nested includes depth first", () => {
    const texts = files({
      "/doc.typ": '#include "chapters/a.typ"\n#include "summary.typ"',
      "/chapters/a.typ": '#include "b.typ"',
      "/chapters/b.typ": "= B",
      "/summary.typ": "= Summary",
    });
    expect(includeOrder(texts)).toEqual(["chapters/a.typ", "chapters/b.typ", "summary.typ"]);
  });

  test("includeOrder should resolve ../ against the including file's folder", () => {
    const texts = files({
      "/doc.typ": '#include "chapters/a.typ"',
      "/chapters/a.typ": '#include "../shared/notes.typ"',
      "/shared/notes.typ": "= Notes",
    });
    expect(includeOrder(texts)).toEqual(["chapters/a.typ", "shared/notes.typ"]);
  });

  test("includeOrder should resolve ../ to a file in the root folder", () => {
    const texts = files({
      "/doc.typ": '#include "chapters/a.typ"',
      "/chapters/a.typ": '#include "../intro.typ"',
      "/intro.typ": "= Intro",
    });
    expect(includeOrder(texts)).toEqual(["chapters/a.typ", "intro.typ"]);
  });

  test("includeOrder should resolve an absolute include path from the project root", () => {
    const texts = files({
      "/doc.typ": '#include "chapters/a.typ"',
      "/chapters/a.typ": '#include "/extra.typ"',
      "/extra.typ": "= Extra",
    });
    expect(includeOrder(texts)).toEqual(["chapters/a.typ", "extra.typ"]);
  });

  test("includeOrder should list a file included twice once", () => {
    const texts = files({
      "/doc.typ": '#include "intro.typ"\n#include "a.typ"\n#include "intro.typ"',
      "/intro.typ": "= Intro",
      "/a.typ": '#include "intro.typ"',
    });
    expect(includeOrder(texts)).toEqual(["intro.typ", "a.typ"]);
  });

  test("includeOrder should terminate and list each file once when includes form a cycle", () => {
    const texts = files({
      "/doc.typ": '#include "a.typ"',
      "/a.typ": '#include "b.typ"',
      "/b.typ": '#include "a.typ"\n#include "/doc.typ"',
    });
    expect(includeOrder(texts)).toEqual(["a.typ", "b.typ"]);
  });

  test("includeOrder should skip includes of files that are not in the texts map", () => {
    const texts = files({
      "/doc.typ": '#include "missing.typ"\n#include "intro.typ"\n#include "nope/also.typ"',
      "/intro.typ": "= Intro",
    });
    expect(includeOrder(texts)).toEqual(["intro.typ"]);
  });

  test("includeOrder should ignore includes inside line comments", () => {
    const texts = files({
      "/doc.typ": '// #include "old.typ"\n#include "intro.typ" // #include "gone.typ"',
      "/old.typ": "= Old",
      "/gone.typ": "= Gone",
      "/intro.typ": "= Intro",
    });
    expect(includeOrder(texts)).toEqual(["intro.typ"]);
  });

  test("includeOrder should ignore includes inside block comments, including multi-line ones", () => {
    const texts = files({
      "/doc.typ": '/* #include "hidden.typ" */\n/* multi\n#include "also-hidden.typ"\n*/\n#include "intro.typ"',
      "/hidden.typ": "= Hidden",
      "/also-hidden.typ": "= Also hidden",
      "/intro.typ": "= Intro",
    });
    expect(includeOrder(texts)).toEqual(["intro.typ"]);
  });

  test("includeOrder should count a code-mode include without # inside a code block", () => {
    const texts = files({
      "/doc.typ": '#{\n  include "x.typ"\n}',
      "/x.typ": "= X",
    });
    expect(includeOrder(texts)).toEqual(["x.typ"]);
  });

  test("includeOrder should count an include written with parentheses", () => {
    const texts = files({
      "/doc.typ": '#include("x.typ")',
      "/x.typ": "= X",
    });
    expect(includeOrder(texts)).toEqual(["x.typ"]);
  });

  test("includeOrder should skip a ../ path that climbs above the project root", () => {
    const texts = files({
      "/doc.typ": '#include "../outside.typ"\n#include "intro.typ"',
      "/outside.typ": "= Outside",
      "/intro.typ": "= Intro",
    });
    expect(includeOrder(texts)).toEqual(["intro.typ"]);
  });

  test("includeOrder should skip a nested ../ path that climbs above the project root", () => {
    const texts = files({
      "/doc.typ": '#include "chapters/a.typ"',
      "/chapters/a.typ": '#include "../../outside.typ"',
      "/outside.typ": "= Outside",
    });
    expect(includeOrder(texts)).toEqual(["chapters/a.typ"]);
  });

  test("includeOrder should read from a custom main file when one is given", () => {
    const texts = files({
      "/thesis/main.typ": '#include "ch1.typ"',
      "/thesis/ch1.typ": "= Chapter 1",
    });
    expect(includeOrder(texts, "/thesis/main.typ")).toEqual(["thesis/ch1.typ"]);
    expect(includeOrder(texts)).toEqual([]);
  });

  test("includeOrder should return an empty list when the main file is not in the texts map", () => {
    expect(includeOrder(files({ "/intro.typ": "= Intro" }))).toEqual([]);
  });

  test("includeOrder should ignore includes whose path is not a string literal", () => {
    const texts = files({
      "/doc.typ": '#let chapter = "intro.typ"\n#include chapter',
      "/intro.typ": "= Intro",
    });
    expect(includeOrder(texts)).toEqual([]);
  });
});

describe("includeOrder with strings", () => {
  test("includeOrder should not treat // inside a string as a comment", () => {
    const texts = new Map([
      ["/doc.typ", '#link("https://example.com")[x] #include "a.typ"\n'],
      ["/a.typ", "A"],
    ]);
    expect(includeOrder(texts)).toEqual(["a.typ"]);
  });

  test("includeOrder should not treat /* inside a string as a comment", () => {
    const texts = new Map([
      ["/doc.typ", '#let s = "/*"\n#include "a.typ"\n'],
      ["/a.typ", "A"],
    ]);
    expect(includeOrder(texts)).toEqual(["a.typ"]);
  });
});
