import { describe, expect, test } from "bun:test";
import { projectsIn, referencedTypst, resolveIn, skipped } from "../src/utils/folderScan";

const file = (rel: string, text: string) => ({ rel, text: async () => text });

describe("resolveIn", () => {
  test("resolves a path next to the folder", () => {
    expect(resolveIn("thesis", "chapters/a.typ")).toBe("thesis/chapters/a.typ");
  });
  test("follows .. inside the folder", () => {
    expect(resolveIn("a/b", "../c.typ")).toBe("a/c.typ");
  });
  test("refuses a path that climbs out", () => {
    expect(resolveIn("", "../evil.typ")).toBeUndefined();
  });
  test("treats a leading slash as the folder's root", () => {
    expect(resolveIn("a/b", "/lib/x.typ")).toBe("lib/x.typ");
  });
});

describe("referencedTypst", () => {
  test("finds included and imported .typ files and skips packages", () => {
    const source = '#import "@preview/x:1.0.0": *\n#import "lib/style.typ": *\n#include "part.typ"\n#image("a.png")';
    expect(referencedTypst(source, "")).toEqual(["lib/style.typ", "part.typ"]);
  });
});

describe("skipped", () => {
  test("skips hidden and build folders", () => {
    expect(skipped(".git")).toBe(true);
    expect(skipped("node_modules")).toBe(true);
    expect(skipped("chapters")).toBe(false);
  });
});

describe("projectsIn", () => {
  // The same folder as project.rs's scan_folder_should_find_main_folders_and_loose_documents.
  test("lists main folders and documents nothing else includes", async () => {
    const projects = await projectsIn(
      "root",
      ["thesis/main.typ"],
      [
        file("notes/todo.typ", "= Todo"),
        file("report.typ", '#import "lib/style.typ": *\n#include "part.typ"'),
        file("part.typ", "Part"),
        file("lib/style.typ", "#let x = 1"),
      ],
    );
    expect(projects).toEqual([
      { rel: "notes/todo.typ", title: "todo" },
      { rel: "report.typ", title: "report" },
      { rel: "thesis/main.typ", title: "thesis" },
    ]);
  });

  test("names a main.typ at the top after the folder", async () => {
    expect(await projectsIn("My thesis", ["main.typ"], [])).toEqual([{ rel: "main.typ", title: "My thesis" }]);
  });

  test("keeps a document whose text can't be read", async () => {
    const broken = { rel: "a.typ", text: () => Promise.reject(new Error("gone")) };
    expect(await projectsIn("root", [], [broken])).toEqual([{ rel: "a.typ", title: "a" }]);
  });
});
