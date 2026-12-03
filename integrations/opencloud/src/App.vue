<template>
  <iframe
    v-if="frameReady"
    ref="frame"
    class="mycel-editor"
    :src="embedUrl"
    :title="$gettext('Mycel editor')"
    allow="clipboard-read; clipboard-write"
  />
</template>

<script setup lang="ts">
/**
 * Mycel's embed (`apps/web/src/embed.ts` in the Mycel repo) in a frame:
 * the copy this app ships (default) or a hosted Mycel (`config.url`).
 * OpenCloud's AppWrapper loads and saves the file; this passes its
 * contents to Mycel and the edited contents back. A `.typ` is text; a
 * `.mycel` is a zip, which the wrapper loads as an `ArrayBuffer` (the
 * `mycel-bundle` route in `index.ts`):
 *
 * - Mycel `ready` → send `load { name, source | bytes, readOnly }`.
 * - Mycel `changed { source | bytes }` → `update:currentContent`.
 * - Mycel `save` → `save`.
 * - The wrapper's `isDirty` → Mycel `status { dirty }`.
 * - For a signed-in user, the other documents → Mycel `documents { items }`
 *   (its sidebar); Mycel `open { id }` and `create { kind }` → navigate to
 *   that document or a new one next to this file. Leaving with unsaved
 *   changes goes through the wrapper's own prompt.
 * - Mycel `title { text }` → after each save, the file is renamed after it
 *   (same folder, `Title (2).typ` when taken), unless the user named the
 *   file: only "Untitled document" names, the name matching the title the
 *   file had when opened, and names this app gave are changed. Then Mycel
 *   gets `renamed { name }`.
 * - The open file deleted → the start page (the document list).
 */
import type { Resource, SpaceResource } from '@opencloud-eu/web-client'
import {
  type AppConfigObject,
  renameResource,
  useClientService,
  useMessages,
  useResourcesStore,
  useRouter,
  useUserStore,
} from '@opencloud-eu/web-pkg'
import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import { useGettext } from 'vue3-gettext'
import { folderOf, type MycelDocument, useMycelDocuments } from './documents'
import { startRoute } from './routes'

const router = useRouter()

const props = defineProps<{
  resource: Resource
  space: SpaceResource
  applicationConfig: AppConfigObject
  currentContent: string | ArrayBuffer
  isReadOnly: boolean
  isDirty: boolean
}>()

const emit = defineEmits<{
  'update:currentContent': [content: string | ArrayBuffer]
  save: []
  close: []
  /** The wrapper calls this instead of closing the app when the open file is deleted. */
  'register:onDeleteResourceCallback': [callback: () => void]
}>()

const frame = useTemplateRef<HTMLIFrameElement>('frame')

/**
 * The editor this app ships in `editor/` (Mycel's embed build, see
 * `scripts/copy-editor.ts`), next to the `js/` folder this module is in.
 * Not a literal in `new URL(…)`: Vite would try to bundle it.
 */
const BUNDLED_DIR = '../editor/'

/** A hosted Mycel to use instead (`config.url`), if one is configured. */
const hostedUrl = computed(() => {
  const configured = (props.applicationConfig as { url?: unknown } | undefined)?.url
  return typeof configured === 'string' && configured ? new URL(configured) : undefined
})
/**
 * The bundled editor's build (`editor/version.json`, written by
 * `scripts/copy-editor.ts`), asked for on each open: OpenCloud serves app
 * files with a week's max-age, and `embed.html?v=<version>` makes a new build
 * a URL no cache holds. `null` until known; "" when it can't be read.
 */
const bundledVersion = shallowRef<string | null>(null)
async function readBundledVersion(): Promise<void> {
  try {
    const response = await fetch(new URL(`${BUNDLED_DIR}version.json`, import.meta.url), { cache: 'no-cache' })
    const { version } = (await response.json()) as { version?: unknown }
    bundledVersion.value = typeof version === 'string' ? version : ''
  } catch {
    bundledVersion.value = ''
  }
}

const embedUrl = computed(() => {
  if (hostedUrl.value) return new URL('embed', hostedUrl.value.href.replace(/\/?$/, '/')).href
  const url = new URL(`${BUNDLED_DIR}embed.html`, import.meta.url)
  if (bundledVersion.value) url.searchParams.set('v', bundledVersion.value)
  return url.href
})
/** The frame waits for the bundled editor's version, so it loads once, at the right URL. */
const frameReady = computed(() => !!hostedUrl.value || bundledVersion.value !== null)
/** Compared with each message's origin: the editor's origin only, never its path. */
const mycelOrigin = computed(() => new URL(embedUrl.value).origin)

function post(message: Record<string, unknown>) {
  frame.value?.contentWindow?.postMessage({ mycel: 1, ...message }, mycelOrigin.value)
}

/** Whether the file is a `.mycel` (bytes) rather than a `.typ` (text). */
const isBundle = computed(() => /\.mycel$/i.test(props.resource.name ?? ''))

/**
 * The `.mycel` bytes as loaded. The wrapper compares contents by identity,
 * so Mycel's copy of the original bytes is swapped back for this one: the
 * file then reads unchanged again.
 */
let loadedBytes: ArrayBuffer | undefined

function sameBytes(a: ArrayBuffer, b: ArrayBuffer): boolean {
  if (a.byteLength !== b.byteLength) return false
  const x = new Uint8Array(a)
  const y = new Uint8Array(b)
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
  return true
}

function sendLoad() {
  const content = props.currentContent
  if (isBundle.value) {
    // An empty new file arrives as an empty buffer (or text): an empty page.
    loadedBytes = content instanceof ArrayBuffer ? content : new ArrayBuffer(0)
    post({ type: 'load', name: props.resource.name, bytes: loadedBytes, readOnly: props.isReadOnly })
  } else {
    post({
      type: 'load',
      name: props.resource.name,
      source: typeof content === 'string' ? content : '',
      readOnly: props.isReadOnly,
    })
  }
}

function onChanged(message: { source?: unknown; bytes?: unknown }) {
  if (props.isReadOnly) return
  if (isBundle.value) {
    if (!(message.bytes instanceof ArrayBuffer)) return
    const bytes = loadedBytes && sameBytes(message.bytes, loadedBytes) ? loadedBytes : message.bytes
    emit('update:currentContent', bytes)
  } else if (typeof message.source === 'string') {
    emit('update:currentContent', message.source)
  }
}

const { $gettext } = useGettext()
const { showErrorMessage } = useMessages()
const userStore = useUserStore()
const docs = useMycelDocuments()
/** The documents last sent to Mycel, by the id it sends back. */
let listed = new Map<string, MycelDocument>()

/**
 * OpenCloud indexes a new file for search a little after it's written, so a
 * file just created isn't found yet: the list is asked for again after these
 * delays (ms) while the open file is missing from it.
 */
const RELIST_DELAYS = [3_000, 10_000, 30_000]
let relistTimer: ReturnType<typeof setTimeout> | undefined

/** Send the user's documents for Mycel's sidebar (none on public links, or when search fails). */
async function sendDocuments(attempt = 0): Promise<void> {
  if (!userStore.user) return
  try {
    const found = await docs.list()
    listed = new Map(found.map((doc) => [doc.resource.id, doc]))
    const items = found.map((doc) => {
      const current = doc.resource.id === props.resource.id
      return {
        id: doc.resource.id,
        // The open file by its name now: search may still have it under an old one (just renamed).
        name: current ? props.resource.name : doc.resource.name,
        detail: doc.when ? `${doc.where} · ${doc.when}` : doc.where,
        current: current || undefined,
      }
    })
    // The open file is always listed, found or not (a new file isn't indexed yet).
    const indexed = items.some((item) => item.current)
    if (!indexed) {
      items.unshift({ id: props.resource.id, name: props.resource.name, detail: folderOf(props.resource.path), current: true })
    }
    post({ type: 'documents', items })
    clearTimeout(relistTimer)
    if (!indexed && attempt < RELIST_DELAYS.length) {
      relistTimer = setTimeout((): void => {
        void sendDocuments(attempt + 1)
      }, RELIST_DELAYS[attempt])
    }
  } catch (error) {
    // No sidebar then: Mycel only shows it once it has a list.
    console.error(error)
  }
}

async function onCreate(kind: unknown) {
  if (kind !== 'typ' && kind !== 'mycel') return
  try {
    // Next to this file, where the user has write access; else the personal space.
    const here = !props.isReadOnly && props.space
    await docs.create(kind, here ? props.space : undefined, here ? folderOf(props.resource.path) : '/')
  } catch (error) {
    console.error(error)
    showErrorMessage({ title: $gettext('Failed to create the document'), errors: [error as Error] })
  }
}

const clientService = useClientService()
const resourcesStore = useResourcesStore()

/** The document's `= heading` text when it was opened, and now (Mycel's `title`). */
let openedTitle: string | undefined
let title = ''
/** The name this app last gave the file, so it may rename it again. */
let givenName: string | undefined
let renaming = false

/** A file name stem for `text`, by Mycel's own rule (`fileStem`): letters, digits, spaces, `_` and `-`. */
function stemFor(text: string): string {
  return text
    .replace(/[^\p{L}\p{N} _-]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
    .trim()
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `name` without its extension, and without the ` (n)` a taken name gets. */
function baseOf(name: string): string {
  return name.replace(/\.[^.]*$/, '').replace(/ \(\d+\)$/, '')
}

/**
 * Whether the file still has a name this app gave it, or would have: a new
 * file's "Untitled document", or the heading it had when opened. A name the
 * user chose is left alone.
 */
function namedByUs(): boolean {
  const name = props.resource.name
  if (name === givenName) return true
  const base = baseOf(name)
  if (base === $gettext('Untitled document')) return true
  return openedTitle !== undefined && stemFor(openedTitle) !== '' && base === stemFor(openedTitle)
}

/** After a save: name the file after its `= heading`, unless the user named it. */
async function renameToTitle() {
  const stem = stemFor(title)
  const { name, path } = props.resource
  if (renaming || props.isReadOnly || props.isDirty || !stem || !name || !path || !namedByUs()) return
  // Saving is allowed on more than renaming is (a single shared file, a locked one).
  if (props.resource.canRename && !props.resource.canRename()) return
  const extension = name.slice(name.lastIndexOf('.') + 1)
  if (new RegExp(`^${escapeRegExp(stem)}( \\(\\d+\\))?\\.${escapeRegExp(extension)}$`).test(name)) return
  renaming = true
  try {
    const folder = folderOf(path).replace(/\/$/, '')
    for (let n = 1; n < 100; n++) {
      const next = n === 1 ? `${stem}.${extension}` : `${stem} (${n}).${extension}`
      try {
        await clientService.webdav.moveFiles(props.space, { path }, props.space, { path: `${folder}/${next}` }, { overwrite: false })
      } catch (error) {
        // Taken: try the next name.
        const status = (error as { statusCode?: number }).statusCode
        if (status === 412 || status === 409) continue
        throw error
      }
      givenName = next
      // The wrapper follows the store: it updates its resource and route, and saves to the new path.
      resourcesStore.upsertResource(renameResource(props.space, { ...props.resource }, `${folder}/${next}`))
      post({ type: 'renamed', name: next })
      return
    }
  } catch (error) {
    // The file keeps its name; nothing is lost, so no message on every save.
    console.warn('Mycel: could not name the file after its title', error)
  } finally {
    renaming = false
  }
}

watch(
  () => props.isDirty,
  (dirty, was) => {
    if (was && !dirty) void renameToTitle()
  },
)
// A renamed file: its new name in the sidebar.
watch(
  () => props.resource.path,
  (path, was) => {
    if (was !== undefined && path !== was) void sendDocuments()
  },
)

function onMessage(event: MessageEvent) {
  if (event.origin !== mycelOrigin.value || event.source !== frame.value?.contentWindow) return
  const data: unknown = event.data
  if (typeof data !== 'object' || data === null || (data as { mycel?: unknown }).mycel !== 1) return
  const message = data as { type?: unknown; source?: unknown; bytes?: unknown; id?: unknown; kind?: unknown; text?: unknown }
  switch (message.type) {
    case 'title':
      if (typeof message.text !== 'string') break
      openedTitle ??= message.text
      title = message.text
      break
    case 'ready':
      sendLoad()
      post({ type: 'status', dirty: props.isDirty })
      void sendDocuments()
      break
    case 'open': {
      const doc = typeof message.id === 'string' ? listed.get(message.id) : undefined
      if (doc && doc.resource.id !== props.resource.id) void docs.open(doc.space, doc.resource)
      break
    }
    case 'create':
      void onCreate(message.kind)
      break
    case 'changed':
      onChanged(message)
      break
    case 'save':
      if (!props.isReadOnly) emit('save')
      break
  }
}

watch(
  () => props.isDirty,
  (dirty) => post({ type: 'status', dirty }),
)

/**
 * A click in the editor happens in its frame, so OpenCloud's open menus
 * (they close on a click anywhere else on the page) never see it. The page
 * does lose focus to the frame: pass that on as a click on the frame.
 */
function onWindowBlur() {
  // `activeElement` is the frame only once focus has moved into it.
  setTimeout(() => {
    const element = frame.value
    if (element && document.activeElement === element) {
      element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))
    }
  })
}

onMounted(() => {
  if (!hostedUrl.value) void readBundledVersion()
  window.addEventListener('message', onMessage)
  window.addEventListener('blur', onWindowBlur)
  // The open file was deleted: show the start page (the other documents and New), not the gone file.
  // On a public link there's no start page (it needs a signed-in user): close as OpenCloud would.
  emit('register:onDeleteResourceCallback', () => {
    if (userStore.user) void router.replace({ name: startRoute })
    else emit('close')
  })
})
onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  window.removeEventListener('blur', onWindowBlur)
  clearTimeout(relistTimer)
})
</script>

<style scoped>
.mycel-editor {
  border: 0;
  display: block;
  height: 100%;
  width: 100%;
}
</style>
