import { createStore, del, get, promisifyRequest, set } from 'idb-keyval'
import type { PersistStorage, StorageValue } from 'zustand/middleware'
import type { PlayerStateHandoff } from '@/lib/character/playerStateHandoff'
import {
  CHARACTER_LIBRARY_KEY,
  CHARACTER_LIBRARY_REVISION_KEY,
  type CharacterLibrary,
  type CharacterLibraryRevision,
  putCharacterLibrary,
  withCharacterLibraryRevision,
} from './characterLibrarySnapshot'
import { PLAYER_STATE_KEYS } from './profileStorageKeys'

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

type PlayerStateKey = (typeof PLAYER_STATE_KEYS)[number]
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

function transferredKeys(state?: PlayerStateHandoff) {
  return PLAYER_STATE_KEYS.filter((key) => state?.[key] !== undefined)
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

export async function hasDesktopLibraryTransferReceipt() {
  const db = await openExistingLibrary()
  if (!db) return false
  try {
    const transaction = db.transaction('keyval', 'readonly')
    const receipt = transaction.objectStore('keyval').getKey(HANDOFF_RECEIPT_KEY)
    await promisifyRequest(transaction)
    return receipt.result !== undefined
  } finally {
    db.close()
  }
}

export async function readExistingDesktopLibraryTransferState(expected?: PlayerStateHandoff) {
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
type LibraryHandoffResult = { revision: string } | null
type TransferState = Awaited<ReturnType<typeof readTransferState>>
type ExpectedStage = {
  identity: LibraryHandoffIdentity
  library: CharacterLibrary
  revision: string
  playerState?: PlayerStateHandoff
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
  return (
    saved.revision === expected.revision &&
    sameState(saved.receipt, { ...expected.identity, revision: expected.revision, staged: true }) &&
    sameState(saved.snapshot, { state: expected.library, version: 0 }) &&
    matchesPlayerState(saved.playerState, expected.playerState)
  )
}

function matchesPlayerState(
  saved: Map<PlayerStateKey, unknown> | undefined,
  expected?: PlayerStateHandoff,
): boolean {
  return transferredKeys(expected).every((key) => sameState(saved?.get(key), expected?.[key]))
}

export function receiveCharacterLibrary(
  identity: LibraryHandoffIdentity,
  library: CharacterLibrary,
  staged: boolean,
  previous?: ExpectedStage,
  playerState?: PlayerStateHandoff,
): Promise<LibraryHandoffResult> {
  return characterLibraryStore('readonly', async (currentStore) => {
    const transaction = currentStore.transaction.db.transaction(currentStore.name, 'readwrite', {
      durability: 'strict',
    })
    const store = transaction.objectStore(currentStore.name)
    const libraryKey = store.getKey(CHARACTER_LIBRARY_KEY)
    const snapshot = staged ? store.get(CHARACTER_LIBRARY_KEY) : undefined
    const revisionKey = store.getKey(CHARACTER_LIBRARY_REVISION_KEY)
    const revision = store.get(CHARACTER_LIBRARY_REVISION_KEY)
    const receipt = store.get(HANDOFF_RECEIPT_KEY)
    const playerStateKeys = PLAYER_STATE_KEYS.filter(
      (key) => playerState?.[key] !== undefined || previous?.playerState?.[key] !== undefined,
    )
    const playerStateReads = readPlayerState(store, playerStateKeys)
    const receiptKey = store.getKey(HANDOFF_RECEIPT_KEY)
    let result: LibraryHandoffResult = null

    receiptKey.onsuccess = () => {
      const value = receipt.result as
        | (LibraryHandoffIdentity & { revision: string; staged?: true })
        | undefined
      const saved = {
        snapshot: snapshot?.result,
        revision: revision.result,
        receipt: value,
        playerState: observedPlayerState(playerStateReads),
      }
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
          : matchesPlayerState(saved.playerState, playerState))
      ) {
        result = { revision: value.revision }
      } else if (
        (previous
          ? staged && matchesStagedLibrary(saved, previous)
          : [libraryKey, revisionKey, receiptKey].every(
              (request) => request.result === undefined,
            )) &&
        playerStateKeys.every(
          (key) => previous?.playerState?.[key] !== undefined || !saved.playerState.has(key),
        )
      ) {
        const newRevision = crypto.randomUUID()
        putCharacterLibrary(store, { state: library, version: 0 }, newRevision)
        for (const key of playerStateKeys) {
          const next = playerState?.[key]
          if (next === undefined) store.delete(key)
          else store.put(next, key)
        }
        store.put(
          { ...identity, revision: newRevision, ...(staged ? { staged: true } : {}) },
          HANDOFF_RECEIPT_KEY,
        )
        result = { revision: newRevision }
      }
    }

    await promisifyRequest(transaction)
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
