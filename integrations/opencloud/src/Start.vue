<template>
  <main class="mycel-start">
    <header class="mycel-start__header">
      <h1>{{ $gettext('Mycel documents') }}</h1>
      <div class="mycel-start__actions">
        <button type="button" class="mycel-start__button" :disabled="creating" @click="create('typ')">
          {{ $gettext('New Typst document') }}
        </button>
        <button type="button" class="mycel-start__button" :disabled="creating" @click="create('mycel')">
          {{ $gettext('New Mycel document') }}
        </button>
      </div>
    </header>

    <p v-if="loading" class="mycel-start__note">{{ $gettext('Looking for documents…') }}</p>
    <p v-else-if="failed" class="mycel-start__note">
      {{ $gettext("Couldn't search for documents. Open a .typ or .mycel file from Files instead.") }}
    </p>
    <p v-else-if="!documents.length" class="mycel-start__note">
      {{ $gettext('No .typ or .mycel files yet. Create one, or upload one in Files.') }}
    </p>
    <ul v-else class="mycel-start__list">
      <li v-for="doc in documents" :key="doc.resource.id">
        <button type="button" class="mycel-start__item" @click="open(doc)">
          <span class="mycel-start__kind">{{ doc.bundle ? 'MYCEL' : 'TYP' }}</span>
          <span class="mycel-start__name">{{ doc.resource.name }}</span>
          <span class="mycel-start__where">{{ doc.where }}</span>
          <span class="mycel-start__when">{{ doc.when }}</span>
        </button>
      </li>
    </ul>
  </main>
</template>

<script setup lang="ts">
/**
 * The app drawer's page (`/mycel`): the user's `.typ` and `.mycel` files,
 * found with OpenCloud's search, newest first, and buttons that create a
 * new one in the personal space (`documents.ts`).
 */
import { useMessages } from '@opencloud-eu/web-pkg'
import { onMounted, ref, shallowRef } from 'vue'
import { useGettext } from 'vue3-gettext'
import { type MycelDocument, type NewKind, useMycelDocuments } from './documents'

const { $gettext } = useGettext()
const { showErrorMessage } = useMessages()
const docs = useMycelDocuments()

const documents = shallowRef<MycelDocument[]>([])
const loading = ref(true)
const failed = ref(false)
const creating = ref(false)

async function load() {
  loading.value = true
  failed.value = false
  try {
    documents.value = await docs.list()
  } catch (error) {
    console.error(error)
    failed.value = true
  } finally {
    loading.value = false
  }
}

function open(doc: MycelDocument) {
  void docs.open(doc.space, doc.resource)
}

/** Create an empty document in the personal space's top folder and open it. */
async function create(kind: NewKind) {
  creating.value = true
  try {
    await docs.create(kind)
  } catch (error) {
    console.error(error)
    showErrorMessage({ title: $gettext('Failed to create the document'), errors: [error as Error] })
  } finally {
    creating.value = false
  }
}

onMounted(load)
</script>

<style scoped>
.mycel-start {
  box-sizing: border-box;
  height: 100%;
  overflow: auto;
  padding: 1.5rem;
  color: var(--oc-role-on-surface);
  background: var(--oc-role-surface);
}
.mycel-start__header {
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  justify-content: space-between;
  margin-bottom: 1.25rem;
}
.mycel-start__header h1 {
  font-size: 1.25rem;
  margin: 0;
}
.mycel-start__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.mycel-start__button {
  background: var(--oc-role-secondary-container);
  border: 1px solid var(--oc-role-outline-variant);
  border-radius: 0.5rem;
  color: var(--oc-role-on-secondary-container);
  cursor: pointer;
  font: inherit;
  padding: 0.5rem 0.9rem;
}
.mycel-start__button:disabled {
  cursor: progress;
  opacity: 0.6;
}
.mycel-start__note {
  color: var(--oc-role-on-surface-variant);
}
.mycel-start__list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.mycel-start__item {
  align-items: baseline;
  background: none;
  border: 0;
  border-bottom: 1px solid var(--oc-role-outline-variant);
  color: inherit;
  cursor: pointer;
  display: grid;
  font: inherit;
  gap: 0.25rem 1rem;
  grid-template-columns: 4rem minmax(0, 2fr) minmax(0, 2fr) auto;
  padding: 0.6rem 0.25rem;
  text-align: left;
  width: 100%;
}
.mycel-start__item:hover,
.mycel-start__item:focus-visible {
  background: var(--oc-role-surface-container);
}
.mycel-start__kind {
  color: var(--oc-role-on-surface-variant);
  font-size: 0.7rem;
  letter-spacing: 0.05em;
}
.mycel-start__name {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mycel-start__where,
.mycel-start__when {
  color: var(--oc-role-on-surface-variant);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (max-width: 640px) {
  .mycel-start__item {
    grid-template-columns: 3.5rem minmax(0, 1fr);
  }
  .mycel-start__where,
  .mycel-start__when {
    grid-column: 2;
  }
}
</style>
