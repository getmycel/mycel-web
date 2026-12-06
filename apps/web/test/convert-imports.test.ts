/** `.docx` and Markdown imports become a `.typ` entry before the import is planned. */
import { describe, expect, test } from "bun:test";
import type { ConvertedDocument } from "@mycel/engine";
import { convertImports } from "../src/utils/convertImports";
import { type ImportEntry, planImport } from "../src/utils/projectFiles";

const file = (path: string, text = ""): ImportEntry => {
  const data = new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
  return { path, size: data.byteLength, read: async () => data };
};

const image = new Uint8Array([1, 2, 3]) as Uint8Array<ArrayBuffer>;

/** A converter that records what it was given and returns one image. */
function fakeConvert() {
  const calls: string[] = [];
  const presents: (readonly string[] | undefined)[] = [];
  const convert = async (name: string, _bytes: Uint8Array, present?: readonly string[]): Promise<ConvertedDocument> => {
    calls.push(name);
    presents.push(present);
    return {
      source: `= ${name}`,
      files: [{ path: "media/image1.png", data: image }],
      references: [],
      notes: ["1 footnote left out"],
    };
  };
  return { calls, presents, convert };
}

const text = async (entry: ImportEntry | undefined) => new TextDecoder().decode(await entry?.read());

describe("convertImports", () => {
  test("a .docx becomes a .typ of the same name, with its images beside it", async () => {
    const { convert } = fakeConvert();
    const { entries, notes } = await convertImports([file("Report.docx")], convert);
    expect(entries.map((e) => e.path)).toEqual(["Report.typ", "media/image1.png"]);
    expect(await text(entries[0])).toBe("= Report.docx");
    expect(notes).toEqual(["1 footnote left out"]);
  });

  test("the plan then uses the converted document as the page", async () => {
    const { convert } = fakeConvert();
    const plan = planImport((await convertImports([file("Report.docx")], convert)).entries);
    expect(plan?.title).toBe("Report");
    expect(plan?.files.map((f) => f.path)).toEqual(["media/image1.png"]);
  });

  test("the converted document stays the page beside the template it brings", async () => {
    const withTemplate = async (): Promise<ConvertedDocument> => ({
      source: '#import "template.typ": template\n#show: template\n',
      files: [{ path: "template.typ", data: image }],
      references: [],
      notes: [],
    });
    const converted = await convertImports([file("Thesis template(1).docx")], withTemplate);
    const plan = planImport(converted.entries, converted.main);
    expect(plan?.main.path).toBe("Thesis template(1).typ");
    expect(plan?.files.map((f) => f.path)).toEqual(["template.typ"]);
  });

  test("a document named like its template gets a name of its own", async () => {
    const withTemplate = async (): Promise<ConvertedDocument> => ({
      source: "= Hi",
      files: [{ path: "template.typ", data: image }],
      references: [],
      notes: [],
    });
    const converted = await convertImports([file("template.docx")], withTemplate);
    expect(converted.main).toBe("template (document).typ");
    expect(converted.entries.map((e) => e.path)).toEqual(["template (document).typ", "template.typ"]);
  });

  test("a folder's Markdown keeps its place, so relative images still resolve", async () => {
    const { convert } = fakeConvert();
    const { entries } = await convertImports([file("notes/README.md"), file("notes/img/a.png")], convert);
    expect(entries.map((e) => e.path)).toEqual(["notes/README.typ", "notes/media/image1.png", "notes/img/a.png"]);
  });

  test("the converter learns which files came with the document, relative to it", async () => {
    const { presents, convert } = fakeConvert();
    await convertImports([file("notes/README.md"), file("notes/img/a.png"), file("other.png")], convert);
    expect(presents).toEqual([["img/a.png"]]);
  });

  test("a document picked alone comes with no files", async () => {
    const { presents, convert } = fakeConvert();
    await convertImports([file("sample.md")], convert);
    expect(presents).toEqual([[]]);
  });

  test("a Typst project's README.md is left alone", async () => {
    const { calls, convert } = fakeConvert();
    const picked = [file("proj/main.typ"), file("proj/README.md")];
    const { entries } = await convertImports(picked, convert);
    expect(calls).toEqual([]);
    expect(entries.map((e) => e.path)).toEqual(["proj/main.typ", "proj/README.md"]);
  });

  test("with several documents, the shallowest is converted and the others stay files", async () => {
    const { calls, convert } = fakeConvert();
    await convertImports([file("docs/b/deep.md"), file("docs/z.md"), file("docs/a.docx")], convert);
    expect(calls).toEqual(["a.docx"]);
  });

  test("nothing to convert leaves the entries as they are", async () => {
    const { calls, convert } = fakeConvert();
    const { entries } = await convertImports([file("a.png")], convert);
    expect(calls).toEqual([]);
    expect(entries.map((e) => e.path)).toEqual(["a.png"]);
  });
});
