/**
 * The open editor's save, for actions outside it: the top bar's ⋮ menu
 * (`newDocument.ts`) is registered by the app, not by the editor component,
 * so it reaches the editor through here. `App.vue` sets it while mounted.
 */
let saveOpen: (() => Promise<void>) | undefined

/** Set (or, with `undefined`, clear) the open editor's save. Returns a function that clears it. */
export function setSaveOpen(save: () => Promise<void>): () => void {
  saveOpen = save
  return () => {
    if (saveOpen === save) saveOpen = undefined
  }
}

/** Save the open document if it has unsaved changes; nothing when no editor is open. */
export async function saveOpenDocument(): Promise<void> {
  await saveOpen?.()
}
