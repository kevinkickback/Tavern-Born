import type { StorageValue } from 'zustand/middleware'
import type { Character } from '@/types/character'

export const CHARACTER_LIBRARY_KEY = 'character-storage'

export interface CharacterLibrary {
  characters: Character[]
  unsupportedCharacters: unknown[]
}

export interface CatalogCharacterLibraryWrite {
  expected: string
  next: StorageValue<CharacterLibrary>
}
