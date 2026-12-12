import { useCharacterStore } from '@/store/characterStore'

export async function saveDraftForExit(): Promise<symbol> {
  const draft = useCharacterStore.getState()
  if (draft.hasUnsavedChanges()) await draft.saveActiveCharacter()
  return draft.editSession
}

export function isSavedDraftForExit(session: symbol): boolean {
  const current = useCharacterStore.getState()
  return current.editSession === session && !current.hasUnsavedChanges()
}
