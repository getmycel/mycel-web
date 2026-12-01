/**
 * Typst Universe's template catalog for the gallery, app-wide. Any pane's
 * engine can fetch it (the engine host keeps an offline copy); the pane
 * hands the answers here.
 */
import type { TemplateEntry } from "@mycel/engine";
import { shallowRef, type ShallowRef } from "vue";
import type { FromWorker, ToWorker } from "../protocol";

export interface TemplateCatalog {
  catalog: Readonly<ShallowRef<readonly TemplateEntry[] | undefined>>;
  error: Readonly<ShallowRef<string | undefined>>;
  /** When the shown catalog was saved, if it's the cached copy (offline). */
  savedAt: Readonly<ShallowRef<number | undefined>>;
  /**
   * Load the catalog once; after a failure or from the offline copy, every
   * call tries again (the gallery calls it when it opens).
   */
  load(): void;
  handle(message: Extract<FromWorker, { type: "catalog" }>): void;
  /** The engine asked closed before answering: the next `load` asks again. */
  abandon(): void;
}

/** `send` reaches an engine to fetch the catalog with (the focused pane's). */
export function useTemplateCatalog(send: (message: ToWorker) => void): TemplateCatalog {
  const catalog = shallowRef<readonly TemplateEntry[]>();
  const error = shallowRef<string>();
  const savedAt = shallowRef<number>();
  let loading = false;

  function handle(message: Extract<FromWorker, { type: "catalog" }>) {
    // The cached copy while the network answers: show it if nothing is shown
    // yet; a shown list (and its offline note) stays until the final answer.
    if (message.refreshing) {
      catalog.value ??= message.templates;
      return;
    }
    loading = false;
    error.value = message.error;
    if (message.error) return;
    catalog.value = message.templates;
    savedAt.value = message.savedAt;
  }

  function load() {
    if (loading || (catalog.value && savedAt.value === undefined)) return;
    loading = true;
    // A failed load shows "Loading…" again; a cached copy stays on screen.
    error.value = undefined;
    send({ type: "catalog" });
  }

  return { catalog, error, savedAt, load, handle, abandon: () => (loading = false) };
}
