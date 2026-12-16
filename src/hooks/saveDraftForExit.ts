import { reserveCharacterLibraryExit, useCharacterStore } from '@/store/characterStore'

export async function saveDraftForExit(): Promise<symbol> {
  const draft = useCharacterStore.getState()
  if (draft.hasUnsavedChanges()) await draft.saveActiveCharacter()
  return draft.editSession
}

export async function commitTauriExit(ready: () => boolean, exit: () => Promise<unknown>) {
  const library = reserveCharacterLibraryExit()
  if (!library) return false
  const { drained, release } = library
  const body = document.body
  const wasInert = body.inert
  body.inert = true
  let committed = false
  try {
    await drained
    if (!ready()) return false
    await exit()
    committed = true
    return true
  } finally {
    if (!committed) {
      release()
      body.inert = wasInert
    }
  }
}

export function isSavedDraftForExit(session: symbol): boolean {
  const current = useCharacterStore.getState()
  return current.editSession === session && !current.hasUnsavedChanges()
}
