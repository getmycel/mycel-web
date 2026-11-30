<script setup lang="ts">
/**
 * New from template: a modal gallery of Typst Universe templates with a
 * search field. Choosing one replaces the document with its starter file.
 */
import type { TemplateEntry } from "@mycel/engine";
import { computed, ref, useId } from "vue";

const props = defineProps<{
  /** `undefined` while the catalog loads. */
  templates: TemplateEntry[] | undefined;
  error: string | undefined;
  /** Whether choosing a template must be confirmed (the document has content). */
  shouldConfirm: () => boolean;
}>();
const emit = defineEmits<{ open: []; choose: [spec: string] }>();

/** Enough cards to browse without building ~900 at once; search narrows the rest. */
const LIMIT = 120;

const id = useId();
const dialog = ref<HTMLDialogElement>();
const query = ref("");
/** The confirmation step: replacing the document loses what is in the editor. */
const confirmDialog = ref<HTMLDialogElement>();
const pending = ref<TemplateEntry>();

const matches = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean);
  return (props.templates ?? []).filter((t) => {
    const haystack = `${t.name} ${t.description} ${t.keywords.join(" ")} ${t.categories.join(" ")}`.toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
});
const shown = computed(() => matches.value.slice(0, LIMIT));

function open() {
  emit("open");
  dialog.value?.showModal();
}

function choose(template: TemplateEntry) {
  if (!props.shouldConfirm()) return replaceWith(template.spec);
  pending.value = template;
  confirmDialog.value?.showModal();
}

function replaceWith(spec: string) {
  dialog.value?.close();
  emit("choose", spec);
}

function onConfirmClose() {
  const el = confirmDialog.value;
  if (!el) return;
  const choice = el.returnValue;
  // Esc sets no value; browsers differ on clearing the previous one.
  el.returnValue = "";
  // Cancel or Esc goes back to the gallery, which is still open underneath.
  if (choice === "replace" && pending.value) replaceWith(pending.value.spec);
  pending.value = undefined;
}

defineExpose({ open });
</script>

<template>
  <dialog ref="dialog" class="template-gallery" closedby="any" :aria-labelledby="`${id}-title`">
    <header class="gallery-header">
      <h1 :id="`${id}-title`">New from template</h1>
      <button type="button" class="gallery-close" aria-label="Close" @click="dialog?.close()">✕</button>
    </header>
    <p class="hint">Templates from Typst Universe. Choosing one replaces the current document with its starter.</p>
    <search>
      <label :for="`${id}-search`">Search templates</label>
      <input
        :id="`${id}-search`"
        v-model="query"
        type="search"
        autofocus
        autocapitalize="none"
        autocorrect="off"
        spellcheck="false"
        enterkeyhint="search"
      />
    </search>
    <p role="status" class="hint">
      <template v-if="error">Couldn't load templates: {{ error }}</template>
      <template v-else-if="!templates">Loading templates…</template>
      <template v-else-if="matches.length > LIMIT">
        Showing {{ LIMIT }} of {{ matches.length }} templates; search to narrow them down.
      </template>
      <template v-else>{{ matches.length }} templates</template>
    </p>
    <ul class="gallery-grid">
      <li v-for="t in shown" :key="t.spec">
        <button type="button" class="gallery-card" :data-spec="t.spec" @click="choose(t)">
          <img v-if="t.thumbnailUrl" :src="t.thumbnailUrl" alt="" loading="lazy" width="200" height="283" />
          <span v-else class="gallery-placeholder" aria-hidden="true">{{ t.name.slice(0, 1) }}</span>
          <strong>{{ t.name }}</strong>
          <small>{{ t.version }}</small>
          <span class="gallery-description">{{ t.description }}</span>
        </button>
      </li>
    </ul>
  </dialog>
  <dialog ref="confirmDialog" class="confirm-dialog" :aria-labelledby="`${id}-confirm-title`" @close="onConfirmClose">
    <h1 :id="`${id}-confirm-title`">Replace the current document?</h1>
    <p>
      Starting from <strong>{{ pending?.name }}</strong> replaces everything in the editor with the template's
      starter.
    </p>
    <form method="dialog" class="dialog-actions">
      <button value="replace">Replace document</button>
      <button value="cancel" class="primary" autofocus>Keep current document</button>
    </form>
  </dialog>
</template>
