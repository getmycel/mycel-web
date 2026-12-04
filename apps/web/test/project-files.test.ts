/** Importing files, folders and zips, and exporting `.typ` / `.zip`. */
import { describe, expect, test } from "bun:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  type ImportEntry,
  MAX_FILE_BYTES,
  expandZips,
  exportArchive,
  exportBundle,
  fileStem,
  planImport,
  unpackBundle,
} from "../src/utils/projectFiles";

/** An entry to import: `path` with a `/` comes from a folder. */
const file = (path: string, size = 10, data = new Uint8Array(size)): ImportEntry => ({
  path,
  size,
  read: async () => data as Uint8Array<ArrayBuffer>,
});
const zip = (path: string, files: Record<string, string>) => {
  const data = zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));
  return file(path, data.byteLength, data);
};

describe("planImport", () => {
  test("should_open_a_lone_typ_file_titled_by_its_name", () => {
    const plan = planImport([file("notes.typ")]);
    expect(plan?.main.path).toBe("notes.typ");
    expect(plan?.title).toBe("notes");
    expect(plan?.files).toEqual([]);
  });

  test("should_return_nothing_without_a_typ_file", () => {
    expect(planImport([file("photo.png")])).toBeUndefined();
  });

  test("should_prefer_main_typ_and_keep_the_other_files_relative_to_it", () => {
    const plan = planImport([
      file("thesis/chapters/intro.typ"),
      file("thesis/main.typ"),
      file("thesis/figures/a.png"),
      file("thesis/refs.bib"),
    ]);
    expect(plan?.main.path).toBe("thesis/main.typ");
    expect(plan?.title).toBe("thesis");
    expect(plan?.files.map((f) => f.path).sort()).toEqual(["chapters/intro.typ", "figures/a.png", "refs.bib"]);
    expect(plan?.skipped).toBe(0);
  });

  test("should_take_the_only_top_level_typ_file_when_there_is_no_main", () => {
    const plan = planImport([file("p/sub/a.typ"), file("p/report.typ")]);
    expect(plan?.main.path).toBe("p/report.typ");
  });

  test("should_leave_out_hidden_big_and_outside_files", () => {
    const plan = planImport([
      file("p/src/main.typ"),
      file("p/src/ok.png"),
      file("p/README.md"),
      file("p/src/.hidden"),
      file("p/.git/config"),
      file("p/src/video.mp4", MAX_FILE_BYTES + 1),
    ]);
    expect(plan?.files.map((f) => f.path)).toEqual(["ok.png"]);
    expect(plan?.skipped).toBe(4);
  });
});

describe("expandZips", () => {
  test("should_name_a_zip_without_a_top_folder_after_the_zip", async () => {
    const plan = planImport(await expandZips([zip("Lab report.zip", { "main.typ": "= Hi", "fig.png": "png" })]));
    expect(plan?.title).toBe("Lab report");
    expect(plan?.files.map((f) => f.path)).toEqual(["fig.png"]);
    expect(strFromU8(await plan!.main.read())).toBe("= Hi");
  });

  test("should_keep_a_zips_own_top_folder_and_skip_mac_metadata", async () => {
    const entries = await expandZips([
      zip("download.zip", { "Paper/main.typ": "x", "Paper/refs.bib": "y", "__MACOSX/Paper/._main.typ": "z" }),
    ]);
    const plan = planImport(entries);
    expect(plan?.title).toBe("Paper");
    expect(plan?.files.map((f) => f.path)).toEqual(["refs.bib"]);
  });

  test("should_leave_a_mycel_files_manifest_and_thumbnail_out", async () => {
    const plan = planImport(
      await expandZips([
        zip("Notes.mycel", { "main.typ": "x", "mycel.json": "{}", ".mycel/thumbnail.png": "png", "fig.png": "y" }),
      ]),
    );
    expect(plan?.files.map((f) => f.path)).toEqual(["fig.png"]);
  });

  test("should_import_several_loose_files_together", () => {
    const plan = planImport([file("notes.typ"), file("photo.png")]);
    expect(plan?.title).toBe("notes");
    expect(plan?.files.map((f) => f.path)).toEqual(["photo.png"]);
  });
});

describe("exportArchive", () => {
  test("should_export_a_document_without_files_as_typ", () => {
    const out = exportArchive("My notes!", "= Hi", []);
    expect(out.name).toBe("My notes.typ");
    expect(strFromU8(out.bytes)).toBe("= Hi");
  });

  test("should_zip_the_document_with_its_files", () => {
    const out = exportArchive("Paper", '#image("assets/a.png")', [
      { path: "assets/a.png", data: new Uint8Array([1, 2]) },
    ]);
    expect(out.name).toBe("Paper.zip");
    const entries = unzipSync(out.bytes);
    expect(Object.keys(entries).sort()).toEqual(["Paper/assets/a.png", "Paper/main.typ"]);
    expect(strFromU8(entries["Paper/main.typ"])).toBe('#image("assets/a.png")');
    expect([...entries["Paper/assets/a.png"]]).toEqual([1, 2]);
  });

  test("should_fall_back_to_document_for_an_empty_title", () => {
    expect(fileStem("***")).toBe("document");
  });
});

describe(".mycel files", () => {
  const png = new Uint8Array([137, 80, 78, 71]);
  const pkg = { spec: "@preview/demo:0.1.0", files: [{ path: "typst.toml", data: strToU8("[package]") }, { path: "lib.typ", data: strToU8("#let x = 1") }] };

  test("export_should_bundle_source_files_packages_and_a_manifest", () => {
    const file = exportBundle("Thesis", "= Hi", [{ path: "fig.png", data: png }], [pkg]);
    const entries = unzipSync(file.bytes);
    expect(file.name).toBe("Thesis.mycel");
    expect(Object.keys(entries).sort()).toEqual([
      "fig.png",
      "main.typ",
      "mycel.json",
      "packages/preview/demo/0.1.0/lib.typ",
      "packages/preview/demo/0.1.0/typst.toml",
    ]);
    expect(JSON.parse(strFromU8(entries["mycel.json"]!))).toMatchObject({ format: "mycel", version: 1, main: "main.typ", packages: ["@preview/demo:0.1.0"] });
  });

  test("export_should_not_repeat_a_package_the_page_already_carries", () => {
    const carried = { path: "packages/preview/demo/0.1.0/lib.typ", data: strToU8("#let x = 2") };
    const entries = unzipSync(exportBundle("T", "x", [carried], [pkg]).bytes);
    expect(strFromU8(entries["packages/preview/demo/0.1.0/lib.typ"]!)).toBe("#let x = 2");
    expect(entries["packages/preview/demo/0.1.0/typst.toml"]).toBeUndefined();
  });

  test("unpack_should_give_back_title_source_and_files_without_the_manifest", () => {
    const bytes = exportBundle("My thesis", "= Hi", [{ path: "fig.png", data: png }], [pkg]).bytes;
    const unpacked = unpackBundle("/home/me/My thesis.mycel", bytes);
    expect(unpacked.title).toBe("My thesis");
    expect(unpacked.source).toBe("= Hi");
    expect(unpacked.files.map((f) => f.path).sort()).toEqual(["fig.png", "packages/preview/demo/0.1.0/lib.typ", "packages/preview/demo/0.1.0/typst.toml"]);
  });

  test("export_should_store_the_thumbnail_in_its_own_folder_and_name_it_in_the_manifest", () => {
    const entries = unzipSync(exportBundle("T", "x", [{ path: "thumbnail.png", data: png }], [], new Uint8Array([1, 2, 3])).bytes);
    expect([...entries[".mycel/thumbnail.png"]!]).toEqual([1, 2, 3]);
    // The page's own file of that name is kept: the thumbnail doesn't take its place.
    expect([...entries["thumbnail.png"]!]).toEqual([...png]);
    expect(JSON.parse(strFromU8(entries["mycel.json"]!)).thumbnail).toBe(".mycel/thumbnail.png");
    // Stored, not deflated: the PNG's bytes appear as they are in the zip.
    const bytes = exportBundle("T", "x", [], [], new Uint8Array([9, 8, 7, 6, 5, 4])).bytes;
    expect(Buffer.from(bytes).includes(Buffer.from([9, 8, 7, 6, 5, 4]))).toBe(true);
    expect(JSON.parse(strFromU8(unzipSync(exportBundle("T", "x", [], []).bytes)["mycel.json"]!)).thumbnail).toBeUndefined();
  });

  test("unpack_should_leave_out_the_thumbnail_and_export_should_not_carry_an_old_one", () => {
    const bytes = exportBundle("T", "x", [{ path: "fig.png", data: png }], [], new Uint8Array([1]));
    const unpacked = unpackBundle("T.mycel", bytes.bytes);
    expect(unpacked.files.map((f) => f.path)).toEqual(["fig.png"]);
    const stale = exportBundle("T", "x", [{ path: ".mycel/thumbnail.png", data: png }], []);
    expect(unzipSync(stale.bytes)[".mycel/thumbnail.png"]).toBeUndefined();
  });

  test("unpack_should_fall_back_to_main_typ_and_the_file_name", () => {
    const bytes = zipSync({ "main.typ": strToU8("Body"), "mycel.json": strToU8("not json") });
    expect(unpackBundle("notes.mycel", bytes)).toMatchObject({ title: "notes", source: "Body", files: [] });
  });
});
