<script setup lang="ts">
/**
 * The sidebar in embed mode: the host's documents (OpenCloud's `.typ` and
 * `.mycel` files) and New buttons. The host does the opening and creating
 * (`useEmbedHost` `open`/`create`), so it can ask about unsaved changes.
 */
import type { EmbedDocument, EmbedNewKind } from "../../embed";
import Icon from "../ui/Icon.vue";

const props = defineProps<{
  visible: boolean;
  items: readonly EmbedDocument[];
}>();
const emit = defineEmits<{
  open: [id: string];
  create: [kind: EmbedNewKind];
}>();

const buttonClass =
  "min-h-target flex-1 cursor-pointer rounded-md border border-line bg-transparent px-2 py-1 text-sm text-ink [font:inherit] hover:bg-ink/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
</script>

<template>
  <nav
    v-show="props.visible"
    id="sidebar"
    class="sidebar embed-documents flex min-h-0 max-h-[40dvh] flex-col gap-3 overflow-auto border-b border-line bg-canvas px-2 py-3 shell:max-h-none shell:border-b-0 shell:border-e"
    aria-label="Documents"
  >
    <div class="flex flex-wrap gap-1.5 px-1">
      <button type="button" class="embed-new-typ" :class="buttonClass" @click="emit('create', 'typ')">New .typ</button>
      <button type="button" class="embed-new-mycel" :class="buttonClass" @click="emit('create', 'mycel')">New .mycel</button>
    </div>
    <section class="side-section flex flex-col gap-px" aria-labelledby="embed-documents-heading">
      <h2 id="embed-documents-heading" class="side-heading mb-1 mt-1 px-2 text-xs font-semibold uppercase tracking-wide text-muted">
        Documents
      </h2>
      <p v-if="!props.items.length" class="m-0 px-2 text-sm text-muted">No other documents yet.</p>
      <ul class="flat-list m-0 list-none p-0">
        <li v-for="doc in props.items" :key="doc.id" class="tree-row flex items-center rounded-md">
          <button
            type="button"
            class="tree-link embed-document flex min-h-8 min-w-0 flex-1 flex-col items-start rounded-md px-2 py-1 text-start"
            :aria-current="doc.current ? 'page' : undefined"
            :title="doc.detail ? `${doc.name}, ${doc.detail}` : doc.name"
            :data-id="doc.id"
            @click="doc.current || emit('open', doc.id)"
          >
            <span class="flex min-w-0 max-w-full items-center gap-2">
              <Icon name="file" />
              <span class="tree-title truncate">{{ doc.name }}</span>
            </span>
            <span v-if="doc.detail" class="max-w-full truncate ps-6 text-xs text-muted">{{ doc.detail }}</span>
          </button>
        </li>
      </ul>
    </section>
  </nav>
</template>
