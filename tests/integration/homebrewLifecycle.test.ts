import { del, set } from 'idb-keyval'
import { afterEach, expect, test, vi } from 'vitest'
import {
  createGameDataAvailabilityIndex,
  getUnavailableCharacterContent,
} from '@/lib/character/additionalContentAvailability'
import { equipmentFromItem } from '@/lib/character/equipmentFromItem'
import {
  clearGameDataCache,
  computeGameDataFingerprint,
  readGameDataCachePair,
  writeGameDataCache,
} from '@/lib/storage/dataCache'
import { HOMEBREW_LIBRARY_KEY } from '@/lib/storage/homebrewLibrary'
import { createIdbStorage } from '@/lib/storage/idb-storage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { GameData } from '@/types/5etools'
import type { Character } from '@/types/character'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'
import { homebrewPackFixture, homebrewSource } from '../fixtures/homebrewPackFixture'

vi.unmock('@/lib/storage/idb-storage')

const initialGameData = useGameDataStore.getState()
const initialCharacters = useCharacterStore.getState()
const state = useGameDataStore.getState
const source = {
  type: 'remote' as const,
  path: 'https://catalog.example.test/homebrew-base',
  isValid: true,
}
const primaryType = { abbreviation: 'G', source: 'XPHB', name: 'Adventuring Gear' }
const document = JSON.stringify({
  _meta: homebrewPackFixture._meta,
  item: homebrewPackFixture.item,
})
const install = { kind: 'install' as const, filename: 'oakfield.json', document }

async function openCatalog() {
  await writeGameDataCache(
    makeGameDataFixture({
      itemTypes: [primaryType],
      feats: [{ name: 'Base Feat', source: 'XPHB' }],
    }),
    source,
    { config: source },
  )
  await state().loadFromCache()
}

const importedItem = () => state().gameData?.items.find(({ source }) => source === homebrewSource)

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  useGameDataStore.setState(initialGameData)
  useCharacterStore.setState(initialCharacters)
  await createIdbStorage<{ characters: Character[] }>().removeItem('character-storage')
  await del(HOMEBREW_LIBRARY_KEY)
  await clearGameDataCache(true)
})

test('reference-only content stays out of character sources and fingerprints across reopen and removal', async () => {
  await openCatalog()
  const previous = state().gameData!
  const document = JSON.stringify({
    _meta: homebrewPackFixture._meta,
    subclassFeature: [
      {
        name: 'Crafter’s Echo',
        source: homebrewSource,
        className: 'Wizard',
        subclassShortName: 'Artisan',
        level: 3,
        entries: ['Touch a crafted object to hear the last oath spoken in its presence.'],
      },
    ],
  })
  await state().changeHomebrew(previous, {
    kind: 'install',
    filename: 'reference.json',
    document,
    allowMixed: true,
  })
  const library = (await readGameDataCachePair()).homebrew
  expect(library?.packs[0]).toMatchObject({ selection: { spell: [], item: [] } })
  expect(state().gameData!.sources).toEqual(previous.sources)
  expect(computeGameDataFingerprint(state().gameData!)).toBe(computeGameDataFingerprint(previous))
  await state().loadFromCache()
  expect(state().gameData?.homebrewReferences).toMatchObject([
    {
      name: 'Crafter’s Echo',
      context: 'Wizard · Artisan · Level 3',
    },
  ])
  const [installed] = state().homebrewLibrary!.packs
  await state().changeHomebrew(state().gameData!, { kind: 'remove', id: installed.id })
  expect(state().gameData?.homebrewReferences).toBeUndefined()
})

test('a failed homebrew write leaves the pack, base cache, effective catalog and saved character intact', async () => {
  await openCatalog()
  const base = (await readGameDataCachePair()).cache
  await state().changeHomebrew(state().gameData!, install)
  expect(importedItem()?.name).toBe('Canvas Wrap')
  const previous = await readGameDataCachePair()
  expect(previous.cache).toEqual(base)
  expect(previous.homebrew?.packs[0]).toMatchObject({ document })
  const character = makeCharacterFixture({
    equipment: [equipmentFromItem(importedItem()!, 'canvas-wrap')],
  })
  const [saved] = await useCharacterStore.getState().importCharacters([character])
  const accepted = state().gameData!
  const previousPut = IDBObjectStore.prototype.put
  const abortPackWrite = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key,
  ) {
    const request = previousPut.call(this, value, key)
    if (key === HOMEBREW_LIBRARY_KEY) this.transaction.abort()
    return request
  })
  try {
    await expect(
      state().changeHomebrew(accepted, { kind: 'remove', id: previous.homebrew!.packs[0].id }),
    ).rejects.toThrow()
  } finally {
    abortPackWrite.mockRestore()
  }
  expect(state().gameData).toBe(accepted)
  expect(state().isCatalogActivating).toBe(false)
  expect(await readGameDataCachePair()).toEqual(previous)
  expect(useCharacterStore.getState().characters.find(({ id }) => id === saved.id)).toEqual(saved)
})

test('a pack write from a stale settings window cannot overwrite a newer durable revision', async () => {
  await openCatalog()
  const previous = state().gameData!
  const newer = { version: 1, revision: 'other-window', packs: [] }
  await set(HOMEBREW_LIBRARY_KEY, newer)
  await expect(state().changeHomebrew(previous, install)).rejects.toThrow('Reload and review')
  expect(state().gameData).toBe(previous)
  expect((await readGameDataCachePair()).homebrew).toEqual({ revision: newer.revision, packs: [] })
})

test('a base change holds a lost dependency for review and exact restoration reactivates the retained pack', async () => {
  await openCatalog()
  await state().changeHomebrew(state().gameData!, install)
  const [saved] = await useCharacterStore
    .getState()
    .importCharacters([
      makeCharacterFixture({ equipment: [equipmentFromItem(importedItem()!, 'canvas-wrap')] }),
    ])
  const missing = (data: GameData) => [
    ...getUnavailableCharacterContent(saved, createGameDataAvailabilityIndex(data)),
  ]
  const snapshot = (await readGameDataCachePair()).homebrew
  const wrap = expect.objectContaining({
    name: 'Canvas Wrap',
    source: homebrewSource,
  })
  expect(missing(state().gameData!)).not.toContainEqual(wrap)

  let typeAvailable = false
  vi.stubGlobal('fetch', (input: string) => {
    if (input.endsWith('/feats.json'))
      return Promise.resolve(Response.json({ feat: [{ name: 'Base Feat', source: 'XPHB' }] }))
    if (input.endsWith('/items-base.json') && typeAvailable)
      return Promise.resolve(Response.json({ itemType: [primaryType] }))
    return Promise.resolve(new Response(null, { status: 404 }))
  })
  const previous = state().gameData
  useGameDataStore.setState({ homebrewLibrary: null })
  expect(await state().loadCatalog(state().dataSourceConfig!, true)).toEqual({ kind: 'staged' })
  const staged = state().pendingCatalog!
  expect(staged.homebrewWithdrawals).toEqual(['Oakfield Workshop'])
  expect(state().homebrewLibrary).toEqual(snapshot)
  expect(state().gameData).toBe(previous)
  expect(
    await state().loadCatalog(staged.candidate.config, false, {
      prepared: staged.candidate,
      confirmed: true,
    }),
  ).toMatchObject({ kind: 'applied' })
  expect(state().homebrewBlocked[snapshot!.packs[0].id]).toMatchObject([
    { kind: 'missing', path: 'item.0.type' },
  ])
  expect(missing(state().gameData!)).toContainEqual(wrap)
  expect((await readGameDataCachePair()).homebrew).toEqual(snapshot)

  useGameDataStore.setState(initialGameData)
  await state().loadFromCache()
  expect(state().homebrewLibrary).toEqual(snapshot)
  expect(importedItem()).toBeUndefined()

  typeAvailable = true
  expect(await state().loadCatalog(state().dataSourceConfig!, true)).toEqual({ kind: 'staged' })
  const restore = state().pendingCatalog!.candidate
  expect(
    await state().loadCatalog(restore.config, false, { prepared: restore, confirmed: true }),
  ).toMatchObject({ kind: 'applied' })
  expect(importedItem()?.name).toBe('Canvas Wrap')
  expect(missing(state().gameData!)).not.toContainEqual(wrap)
  expect((await readGameDataCachePair()).homebrew).toEqual(snapshot)

  const restored = state().gameData
  const competingItem = { ...homebrewPackFixture.item[0], entries: ['Unrelated replacement.'] }
  vi.stubGlobal('fetch', (input: string) =>
    Promise.resolve(
      input.endsWith('/items.json')
        ? Response.json({ item: [competingItem] })
        : new Response(null, { status: 404 }),
    ),
  )
  const result = await state().loadCatalog({ ...source, path: `${source.path}/replacement` })
  expect(result).toMatchObject({
    kind: 'rejected',
    message: expect.stringContaining(homebrewSource),
  })
  expect(state().gameData).toBe(restored)
  expect(importedItem()?.entries).toEqual(['A square of heavy canvas.'])
})
