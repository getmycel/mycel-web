/**
 * Updates of the desktop app (`src-tauri/src/update.rs`): a quiet check
 * shortly after start, Help › Check for Updates… on demand, and the update
 * itself (download, ask about unsaved changes, install and restart).
 *
 * Outside the Tauri desktop app this does nothing: the web app updates with
 * its service worker and the phone apps through their stores.
 */
import { onBeforeUnmount, readonly, shallowRef } from "vue";
import { isTauriDesktop } from "../connect";
import type { AvailableUpdate } from "../desktop";

export type UpdatePhase = "available" | "downloading" | "installing";

export interface AppUpdateOptions {
  /** Before installing: true when nothing is unsaved, or the user restarts anyway. */
  confirmUnsaved(action: string): Promise<boolean>;
  /** Show `text` in the status line and announce it. */
  notify(text: string): void;
  /** Milliseconds after start before the quiet check (default 10 s, off the startup path). */
  delay?: number;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function useAppUpdate(options: AppUpdateOptions) {
  const glue = isTauriDesktop() ? import("../desktop") : undefined;
  /** The newer version found, until it is installed or set aside. */
  const available = shallowRef<AvailableUpdate>();
  const phase = shallowRef<UpdatePhase>();

  /**
   * Look for a newer version. A quiet check reports nothing and ignores errors
   * (offline, no release host yet, a dev build); a manual one says what it found.
   */
  async function check(manual: boolean) {
    if (!glue) return;
    if (phase.value === "downloading" || phase.value === "installing") return;
    try {
      const found = await (await glue).checkUpdate();
      available.value = found ?? undefined;
      phase.value = found ? "available" : undefined;
      if (manual && !found) options.notify(`Mycel ${__APP_VERSION__} is the latest version.`);
    } catch (error) {
      if (manual) options.notify(`Couldn't check for updates: ${message(error)}`);
    }
  }

  /** Download the found update, then (after the unsaved-changes question) install it and restart. */
  async function update() {
    if (!glue || phase.value !== "available") return;
    const m = await glue;
    try {
      phase.value = "downloading";
      await m.downloadUpdate();
      // Asked after the download, right before nothing can be saved any more.
      if (!(await options.confirmUnsaved("Restart"))) {
        phase.value = "available";
        return;
      }
      phase.value = "installing";
      await m.installUpdate();
    } catch (error) {
      phase.value = "available";
      options.notify(`Couldn't update Mycel: ${message(error)}`);
    }
  }

  /** Hide the notice until the next start or manual check. */
  function later() {
    if (phase.value === "available") phase.value = undefined;
  }

  if (glue) {
    const timer = setTimeout(() => void check(false), options.delay ?? 10_000);
    onBeforeUnmount(() => clearTimeout(timer));
  }

  return {
    active: !!glue,
    available: readonly(available),
    phase: readonly(phase),
    check,
    update,
    later,
  };
}
