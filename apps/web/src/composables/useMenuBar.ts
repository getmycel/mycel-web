/**
 * The desktop menu bar can be hidden (View › Hide Menu Bar, Ctrl+M;
 * `src-tauri/src/menu.rs` `bar`), on Linux and Windows. While it is:
 *
 * - Alt alone shows it for one use; choosing an item, a click in the page or
 *   Alt again hides it.
 * - Ctrl+M brings it back for good.
 * - Its shortcut keys reach the page instead of the menu (GTK fires a menu's
 *   accelerators only while the bar is drawn), so they are run here.
 *
 * A key the menu took never reaches the page, so handling one here can't run
 * a command twice.
 */
import { onBeforeUnmount, onMounted } from "vue";
import { isTauriDesktop } from "../connect";

/** The menu's accelerators (`menu.rs`): physical key, Shift held, menu item id. */
const KEYS: readonly [code: string, shift: boolean, id: string][] = [
  ["KeyN", false, "new-page"],
  ["KeyO", false, "open"],
  ["KeyS", false, "save"],
  ["KeyS", true, "save-as"],
  ["KeyW", false, "close-window"],
  ["KeyQ", false, "quit"],
];

const mac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);

/** Whether this app can hide its menu bar (the desktop app, not on macOS). */
export const canHideMenuBar = () => isTauriDesktop() && !mac;

export interface MenuBarOptions {
  /** Run a menu item's id as if it was chosen in the menu bar. */
  run(id: string): void;
}

export function useMenuBar(options: MenuBarOptions) {
  if (!canHideMenuBar()) return { show: async () => {} };
  const glue = import("../desktop");
  /** Set while Alt is down with no other key pressed since. */
  let altAlone = false;
  let peeking = false;

  async function show() {
    await (await glue).showMenuBar();
    peeking = false;
  }

  function onKeydown(event: KeyboardEvent) {
    altAlone = event.key === "Alt" && !event.ctrlKey && !event.shiftKey && !event.metaKey && !event.repeat;
    if (event.defaultPrevented || !event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.code === "KeyM" && !event.shiftKey) {
      event.preventDefault();
      void show();
      return;
    }
    const entry = KEYS.find(([code, shift]) => code === event.code && shift === event.shiftKey);
    if (!entry) return;
    // Reaching the page means the menu didn't take the key: it's hidden.
    event.preventDefault();
    options.run(entry[2]);
  }

  async function onKeyup(event: KeyboardEvent) {
    if (event.key !== "Alt" || !altAlone) return;
    altAlone = false;
    peeking = await (await glue).peekMenuBar();
  }

  function onPointerdown() {
    altAlone = false;
    if (!peeking) return;
    peeking = false;
    void glue.then((m) => m.endMenuBarPeek());
  }

  // Alt with the window losing focus (Alt+Tab) isn't Alt alone.
  const onBlur = () => (altAlone = false);

  onMounted(() => {
    addEventListener("keydown", onKeydown, true);
    addEventListener("keyup", onKeyup, true);
    addEventListener("pointerdown", onPointerdown, true);
    addEventListener("blur", onBlur);
  });
  onBeforeUnmount(() => {
    removeEventListener("keydown", onKeydown, true);
    removeEventListener("keyup", onKeyup, true);
    removeEventListener("pointerdown", onPointerdown, true);
    removeEventListener("blur", onBlur);
  });

  return { show };
}
