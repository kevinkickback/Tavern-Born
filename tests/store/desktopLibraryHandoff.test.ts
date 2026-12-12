import { clear, del, getMany, set } from 'idb-keyval'
import { beforeEach, expect, test, vi } from 'vitest'
import {
  CHARACTER_LIBRARY_KEY,
  CHARACTER_LIBRARY_REVISION_KEY,
} from '@/lib/storage/characterLibrarySnapshot'
import { importDesktopLibraryHandoff } from '@/lib/storage/desktopLibraryHandoff'
import { characterLibraryStorage } from '@/lib/storage/idb-storage'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

vi.unmock('@/lib/storage/idb-storage')

const receiptKey = 'character-library-handoff-receipt'
const libraryKeys = [CHARACTER_LIBRARY_KEY, CHARACTER_LIBRARY_REVISION_KEY, receiptKey]

function encodeText(text: string): ArrayBuffer {
  return Uint8Array.from(new TextEncoder().encode(text)).buffer
}

function transfer(
  characters: unknown[],
  unsupportedCharacters: unknown[] = [],
  id = crypto.randomUUID(),
) {
  return encodeText(
    JSON.stringify({
      kind: 'tavern-born-library-handoff',
      version: 1,
      id,
      characters,
      unsupportedCharacters,
    }),
  )
}

beforeEach(async () => {
  await clear()
})

test('preserves opaque identities and recovery originals across an exact replay', async () => {
  const characters = [
    makeCharacterFixture({ id: 'Character-A' }),
    makeCharacterFixture({ id: 'character-a' }),
    makeCharacterFixture({ id: ' character-a ' }),
  ]
  const recovery = [{ id: 'Character-A', schemaVersion: 9999, extra: ['original'] }]
  const transferId = crypto.randomUUID()
  const bytes = transfer(characters, recovery, transferId)
  await importDesktopLibraryHandoff(bytes)
  const original = await getMany(libraryKeys)
  await importDesktopLibraryHandoff(bytes.slice(0))

  await expect(
    importDesktopLibraryHandoff(
      transfer(characters, [...recovery, { extra: 'changed' }], transferId),
    ),
  ).rejects.toThrow('already has')
  expect(await getMany(libraryKeys)).toEqual(original)
  expect(await characterLibraryStorage.read()).toMatchObject({
    snapshot: {
      state: {
        characters: characters.map(({ id }) => expect.objectContaining({ id })),
        unsupportedCharacters: recovery,
      },
    },
  })

  const { snapshot, revision } = await characterLibraryStorage.read()
  await characterLibraryStorage.write(revision, snapshot)
  await expect(importDesktopLibraryHandoff(bytes)).rejects.toThrow('already has')
})

test('refuses to replay a receipt after the library was removed', async () => {
  const bytes = transfer([makeCharacterFixture()])
  await importDesktopLibraryHandoff(bytes)
  await del(CHARACTER_LIBRARY_KEY)

  await expect(importDesktopLibraryHandoff(bytes)).rejects.toThrow('already has')
  expect((await getMany(libraryKeys))[0]).toBeUndefined()
})

test.each(libraryKeys)('treats an existing null value at %s as occupied', async (key) => {
  await set(key, null)
  const before = await getMany(libraryKeys)

  await expect(importDesktopLibraryHandoff(transfer([makeCharacterFixture()]))).rejects.toThrow(
    'already has',
  )
  expect(await getMany(libraryKeys)).toEqual(before)
})

test('rejects duplicate active IDs before committing any rows', async () => {
  const character = makeCharacterFixture({ id: 'same' })
  await expect(importDesktopLibraryHandoff(transfer([character, character]))).rejects.toThrow(
    'duplicate character IDs',
  )
  expect(await getMany(libraryKeys)).toEqual([undefined, undefined, undefined])
})

test('rejects nonfinite JSON numbers instead of altering recovery originals', async () => {
  const bytes = encodeText(
    `{"kind":"tavern-born-library-handoff","version":1,"id":"${crypto.randomUUID()}","characters":[],"unsupportedCharacters":[1e400]}`,
  )
  await expect(importDesktopLibraryHandoff(bytes)).rejects.toThrow('invalid number')
  expect(await getMany(libraryKeys)).toEqual([undefined, undefined, undefined])
})

test('commits at most one of two competing imports', async () => {
  const characters = [makeCharacterFixture({ id: 'first' }), makeCharacterFixture({ id: 'second' })]
  const outcomes = await Promise.allSettled(
    characters.map((character) => importDesktopLibraryHandoff(transfer([character]))),
  )

  expect(outcomes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
  const winner = outcomes.findIndex(({ status }) => status === 'fulfilled')
  expect(
    (await characterLibraryStorage.read()).snapshot?.state.characters.map(({ id }) => id),
  ).toEqual([characters[winner].id])
})

test('rolls back the library and revision if the receipt transaction aborts', async () => {
  const put = IDBObjectStore.prototype.put
  const interceptor = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey,
  ) {
    const request = put.call(this, value, key)
    if (key === receiptKey) this.transaction.abort()
    return request
  })
  try {
    await expect(importDesktopLibraryHandoff(transfer([makeCharacterFixture()]))).rejects.toThrow()
  } finally {
    interceptor.mockRestore()
  }
  expect(await getMany(libraryKeys)).toEqual([undefined, undefined, undefined])
})
