import { afterEach, describe, expect, mock, test } from "bun:test";

/** What the desktop shell's `zotero_local_get` answers, by path without the query. */
let appAnswers: Record<string, { status: number; totalResults: number | null; body: string } | string> = {};
const appCalls: string[] = [];
mock.module("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: { path: string }) => {
    if (command !== "zotero_local_get") throw new Error(`unexpected command ${command}`);
    appCalls.push(args.path);
    const answer = appAnswers[args.path.split("?")[0]];
    if (answer === undefined) return { status: 404, totalResults: null, body: "Not found" };
    if (typeof answer === "string") throw answer;
    return answer;
  },
}));
const { connectZotero, connectZoteroApp, searchZotero, zoteroEntries } = await import("../src/utils/zotero");
type ZoteroItem = import("../src/utils/zotero").ZoteroItem;

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answer requests by path; record the headers and URLs sent. */
function mockFetch(routes: Record<string, { status?: number; body: unknown; headers?: Record<string, string> }>) {
  const calls: { url: string; headers: Headers }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: new Headers(init?.headers) });
    const path = new URL(url).pathname.slice(1);
    const route = routes[path];
    if (!route) return new Response("Not found", { status: 404 });
    return new Response(JSON.stringify(route.body), { status: route.status ?? 200, headers: route.headers });
  }) as typeof fetch;
  return calls;
}

const article = `
@article{mann_peloponnesian_2008,
\ttitle = {The {Peloponnesian} {War}},
\tabstract = {Long text no style prints.},
\tkeywords = {a, b},
\tannote = {My private note},
\tfile = {PDF:/home/me/Zotero/storage/X/a.pdf},
\tjournal = {Journal of Library Metadata},
\tauthor = {Mann, T.},
\tmonth = aug,
\tyear = {2008},
}
`;

describe("connectZotero", () => {
  test("should list the user's library and readable groups when the key has access", async () => {
    const calls = mockFetch({
      "keys/current": {
        body: { userID: 7, username: "ada", access: { user: { library: true }, groups: { all: { library: true } } } },
      },
      "users/7/groups": { body: [{ id: 42, data: { name: "Lab" } }] },
    });
    const connection = await connectZotero(" secret ");
    expect(connection).toEqual({
      source: "web",
      apiKey: "secret",
      username: "ada",
      libraries: [
        { path: "users/7", name: "My Library" },
        { path: "groups/42", name: "Lab" },
      ],
    });
    // The key goes in a header, never in the URL.
    expect(calls.every((c) => c.headers.get("Zotero-API-Key") === "secret" && !c.url.includes("secret"))).toBe(true);
  });

  test("should say the key was refused when Zotero answers 403", async () => {
    mockFetch({ "keys/current": { status: 403, body: "Forbidden" } });
    await expect(connectZotero("bad")).rejects.toThrow(/refused the key/);
  });

  test("should fail when the key can read no library", async () => {
    mockFetch({ "keys/current": { body: { userID: 7, username: "ada", access: {} } } });
    await expect(connectZotero("k")).rejects.toThrow(/can't read any library/);
  });
});

describe("searchZotero", () => {
  const connection = { source: "web" as const, apiKey: "k", username: "ada", libraries: [{ path: "users/7", name: "My Library" }] };

  test("should return citable items with their keys, and say when more match", async () => {
    const calls = mockFetch({
      "users/7/items/top": {
        headers: { "Total-Results": "40" },
        body: [
          { key: "A", meta: { creatorSummary: "Mann", parsedDate: "2008-08" }, data: { itemType: "journalArticle", title: "War" }, bibtex: article },
          { key: "B", meta: {}, data: { itemType: "book", title: "Pinned", citationKey: "pinned2020" }, bibtex: "@book{zotero_key_2020,\n}" },
          { key: "C", meta: {}, data: { itemType: "note" }, bibtex: "" },
          // A pinned key Typst can't cite falls back to Zotero's.
          { key: "D", meta: {}, data: { itemType: "book", title: "Bad", citationKey: "has space" }, bibtex: "@book{zotero_bad,\n}" },
        ],
      },
    });
    const found = await searchZotero(connection, "users/7", "war");
    expect(found.more).toBe(true);
    expect(found.items.map((i) => [i.id, i.key, i.creators, i.year])).toEqual([
      ["A", "mann_peloponnesian_2008", "Mann", "2008"],
      ["B", "pinned2020", "", ""],
      ["D", "zotero_bad", "", ""],
    ]);
    const url = new URL(calls[0].url);
    expect(url.searchParams.get("q")).toBe("war");
    expect(url.searchParams.get("include")).toBe("data,bibtex");
  });

  test("should list the newest edits when the query is empty", async () => {
    const calls = mockFetch({ "users/7/items/top": { body: [] } });
    await searchZotero(connection, "users/7", "  ");
    const url = new URL(calls[0].url);
    expect(url.searchParams.has("q")).toBe(false);
    expect(url.searchParams.get("sort")).toBe("dateModified");
  });

  test("should mention the wait when Zotero is rate limiting", async () => {
    mockFetch({ "users/7/items/top": { status: 429, body: "", headers: { "Retry-After": "30" } } });
    await expect(searchZotero(connection, "users/7", "x")).rejects.toThrow(/in 30 seconds/);
  });
});

describe("zoteroEntries", () => {
  const item = (key: string, bibtex = article): ZoteroItem => ({ id: key, title: "", creators: "", year: "", key, bibtex });

  test("should drop fields no style prints and use the item's key", () => {
    const { text, keys } = zoteroEntries([item("mann2008")], new Set());
    expect(keys).toEqual(["mann2008"]);
    expect(text).toStartWith("@article{mann2008,");
    expect(text).toContain("journal = {Journal of Library Metadata}");
    expect(text).toContain("month = {8}");
    expect(text).not.toContain("abstract");
    expect(text).not.toContain("keywords");
    expect(text).not.toContain("private note");
    expect(text).not.toContain("/home/me");
  });

  test("should cite a work the page already has instead of adding it again", () => {
    const { text, keys } = zoteroEntries([item("mann2008")], new Set(["mann2008"]));
    expect(text).toBe("");
    expect(keys).toEqual(["mann2008"]);
  });

  test("should give distinct keys to two new works that share one", () => {
    const { keys } = zoteroEntries([item("same"), item("same")], new Set());
    expect(keys).toEqual(["same", "sameb"]);
  });
});

describe("the Zotero app", () => {
  afterEach(() => {
    appAnswers = {};
    appCalls.length = 0;
  });

  test("should list the app's own library and its groups", async () => {
    appAnswers["users/0/groups"] = { status: 200, totalResults: 1, body: JSON.stringify([{ id: 42, data: { name: "Lab" } }]) };
    const connection = await connectZoteroApp();
    expect(connection.source).toBe("app");
    expect(connection.libraries).toEqual([
      { path: "users/0", name: "My Library" },
      { path: "groups/42", name: "Lab" },
    ]);
  });

  test("should say how to turn the local API on when Zotero answers 403", async () => {
    appAnswers["users/0/groups"] = { status: 403, totalResults: null, body: "Local API is not enabled" };
    await expect(connectZoteroApp()).rejects.toThrow(/Allow other applications on this computer/);
  });

  test("should say Zotero isn't running when the shell can't reach it", async () => {
    appAnswers["users/0/groups"] = "Zotero isn't running";
    await expect(connectZoteroApp()).rejects.toThrow(/isn't running/);
  });

  test("should search through the shell, never fetch", async () => {
    globalThis.fetch = (() => {
      throw new Error("fetch called");
    }) as unknown as typeof fetch;
    appAnswers["users/0/items/top"] = {
      status: 200,
      totalResults: 1,
      body: JSON.stringify([{ key: "A", meta: { creatorSummary: "Mann" }, data: { itemType: "book", title: "War" }, bibtex: article }]),
    };
    const app = { source: "app" as const, apiKey: "", username: "", libraries: [{ path: "users/0", name: "My Library" }] };
    const found = await searchZotero(app, "users/0", "war");
    expect(found).toEqual({ items: [expect.objectContaining({ id: "A", key: "mann_peloponnesian_2008" })], more: false });
    expect(appCalls[0]).toStartWith("users/0/items/top?");
  });
});
