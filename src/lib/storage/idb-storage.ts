import { createStore, del, get, promisifyRequest, set } from 'idb-keyval'
import type { PersistStorage, StorageValue } from 'zustand/middleware'
import type { CatalogHandoff } from '@/lib/character/catalogHandoff'
import type { PlayerStateHandoff } from '@/lib/character/playerStateHandoff'
import {
  CATALOG_HANDOFF_KEYS,
  GAME_DATA_CACHE_KEY,
  GAME_DATA_SETTINGS_KEY,
  MIGRATED_REMOTE_CATALOG_KEY,
  migratedCatalogFingerprint,
} from './catalogStorageKeys'
import {
  CHARACTER_LIBRARY_KEY,
  CHARACTER_LIBRARY_REVISION_KEY,
  type CharacterLibrary,
  type CharacterLibraryRevision,
  putCharacterLibrary,
  withCharacterLibraryRevision,
} from './characterLibrarySnapshot'
import { PENDING_LOCAL_PREFERENCES_KEY, TRANSFERRED_PLAYER_STATE_KEYS } from './profileStorageKeys'

export function createIdbStorage<T>(options?: { allowUnreadable: boolean }): PersistStorage<T> {
  return {
    getItem: async (name) => {
      const entry = get<StorageValue<T>>(name)
      return (await (options?.allowUnreadable ? entry.catch(() => null) : entry)) ?? null
    },
    setItem: async (name, value) => {
      await set(name, value)
    },
    removeItem: async (name) => {
      await del(name)
    },
  }
}

const characterLibraryStore = createStore('keyval-store', 'keyval')
const HANDOFF_RECEIPT_KEY = 'character-library-handoff-receipt'

export type AdmittedPlayerState = PlayerStateHandoff & { catalog?: CatalogHandoff }
type CatalogKey = (typeof CATALOG_HANDOFF_KEYS)[number]
type PlayerStateKey = (typeof TRANSFERRED_PLAYER_STATE_KEYS)[number] | CatalogKey
type PlayerStateReads = ReturnType<typeof readPlayerState>

function readPlayerState(store: IDBObjectStore, keys: readonly PlayerStateKey[]) {
  return keys.map((key) => ({
    key,
    exists: store.getKey(key),
    value: store.get(key),
  }))
}

function observedPlayerState(reads: PlayerStateReads) {
  const values = new Map<PlayerStateKey, unknown>()
  for (const { key, exists, value } of reads) {
    if (exists.result !== undefined) values.set(key, value.result)
  }
  return values
}

function transferredKeys(state?: AdmittedPlayerState): readonly PlayerStateKey[] {
  const playerKeys = TRANSFERRED_PLAYER_STATE_KEYS.filter((key) => state?.[key] !== undefined)
  // The persisted catalog is a single generation. A missing row is part of that generation.
  return state?.catalog ? [...playerKeys, ...CATALOG_HANDOFF_KEYS] : playerKeys
}

function isCatalogKey(key: PlayerStateKey): key is CatalogKey {
  return CATALOG_HANDOFF_KEYS.some((catalogKey) => catalogKey === key)
}

function playerValue(key: PlayerStateKey, state?: AdmittedPlayerState) {
  return isCatalogKey(key) ? state?.catalog?.[key] : state?.[key]
}

async function readTransferState(store: IDBObjectStore, keys: readonly PlayerStateKey[]) {
  const snapshot = store.get(CHARACTER_LIBRARY_KEY)
  const revision = store.get(CHARACTER_LIBRARY_REVISION_KEY)
  const receipt = store.get(HANDOFF_RECEIPT_KEY)
  const playerState = readPlayerState(store, keys)
  await promisifyRequest(store.transaction)
  return {
    snapshot: snapshot.result as unknown,
    revision: revision.result as unknown,
    receipt: receipt.result as unknown,
    playerState: playerState.length ? observedPlayerState(playerState) : undefined,
  }
}

async function openExistingLibrary() {
  const open = indexedDB.open('keyval-store')
  let missing = false
  open.onupgradeneeded = () => {
    missing = true
    open.transaction?.abort()
  }
  try {
    return await promisifyRequest(open)
  } catch (error) {
    if (missing) return null
    throw error
  }
}

export async function hasDesktopTransferMarkers() {
  const db = await openExistingLibrary()
  if (!db) return false
  try {
    const transaction = db.transaction('keyval', 'readonly')
    const store = transaction.objectStore('keyval')
    const receipt = store.getKey(HANDOFF_RECEIPT_KEY)
    const pending = store.getKey(PENDING_LOCAL_PREFERENCES_KEY)
    await promisifyRequest(transaction)
    return receipt.result !== undefined || pending.result !== undefined
  } finally {
    db.close()
  }
}

export async function applyPendingLocalPreferences(apply: (saved: unknown) => void) {
  const db = await openExistingLibrary()
  if (!db) throw new Error('The transferred Tauri profile is unavailable.')
  try {
    const transaction = db.transaction('keyval', 'readwrite', { durability: 'strict' })
    const store = transaction.objectStore('keyval')
    const receipt = store.get(HANDOFF_RECEIPT_KEY)
    const revision = store.get(CHARACTER_LIBRARY_REVISION_KEY)
    const pending = store.get(PENDING_LOCAL_PREFERENCES_KEY)
    const pendingKey = store.getKey(PENDING_LOCAL_PREFERENCES_KEY)
    let failure: unknown
    pendingKey.onsuccess = () => {
      try {
        const current = receipt.result as SavedLibraryReceipt | undefined
        if (!current || current.staged !== undefined) {
          throw new Error('Local preferences require a completed transfer.')
        }
        if (current.localPreferences !== 'pending') {
          if (
            pendingKey.result !== undefined ||
            (current.localPreferences !== undefined && current.localPreferences !== 'applied')
          ) {
            throw new Error(
              'The local preference journal does not belong to this pending transfer.',
            )
          }
          return
        }
        const journal = pending.result
        if (
          !journal ||
          typeof current.id !== 'string' ||
          typeof current.digest !== 'string' ||
          revision.result !== current.revision ||
          journal.id !== current.id ||
          journal.digest !== current.digest
        ) {
          throw new Error('The transferred local preferences are missing or have changed.')
        }
        apply(journal.values)
        store.put({ ...current, localPreferences: 'applied' }, HANDOFF_RECEIPT_KEY)
        store.delete(PENDING_LOCAL_PREFERENCES_KEY)
      } catch (error) {
        failure = error
        transaction.abort()
      }
    }
    try {
      await promisifyRequest(transaction)
    } catch (error) {
      throw failure ?? error
    }
  } finally {
    db.close()
  }
}

export async function readExistingDesktopLibraryTransferState(expected?: AdmittedPlayerState) {
  const db = await openExistingLibrary()
  if (!db) return null
  try {
    return await readTransferState(
      db.transaction('keyval', 'readonly').objectStore('keyval'),
      transferredKeys(expected),
    )
  } finally {
    db.close()
  }
}

type LibraryHandoffIdentity = { id: string; digest: string }
type SavedLibraryReceipt = LibraryHandoffIdentity & {
  revision: string
  staged?: true
  localPreferences?: 'pending' | 'applied'
}
type LibraryHandoffResult = { revision: string } | null
type TransferState = Awaited<ReturnType<typeof readTransferState>>
type ExpectedStage = {
  identity: LibraryHandoffIdentity
  library: CharacterLibrary
  revision: string
  playerState?: AdmittedPlayerState
}

function sameState(
  actual: unknown,
  expected: unknown,
  pairs = new WeakMap<object, object>(),
  expectedObjects = new WeakSet<object>(),
): boolean {
  if (!actual || !expected || typeof actual !== 'object' || typeof expected !== 'object') {
    return Object.is(actual, expected)
  }
  const paired = pairs.get(actual)
  if (paired) return paired === expected
  if (expectedObjects.has(expected)) return false
  pairs.set(actual, expected)
  expectedObjects.add(expected)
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
        sameState(saved[key], original[key], pairs, expectedObjects),
    )
  )
}

export function matchesStagedLibrary(saved: TransferState, expected: ExpectedStage): boolean {
  return matchesTransferredLibrary(saved, expected, true)
}

export function matchesCommittedTransfer(
  saved: TransferState,
  expected: ExpectedStage,
  appliedPreferences = false,
): boolean {
  return matchesTransferredLibrary(saved, expected, false, appliedPreferences)
}

function matchesTransferredLibrary(
  saved: TransferState,
  expected: ExpectedStage,
  staged: boolean,
  appliedPreferences = false,
): boolean {
  const preferences = localPreferenceReceipt(expected.playerState)
  if (appliedPreferences && preferences.localPreferences !== 'pending') return false
  return (
    saved.revision === expected.revision &&
    sameState(saved.receipt, {
      ...expected.identity,
      revision: expected.revision,
      ...(staged ? { staged: true } : {}),
      ...(appliedPreferences ? { localPreferences: 'applied' } : preferences),
    }) &&
    sameState(saved.snapshot, { state: expected.library, version: 0 }) &&
    matchesPlayerState(
      saved.playerState,
      expected.identity,
      expected.playerState,
      appliedPreferences,
    )
  )
}

export async function promoteStagedLibrary(expected: ExpectedStage, beforeCommit?: () => void) {
  const db = await openExistingLibrary()
  if (!db) return false
  try {
    const transaction = db.transaction('keyval', 'readwrite', { durability: 'strict' })
    const store = transaction.objectStore('keyval')
    const snapshot = store.get(CHARACTER_LIBRARY_KEY)
    const revision = store.get(CHARACTER_LIBRARY_REVISION_KEY)
    const playerState = readPlayerState(store, transferredKeys(expected.playerState))
    const receipt = store.get(HANDOFF_RECEIPT_KEY)
    let promoted = false
    let failure: unknown
    receipt.onsuccess = () => {
      const saved = {
        snapshot: snapshot.result,
        revision: revision.result,
        receipt: receipt.result,
        playerState: observedPlayerState(playerState),
      }
      const pending = matchesTransferredLibrary(saved, expected, true)
      if (!pending && !matchesTransferredLibrary(saved, expected, false)) return
      try {
        beforeCommit?.()
        if (pending) {
          recordMigratedRemoteCatalog(store, expected.playerState)
          store.put(
            {
              ...expected.identity,
              revision: expected.revision,
              ...localPreferenceReceipt(expected.playerState),
            },
            HANDOFF_RECEIPT_KEY,
          )
        }
        promoted = true
      } catch (error) {
        failure = error
        transaction.abort()
      }
    }
    try {
      await promisifyRequest(transaction)
    } catch (error) {
      throw failure ?? error
    }
    return promoted
  } finally {
    db.close()
  }
}

function localPreferenceReceipt(playerState?: PlayerStateHandoff) {
  return playerState?.[PENDING_LOCAL_PREFERENCES_KEY]
    ? { localPreferences: 'pending' as const }
    : {}
}

function recordMigratedRemoteCatalog(store: IDBObjectStore, playerState?: AdmittedPlayerState) {
  const catalog = playerState?.catalog
  const saved = catalog?.[GAME_DATA_SETTINGS_KEY]
  if (saved?.state.dataSourceConfig?.type === 'remote' && !catalog?.[GAME_DATA_CACHE_KEY]) {
    store.put(migratedCatalogFingerprint(saved), MIGRATED_REMOTE_CATALOG_KEY)
  }
}

function storedPlayerValue(key: PlayerStateKey, value: unknown, identity: LibraryHandoffIdentity) {
  return key === PENDING_LOCAL_PREFERENCES_KEY ? { ...identity, values: value } : value
}

function matchesPlayerState(
  saved: Map<PlayerStateKey, unknown> | undefined,
  identity: LibraryHandoffIdentity,
  expected?: AdmittedPlayerState,
  appliedPreferences = false,
): boolean {
  return transferredKeys(expected).every((key) => {
    if (appliedPreferences && key === PENDING_LOCAL_PREFERENCES_KEY) return !saved?.has(key)
    const value = playerValue(key, expected)
    return value === undefined
      ? !saved?.has(key)
      : sameState(saved?.get(key), storedPlayerValue(key, value, identity))
  })
}

export function receiveCharacterLibrary(
  identity: LibraryHandoffIdentity,
  library: CharacterLibrary,
  staged: boolean,
  previous?: ExpectedStage & { resumeCommitted?: true },
  playerState?: AdmittedPlayerState,
  beforeWrite?: () => void,
): Promise<LibraryHandoffResult> {
  return characterLibraryStore('readonly', async (currentStore) => {
    const transaction = currentStore.transaction.db.transaction(currentStore.name, 'readwrite', {
      durability: 'strict',
    })
    const store = transaction.objectStore(currentStore.name)
    const libraryKey = store.getKey(CHARACTER_LIBRARY_KEY)
    const hasLocalPreferences = playerState?.[PENDING_LOCAL_PREFERENCES_KEY] !== undefined
    const snapshot = staged || hasLocalPreferences ? store.get(CHARACTER_LIBRARY_KEY) : undefined
    const revisionKey = store.getKey(CHARACTER_LIBRARY_REVISION_KEY)
    const revision = store.get(CHARACTER_LIBRARY_REVISION_KEY)
    const receipt = store.get(HANDOFF_RECEIPT_KEY)
    const previouslyOwned = new Set(transferredKeys(previous?.playerState))
    const playerStateKeys = [...new Set([...previouslyOwned, ...transferredKeys(playerState)])]
    const playerStateReads = readPlayerState(store, playerStateKeys)
    const receiptKey = store.getKey(HANDOFF_RECEIPT_KEY)
    let result: LibraryHandoffResult = null
    let failure: unknown

    receiptKey.onsuccess = () => {
      const value = receipt.result as SavedLibraryReceipt | undefined
      const saved = {
        snapshot: snapshot?.result,
        revision: revision.result,
        receipt: value,
        playerState: observedPlayerState(playerStateReads),
      }
      const applied =
        !staged &&
        value?.localPreferences === 'applied' &&
        !saved.playerState.has(PENDING_LOCAL_PREFERENCES_KEY)
      const replayedState = applied
        ? { ...playerState, [PENDING_LOCAL_PREFERENCES_KEY]: undefined }
        : playerState
      if (
        libraryKey.result !== undefined &&
        value?.id === identity.id &&
        value.digest === identity.digest &&
        value.staged === (staged ? true : undefined) &&
        typeof value.revision === 'string' &&
        value.revision !== '' &&
        value.revision === revision.result &&
        (staged
          ? matchesStagedLibrary(saved, {
              identity,
              library,
              revision: value.revision,
              playerState,
            })
          : (applied ||
              value.localPreferences === localPreferenceReceipt(playerState).localPreferences) &&
            (applied ||
              !hasLocalPreferences ||
              sameState(saved.snapshot, { state: library, version: 0 })) &&
            matchesPlayerState(saved.playerState, identity, replayedState))
      ) {
        result = { revision: value.revision }
      } else if (
        (previous
          ? staged &&
            (matchesStagedLibrary(saved, previous) ||
              (previous.resumeCommitted && matchesCommittedTransfer(saved, previous)))
          : [libraryKey, revisionKey, receiptKey].every(
              (request) => request.result === undefined,
            )) &&
        playerStateKeys.every((key) => previouslyOwned.has(key) || !saved.playerState.has(key))
      ) {
        try {
          beforeWrite?.()
        } catch (error) {
          failure = error
          transaction.abort()
          return
        }
        const newRevision = crypto.randomUUID()
        putCharacterLibrary(store, { state: library, version: 0 }, newRevision)
        for (const key of playerStateKeys) {
          const next = playerValue(key, playerState)
          if (next === undefined) store.delete(key)
          else store.put(storedPlayerValue(key, next, identity), key)
        }
        if (!staged) recordMigratedRemoteCatalog(store, playerState)
        store.put(
          {
            ...identity,
            revision: newRevision,
            ...(staged ? { staged: true } : {}),
            ...localPreferenceReceipt(playerState),
          },
          HANDOFF_RECEIPT_KEY,
        )
        result = { revision: newRevision }
      }
    }

    try {
      await promisifyRequest(transaction)
    } catch (error) {
      throw failure ?? error
    }
    return result
  })
}

export const characterLibraryStorage = {
  read: (): Promise<{
    snapshot: StorageValue<CharacterLibrary> | null
    revision: CharacterLibraryRevision
  }> =>
    characterLibraryStore('readwrite', async (store) => {
      const stored = store.get(CHARACTER_LIBRARY_KEY)
      const stamp = store.get(CHARACTER_LIBRARY_REVISION_KEY)
      let snapshot: StorageValue<CharacterLibrary> | null = null
      let revision: CharacterLibraryRevision = null
      stamp.onsuccess = () => {
        snapshot = stored.result ?? null
        revision = stamp.result ?? null
        // Stamp an existing library without rewriting its original rows.
        if (snapshot && revision === null) {
          revision = crypto.randomUUID()
          store.put(revision, CHARACTER_LIBRARY_REVISION_KEY)
        }
      }
      await promisifyRequest(store.transaction)
      return { snapshot, revision }
    }),
  write: (expected: CharacterLibraryRevision, snapshot: StorageValue<CharacterLibrary> | null) =>
    characterLibraryStore('readwrite', async (store) => {
      const revision = crypto.randomUUID()
      let written = false
      withCharacterLibraryRevision(store, expected, (matches) => {
        if (!matches) return
        putCharacterLibrary(store, snapshot, revision)
        written = true
      })
      await promisifyRequest(store.transaction)
      if (!written)
        throw new Error('The saved character library changed. Reload Tavern-Born before saving.')
      return revision
    }),
}
