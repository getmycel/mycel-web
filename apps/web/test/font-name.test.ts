/** Reading a font file's family name. */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fontFamilyName } from "../src/utils/fontName";

const FONTS = join(import.meta.dir, "../public/fonts");

describe("fontFamilyName", () => {
  test("should_read_the_family_of_the_default_fonts", () => {
    const file = readdirSync(FONTS).find((name) => name.startsWith("LibertinusSerif-Regular"));
    expect(file && fontFamilyName(new Uint8Array(readFileSync(join(FONTS, file))))).toBe("Libertinus Serif");
  });

  test("should_give_nothing_for_other_bytes", () => {
    expect(fontFamilyName(new Uint8Array([1, 2, 3]))).toBeUndefined();
  });
});
