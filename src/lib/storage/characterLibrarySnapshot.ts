import type { StorageValue } from 'zustand/middleware'
import type { Character } from '@/types/character'

export const CHARACTER_LIBRARY_KEY = 'character-storage'
export const CHARACTER_LIBRARY_REVISION_KEY = 'character-storage-revision'

export type CharacterLibraryRevision = string | null

export interface CharacterLibrary {
  characters: Character[]
  unsupportedCharacters: unknown[]
}

export interface CatalogCharacterLibraryUpdate {
  expected: CharacterLibraryRevision
  write?: { snapshot: StorageValue<CharacterLibrary>; revision: string }
}

export function withCharacterLibraryRevision(
  store: IDBObjectStore,
  expected: CharacterLibraryRevision,
  compare: (matches: boolean) => void,
) {
  const revision = store.get(CHARACTER_LIBRARY_REVISION_KEY)
  revision.onsuccess = () => compare((revision.result ?? null) === expected)
}

export function putCharacterLibrary(
  store: IDBObjectStore,
  snapshot: StorageValue<CharacterLibrary> | null,
  revision: string,
) {
  if (snapshot) store.put(snapshot, CHARACTER_LIBRARY_KEY)
  else store.delete(CHARACTER_LIBRARY_KEY)
  store.put(revision, CHARACTER_LIBRARY_REVISION_KEY)
}
