/**
 * Template header state of one pane's document: its template, its function
 * signature and slash-menu helpers. The gallery's catalog is app-wide
 * (`useTemplateCatalog`).
 */
import { templateFunctionItem, templateWithArgs, type TemplateAttr } from "@mycel/editor";
import type { FunctionInfo } from "@mycel/engine";
import type { Editor } from "@tiptap/vue-3";
import { computed, shallowRef, type ComputedRef, type ShallowRef } from "vue";
import { DEFAULT_ARGS_ATTR, defaultTemplateAttr, defaultTemplateSignature } from "../default-template";
import { type TopBlock, ownsLayout } from "../utils/ownLayout";
import type { FromWorker, ToWorker } from "../protocol";

export interface TemplateState {
  /** Opaque document attribute: shallow to avoid `postMessage` DataCloneError. */
  template: ShallowRef<TemplateAttr | null>;
  functions: ShallowRef<FunctionInfo[]>;
  signature: ComputedRef<FunctionInfo | undefined>;
  /**
   * The document has no template header but sets up its own layout
   * (`ownsLayout`), so Mycel's default template and its options don't apply.
   */
  ownLayout: ShallowRef<boolean>;
  /**
   * What the options form edits: the document's template, or Mycel's default
   * template (with the page's options for it) when there is none.
   */
  optionsTemplate: ComputedRef<TemplateAttr>;
  optionsSignature: ComputedRef<FunctionInfo | undefined>;
  slashItems: ComputedRef<ReturnType<typeof templateFunctionItem>[]>;
  /** Sync from the editor and request the package's functions when it changes. */
  sync(editor: Editor | undefined): void;
  reset(): void;
  handleFunctions(message: Extract<FromWorker, { type: "functions" }>): void;
  saveArgs(args: TemplateAttr["args"], editor: Editor | undefined): void;
  /** Replace the template header's setup statements (see `TemplateAttr.preamble`). */
  savePreamble(preamble: string[], importAt: number, editor: Editor | undefined): void;
}

/** Create template state with `send` used for function requests. */
export function useTemplateState(
  send: (message: ToWorker) => void,
): TemplateState {
  const template = shallowRef<TemplateAttr | null>(null);
  const defaultArgs = shallowRef<TemplateAttr["args"] | null>(null);
  const functions = shallowRef<FunctionInfo[]>([]);
  const ownLayout = shallowRef(false);

  const signature = computed(() =>
    functions.value.find((f) => f.name === template.value?.name),
  );
  const optionsTemplate = computed(() => template.value ?? defaultTemplateAttr(defaultArgs.value));
  const optionsSignature = computed(() => (template.value ? signature.value : defaultTemplateSignature));
  /**
   * The template package's own functions, but not the template function
   * itself, `_private` names, or what it passes on from other packages
   * (a template importing fontawesome with `*` would list every icon).
   */
  const slashItems = computed(() =>
    functions.value
      .filter((f) => f.name !== template.value?.name && !f.name.startsWith("_") && !f.reexported)
      .map((f) => templateFunctionItem(f, template.value?.module)),
  );

  function sync(editor: Editor | undefined) {
    const next =
      (editor?.state.doc.attrs.template as
        | TemplateAttr
        | null
        | undefined) ?? null;
    const top: TopBlock[] = [];
    editor?.state.doc.forEach((node) => top.push({ type: node.type.name, attrs: node.attrs }));
    ownLayout.value = !next && ownsLayout(top);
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
    ownLayout.value = false;
    defaultArgs.value = null;
    functions.value = [];
  }

  function handleFunctions(message: Extract<FromWorker, { type: "functions" }>) {
    if (message.spec === template.value?.package)
      functions.value = message.functions;
  }

  function saveArgs(args: TemplateAttr["args"], editor: Editor | undefined) {
    // Without a template the options belong to the default template.
    const [key, value] = template.value
      ? ["template", templateWithArgs(template.value, args)]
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

  function savePreamble(preamble: string[], importAt: number, editor: Editor | undefined) {
    if (!template.value) return;
    const next: TemplateAttr = { ...template.value, preamble, importAt };
    editor
      ?.chain()
      .command(({ tr }) => {
        tr.setDocAttribute("template", next);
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
    ownLayout,
    slashItems,
    sync,
    reset,
    handleFunctions,
    saveArgs,
    savePreamble,
  };
}
