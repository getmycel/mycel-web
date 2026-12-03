import { describe, expect, test } from "bun:test";
import { refusingOwnHost } from "../src/own-host";

const everything = () => true;

describe("refusingOwnHost", () => {
  test("should refuse the page's own host when the page is served from a real host", () => {
    const allows = refusingOwnHost("cloud.example.org", everything);
    expect(allows("cloud.example.org")).toBe(false);
    expect(allows("CLOUD.example.org")).toBe(false);
  });

  test("should allow other hosts the wrapped check allows", () => {
    const allows = refusingOwnHost("cloud.example.org", (host) => host === "api.github.com");
    expect(allows("api.github.com")).toBe(true);
    expect(allows("packages.typst.org")).toBe(false);
    expect(allows("files.cloud.example.org")).toBe(false);
  });

  test("should leave loopback pages unrestricted for development", () => {
    for (const page of ["localhost", "127.0.0.1", "[::1]"]) {
      expect(refusingOwnHost(page, everything)(page)).toBe(true);
    }
  });
});
