/**
 * "New Mycel document" in the editor's ⋮ menu (OpenCloud's top bar): asks
 * for a file name, creates an empty `.mycel` next to the open file (or at the
 * top of the personal space when that folder can't be written) and opens it.
 *
 * The top bar's menu lists the `global.files.context-actions` extensions, so
 * the action is one of those, shown only while Mycel's editor is open: the
 * Files app's own context menus don't get it.
 */
import type { SpaceResource } from '@opencloud-eu/web-client'
import {
  type ActionExtension,
  type FileActionOptions,
  useMessages,
  useModals,
  useRouter,
  useSpacesStore,
  useUserStore,
} from '@opencloud-eu/web-pkg'
import { useGettext } from 'vue3-gettext'
import { folderOf, isTaken, useMycelDocuments } from './documents'
import { saveOpenDocument } from './openEditor'
import { applicationId, bundleRoute } from './routes'

const EXTENSION = '.mycel'

/** `name` with `.mycel` added unless it already ends so. */
function withExtension(name: string): string {
  return name.toLowerCase().endsWith(EXTENSION) ? name : `${name}${EXTENSION}`
}

/** Call in the app's setup: it uses OpenCloud's stores and router. */
export function useNewDocumentAction(): ActionExtension {
  const { $gettext } = useGettext()
  const router = useRouter()
  const userStore = useUserStore()
  const spacesStore = useSpacesStore()
  const { dispatchModal } = useModals()
  const { showErrorMessage } = useMessages()
  const docs = useMycelDocuments()

  function nameError(name: string): string {
    if (!name) return $gettext('The name cannot be empty')
    if (name.includes('/')) return $gettext('The name cannot contain "/"')
    if (name === '.' || name === '..') return $gettext('The name cannot be "." or ".."')
    if (name !== name.trim()) return $gettext('The name cannot start or end with a space')
    return ''
  }

  /** Create `name`: next to the open file, else (no write access there) in the personal space. */
  async function create(name: string, space: SpaceResource | undefined, folder: string) {
    const personal = spacesStore.personalSpace
    try {
      if (!space) throw Object.assign(new Error('no space'), { statusCode: 403 })
      await docs.createNamed(space, folder, name)
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode
      if ((status !== 403 && status !== 401) || !personal || personal.id === space?.id) throw error
      await docs.createNamed(personal, '/', name)
    }
  }

  function ask({ space, resources }: Partial<FileActionOptions>) {
    const open = resources?.[0]
    const folder = open?.path ? folderOf(open.path) : '/'
    const base = $gettext('Untitled document')
    dispatchModal({
      title: $gettext('New Mycel document'),
      confirmText: $gettext('Create'),
      hasInput: true,
      inputLabel: $gettext('File name'),
      inputValue: `${base}${EXTENSION}`,
      inputSelectionRange: [0, base.length],
      inputRequiredMark: true,
      onInput: (value, setError) => setError(nameError(value)),
      onConfirm: async (value: string) => {
        if (nameError(value)) return
        const name = withExtension(value)
        try {
          // Unsaved changes are saved first, so moving to the new file doesn't ask about them.
          // A failed save shows the wrapper's own error, and then its "unsaved changes" prompt.
          await saveOpenDocument()
          await create(name, space, folder)
        } catch (error) {
          console.error(error)
          showErrorMessage({
            title: isTaken(error)
              ? $gettext('A file named "%{name}" already exists', { name })
              : $gettext('Failed to create the document'),
            errors: [error as Error],
          })
        }
      },
    })
  }

  return {
    id: `app.${applicationId}.new-document`,
    type: 'action',
    extensionPointIds: ['global.files.context-actions'],
    action: {
      name: `${applicationId}-new-document`,
      category: 'secondary',
      icon: 'file-add',
      label: () => $gettext('New Mycel document'),
      isVisible: () => {
        const route = router.currentRoute.value.name
        return !!userStore.user && (route === applicationId || route === bundleRoute)
      },
      // The top bar passes the open file and its space (`FileActionOptions`).
      handler: (options) => ask((options ?? {}) as Partial<FileActionOptions>),
    },
  }
}
