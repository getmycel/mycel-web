/** Uploading packages: manifests, planning, packing and starter imports. */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { gunzipSync, strFromU8, strToU8 } from "fflate";
import { pinLocalImports, planPackage, readManifest, tarGz } from "../src/utils/packages";
import type { ImportEntry } from "../src/utils/projectFiles";

const MANIFEST = `[package]
name = "thesis"
version = "0.2.1"
entrypoint = "src/lib.typ"
description = "A \\"thesis\\" template" # comment
keywords = ["a", "b"]

[template]
path = "template"
entrypoint = 'main.typ'
thumbnail = "thumbnail.png"
`;

const entry = (path: string, text = "x"): ImportEntry => {
  const data = strToU8(text) as Uint8Array<ArrayBuffer>;
  return { path, size: data.length, read: async () => data };
};

/** The files of a `.tar.gz`, read back with a minimal ustar parser. */
function untar(archive: Uint8Array): Record<string, string> {
  const tar = gunzipSync(archive);
  const files: Record<string, string> = {};
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) break;
    const field = (from: number, len: number) => strFromU8(header.subarray(from, from + len)).replace(/\0.*$/s, "");
    const prefix = field(345, 155);
    const name = (prefix ? `${prefix}/` : "") + field(0, 100);
    const size = parseInt(field(124, 12), 8);
    files[name] = strFromU8(tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

describe("readManifest", () => {
  test("should_read_package_and_template_keys", () => {
    expect(readManifest(MANIFEST)).toEqual({
      name: "thesis",
      version: "0.2.1",
      entrypoint: "src/lib.typ",
      description: 'A "thesis" template',
      template: { path: "template", entrypoint: "main.typ", thumbnail: "thumbnail.png" },
    });
  });

  test("should_refuse_a_manifest_without_a_version", () => {
    expect(() => readManifest('[package]\nname = "x"\nentrypoint = "lib.typ"\n')).toThrow("needs name, version");
  });

  test("should_refuse_an_invalid_name", () => {
    expect(() => readManifest('[package]\nname = "My Thesis"\nversion = "1.0.0"\nentrypoint = "a.typ"\n')).toThrow("valid Typst package name");
  });
});

describe("planPackage", () => {
  test("should_root_the_package_at_its_typst_toml_and_skip_clutter", async () => {
    const plan = await planPackage([
      entry("repo/typst.toml", MANIFEST),
      entry("repo/src/lib.typ"),
      entry("repo/thumbnail.png"),
      entry("repo/.git/HEAD"),
      entry("repo/.github/workflows/release.yml"),
      entry("repo/.gitignore"),
      entry("other/readme.md"),
    ]);
    expect(plan.spec).toBe("@local/thesis:0.2.1");
    expect(plan.files.map((f) => f.path).sort()).toEqual(["src/lib.typ", "thumbnail.png", "typst.toml"]);
    expect([plan.thumbnail?.path, plan.skipped]).toEqual(["repo/thumbnail.png", 4]);
  });

  test("should_refuse_files_without_a_manifest", async () => {
    await expect(planPackage([entry("main.typ")])).rejects.toThrow("no typst.toml");
  });

  test("should_refuse_a_missing_entrypoint", async () => {
    await expect(planPackage([entry("typst.toml", MANIFEST)])).rejects.toThrow("entrypoint src/lib.typ is missing");
  });
});

describe("tarGz", () => {
  test("should_pack_files_that_read_back_unchanged", () => {
    const long = `${"deep/".repeat(30)}file.typ`;
    const archive = tarGz([
      { path: "typst.toml", data: strToU8(MANIFEST) },
      { path: long, data: strToU8("#let x = 1") },
    ]);
    expect(untar(archive)).toEqual({ "typst.toml": MANIFEST, [long]: "#let x = 1" });
  });

  test("should_give_the_same_bytes_for_the_same_files", () => {
    const files = [{ path: "a.typ", data: strToU8("a") }];
    expect(tarGz(files)).toEqual(tarGz(files));
  });
});

describe("pinLocalImports", () => {
  test("should_point_the_starter_at_the_stored_version", () => {
    const source = '#import "@local/thesis:0.2.0": thesis\n#import "@local/other:1.0.0": x\n';
    expect(pinLocalImports(source, "@local/thesis:0.2.1")).toBe(
      '#import "@local/thesis:0.2.1": thesis\n#import "@local/other:1.0.0": x\n',
    );
  });

  test("should_point_a_universe_starter_at_the_library_copy", () => {
    // A template prepared for Typst Universe imports itself from `@preview`, where it may not be yet.
    const source = '#import "@preview/laurea-templates-unofficial:0.3.1": thesis\n#import "@preview/cetz:0.3.4": canvas\n';
    expect(pinLocalImports(source, "@local/laurea-templates-unofficial:0.3.1")).toBe(
      '#import "@local/laurea-templates-unofficial:0.3.1": thesis\n#import "@preview/cetz:0.3.4": canvas\n',
    );
  });
});

// The Laurea template the feature was asked for, when it's checked out next to this repo.
const LAUREA = join(process.env.HOME ?? "", "dev/git/work/laurea-templates");
describe.if(existsSync(join(LAUREA, "typst.toml")))("the laurea-templates package", () => {
  test("should_plan_as_a_template_with_its_thumbnail", async () => {
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        return statSync(full).isDirectory() ? walk(full) : [full];
      });
    const entries = walk(LAUREA).map((full) => {
      const data = readFileSync(full) as Uint8Array<ArrayBuffer>;
      return { path: `laurea-templates/${relative(LAUREA, full)}`, size: data.length, read: async () => data };
    });
    const plan = await planPackage(entries);
    expect([plan.manifest.template?.entrypoint, Boolean(plan.thumbnail)]).toEqual(["main.typ", true]);
    expect(plan.files.some((f) => f.path.startsWith(".git/"))).toBe(false);
  });
});
