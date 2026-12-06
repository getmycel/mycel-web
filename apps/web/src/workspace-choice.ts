/**
 * Which workspace this device shows (`WorkspaceRegistry` in `@mycel/store`).
 * Switching reloads the app, so the choice is read once, at start.
 *
 * Settings kept in `localStorage` that name pages (the last page, the
 * panes' layout, expanded folders) are per workspace: `workspaceKey` adds
 * the workspace's id to their key. The first workspace keeps the plain
 * keys, so nothing it had before is lost.
 */
import type { WorkspaceEntry } from "@mycel/store";

const CHOSEN = "mycel:workspace";

/** The chosen workspace's id and storage prefix, as last saved. */
interface Chosen {
  id: string;
  prefix: string;
}

function read(): Chosen | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(CHOSEN) ?? "null") as Partial<Chosen> | null;
    return typeof value?.id === "string" && typeof value.prefix === "string" ? { id: value.id, prefix: value.prefix } : undefined;
  } catch {
    return undefined;
  }
}

const chosen = read();

/** The id of the workspace chosen when the app started, if one was. */
export function chosenWorkspaceId(): string | undefined {
  return chosen?.id;
}

/** `key` for the workspace the app started in. */
export function workspaceKey(key: string): string {
  return chosen?.prefix ? `${key}@${chosen.id}` : key;
}

/**
 * Drop the `localStorage` settings of deleted workspace `entry` (the keys
 * `workspaceKey` gave it). The first workspace's plain keys are left: no
 * other workspace reads them, and they name only pages that are gone.
 */
export function forgetWorkspace(entry: WorkspaceEntry): void {
  if (!entry.prefix) return;
  try {
    const suffix = `@${entry.id}`;
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) if (key?.endsWith(suffix)) localStorage.removeItem(key);
  } catch {}
}

/** Remember `entry` as the workspace to show (from the next start). */
export function chooseWorkspace(entry: WorkspaceEntry): void {
  try {
    localStorage.setItem(CHOSEN, JSON.stringify({ id: entry.id, prefix: entry.prefix }));
  } catch {}
}
