import { reserveCharacterEdits, waitForCharacterEdits } from '@/lib/pendingCharacterEdits'
import { reserveCharacterLibraryExit, useCharacterStore } from '@/store/characterStore'

export async function saveDraftForExit(): Promise<symbol> {
  await waitForCharacterEdits()
  const draft = useCharacterStore.getState()
  if (draft.hasUnsavedChanges()) await draft.saveActiveCharacter()
  return draft.editSession
}

export async function commitTauriExit(ready: () => boolean, exit: () => Promise<unknown>) {
  const library = reserveCharacterLibraryExit()
  if (!library) return false
  const edits = reserveCharacterEdits()
  const body = document.body
  const wasInert = body.inert
  body.inert = true
  let committed = false
  try {
    await Promise.all([library.drained, edits.drained])
    if (!ready()) return false
    await exit()
    committed = true
    return true
  } finally {
    if (!committed) {
      edits.release()
      library.release()
      body.inert = wasInert
    }
  }
}

export function isSavedDraftForExit(session: symbol): boolean {
  const current = useCharacterStore.getState()
  return current.editSession === session && !current.hasUnsavedChanges()
}
