/**
 * Embed mode: the app at `/embed` edits one `.typ` or `.mycel` file that
 * the page framing it hands over, e.g. the OpenCloud app in
 * `integrations/opencloud`. Everything is kept in memory: a framed copy
 * must never read or write the workspace this browser keeps for the
 * normal app, which lives on the same origin.
 *
 * The messages (`window.postMessage`, every one tagged `mycel: 1`):
 *
 * - embed → host `ready`: the app is listening; send `load`.
 * - host → embed `load { name, source, readOnly }`: a `.typ` file to edit.
 * - host → embed `load { name, bytes, readOnly }`: a `.mycel` file (a zip,
 *   as an `ArrayBuffer`) to edit, with the files and packages it carries.
 * - embed → host `changed { source }` (a `.typ`) or `changed { bytes }` (a
 *   `.mycel`): the file's new contents. The original contents again when
 *   the edits were undone, so the host sees the file unchanged.
 * - embed → host `save`: the user asked to save (Ctrl+S or the menu);
 *   a `changed` with the latest contents comes right before it.
 * - host → embed `status { dirty }`: whether the host has unsaved changes.
 *
 * Optional, for a host that keeps more documents (OpenCloud):
 *
 * - host → embed `documents { items }`: the user's other documents, shown
 *   in the sidebar (which stays hidden until a host sends this).
 * - embed → host `open { id }`: open document `id` (one of `items`) in place
 *   of this one. The host asks about unsaved changes.
 * - embed → host `create { kind }`: create a new `.typ` or `.mycel` document
 *   (where is up to the host) and open it.
 * - embed → host `title { text }`: the document's title, after `load` and
 *   whenever it changes: its template's `title:` argument, or without a
 *   template its first `= heading`; "" without one (`documentTitle`). A host
 *   may name the file after it.
 * - host → embed `renamed { name }`: the host renamed the file.
 * - embed → host `rename { name }`: the user renamed the file (by its name in
 *   the header); `name` keeps the file's extension. The host renames it and
 *   answers `renamed`, or tells the user why not; nothing changes until then.
 */

/** One of the host's documents, as the sidebar lists it. */
export interface EmbedDocument {
  id: string;
  name: string;
  /** Where it is and when it changed, as the host words it. */
  detail?: string;
  /** The file open in this embed. */
  current?: boolean;
}

/** What `create` makes. */
export type EmbedNewKind = "typ" | "mycel";

/** Whether this is the embed entry (`/embed` or `/embed.html`). */
export const embedded = /\/embed(\.html)?\/?$/.test(location.pathname);

export type ToEmbed =
  | { mycel: 1; type: "load"; name: string; source: string; bytes?: undefined; readOnly?: boolean }
  | { mycel: 1; type: "load"; name: string; bytes: ArrayBuffer; source?: undefined; readOnly?: boolean }
  | { mycel: 1; type: "status"; dirty: boolean }
  | { mycel: 1; type: "documents"; items: EmbedDocument[] }
  | { mycel: 1; type: "renamed"; name: string };

export type FromEmbed =
  | { mycel: 1; type: "ready" }
  | { mycel: 1; type: "changed"; source: string }
  | { mycel: 1; type: "changed"; bytes: ArrayBuffer }
  | { mycel: 1; type: "save" }
  | { mycel: 1; type: "open"; id: string }
  | { mycel: 1; type: "create"; kind: EmbedNewKind }
  | { mycel: 1; type: "title"; text: string }
  | { mycel: 1; type: "rename"; name: string };

function isDocument(item: unknown): item is EmbedDocument {
  if (typeof item !== "object" || item === null) return false;
  const d = item as Record<string, unknown>;
  return (
    typeof d.id === "string" &&
    typeof d.name === "string" &&
    (d.detail === undefined || typeof d.detail === "string") &&
    (d.current === undefined || typeof d.current === "boolean")
  );
}

/** Whether `data` is a message for the embed, with fields of the right types. */
export function isToEmbed(data: unknown): data is ToEmbed {
  if (typeof data !== "object" || data === null) return false;
  const m = data as Record<string, unknown>;
  if (m.mycel !== 1) return false;
  if (m.type === "load") {
    // Exactly one of `source` (a `.typ`) and `bytes` (a `.mycel`).
    const contents =
      typeof m.source === "string"
        ? m.bytes === undefined
        : m.source === undefined && m.bytes instanceof ArrayBuffer;
    return typeof m.name === "string" && contents && (m.readOnly === undefined || typeof m.readOnly === "boolean");
  }
  if (m.type === "documents") return Array.isArray(m.items) && m.items.every(isDocument);
  if (m.type === "renamed") return typeof m.name === "string" && m.name !== "";
  return m.type === "status" && typeof m.dirty === "boolean";
}
