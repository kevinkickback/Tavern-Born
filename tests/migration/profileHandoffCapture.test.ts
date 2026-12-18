import { runInThisContext } from 'node:vm'
import { gzipSync } from 'node:zlib'
import type { WebContents } from 'electron'
import { IDBFactory } from 'fake-indexeddb'
import { expect, test } from 'vitest'
import { readCatalogHandoff } from '@/lib/character/catalogHandoff'
import { GAME_DATA_CACHE_KEY, GAME_DATA_SETTINGS_KEY } from '@/lib/storage/catalogStorageKeys'
import { GAME_DATA_STORE_VERSION } from '@/lib/storage/dataCache'
import { captureSource, createBackup } from '../../migration/profileHandoffCapture'
import { matchesMacRetainedBackup } from '../../migration/profileHandoffPreview'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

test('captures characters and the remote data source without needing to serialize its cache', async () => {
  const indexedDB = new IDBFactory()
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('keyval-store', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('keyval')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const character = makeCharacterFixture()
  const source = {
    version: GAME_DATA_STORE_VERSION,
    state: {
      dataSourceConfig: { type: 'remote', path: 'https://example.test/catalog', isValid: true },
    },
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('keyval', 'readwrite')
      const store = transaction.objectStore('keyval')
      store.put({ state: { characters: [character] }, version: 0 }, 'character-storage')
      store.put(source, GAME_DATA_SETTINGS_KEY)
      store.put({ data: { staleRecords: new Map([['detached', null]]) } }, GAME_DATA_CACHE_KEY)
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }

  const url = 'file:///migration/snapshot.html'
  const renderer = {
    isDestroyed: () => false,
    mainFrame: { url },
    executeJavaScriptInIsolatedWorld: (_world: number, [{ code }]: [{ code: string }]) => {
      const expression = code.slice(code.indexOf(';(async') + 1)
      return runInThisContext(`(indexedDB, localStorage) => (${expression})`)(indexedDB, {
        getItem: () => null,
      })
    },
  } as unknown as WebContents
  const snapshot = await captureSource(renderer, url)
  const { payload } = createBackup(snapshot)
  expect(payload.characters).toEqual([character])
  if (!('catalog' in payload)) throw new Error('Migration did not preserve the data-source setting')
  await expect(readCatalogHandoff(payload.catalog)).resolves.toEqual({
    [GAME_DATA_SETTINGS_KEY]: source,
  })
})

test('resumes an exact macOS placement backup across gzip encoding changes only', async () => {
  const character = makeCharacterFixture()
  const state = {
    dataSourceConfig: { type: 'remote', path: 'https://example.test/catalog', isValid: true },
    lastDataChangedAt: 123,
    lastContentFingerprint: 'fixture-fingerprint',
    lastUpdateCheckAt: 456,
  }
  const pack = (settings: typeof state, level: number) =>
    gzipSync(
      JSON.stringify({
        [GAME_DATA_SETTINGS_KEY]: { version: GAME_DATA_STORE_VERSION, state: settings },
      }),
      {
        level,
      },
    ).toString('base64')
  const snapshot = {
    revision: 'original-release-revision',
    records: JSON.stringify({ characters: [character], unsupportedCharacters: [] }),
    libraryPresent: true,
    catalog: pack(state, 1),
    playerState: null,
  }
  const retained = createBackup(snapshot)
  const decoded = createBackup({ ...snapshot, catalog: pack(state, 9) })
  expect(decoded.payload).not.toStrictEqual(retained.payload)
  expect(pack(state, 1)).not.toBe(pack(state, 9))
  await expect(matchesMacRetainedBackup(retained, decoded)).resolves.toBe(true)
  await expect(
    matchesMacRetainedBackup(
      retained,
      createBackup({ ...snapshot, catalog: pack({ ...state, lastUpdateCheckAt: 789 }, 9) }),
    ),
  ).resolves.toBe(false)
})
