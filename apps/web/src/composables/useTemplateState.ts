/**
 * Template header state: the document's template, its function signature,
 * slash-menu helpers, and the Universe gallery catalog.
 */
import { templateFunctionItem, type TemplateAttr } from "@mycel/editor";
import type { FunctionInfo, TemplateEntry } from "@mycel/engine";
import type { Editor } from "@tiptap/vue-3";
import { computed, ref, shallowRef, type ComputedRef, type Ref, type ShallowRef } from "vue";
import { DEFAULT_ARGS_ATTR, defaultTemplateAttr, defaultTemplateSignature } from "../default-template";
import type { FromWorker, ToWorker } from "../protocol";

export interface TemplateState {
  /** Opaque document attribute: shallow to avoid `postMessage` DataCloneError. */
  template: ShallowRef<TemplateAttr | null>;
  functions: ShallowRef<FunctionInfo[]>;
  signature: ComputedRef<FunctionInfo | undefined>;
  /**
   * What the options form edits: the document's template, or Mycel's default
   * template (with the page's options for it) when there is none.
   */
  optionsTemplate: ComputedRef<TemplateAttr>;
  optionsSignature: ComputedRef<FunctionInfo | undefined>;
  slashItems: ComputedRef<ReturnType<typeof templateFunctionItem>[]>;
  catalog: ShallowRef<TemplateEntry[] | undefined>;
  catalogError: Ref<string | undefined>;
  /** When the shown catalog was saved, if it's the cached copy (offline). */
  catalogSavedAt: ShallowRef<number | undefined>;
  /** Sync from the editor and request the package's functions when it changes. */
  sync(editor: Editor | undefined): void;
  reset(): void;
  handleFunctions(message: Extract<FromWorker, { type: "functions" }>): void;
  handleCatalog(message: Extract<FromWorker, { type: "catalog" }>): void;
  loadCatalog(): void;
  saveArgs(args: TemplateAttr["args"], editor: Editor | undefined): void;
}

/** Create template state with `send` used for function and catalog requests. */
export function useTemplateState(
  send: (message: ToWorker) => void,
): TemplateState {
  const template = shallowRef<TemplateAttr | null>(null);
  const defaultArgs = shallowRef<TemplateAttr["args"] | null>(null);
  const functions = shallowRef<FunctionInfo[]>([]);
  const catalog = shallowRef<TemplateEntry[] | undefined>(undefined);
  const catalogError = ref<string>();
  const catalogSavedAt = shallowRef<number>();
  let catalogLoading = false;

  const signature = computed(() =>
    functions.value.find((f) => f.name === template.value?.name),
  );
  const optionsTemplate = computed(() => template.value ?? defaultTemplateAttr(defaultArgs.value));
  const optionsSignature = computed(() => (template.value ? signature.value : defaultTemplateSignature));
  /** Everything but the template function itself and `_private` names. */
  const slashItems = computed(() =>
    functions.value
      .filter((f) => f.name !== template.value?.name && !f.name.startsWith("_"))
      .map(templateFunctionItem),
  );

  function sync(editor: Editor | undefined) {
    const next =
      (editor?.state.doc.attrs.template as
        | TemplateAttr
        | null
        | undefined) ?? null;
    defaultArgs.value =
      (editor?.state.doc.attrs[DEFAULT_ARGS_ATTR] as TemplateAttr["args"] | null | undefined) ?? null;
    const previous = template.value?.package;
    template.value = next;
    if (next?.package === previous) return;
    functions.value = [];
    if (next) send({ type: "functions", spec: next.package });
  }

  function reset() {
    template.value = null;
    defaultArgs.value = null;
    functions.value = [];
  }

  function handleFunctions(message: Extract<FromWorker, { type: "functions" }>) {
    if (message.spec === template.value?.package)
      functions.value = message.functions;
  }

  function handleCatalog(message: Extract<FromWorker, { type: "catalog" }>) {
    // The cached copy while the network answers: show it if nothing is shown
    // yet; a shown list (and its offline note) stays until the final answer.
    if (message.refreshing) {
      catalog.value ??= message.templates;
      return;
    }
    catalogLoading = false;
    catalogError.value = message.error;
    if (message.error) return;
    catalog.value = message.templates;
    catalogSavedAt.value = message.savedAt;
  }

  /**
   * Load the catalog once; after a failure or from the offline copy, every
   * call tries again (the gallery calls it when it opens).
   */
  function loadCatalog() {
    if (catalogLoading || (catalog.value && catalogSavedAt.value === undefined)) return;
    catalogLoading = true;
    // A failed load shows "Loading…" again; a cached copy stays on screen.
    catalogError.value = undefined;
    send({ type: "catalog" });
  }

  function saveArgs(args: TemplateAttr["args"], editor: Editor | undefined) {
    // Without a template the options belong to the default template.
    const [key, value] = template.value
      ? ["template", { ...template.value, args } satisfies TemplateAttr]
      : [DEFAULT_ARGS_ATTR, args.length ? args : null];
    // `setContent` doesn't touch doc attributes, and y-tiptap won't sync them.
    editor
      ?.chain()
      .command(({ tr }) => {
        tr.setDocAttribute(key, value);
        return true;
      })
      .run();
  }

  return {
    template,
    functions,
    signature,
    optionsTemplate,
    optionsSignature,
    slashItems,
    catalog,
    catalogError,
    catalogSavedAt,
    sync,
    reset,
    handleFunctions,
    handleCatalog,
    loadCatalog,
    saveArgs,
  };
}
