import { MAX_LIBRARY_BACKUP_SIZE } from '@/lib/character/characterTransfer'
import { libraryHandoff } from '@/lib/character/libraryHandoffProtocol'
import { parseCharacterData } from '@/lib/character/savedCharacterAdmission'
import type { Character } from '@/types/character'
import { readDesktopLibraryTransferState, receiveCharacterLibrary } from './idb-storage'

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export async function inspectDesktopLibraryDestination() {
  const { snapshot, revision, receipt } = await readDesktopLibraryTransferState()
  if (snapshot === undefined && revision === undefined && receipt === undefined) return 'empty'
  if (
    !isRecord(snapshot) ||
    snapshot.version !== 0 ||
    !isRecord(snapshot.state) ||
    !Array.isArray(snapshot.state.characters) ||
    !Array.isArray(snapshot.state.unsupportedCharacters)
  ) {
    return 'uncertain'
  }

  const uuid = libraryHandoff.shape.id
  if (
    isRecord(receipt) &&
    uuid.safeParse(receipt.id).success &&
    typeof receipt.digest === 'string' &&
    /^[a-f0-9]{64}$/.test(receipt.digest) &&
    uuid.safeParse(receipt.revision).success &&
    uuid.safeParse(revision).success
  ) {
    // The receipt records the import revision. Normal saves may advance the library revision.
    return 'transferred'
  }
  return 'existing'
}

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
  return handoff.id
}
