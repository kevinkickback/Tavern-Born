import { createStore, del, get, promisifyRequest, set } from 'idb-keyval'
import type { PersistStorage, StorageValue } from 'zustand/middleware'
import {
  CHARACTER_LIBRARY_KEY,
  CHARACTER_LIBRARY_REVISION_KEY,
  type CharacterLibrary,
  type CharacterLibraryRevision,
  putCharacterLibrary,
  withCharacterLibraryRevision,
} from './characterLibrarySnapshot'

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

export function readDesktopLibraryTransferState() {
  return characterLibraryStore('readonly', async (store) => {
    const snapshot = store.get(CHARACTER_LIBRARY_KEY)
    const revision = store.get(CHARACTER_LIBRARY_REVISION_KEY)
    const receipt = store.get(HANDOFF_RECEIPT_KEY)
    await promisifyRequest(store.transaction)
    return {
      snapshot: snapshot.result as unknown,
      revision: revision.result as unknown,
      receipt: receipt.result as unknown,
    }
  })
}

type LibraryHandoffIdentity = { id: string; digest: string }
type LibraryHandoffResult = 'imported' | 'already-imported' | 'occupied'

export function receiveCharacterLibrary(
  identity: LibraryHandoffIdentity,
  library: CharacterLibrary,
): Promise<LibraryHandoffResult> {
  return characterLibraryStore('readonly', async (currentStore) => {
    const transaction = currentStore.transaction.db.transaction(currentStore.name, 'readwrite', {
      durability: 'strict',
    })
    const store = transaction.objectStore(currentStore.name)
    const libraryKey = store.getKey(CHARACTER_LIBRARY_KEY)
    const revisionKey = store.getKey(CHARACTER_LIBRARY_REVISION_KEY)
    const revision = store.get(CHARACTER_LIBRARY_REVISION_KEY)
    const receipt = store.get(HANDOFF_RECEIPT_KEY)
    const receiptKey = store.getKey(HANDOFF_RECEIPT_KEY)
    let result: LibraryHandoffResult = 'occupied'

    receiptKey.onsuccess = () => {
      const value = receipt.result as (LibraryHandoffIdentity & { revision: string }) | undefined
      if (
        libraryKey.result !== undefined &&
        value?.id === identity.id &&
        value.digest === identity.digest &&
        typeof value.revision === 'string' &&
        value.revision !== '' &&
        value.revision === revision.result
      ) {
        result = 'already-imported'
      } else if (
        [libraryKey, revisionKey, receiptKey].every((request) => request.result === undefined)
      ) {
        const newRevision = crypto.randomUUID()
        putCharacterLibrary(store, { state: library, version: 0 }, newRevision)
        store.put({ ...identity, revision: newRevision }, HANDOFF_RECEIPT_KEY)
        result = 'imported'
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
