<script setup lang="ts">
/**
 * The front matter above the document: the template arguments the page sets
 * (title, author, abstract, …) as fields, and a contents list of its
 * headings. Templates build their title page, abstract and table of
 * contents from these, so without this they only show in the preview.
 * Other template parameters stay in the Template options dialog.
 */
import {
  type OutlineEntry,
  type TemplateAttr,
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
  /** The document's headings (see `documentOutline`). */
  outline: readonly OutlineEntry[];
  parse: (source: string) => Promise<BlockDoc | null>;
  serialize: (doc: BlockDoc) => Promise<string>;
}>();
const emit = defineEmits<{
  save: [args: TemplateAttr["args"]];
  jump: [path: number[]];
  openOptions: [];
}>();

const id = useId();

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
  <details open class="front-matter group mb-8">
    <summary
      class="mb-4 flex cursor-pointer items-baseline justify-between gap-4 group-not-open:mb-0 [&::-webkit-details-marker]:hidden"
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
      <button
        type="button"
        class="cursor-pointer border-0 bg-transparent p-0 text-sm text-muted underline [font:inherit] hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        @click="emit('openOptions')"
      >
        All template options…
      </button>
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
  <details
    v-if="props.outline.length"
    open
    class="front-contents flex flex-col gap-1 mb-8 border-b border-line pb-6"
  >
    <summary class="cursor-pointer text-sm font-semibold text-muted">
      Contents
    </summary>
    <nav :aria-label="`Contents`">
      <ol class="m-0 mt-1 list-none p-0">
        <li
          v-for="entry in props.outline"
          :key="entry.path.join('.')"
          :style="{ paddingInlineStart: `${(entry.level - 1) * 1.25}rem` }"
        >
          <button
            type="button"
            class="contents-entry min-h-target w-full cursor-pointer truncate rounded border-0 bg-transparent px-1 text-start text-ink [font:inherit] hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            :class="entry.level === 1 ? 'font-semibold' : ''"
            @click="emit('jump', entry.path)"
          >
            <span v-if="entry.number" class="contents-number me-2 text-muted tabular-nums">{{ entry.number }}</span>{{ entry.text }}
          </button>
        </li>
      </ol>
    </nav>
  </details>
</template>
