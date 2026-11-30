<script setup lang="ts">
/**
 * Template options: a modal form for the named arguments of the document's
 * template function (`#show: ieee.with(title: .., ..)`), generated from the
 * function's signature. Values are Typst code; an empty field means "use the
 * template's default".
 */
import type { TemplateAttr } from "@mycel/editor";
import type { FunctionInfo } from "@mycel/engine";
import { computed, ref, useId } from "vue";

const props = defineProps<{
  template: TemplateAttr;
  /** The template function's signature, or `undefined` while it loads. */
  signature: FunctionInfo | undefined;
}>();
const emit = defineEmits<{ save: [args: TemplateAttr["args"]] }>();

const id = useId();
const dialog = ref<HTMLDialogElement>();
/** Field values by parameter name, filled when the dialog opens. */
const values = ref<Record<string, string>>({});

const params = computed(() =>
  (props.signature?.params ?? []).filter(
    (p): p is typeof p & { name: string } => p.kind === "named" && p.name !== null,
  ),
);

/**
 * Parameters with a multi-line field: content (`[...]`) and long values.
 * Decided when the dialog opens, so a field never swaps element (and loses
 * focus) while the user types.
 */
const multiline = ref(new Set<string>());

function open() {
  const current: Record<string, string> = {};
  for (const arg of props.template.args) if (arg.name) current[arg.name] = arg.value;
  values.value = current;
  multiline.value = new Set(
    params.value
      .filter((p) => (current[p.name] ?? p.default ?? "").startsWith("[") || (current[p.name]?.length ?? 0) > 60)
      .map((p) => p.name),
  );
  dialog.value?.showModal();
}

function onClose() {
  const el = dialog.value;
  if (!el) return;
  const choice = el.returnValue;
  // Esc sets no value; browsers differ on clearing the previous one.
  el.returnValue = "";
  if (choice !== "save") return;
  const known = new Set(params.value.map((p) => p.name));
  // Keep positional args and named args the signature doesn't list (from a
  // newer template version, or a `..rest` sink); then the form's, in order.
  const kept = props.template.args.filter((arg) => !arg.name || !known.has(arg.name));
  const edited = params.value
    .map((p) => ({ name: p.name, value: (values.value[p.name] ?? "").trim() }))
    .filter((arg) => arg.value !== "");
  emit("save", [...kept, ...edited]);
}

defineExpose({ open });
</script>

<template>
  <dialog ref="dialog" class="template-options" :aria-labelledby="`${id}-title`" @close="onClose">
    <form method="dialog">
      <h1 :id="`${id}-title`">Template options</h1>
      <p class="template-package">
        <code>#show: {{ template.name }}.with(..)</code> from <code>{{ template.package }}</code>
      </p>
      <p v-if="!signature" role="status">Loading the template's parameters…</p>
      <p v-else-if="!params.length">This template has no named options.</p>
      <p v-if="signature?.docs" class="template-docs">{{ signature.docs.split("\n")[0] }}</p>
      <div v-for="(p, i) in params" :key="p.name" class="field">
        <label :for="`${id}-${i}`">{{ p.name }}</label>
        <textarea
          v-if="multiline.has(p.name)"
          :id="`${id}-${i}`"
          v-model="values[p.name]"
          :name="p.name"
          rows="2"
          :autofocus="i === 0"
          autocapitalize="none"
          autocorrect="off"
          spellcheck="false"
          :aria-describedby="p.default ? `${id}-${i}-default` : undefined"
        />
        <input
          v-else
          :id="`${id}-${i}`"
          v-model="values[p.name]"
          :name="p.name"
          type="text"
          autocapitalize="none"
          autocorrect="off"
          spellcheck="false"
          enterkeyhint="done"
          :autofocus="i === 0"
          :aria-describedby="p.default ? `${id}-${i}-default` : undefined"
        />
        <small v-if="p.default" :id="`${id}-${i}-default`" class="hint">
          Default: <code>{{ p.default }}</code>
        </small>
      </div>
      <p class="hint">Values are Typst code, e.g. <code>[My title]</code> or <code>"de"</code>. Leave a field empty for the default.</p>
      <div class="dialog-actions">
        <button type="submit" value="cancel" formnovalidate>Cancel</button>
        <button type="submit" value="save" class="primary">Save options</button>
      </div>
    </form>
  </dialog>
</template>
