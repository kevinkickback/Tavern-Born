import { z } from 'zod'
import { type CatalogAdmissionStep, readCatalogHandoff } from '@/lib/character/catalogHandoff'
import { MAX_LIBRARY_BACKUP_SIZE } from '@/lib/character/characterTransfer'
import {
  libraryHandoff,
  MAX_PACKAGED_BACKUP_BYTES,
  MAX_PACKAGED_CATALOG_PROFILE_BYTES,
  MAX_PACKAGED_LIBRARY_BYTES,
  MAX_PACKAGED_PROFILE_BYTES,
  MAX_RESTAGE_REQUEST_BYTES,
  stagedLibraryReceipt,
} from '@/lib/character/libraryHandoffProtocol'
import { parseCharacterData } from '@/lib/character/savedCharacterAdmission'
import { initThemeFromStorage } from '@/lib/themeManager'
import type { Character } from '@/types/character'
import {
  checkLocalPreferences,
  localStorageHandoff,
  restoreLocalPreferences,
} from './desktopLocalStorageHandoff'
import {
  type AdmittedPlayerState,
  applyPendingLocalPreferences,
  matchesCommittedTransfer,
  matchesStagedLibrary,
  promoteStagedLibrary,
  readExistingDesktopLibraryTransferState,
  receiveCharacterLibrary,
} from './idb-storage'
import { PENDING_LOCAL_PREFERENCES_KEY } from './profileStorageKeys'

const verificationRequest = z.strictObject({
  revision: z.uuid(),
  payload: z.unknown(),
})
const coldVerificationRequest = verificationRequest.extend({
  expectedDigest: stagedLibraryReceipt.shape.digest.optional(),
})
const restageRequest = z.strictObject({ payload: z.unknown(), previous: verificationRequest })

export type StageStep =
  | 'stage-decode'
  | 'stage-envelope'
  | 'stage-characters'
  | 'stage-digest'
  | CatalogAdmissionStep
  | 'stage-write'

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function readTransferCharacters(entries: unknown[]): Character[] {
  const characters: Character[] = []
  const ids = new Set<string>()
  for (const entry of entries) {
    const { data } = parseCharacterData(entry)
    if (!data) throw new Error('The character transfer includes an unsupported character.')
    if (ids.has(data.id))
      throw new Error('The character transfer includes duplicate character IDs.')
    ids.add(data.id)
    characters.push(data)
  }
  return characters
}

function classifyDesktopLibraryDestination(
  saved: Awaited<ReturnType<typeof readExistingDesktopLibraryTransferState>>,
) {
  if (!saved) return 'empty'
  const { snapshot, revision, receipt } = saved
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

  const uuid = stagedLibraryReceipt.shape.id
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
    if (receipt.staged === undefined) {
      try {
        readTransferCharacters(snapshot.state.characters)
        return 'transferred'
      } catch {
        return 'uncertain'
      }
    }
  }
  return 'existing'
}

export async function inspectDesktopLibraryDestination() {
  return classifyDesktopLibraryDestination(await readExistingDesktopLibraryTransferState())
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

async function admitTransfer(
  decoded: unknown,
  bytes: BufferSource,
  reportStep?: (step: StageStep) => void,
) {
  reportStep?.('stage-envelope')
  const handoff = libraryHandoff.parse(decoded)
  reportStep?.('stage-characters')
  const characters = readTransferCharacters(handoff.characters)

  reportStep?.('stage-digest')
  const checksum = await crypto.subtle.digest('SHA-256', bytes)
  const digest = Array.from(new Uint8Array(checksum), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  const legacyState = 'playerState' in handoff ? handoff.playerState : undefined
  let playerState: AdmittedPlayerState | undefined = legacyState
  if ('catalog' in handoff) {
    playerState = { ...legacyState, catalog: await readCatalogHandoff(handoff.catalog, reportStep) }
  }
  return {
    identity: { id: handoff.id, digest },
    library: { characters, unsupportedCharacters: handoff.unsupportedCharacters },
    playerState,
  }
}

function packagedPayloadLimit(payload: unknown) {
  if (isRecord(payload) && 'catalog' in payload) return MAX_PACKAGED_CATALOG_PROFILE_BYTES
  if (isRecord(payload) && 'playerState' in payload) return MAX_PACKAGED_PROFILE_BYTES
  return MAX_PACKAGED_LIBRARY_BYTES
}

function encodePayload(payload: unknown) {
  return new TextEncoder().encode(JSON.stringify(payload))
}

async function saveTransfer(
  transfer: Awaited<ReturnType<typeof admitTransfer>>,
  staged: boolean,
  previous?: Awaited<ReturnType<typeof admitTransfer>> & {
    revision: string
    resumeCommitted?: true
  },
) {
  const { identity, library, playerState } = transfer
  const local = playerState?.[PENDING_LOCAL_PREFERENCES_KEY]
  const beforeWrite = local
    ? () =>
        checkLocalPreferences(
          localStorage,
          local,
          previous?.playerState?.[PENDING_LOCAL_PREFERENCES_KEY],
        )
    : undefined
  const result = await receiveCharacterLibrary(
    identity,
    library,
    staged,
    previous,
    playerState,
    beforeWrite,
  )
  if (!result) {
    throw new Error('This Tauri profile already has a character library or a different transfer.')
  }
  return { id: identity.id, revision: result.revision }
}

export function stageDesktopLibraryHandoff(bytes: ArrayBuffer) {
  return stageDesktopLibraryHandoffWithDiagnostics(bytes)
}

export async function stageDesktopLibraryHandoffWithDiagnostics(
  bytes: ArrayBuffer,
  reportStep?: (step: StageStep) => void,
  retryCommittedSetup?: true,
) {
  reportStep?.('stage-decode')
  if (bytes.byteLength > MAX_RESTAGE_REQUEST_BYTES) {
    throw new Error('The staged replacement exceeds the bridge size limit.')
  }
  const decoded = readTransfer(bytes)
  if (!isRecord(decoded) || !('previous' in decoded)) {
    if (bytes.byteLength > packagedPayloadLimit(decoded)) {
      throw new Error('The staged library exceeds the bridge size limit.')
    }
    const transfer = await admitTransfer(decoded, encodePayload(decoded), reportStep)
    reportStep?.('stage-write')
    return saveTransfer(transfer, true)
  }

  reportStep?.('stage-envelope')
  const request = restageRequest.parse(decoded)
  const current = encodePayload(request.payload)
  const prior = encodePayload(request.previous.payload)
  if (
    current.byteLength > packagedPayloadLimit(request.payload) ||
    prior.byteLength > packagedPayloadLimit(request.previous.payload)
  ) {
    throw new Error('The staged replacement exceeds the bridge size limit.')
  }
  const previous = await admitTransfer(request.previous.payload, prior, reportStep)
  const next = await admitTransfer(request.payload, current, reportStep)
  reportStep?.('stage-envelope')
  if (previous.identity.id === next.identity.id) {
    throw new Error('A staged replacement requires a new transfer ID.')
  }
  reportStep?.('stage-write')
  return saveTransfer(next, true, {
    ...previous,
    revision: request.previous.revision,
    resumeCommitted: retryCommittedSetup,
  })
}

export async function importDesktopLibraryHandoff(bytes: ArrayBuffer) {
  return (await saveTransfer(await admitTransfer(readTransfer(bytes), bytes), false)).id
}

export async function restorePendingDesktopLocalPreferences() {
  await applyPendingLocalPreferences((value) => {
    restoreLocalPreferences(localStorage, localStorageHandoff.parse(value))
    initThemeFromStorage()
  })
}

async function readColdVerification(bytes: ArrayBuffer, requireDigest = false) {
  if (bytes.byteLength > MAX_PACKAGED_BACKUP_BYTES) {
    throw new Error('The verification request exceeds the bridge size limit.')
  }
  const request = coldVerificationRequest.parse(readTransfer(bytes))
  const payload = encodePayload(request.payload)
  if (payload.byteLength > packagedPayloadLimit(request.payload)) {
    throw new Error('The reopened library exceeds the bridge size limit.')
  }
  const expected = await admitTransfer(request.payload, payload)
  if (
    (requireDigest || request.expectedDigest !== undefined) &&
    request.expectedDigest !== expected.identity.digest
  ) {
    throw new Error('The reopened library does not match the reported backup digest.')
  }
  return { ...expected, revision: request.revision }
}

export async function verifyDesktopLibraryHandoff(
  bytes: ArrayBuffer,
  { requireDigest = false, allowCommitted = false } = {},
) {
  const expected = await readColdVerification(bytes, requireDigest)
  const saved = await readExistingDesktopLibraryTransferState(expected.playerState)
  const receipt = saved?.receipt
  const appliedPreferences = isRecord(receipt) && receipt.localPreferences === 'applied'
  if (
    !saved ||
    (!matchesStagedLibrary(saved, expected) &&
      !(allowCommitted && matchesCommittedTransfer(saved, expected, appliedPreferences)))
  ) {
    throw new Error('The reopened library does not match the verified transfer.')
  }
  const local = expected.playerState?.[PENDING_LOCAL_PREFERENCES_KEY]
  if (local) {
    if (appliedPreferences) {
      for (const [key, value] of Object.entries(local)) {
        if (value !== undefined && localStorage.getItem(key) !== value) {
          throw new Error('The reopened local preferences do not match the verified transfer.')
        }
      }
    } else {
      checkLocalPreferences(localStorage, local, local)
    }
  }
  return { id: expected.identity.id, revision: expected.revision }
}

export async function promoteDesktopLibraryHandoff(bytes: ArrayBuffer) {
  const expected = await readColdVerification(bytes, true)
  const local = expected.playerState?.[PENDING_LOCAL_PREFERENCES_KEY]
  const beforeCommit = local ? () => checkLocalPreferences(localStorage, local, local) : undefined
  if (!(await promoteStagedLibrary(expected, beforeCommit))) {
    throw new Error('The reopened library no longer matches the verified transfer.')
  }
  return { id: expected.identity.id, revision: expected.revision }
}

export async function reconcileDesktopLibraryActivation(
  identity: unknown,
  readFrame: () => Promise<ArrayBuffer>,
) {
  const expected = stagedLibraryReceipt.parse(identity)
  const saved = await readExistingDesktopLibraryTransferState()
  const receipt = saved?.receipt
  if (
    !isRecord(receipt) ||
    receipt.id !== expected.id ||
    receipt.digest !== expected.digest ||
    receipt.revision !== expected.revision
  ) {
    throw new Error('The activation does not match this library.')
  }
  // A normal save advances the live revision, not the original import receipt.
  if (receipt.staged === undefined && classifyDesktopLibraryDestination(saved) === 'transferred') {
    return
  }
  if (receipt.staged !== true) throw new Error('The activated macOS library needs recovery.')
  await promoteDesktopLibraryHandoff(await readFrame())
}

export async function probeStagedDesktopLibrary(bytes: ArrayBuffer) {
  const resume = '{"resume":true}'
  const committed = '{"committed":true}'
  const request = bytes.byteLength <= committed.length ? new TextDecoder().decode(bytes) : ''
  if (request !== '{}' && request !== resume && request !== committed) {
    throw new Error('The destination probe request is invalid.')
  }
  const saved = await readExistingDesktopLibraryTransferState()
  if (!saved) return null

  const { revision, receipt, snapshot } = saved
  if (revision === undefined && receipt === undefined && snapshot === undefined) return null
  if (
    !isRecord(receipt) ||
    !(
      (request !== committed && receipt.staged === true) ||
      (request !== '{}' && receipt.staged === undefined)
    ) ||
    revision !== receipt.revision ||
    !snapshot
  ) {
    throw new Error('The destination does not have an untouched preliminary transfer.')
  }
  return stagedLibraryReceipt.parse({ id: receipt.id, digest: receipt.digest, revision })
}
