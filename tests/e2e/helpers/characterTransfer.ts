import { expect } from '@playwright/test'
import { prepareCharacterDownload, prepareLibraryDownload } from '@/lib/character/characterTransfer'
import type { Character } from '@/types/character'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { prepareCharacterImport } from '../../fixtures/validatedCharacterTransfer'

/** Both public transfer formats must retain the committed history without validation failures. */
export function expectCharacterHistoryTransfers(saved: Character) {
  for (const file of [prepareCharacterDownload(saved), prepareLibraryDownload([saved])]) {
    const restored = prepareCharacterImport(
      file.text,
      file.filename,
      (value) => characterPersistenceSchema.safeParse(value).error?.message ?? null,
    )
    expect(restored.failures).toEqual([])
    expect(restored.characters[0].character.history).toEqual(saved.history)
  }
}
