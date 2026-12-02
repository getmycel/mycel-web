/** Removing the white paper from page SVGs for block crops. */
import { describe, expect, test } from "bun:test";
import { withoutWhitePaper } from "../src/utils/pageSvg";

const open = '<svg viewBox="0 0 100 80" width="100pt" height="80pt" xmlns="http://www.w3.org/2000/svg">';
const paper = (fill: string) => `<path fill="${fill}" fill-rule="nonzero" d="M 0 0v 80h 100v -80Z "/>`;
const ink = '<g class="typst-text"><path d="M 1 1"/></g></svg>';

describe("withoutWhitePaper", () => {
  test("should_drop_the_white_page_fill_and_keep_the_ink", () => {
    const { svg, transparent } = withoutWhitePaper(open + paper("#ffffff") + ink);
    expect(svg).toBe(open + ink);
    expect(transparent).toBe(true);
  });

  test("should_keep_a_coloured_page_fill", () => {
    const original = open + paper("#fdf6e3") + ink;
    expect(withoutWhitePaper(original)).toEqual({ svg: original, transparent: false });
  });

  test("should_leave_a_white_shape_that_is_not_the_first_element", () => {
    const original = `${open}<g></g>${paper("#ffffff")}${ink}`;
    expect(withoutWhitePaper(original).transparent).toBe(false);
  });

  test("should_handle_fractional_page_sizes", () => {
    const a4 = '<path fill="#ffffff" fill-rule="nonzero" d="M 0 0v 841.8898h 595.2756v -841.8898Z "/>';
    expect(withoutWhitePaper(open + a4 + ink).svg).toBe(open + ink);
  });
});
