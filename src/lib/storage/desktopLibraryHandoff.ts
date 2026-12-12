import { z } from 'zod'
import { MAX_LIBRARY_BACKUP_SIZE } from '@/lib/character/characterTransfer'
import { libraryHandoff } from '@/lib/character/libraryHandoffProtocol'
import { parseCharacterData } from '@/lib/character/savedCharacterAdmission'
import type { Character } from '@/types/character'
import {
  readDesktopLibraryTransferState,
  receiveCharacterLibrary,
  reopenDesktopLibraryTransferState,
} from './idb-storage'

const verificationRequest = z.strictObject({
  revision: z.uuid(),
  payload: z.unknown(),
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function sameState(actual: unknown, expected: unknown): boolean {
  if (Object.is(actual, expected)) return true
  if (!actual || !expected || typeof actual !== 'object' || typeof expected !== 'object') {
    return false
  }
  if (Object.getPrototypeOf(actual) !== Object.getPrototypeOf(expected)) return false
  if (Array.isArray(actual) && Array.isArray(expected) && actual.length !== expected.length) {
    return false
  }
  const keys = Object.keys(expected)
  const saved = actual as Record<string, unknown>
  const original = expected as Record<string, unknown>
  return (
    keys.length === Object.keys(saved).length &&
    keys.every(
      (key) =>
        Object.getOwnPropertyDescriptor(saved, key)?.enumerable === true &&
        sameState(saved[key], original[key]),
    )
  )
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
    if (receipt.staged === true) return 'staged'
    // The receipt records the import revision. Normal saves may advance the library revision.
    if (receipt.staged === undefined) return 'transferred'
  }
  return 'existing'
}

function readTransfer(bytes: ArrayBuffer): unknown {
  if (!bytes.byteLength || bytes.byteLength > MAX_LIBRARY_BACKUP_SIZE) {
    throw new Error('The character transfer has an invalid size.')
  }

  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  return JSON.parse(text, (_key, value: unknown) => {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error('The character transfer contains an invalid number.')
    }
    return value
  })
}

async function admitTransfer(decoded: unknown, bytes: BufferSource) {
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
  return {
    identity: { id: handoff.id, digest },
    library: { characters, unsupportedCharacters: handoff.unsupportedCharacters },
  }
}

async function receiveDesktopLibraryHandoff(bytes: ArrayBuffer, staged: boolean) {
  const { identity, library } = await admitTransfer(readTransfer(bytes), bytes)
  const result = await receiveCharacterLibrary(identity, library, staged)
  if (!result) {
    throw new Error('This Tauri profile already has a character library or a different transfer.')
  }
  return { id: identity.id, revision: result.revision }
}

export function stageDesktopLibraryHandoff(bytes: ArrayBuffer) {
  return receiveDesktopLibraryHandoff(bytes, true)
}

export async function importDesktopLibraryHandoff(bytes: ArrayBuffer) {
  return (await receiveDesktopLibraryHandoff(bytes, false)).id
}

export async function verifyDesktopLibraryHandoff(bytes: ArrayBuffer) {
  const request = verificationRequest.parse(readTransfer(bytes))
  const originalBytes = new TextEncoder().encode(JSON.stringify(request.payload))
  const { identity, library } = await admitTransfer(request.payload, originalBytes)
  const { snapshot, receipt, revision } = await reopenDesktopLibraryTransferState()
  if (
    !isRecord(receipt) ||
    receipt.staged !== true ||
    receipt.id !== identity.id ||
    receipt.digest !== identity.digest ||
    receipt.revision !== request.revision ||
    revision !== request.revision ||
    !sameState(snapshot, { state: library, version: 0 })
  ) {
    throw new Error('The reopened library does not match the verified transfer.')
  }
  return { id: identity.id, revision }
}
