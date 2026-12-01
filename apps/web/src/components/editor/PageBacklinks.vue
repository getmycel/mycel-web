<script setup lang="ts">
/** "Linked from": the pages whose content links to the open page, below the document. Hidden when there are none. */
import type { PageMeta } from "@mycel/store";

const props = defineProps<{ pages: readonly PageMeta[] }>();
const emit = defineEmits<{ open: [id: string] }>();
</script>

<template>
  <section
    v-if="props.pages.length"
    class="page-backlinks mt-10 border-t border-line pt-4"
    aria-labelledby="page-backlinks-title"
  >
    <h2
      id="page-backlinks-title"
      class="m-0 mb-2 text-xs font-semibold tracking-wide text-muted uppercase"
    >
      Linked from {{ props.pages.length === 1 ? "1 page" : `${props.pages.length} pages` }}
    </h2>
    <ul class="m-0 flex list-none flex-col gap-1 p-0">
      <li v-for="page in props.pages" :key="page.id">
        <button
          type="button"
          class="cursor-pointer border-0 bg-transparent p-0 text-start text-accent underline [font:inherit] hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          :data-page="page.id"
          @click="emit('open', page.id)"
        >
          {{ page.title || "Untitled" }}
        </button>
      </li>
    </ul>
  </section>
</template>
