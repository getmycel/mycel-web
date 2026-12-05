<script setup lang="ts">
/**
 * Template options: a modal form for the named arguments of the document's
 * template function (`#show: ieee.with(title: .., ..)`), generated from the
 * function's signature. Content options (`[My title]`) are edited as text
 * with Typst markup, everything else as Typst code; an empty field means
 * "use the template's default".
 */
import { type TemplateAttr, templateShowLabel, unwrapContent, wrapContent } from "@mycel/editor";
import type { FunctionInfo } from "@mycel/engine";
import { computed, ref, useId } from "vue";
import type { OptionParam } from "../../default-template";

const props = defineProps<{
  template: TemplateAttr;
  /** The template function's signature, or `undefined` while it loads. */
  signature: FunctionInfo | undefined;
  /** The document sets up its own layout (`ownsLayout`): explain instead of a form. */
  ownLayout?: boolean;
}>();
const emit = defineEmits<{ save: [args: TemplateAttr["args"]] }>();
/** The `#show:` rule in short: `ieee.with(..)`, or `doc => ieee(..)` for a closure. */
const showLabel = computed(() => templateShowLabel(props.template));

/** How a field edits its value. */
interface Field {
  name: string;
  /** `text`: the markup inside a content block; `code`: any Typst code. */
  mode: "text" | "code";
  multiline: boolean;
  /** The default as shown to the user (without brackets for text fields). */
  shownDefault: string | null;
  /** One line on what it does, when the template says. */
  docs?: string;
  /** Typical values, offered while typing. */
  suggestions?: readonly string[];
}

const id = useId();
const dialog = ref<HTMLDialogElement>();
/** Field values by parameter name, filled when the dialog opens. */
const values = ref<Record<string, string>>({});
/**
 * Decided when the dialog opens, so a field never swaps element (and loses
 * focus) or mode while the user types.
 */
const fields = ref<Field[]>([]);

const params = computed(() =>
  (props.signature?.params ?? []).filter(
    (p: OptionParam): p is OptionParam & { name: string } => p.kind === "named" && p.name !== null,
  ),
);

function open() {
  const current: Record<string, string> = {};
  for (const arg of props.template.args) if (arg.name) current[arg.name] = arg.value;
  const shown: Record<string, string> = {};
  fields.value = params.value.map((p) => {
    const value = current[p.name];
    const defaultText = p.default === null ? undefined : unwrapContent(p.default);
    // Content when the current value is, or when unset and the default is.
    const text = value === undefined ? defaultText !== undefined : unwrapContent(value) !== undefined;
    const display = value === undefined ? "" : text ? (unwrapContent(value) ?? "") : value;
    shown[p.name] = display;
    return {
      name: p.name,
      mode: text ? "text" : "code",
      multiline: display.length > 60 || display.includes("\n"),
      shownDefault: text && defaultText !== undefined ? defaultText : p.default,
      docs: p.docs,
      suggestions: p.suggestions,
    } satisfies Field;
  });
  values.value = shown;
  dialog.value?.showModal();
}

function onClose() {
  const el = dialog.value;
  if (!el) return;
  const choice = el.returnValue;
  // Esc sets no value; browsers differ on clearing the previous one.
  el.returnValue = "";
  if (choice !== "save") return;
  const known = new Set(fields.value.map((f) => f.name));
  // Keep positional args and named args the signature doesn't list (from a
  // newer template version, or a `..rest` sink); then the form's, in order.
  const kept = props.template.args.filter((arg) => !arg.name || !known.has(arg.name));
  const edited = fields.value.flatMap((f) => {
    const raw = values.value[f.name] ?? "";
    if (raw.trim() === "") return [];
    return [{ name: f.name, value: f.mode === "text" ? wrapContent(raw.trim()) : raw.trim() }];
  });
  emit("save", [...kept, ...edited]);
}

defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    class="template-options m-auto max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] overflow-auto rounded-xl border border-line bg-surface p-5 text-ink [&:modal]:[overscroll-behavior:contain] [&::backdrop]:overflow-hidden [&::backdrop]:bg-black/40 [&::backdrop]:[overscroll-behavior:contain]"
    :aria-labelledby="`${id}-title`"
    @close="onClose"
  >
    <form method="dialog">
      <h1 :id="`${id}-title`" class="m-0 mb-1 text-xl">Template options</h1>
      <p v-if="ownLayout" class="template-own-layout m-0 mb-2">
        This document sets up its own layout with <code class="font-mono text-[0.9em]">#show:</code> or
        <code class="font-mono text-[0.9em]">#set page</code> in its body, so Mycel's default template isn't used
        and there are no options to set here. Edit those blocks to change the layout.
      </p>
      <template v-else>
      <p class="template-package m-0 mb-2 text-muted">
        <code class="font-mono text-[0.9em]">#show: {{ showLabel }}</code> <template v-if="template.package">from <code class="font-mono text-[0.9em]">{{ template.package }}</code></template><template v-else>(Mycel's default template)</template>
      </p>
      <p v-if="!signature" role="status">Loading the template's parameters…</p>
      <p v-else-if="!params.length">This template has no named options.</p>
      <p v-if="signature?.docs" class="template-docs m-0 mb-4 text-muted">{{ signature.docs.split("\n")[0] }}</p>
      <!-- One row per option: name and help on the left, the value on the
           right, as wide as its value. Prose (content) options get a full row. -->
      <div
        v-for="(f, i) in fields"
        :key="f.name"
        class="field grid items-center gap-x-4 gap-y-1 border-t border-line py-2.5"
        :class="f.mode === 'text' || f.multiline ? '' : 'grid-cols-[minmax(0,1fr)_auto]'"
        :data-mode="f.mode"
      >
        <div class="min-w-0">
          <label :for="`${id}-${i}`" class="block font-semibold">{{ f.name }}</label>
          <small :id="`${id}-${i}-hint`" class="hint block text-[0.85rem] text-muted">
            {{ f.docs ?? (f.mode === "text" ? "Text with Typst markup (*bold*, _emphasis_)." : "") }}
            <template v-if="f.shownDefault">Default: <code class="font-mono text-[0.9em]">{{ f.shownDefault }}</code></template>
          </small>
        </div>
        <!-- Text fields hold prose, so keep the browser's text correction. -->
        <textarea
          v-if="f.multiline"
          :id="`${id}-${i}`"
          v-model="values[f.name]"
          :name="f.name"
          rows="3"
          :autofocus="i === 0"
          v-bind="f.mode === 'code' ? { autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' } : {}"
          :aria-describedby="`${id}-${i}-hint`"
          class="min-h-target resize-y rounded-md border border-muted bg-canvas px-2 py-1.5 text-[max(1rem,1em)] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          :class="f.mode === 'text' ? '[font-family:inherit]' : 'font-mono'"
        />
        <input
          v-else
          :id="`${id}-${i}`"
          v-model="values[f.name]"
          :name="f.name"
          type="text"
          enterkeyhint="done"
          :autofocus="i === 0"
          :placeholder="f.mode === 'code' ? (f.shownDefault ?? undefined) : undefined"
          :list="f.suggestions ? `${id}-${i}-list` : undefined"
          :size="f.mode === 'code' ? 10 : undefined"
          v-bind="f.mode === 'code' ? { autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' } : {}"
          :aria-describedby="`${id}-${i}-hint`"
          class="min-h-target rounded-md border border-muted bg-canvas px-2 py-1.5 text-[max(1rem,1em)] text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          :class="
            f.mode === 'text'
              ? '[font-family:inherit]'
              : 'min-w-[8ch] max-w-[min(18rem,60vw)] justify-self-end font-mono [field-sizing:content]'
          "
        />
        <datalist v-if="f.suggestions" :id="`${id}-${i}-list`">
          <option v-for="s in f.suggestions" :key="s" :value="s" />
        </datalist>
      </div>
      <p class="hint text-[0.85rem] text-muted">Leave a field empty for the template's default.</p>
      </template>
      <div class="dialog-actions mt-4 flex justify-end gap-2">
        <button
          type="submit"
          value="cancel"
          formnovalidate
          class="min-h-target cursor-pointer rounded-md border border-line bg-transparent px-4 py-2 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {{ ownLayout ? "Close" : "Cancel" }}
        </button>
        <button
          v-if="!ownLayout"
          type="submit"
          value="save"
          class="primary min-h-target cursor-pointer rounded-md border border-accent bg-accent px-4 py-2 text-on-accent [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Save options
        </button>
      </div>
    </form>
  </dialog>
</template>
