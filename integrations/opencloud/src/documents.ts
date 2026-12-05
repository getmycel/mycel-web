/**
 * The user's Mycel documents in OpenCloud: finding them (OpenCloud's
 * search), opening one in the editor routes `index.ts` registers, and
 * creating a new one. Used by the start page (`Start.vue`) and by the
 * editor's sidebar (`App.vue`, through Mycel's `documents`/`open`/`create`).
 */
import type { Resource, SearchResource, SpaceResource } from '@opencloud-eu/web-client'
import {
  useClientService,
  useFileActions,
  useGetMatchingSpace,
  // OpenCloud's router: `vue-router` isn't shared with apps, so its own useRouter would find none.
  useRouter,
  useSpacesStore,
} from '@opencloud-eu/web-pkg'
import { useGettext } from 'vue3-gettext'
import { applicationId, bundleRoute } from './routes'

/** At most this many documents are listed. */
const LIMIT = 200

export type NewKind = 'typ' | 'mycel'

export interface MycelDocument {
  resource: SearchResource
  space: SpaceResource
  bundle: boolean
  /** The space (unless it's the personal one) and folder. */
  where: string
  /** When it last changed, formatted. */
  when: string
}

export const isBundle = (name: string) => /\.mycel$/i.test(name)

/** `/a/b/c.typ` → `/a/b`; a file at the top → `/`. */
export function folderOf(path: string): string {
  return path.slice(0, path.lastIndexOf('/')) || '/'
}

/** Call in a component's setup: it uses OpenCloud's stores and router. */
export function useMycelDocuments() {
  const { $gettext } = useGettext()
  const clientService = useClientService()
  const spacesStore = useSpacesStore()
  const { getMatchingSpace } = useGetMatchingSpace()
  const { getEditorRouteOpts } = useFileActions()
  const router = useRouter()
  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

  /** The `.typ` and `.mycel` files the user can reach, newest first. Throws when search fails. */
  async function list(): Promise<MycelDocument[]> {
    const { resources } = await clientService.webdav.search('(name:"*.typ" OR name:"*.mycel")', {
      searchLimit: LIMIT,
    })
    return (
      resources
        // The search matches inside names too ("a.typ.bak"); keep real extensions, and files only.
        .filter((r) => !r.isFolder && /\.(typ|mycel)$/i.test(r.name))
        .sort((a, b) => Date.parse(b.mdate) - Date.parse(a.mdate))
        .map((resource) => {
          const space = getMatchingSpace(resource)
          const folder = folderOf(resource.path)
          const personal = space?.id === spacesStore.personalSpace?.id
          return {
            resource,
            space,
            bundle: isBundle(resource.name),
            where: personal || !space ? folder : `${space.name} · ${folder}`,
            when: resource.mdate ? dateFormat.format(new Date(resource.mdate)) : '',
          }
        })
    )
  }

  /**
   * Where Mycel's editor opens `resource` (`.typ` as text, `.mycel` as bytes).
   *
   * OpenCloud's Close goes to the route the editor was opened from (the
   * `contextRoute*` query), and `getEditorRouteOpts` takes the current route
   * as that context. From inside the editor (its sidebar, New) that would be
   * the previous document, so each document opened would need one more Close:
   * the editor's own context is passed on instead.
   */
  function editorRoute(space: SpaceResource, resource: Resource) {
    const route = isBundle(resource.name) ? bundleRoute : applicationId
    const remoteItemId = (resource as Resource & { remoteItemId?: string }).remoteItemId
    const opts = getEditorRouteOpts(route, space, resource, remoteItemId)
    const current = router.currentRoute.value
    const inEditor = current.name === applicationId || current.name === bundleRoute
    if (inEditor && current.query.contextRouteName) {
      const { contextRouteName, contextRouteParams, contextRouteQuery } = current.query
      return { ...opts, query: { ...opts.query, contextRouteName, contextRouteParams, contextRouteQuery } }
    }
    return opts
  }

  /** Open `resource` in Mycel's editor. */
  function open(space: SpaceResource, resource: Resource) {
    return router.push(editorRoute(space, resource))
  }

  /** Write an empty file at `path` of `space`; throws with `statusCode` 412/409 when the name is taken. */
  function putEmpty(space: SpaceResource, path: string) {
    return clientService.webdav.putFileContents(space, { path, content: '', overwrite: false })
  }

  /**
   * Open a document just created. A full page load, not a route change: the
   * editor and its frame start fresh with the new file. Mycel opens an empty
   * file as an empty page and saves a real document.
   */
  function openNew(space: SpaceResource, resource: Resource) {
    window.location.assign(router.resolve(editorRoute(space, resource)).href)
  }

  /**
   * Create an empty "Untitled document" in `folder` of `space` (default: the
   * top of the personal space), `Untitled document (2)` when taken, and open it.
   */
  async function create(kind: NewKind, space?: SpaceResource, folder = '/') {
    const target = space ?? spacesStore.personalSpace
    if (!target) throw new Error($gettext('No personal space to create the document in'))
    const base = $gettext('Untitled document')
    const dir = folder.replace(/\/$/, '')
    for (let n = 1; n < 100; n++) {
      const name = n === 1 ? `${base}.${kind}` : `${base} (${n}).${kind}`
      try {
        openNew(target, await putEmpty(target, `${dir}/${name}`))
        return
      } catch (error) {
        // Taken: try the next name.
        if (!isTaken(error)) throw error
      }
    }
    throw new Error('no free name')
  }

  /**
   * Create an empty file called `name` in `folder` of `space` and open it.
   * Throws when the name is taken (see `isTaken`) or the folder can't be written.
   *
   * Opened by a route change, not a page load: this runs inside a dialog's
   * confirm, which OpenCloud tracks as a loading task, and a page load while
   * one runs makes the browser ask "leave site?" (the loading service's
   * `beforeunload`). The editor wrapper reloads on the route's new file, and
   * asks about unsaved changes only when there are some.
   */
  async function createNamed(space: SpaceResource, folder: string, name: string) {
    await open(space, await putEmpty(space, `${folder.replace(/\/$/, '')}/${name}`))
  }

  return { list, open, create, createNamed }
}

/** Whether a failed write failed because a file of that name exists. */
export function isTaken(error: unknown): boolean {
  const status = (error as { statusCode?: number } | undefined)?.statusCode
  return status === 412 || status === 409
}
