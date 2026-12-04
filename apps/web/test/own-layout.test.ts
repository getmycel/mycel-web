/** Which documents lay themselves out, so the default template stays out of them. */
import { describe, expect, test } from "bun:test";
import { ownsLayout } from "../src/utils/ownLayout";

const raw = (source: string) => ({ type: "rawTypst", attrs: { source } });
const para = { type: "paragraph", attrs: null };

describe("ownsLayout", () => {
  test("ownsLayout should be true when a template is applied without a recognised header", () => {
    // ilm-style: a `#set` between the import and the show breaks header detection.
    const blocks = [raw('#import "@preview/ilm:1.4.1": *\n#set text(lang: "en")'), raw("#show: ilm.with(title: [T])"), para];
    expect(ownsLayout(blocks)).toBe(true);
  });

  test("ownsLayout should be true for a closure show rule after a comment", () => {
    const blocks = [raw('// Setup\n#import "template.typ": conf'), raw("#show: doc => conf(title: [T], doc)")];
    expect(ownsLayout(blocks)).toBe(true);
  });

  test("ownsLayout should be true when the document sets the page", () => {
    expect(ownsLayout([raw('#set page(paper: "a5")'), para])).toBe(true);
  });

  test("ownsLayout should be false for a show rule in a document that imports nothing", () => {
    expect(ownsLayout([raw("#show: columns.with(2)"), para])).toBe(false);
  });

  test("ownsLayout should be false for selector show rules", () => {
    expect(ownsLayout([raw('#import "@preview/x:0.1.0": y'), raw("#show heading: set text(red)")])).toBe(false);
  });

  test("ownsLayout should ignore commented-out rules and non-raw blocks", () => {
    const blocks = [raw('#import "@preview/x:0.1.0": y\n// #show: y'), { type: "codeBlock", attrs: { source: "#set page()" } }];
    expect(ownsLayout(blocks)).toBe(false);
  });
});
