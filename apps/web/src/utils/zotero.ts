/**
 * Zotero libraries, from two sources with the same API:
 *
 * - **zotero.org** (api.zotero.org, which allows browser requests): connect
 *   with an API key. The key is sent only as a header and kept in its own
 *   localStorage entry on this device, never in pages or workspace files.
 * - **The Zotero app** on this computer (Zotero 7's local API on port 23119),
 *   desktop only: Zotero refuses requests from browsers, so the Tauri shell
 *   makes them (`zotero_local_get`). Needs no key, only Zotero's "Allow other
 *   applications on this computer to communicate with Zotero".
 *
 * Search a library, then turn picked items into BibTeX entries for the page.
 */
import { formatBibtex, pastedEntries } from "@mycel/editor";
import { invoke } from "@tauri-apps/api/core";

const API = "https://api.zotero.org";
const STORAGE = "mycel:zotero";

/** A library one can read: the user's own or a group's. */
export interface ZoteroLibrary {
  /** The API path prefix: `users/123` (`users/0` in the app) or `groups/456`. */
  path: string;
  name: string;
}

export type ZoteroSource = "web" | "app";

export interface ZoteroConnection {
  source: ZoteroSource;
  /** zotero.org only; empty for the app. */
  apiKey: string;
  /** The zotero.org user; empty for the app. */
  username: string;
  libraries: ZoteroLibrary[];
}

/** One search result. */
export interface ZoteroItem {
  /** Zotero's item key (unique within its library). */
  id: string;
  title: string;
  /** "Smith et al." */
  creators: string;
  year: string;
  /** The citation key the entry gets: the item's own `citationKey` if Typst can cite it, else Zotero's BibTeX key. */
  key: string;
  bibtex: string;
}

export interface ZoteroSearch {
  items: ZoteroItem[];
  /** Whether more items match than were fetched. */
  more: boolean;
}

/**
 * Fields Zotero exports that no bibliography style prints, or that are private:
 * `file` holds paths on this computer (the app exports them) and `annote` the
 * user's own notes. `urldate` is kept: Typst prints it as "Accessed".
 */
const DROPPED = new Set(["abstract", "keywords", "file", "annote"]);
/** A key Typst accepts after `@` (as in the source dialog). */
const KEY = /^[\p{L}\p{N}_][\p{L}\p{N}_:.-]*$/u;
/** Items that aren't works one can cite. */
const NOT_CITABLE = new Set(["note", "attachment", "annotation"]);

/** The stored zotero.org connection. */
export function loadZotero(): ZoteroConnection | null {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE) ?? "null") as ZoteroConnection | null;
    // Stored before there were two sources: no `source`.
    return stored?.apiKey && Array.isArray(stored.libraries) && stored.libraries.length ? { ...stored, source: "web" } : null;
  } catch {
    return null;
  }
}

export function saveZotero(connection: ZoteroConnection | null) {
  try {
    if (connection) localStorage.setItem(STORAGE, JSON.stringify(connection));
    else localStorage.removeItem(STORAGE);
  } catch {
    // Private windows and blocked storage: the connection lasts until the page closes.
  }
}

/** An answer from either source. */
interface Answer {
  status: number;
  total: number | null;
  retryAfter: string | null;
  body: string;
}

async function fetchWeb(apiKey: string, path: string, signal?: AbortSignal): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(`${API}/${path}`, {
      headers: { "Zotero-API-Key": apiKey, "Zotero-API-Version": "3" },
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error("Couldn't reach zotero.org. Check the connection.");
  }
  const total = response.headers.get("Total-Results");
  return {
    status: response.status,
    total: total === null ? null : Number(total),
    retryAfter: response.headers.get("Retry-After") ?? response.headers.get("Backoff"),
    body: await response.text(),
  };
}

async function fetchApp(path: string, signal?: AbortSignal): Promise<Answer> {
  let answer: { status: number; totalResults: number | null; body: string };
  try {
    answer = await invoke("zotero_local_get", { path });
  } catch (error) {
    const message = String(error);
    throw new Error(
      /isn't running/.test(message)
        ? "The Zotero app isn't running. Start it, or connect to zotero.org instead."
        : `Couldn't read from the Zotero app: ${message}`,
    );
  }
  // The shell can't be stopped mid-request; a cancelled search ignores the answer.
  signal?.throwIfAborted();
  return { status: answer.status, total: answer.totalResults, retryAfter: null, body: answer.body };
}

async function get(connection: Pick<ZoteroConnection, "source" | "apiKey">, path: string, signal?: AbortSignal): Promise<Answer> {
  const answer = connection.source === "app" ? await fetchApp(path, signal) : await fetchWeb(connection.apiKey, path, signal);
  if (answer.status >= 200 && answer.status < 300) return answer;
  if (connection.source === "app" && answer.status === 403) {
    throw new Error(
      'Zotero\'s local API is off. In Zotero, open Settings → Advanced and tick "Allow other applications on this computer to communicate with Zotero".',
    );
  }
  if (answer.status === 403) throw new Error("Zotero refused the key. Check that it exists and can read the library.");
  if (answer.status === 429 || answer.status === 503) {
    throw new Error(`Zotero is busy. Try again${answer.retryAfter ? ` in ${answer.retryAfter} seconds` : " shortly"}.`);
  }
  if (connection.source === "app" && answer.status === 404) throw new Error("The Zotero app has no local API. It needs Zotero 7 or newer.");
  throw new Error(`Zotero answered ${answer.status}.`);
}

/** Check a zotero.org API key and list the libraries it can read. */
export async function connectZotero(apiKey: string, signal?: AbortSignal): Promise<ZoteroConnection> {
  const web = { source: "web" as const, apiKey: apiKey.trim() };
  const info = JSON.parse((await get(web, "keys/current", signal)).body) as {
    userID: number;
    username: string;
    access?: { user?: { library?: boolean }; groups?: Record<string, { library?: boolean }> };
  };
  const libraries: ZoteroLibrary[] = [];
  if (info.access?.user?.library) libraries.push({ path: `users/${info.userID}`, name: "My Library" });
  if (info.access?.groups && Object.values(info.access.groups).some((g) => g.library)) {
    const groups = JSON.parse((await get(web, `users/${info.userID}/groups?limit=100`, signal)).body) as {
      id: number;
      data: { name: string };
    }[];
    for (const group of groups) {
      const access = info.access.groups[String(group.id)] ?? info.access.groups.all;
      if (access?.library) libraries.push({ path: `groups/${group.id}`, name: group.data.name });
    }
  }
  if (!libraries.length) throw new Error("This key can't read any library. Give it read access to your library.");
  return { ...web, username: info.username, libraries };
}

/** Reach the Zotero app on this computer (desktop) and list its libraries: the user's and its groups. */
export async function connectZoteroApp(signal?: AbortSignal): Promise<ZoteroConnection> {
  const app = { source: "app" as const, apiKey: "" };
  const groups = JSON.parse((await get(app, "users/0/groups", signal)).body) as { id: number; data: { name: string } }[];
  return {
    ...app,
    username: "",
    libraries: [{ path: "users/0", name: "My Library" }, ...groups.map((g) => ({ path: `groups/${g.id}`, name: g.data.name }))],
  };
}

/** The key in a BibTeX entry's head (`@article{key,`). */
function bibtexKey(bibtex: string): string {
  return /@\w+\s*[{(]\s*([^,\s]+)\s*,/.exec(bibtex)?.[1] ?? "";
}

/** Search a library's top-level items by title, creator and year; the newest edits first when `query` is empty. */
export async function searchZotero(
  connection: ZoteroConnection,
  library: string,
  query: string,
  signal?: AbortSignal,
): Promise<ZoteroSearch> {
  const params = new URLSearchParams({ format: "json", include: "data,bibtex", limit: "25", itemType: "-attachment" });
  if (query.trim()) params.set("q", query.trim());
  else params.set("sort", "dateModified");
  const answer = await get(connection, `${library}/items/top?${params}`, signal);
  const rows = JSON.parse(answer.body) as {
    key: string;
    meta?: { creatorSummary?: string; parsedDate?: string };
    data: { itemType: string; title?: string; citationKey?: string };
    bibtex?: string;
  }[];
  const items = rows
    .filter((row) => !NOT_CITABLE.has(row.data.itemType) && row.bibtex?.includes("@"))
    .map((row) => {
      const bibtex = (row.bibtex ?? "").trim();
      const own = row.data.citationKey?.trim() ?? "";
      return {
        id: row.key,
        title: row.data.title || "Untitled",
        creators: row.meta?.creatorSummary ?? "",
        year: row.meta?.parsedDate?.slice(0, 4) ?? "",
        key: KEY.test(own) ? own : bibtexKey(bibtex),
        bibtex,
      };
    });
  // Zotero counts standalone notes too, so only "more than fetched" is reliable.
  return { items, more: (answer.total ?? 0) > rows.length };
}

/**
 * Picked items as entries for the page: new ones as BibTeX (without the
 * fields no style prints), and items whose key the page already has cited
 * by that key instead of added twice.
 */
export function zoteroEntries(items: readonly ZoteroItem[], taken: ReadonlySet<string>): { text: string; keys: string[] } {
  const keys: string[] = [];
  const texts: string[] = [];
  const used = new Set(taken);
  for (const item of items) {
    if (taken.has(item.key)) {
      keys.push(item.key);
      continue;
    }
    const renamed = item.bibtex.replace(/(@\w+\s*[{(]\s*)[^,\s]+/, (_, head: string) => head + item.key);
    for (const entry of pastedEntries(renamed, used)) {
      used.add(entry.key);
      keys.push(entry.key);
      texts.push(formatBibtex(entry.key, { type: entry.type, fields: [...entry.fields].filter(([name]) => !DROPPED.has(name)) }));
    }
  }
  return { text: texts.join("\n\n"), keys };
}
