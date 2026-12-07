/**
 * The app's commands in one place: their ids (the desktop menu bar's ids,
 * `src-tauri/src/menu.rs`), labels, where they belong and how menus group
 * them. The page menu (⋯), the workspace menu (Mycel ▾) and the native menu
 * handler all read this, so a command has one id and one label everywhere.
 *
 * Scope decides the home: `page` commands act on the open page (⋯ and the
 * native Page/File menus), `workspace` ones on the whole workspace and
 * `app` ones on the app itself (both in the workspace menu).
 */
import type { MenuItem } from "./components/ui/ActionMenu.vue";

export type CommandScope = "page" | "workspace" | "app";

export interface Command {
  id: string;
  label: string;
  scope: CommandScope;
  /** Shortcut shown next to the label (not bound here). */
  keys?: string;
  danger?: boolean;
  /** Only in the desktop app (they need its file access). */
  desktop?: boolean;
}

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = mac ? "⌘" : "Ctrl+";

export const COMMANDS = {
  "template-options": { id: "template-options", label: "Template options…", scope: "page" },
  files: { id: "files", label: "Files…", scope: "page" },
  "export-pdf": { id: "export-pdf", label: "Export PDF", scope: "page" },
  "export-html": { id: "export-html", label: "Export HTML", scope: "page" },
  "export": { id: "export", label: "Export…", scope: "page" },
  "export-mycel": { id: "export-mycel", label: "Export .mycel", scope: "page" },
  "close-file": { id: "close-file", label: "Close file", scope: "page", desktop: true },
  "show-in-folder": { id: "show-in-folder", label: "Show in folder", scope: "page", desktop: true },
  "copy-into-workspace": { id: "copy-into-workspace", label: "Copy into workspace", scope: "page", desktop: true },
  "export-typst": { id: "export-typst", label: "Export .typ", scope: "page" },
  "export-to-folder": { id: "export-to-folder", label: "Export to folder…", scope: "page" },
  save: { id: "save", label: "Save to file", scope: "page", keys: `${mod}S`, desktop: true },
  "save-as": { id: "save-as", label: "Save as…", scope: "page", keys: `${mod}${mac ? "⇧" : "Shift+"}S`, desktop: true },
  star: { id: "star", label: "Star", scope: "page" },
  delete: { id: "delete", label: "Delete page…", scope: "page", danger: true },
  library: { id: "library", label: "Library…", scope: "workspace" },
  fonts: { id: "fonts", label: "Fonts…", scope: "workspace" },
  plugins: { id: "plugins", label: "Plugins…", scope: "workspace" },
  shortcuts: { id: "shortcuts", label: "Keyboard shortcuts", scope: "app", keys: `${mod}/` },
  about: { id: "about", label: "About Mycel", scope: "app" },
  // Only in the desktop Help menu: the web app updates with its service worker.
  "check-updates": { id: "check-updates", label: "Check for updates…", scope: "app", desktop: true },
  // Only while the desktop menu bar can be hidden (Linux and Windows): brings it back.
  "show-menu-bar": { id: "show-menu-bar", label: "Show menu bar", scope: "app", keys: `${mod}M`, desktop: true },
} as const satisfies Record<string, Command>;

export type CommandId = keyof typeof COMMANDS;

/** Menu items for `groups` of command ids, separated between groups; `hide` leaves some out. */
export function menuItems(groups: readonly (readonly CommandId[])[], hide: (command: Command) => boolean = () => false): MenuItem[] {
  const items: MenuItem[] = [];
  for (const group of groups) {
    const shown = group.map((id): Command => COMMANDS[id]).filter((command) => !hide(command));
    shown.forEach((command, index) =>
      items.push({
        id: command.id,
        label: command.label,
        danger: command.danger,
        keys: command.keys,
        separatorBefore: index === 0 && items.length > 0,
      }),
    );
  }
  return items;
}

/**
 * The page menu (⋯): page settings, export, destructive last. Saving lives
 * in the desktop File menu (with its shortcuts), starring next to the title.
 */
export const PAGE_MENU: readonly (readonly CommandId[])[] = [
  ["template-options", "files"],
  ["export", "export-to-folder"],
  ["delete"],
];

/**
 * The page menu of an open file (a page that is a working copy of a file on
 * disk): no Delete, since closing it never touches the file.
 */
export const FILE_MENU: readonly (readonly CommandId[])[] = [
  ["template-options", "files"],
  ["save", "export"],
  ["show-in-folder", "copy-into-workspace"],
  ["close-file"],
];

/** The workspace menu (Mycel ▾): the workspace's library, then the app. */
export const WORKSPACE_MENU: readonly (readonly CommandId[])[] = [["library"], ["shortcuts", "show-menu-bar", "about"]];
