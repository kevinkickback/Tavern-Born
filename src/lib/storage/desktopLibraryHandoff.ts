import { z } from 'zod'
import { MAX_LIBRARY_BACKUP_SIZE } from '@/lib/character/characterTransfer'
import { parseCharacterData } from '@/lib/character/savedCharacterAdmission'
import type { Character } from '@/types/character'
import { receiveCharacterLibrary } from './idb-storage'

const libraryHandoff = z.strictObject({
  kind: z.literal('tavern-born-library-handoff'),
  version: z.literal(1),
  id: z.uuid(),
  characters: z.array(z.unknown()),
  unsupportedCharacters: z.array(z.unknown()),
})

export async function importDesktopLibraryHandoff(bytes: ArrayBuffer) {
  if (!bytes.byteLength || bytes.byteLength > MAX_LIBRARY_BACKUP_SIZE) {
    throw new Error('The character transfer has an invalid size.')
  }

  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const decoded: unknown = JSON.parse(text, (_key, value: unknown) => {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error('The character transfer contains an invalid number.')
    }
    return value
  })
  const handoff = libraryHandoff.parse(decoded)
  const characters: Character[] = []
  const ids = new Set<string>()
  for (const entry of handoff.characters) {
    const { data } = parseCharacterData(entry)
    if (!data) throw new Error('The character transfer includes an unsupported character.')
    if (ids.has(data.id))
      throw new Error('The character transfer includes duplicate character IDs.')
    ids.add(data.id)
    characters.push(data)
  }

  const checksum = await crypto.subtle.digest('SHA-256', bytes)
  const digest = Array.from(new Uint8Array(checksum), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  const result = await receiveCharacterLibrary(
    { id: handoff.id, digest },
    { characters, unsupportedCharacters: handoff.unsupportedCharacters },
  )
  if (result === 'occupied') {
    throw new Error('This Tauri profile already has a character library or a different transfer.')
  }
}
