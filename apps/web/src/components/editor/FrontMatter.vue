<script setup lang="ts">
/**
 * The front matter above the document: the template arguments the page sets
 * (title, author, abstract, …) as fields, under a line naming the template. Templates build their title page,
 * abstract and table of contents from these, so without this they only show
 * in the preview. Other template parameters stay in the Template options
 * dialog; the headings' contents list is the document rail's Contents tab.
 */
import {
  type TemplateAttr,
  type TemplateSetup,
  templateSetup,
  templateCallee,
  argKind,
  paramLabel,
  stringValue,
  typstString,
} from "@mycel/editor";
import type { BlockDoc } from "@mycel/engine";
import { computed, useId } from "vue";
import ContentField from "./ContentField.vue";

const props = defineProps<{
  template: TemplateAttr;
  parse: (source: string) => Promise<BlockDoc | null>;
  serialize: (doc: BlockDoc) => Promise<string>;
}>();
const emit = defineEmits<{
  save: [args: TemplateAttr["args"]];
  savePreamble: [setup: TemplateSetup];
  openOptions: [];
}>();

const id = useId();

/** Where the template comes from: `@preview/charged-ieee:0.1.4` → "charged-ieee 0.1.4". */
/** The `#show:` callee: `ieee`, or `t.ieee` through a module import. */
const callee = computed(() => templateCallee(props.template));
/** What the `#show:` rule applies: the template, or a class's `doc`. */
const showName = computed(() => props.template.class?.show ?? callee.value);
const source = computed(() => {
  const match = /^@([^/]+)\/([^:]+):(.+)$/.exec(props.template.package);
  if (!match) return props.template.package;
  const [, namespace, name, version] = match;
  return `${name} ${version}${namespace === "local" ? " · My templates" : ""}`;
});

/** Named arguments the header sets, with how each is edited. */
const fields = computed(() =>
  props.template.args.flatMap((arg, index) =>
    arg.name
      ? [
          {
            index,
            name: arg.name,
            value: arg.value,
            kind: argKind(arg.value),
            label: paramLabel(arg.name),
          },
        ]
      : [],
  ),
);

function change(index: number, value: string) {
  const arg = props.template.args[index];
  if (!arg || arg.value === value) return;
  emit(
    "save",
    props.template.args.map((a, i) => (i === index ? { ...a, value } : a)),
  );
}

/**
 * The header's setup statements (`#set`, `#let`, more imports, comments) as
 * code: the lines before the template's import (rare), those between it and
 * a class's `#let (..) = documentclass(..)`, and those before the `#show:`.
 */
const setup = computed(() => {
  const parts = templateSetup(props.template);
  return {
    before: parts.before.join("\n"),
    between: parts.between.join("\n"),
    after: parts.after.join("\n"),
    count: [...parts.before, ...parts.between, ...parts.after].filter((line) => line.trim()).length,
  };
});

function changeSetup(part: keyof TemplateSetup, event: Event) {
  const text = (event.target as HTMLTextAreaElement).value.replace(/\s+$/, "");
  const lines = (value: string) => (value ? value.split("\n") : []);
  const value = (name: keyof TemplateSetup) => lines(part === name ? text : setup.value[name]);
  emit("savePreamble", { before: value("before"), between: value("between"), after: value("after") });
}

function changeString(index: number, event: Event) {
  change(index, typstString((event.target as HTMLInputElement).value));
}

function changeCode(index: number, event: Event) {
  const value = (event.target as HTMLInputElement).value.trim();
  // An empty field would leave `name: ,` behind; the options dialog removes arguments.
  if (value) change(index, value);
}
</script>

<template>
  <div
    class="front-template mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line pb-3"
    :title="props.template.package"
  >
    <p class="m-0 flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm">
      <span class="text-muted">Template</span>
      <span class="front-template-name font-semibold">{{ paramLabel(props.template.name) }}</span>
      <span class="truncate text-muted">{{ source }}</span>
    </p>
    <button
      type="button"
      class="cursor-pointer border-0 bg-transparent p-0 text-sm text-muted underline [font:inherit] hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      @click="emit('openOptions')"
    >
      Options…
    </button>
  </div>
  <details v-if="setup.count" class="front-setup group/setup mb-4">
    <summary
      class="flex cursor-pointer items-baseline gap-2 text-sm text-muted [&::-webkit-details-marker]:hidden"
    >
      <span aria-hidden="true" class="inline-block transition-transform group-open/setup:rotate-90">▸</span>
      Setup
      <span class="text-xs">{{ setup.count }} {{ setup.count === 1 ? "line" : "lines" }}</span>
    </summary>
    <div class="mt-2 flex flex-col gap-3">
      <label v-if="setup.before" class="flex flex-col gap-1 text-sm font-semibold text-muted">
        Before the template's import
        <textarea
          :value="setup.before"
          :rows="setup.before.split('\n').length"
          spellcheck="false"
          autocapitalize="none"
          class="front-setup-before resize-y rounded-md border border-line bg-canvas px-3 py-1.5 font-mono text-sm font-normal text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          @change="(event) => changeSetup('before', event)"
        />
      </label>
      <label v-if="setup.between" class="flex flex-col gap-1 text-sm font-semibold text-muted">
        Before <code class="font-mono">#let (..) = {{ callee }}(..)</code>
        <textarea
          :value="setup.between"
          :rows="setup.between.split('\n').length"
          spellcheck="false"
          autocapitalize="none"
          class="front-setup-between resize-y rounded-md border border-line bg-canvas px-3 py-1.5 font-mono text-sm font-normal text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          @change="(event) => changeSetup('between', event)"
        />
      </label>
      <label class="flex flex-col gap-1 text-sm font-semibold text-muted">
        Before <code class="font-mono">#show: {{ showName }}</code>
        <textarea
          :value="setup.after"
          :rows="Math.max(2, setup.after.split('\n').length)"
          spellcheck="false"
          autocapitalize="none"
          class="front-setup-after resize-y rounded-md border border-line bg-canvas px-3 py-1.5 font-mono text-sm font-normal text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          @change="(event) => changeSetup('after', event)"
        />
      </label>
    </div>
  </details>
  <details open class="front-matter group mb-8">
    <summary
      class="mb-4 flex cursor-pointer items-baseline gap-4 group-not-open:mb-0 [&::-webkit-details-marker]:hidden"
    >
      <h2
        class="front-matter-title m-0 text-xs font-semibold tracking-wide text-muted uppercase"
      >
        <span
          aria-hidden="true"
          class="inline-block transition-transform group-open:rotate-90"
          >▸</span
        >
        Document details
      </h2>
    </summary>
    <div class="flex flex-col gap-4">
      <div
        v-for="field in fields"
        :key="field.name"
        class="front-field flex flex-col gap-1"
        :data-param="field.name"
      >
        <!-- The rich-text editor names itself (aria-label); a label can't point at it. -->
        <span
          v-if="field.kind === 'content'"
          class="text-sm font-semibold text-muted"
          aria-hidden="true"
          >{{ field.label }}</span
        >
        <label
          v-else
          :for="`${id}-${field.name}`"
          class="text-sm font-semibold text-muted"
          >{{ field.label }}</label
        >
        <div
          v-if="field.kind === 'content'"
          class="front-content rounded-md border border-line px-3 py-1"
        >
          <ContentField
            :value="field.value"
            :label="field.label"
            :parse="props.parse"
            :serialize="props.serialize"
            @change="(value) => change(field.index, value)"
          />
        </div>
        <input
          v-else-if="field.kind === 'string'"
          :id="`${id}-${field.name}`"
          type="text"
          :value="stringValue(field.value)"
          class="min-h-target rounded-md border border-line bg-canvas px-3 py-1.5 text-ink [font:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          @change="(event) => changeString(field.index, event)"
        />
        <!-- A one-line input would join the lines, and a `//` comment would then swallow the rest. -->
        <textarea
          v-else-if="field.value.includes('\n')"
          :id="`${id}-${field.name}`"
          :value="field.value"
          :rows="field.value.split('\n').length"
          spellcheck="false"
          autocapitalize="none"
          class="resize-y rounded-md border border-line bg-canvas px-3 py-1.5 font-mono text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          @change="(event) => changeCode(field.index, event)"
        />
        <input
          v-else
          :id="`${id}-${field.name}`"
          type="text"
          :value="field.value"
          spellcheck="false"
          autocapitalize="none"
          class="min-h-target rounded-md border border-line bg-canvas px-3 py-1.5 font-mono text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          @change="(event) => changeCode(field.index, event)"
        />
      </div>
    </div>
  </details>
</template>
