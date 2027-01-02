import { randomUUID, webcrypto } from 'node:crypto'
import { del, set } from 'idb-keyval'
import { afterEach, expect, test, vi } from 'vitest'
import { registerCatalogTransport } from '@/lib/5etools/catalogClient'
import type { CatalogWorkerMessage } from '@/lib/5etools/catalogProtocol'
import { createCatalogWorkerRunner } from '@/lib/5etools/catalogWorkerRunner'
import { asObject } from '@/lib/5etools/parsers/shared'
import {
  createGameDataAvailabilityIndex,
  getUnavailableCharacterContent,
} from '@/lib/character/additionalContentAvailability'
import { equipmentFromItem } from '@/lib/character/equipmentFromItem'
import {
  collectHomebrewDependencies,
  createHomebrewTransferNotice,
} from '@/lib/character/homebrewTransfer'
import { planHomebrewImport } from '@/lib/homebrew/collectionImport'
import { type HomebrewCollectionChange, homebrewCollection } from '@/lib/homebrew/collectionModel'
import * as dataCache from '@/lib/storage/dataCache'
import {
  clearGameDataCache,
  computeGameDataFingerprint,
  readGameDataCachePair,
  writeGameDataCache,
} from '@/lib/storage/dataCache'
import {
  HOMEBREW_LIBRARY_KEY,
  readHomebrewLibrary,
  serializeHomebrewLibrary,
} from '@/lib/storage/homebrewLibrary'
import { createIdbStorage } from '@/lib/storage/idb-storage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { GameData } from '@/types/5etools'
import type { Character } from '@/types/character'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeClassFixture, makeGameDataFixture } from '../fixtures/gameDataFixtures'
import {
  homebrewCreatureFixture,
  homebrewPackFixture,
  homebrewPsionicFixture,
  homebrewSource,
} from '../fixtures/homebrewPackFixture'

const composePlaytest = vi.hoisted(() =>
  vi.fn(async (base: GameData) => ({
    data: {
      ...base,
      feats: [...base.feats, { name: 'Accepted playtest provider', source: 'XPHB' }],
    },
    warning: 'Accepted playtest warning',
  })),
)
vi.mock('@/lib/5etools/playtestCatalog', () => ({
  composeIncludedPlaytestCatalog: composePlaytest,
}))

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
  registerCatalogTransport(undefined)
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  useGameDataStore.setState(initialGameData)
  useCharacterStore.setState(initialCharacters)
  await createIdbStorage<{ characters: Character[] }>().removeItem('character-storage')
  await del(HOMEBREW_LIBRARY_KEY)
  await clearGameDataCache(true)
})

test('ordinary typed-only reimport preserves its content-pack selector after canonical reference cleanup', async () => {
  await openCatalog()
  const text = JSON.stringify({
    ...homebrewPackFixture,
    spell: [],
    item: [homebrewPackFixture.item[0], { ...homebrewPackFixture.item[0], name: 'Second gear' }],
  })
  const importFile = async () =>
    state().changeHomebrew(state().gameData!, {
      kind: 'import',
      ...planHomebrewImport(text, 'typed.json', state().homebrewLibrary!, false),
    })
  await importFile()
  const before = state().homebrewLibrary!.bundles!
  // Multiple named rows are needed for an automatic pack; use the fixture's feat and item.
  expect(before).toHaveLength(1)
  expect(before[0].referenceOriginIds).toEqual([])
  await importFile()
  expect(state().homebrewLibrary!.bundles!.map(({ id }) => id)).toEqual(before.map(({ id }) => id))
})

test('content-pack copies share entry and reference ownership without duplicating content', async () => {
  await openCatalog()
  const change = (request: Parameters<ReturnType<typeof state>['changeHomebrew']>[1]) =>
    state().changeHomebrew(state().gameData!, request)
  const incoming = JSON.stringify({
    ...JSON.parse(document),
    vehicle: [
      {
        name: 'Oak Sentinel',
        source: homebrewSource,
        trait: [{ name: 'Watch', entries: ['It watches the door.'] }],
      },
    ],
  })
  const original = (await change({
    kind: 'import',
    ...planHomebrewImport(incoming, 'mixed.json', state().homebrewLibrary!, false),
  }))!
  expect(original.selection?.item).toEqual([0])
  const [saved] = await useCharacterStore
    .getState()
    .importCharacters([
      makeCharacterFixture({ equipment: [equipmentFromItem(importedItem()!, 'canvas-wrap')] }),
    ])
  const manifest = collectHomebrewDependencies([saved], [original])!
  expect(manifest[0]).toHaveLength(1)
  const library = state().homebrewLibrary!
  const originalBundle = library.bundles!.find(({ referenceOriginIds }) =>
    referenceOriginIds.includes(original.id),
  )!
  await change({ kind: 'collection', change: { kind: 'duplicate-bundle', id: originalBundle.id } })
  const copy = state().homebrewLibrary!.bundles!.find(({ id }) => id !== originalBundle.id)!
  expect(copy.entryIds).toEqual(originalBundle.entryIds)
  expect(copy.referenceOriginIds).toEqual(originalBundle.referenceOriginIds)
  await state().loadFromCache()
  expect(state().homebrewLibrary!.packs).toHaveLength(1)
  expect(state().homebrewLibrary!.packs[0].document).toBe(original.document)
  expect(
    collectHomebrewDependencies(
      [saved],
      state().homebrewLibrary!.packs,
      state().homebrewLibrary!.retiredEntries,
    ),
  ).toEqual(manifest)
  expect(createHomebrewTransferNotice(state().homebrewLibrary!.packs)(manifest[0])).toBeUndefined()
  await change({ kind: 'collection', change: { kind: 'delete-bundle', id: copy.id } })
  await state().loadFromCache()
  expect(importedItem()?.name).toBe('Canvas Wrap')
  expect(state().homebrewLibrary!.entries!.length).toBeGreaterThan(0)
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
  expect(
    state().gameData!.sources.filter((source) => source.hasCharacterOptions !== false),
  ).toEqual(previous.sources)
  expect(computeGameDataFingerprint(state().gameData!)).toBe(computeGameDataFingerprint(previous))
  await state().loadFromCache()
  expect(state().gameData?.homebrewReferences).toMatchObject([
    {
      name: 'Crafter’s Echo',
      context: 'Wizard · Artisan · Level 3',
    },
  ])
  const [bundle] = state().homebrewLibrary!.bundles!
  await state().changeHomebrew(state().gameData!, {
    kind: 'collection',
    change: { kind: 'delete-bundle', id: bundle.id },
  })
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
      state().changeHomebrew(accepted, {
        kind: 'collection',
        change: { kind: 'delete-entry', id: state().homebrewLibrary!.entries![0].id },
      }),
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
  expect((await readGameDataCachePair()).homebrew).toEqual({
    revision: newer.revision,
    packs: [],
    pendingCollectionMigration: true,
  })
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
  const contentSnapshot = ({
    packs,
    entries,
    bundles,
    retiredEntries,
    retiredSources,
  }: NonNullable<typeof snapshot>) => ({ packs, entries, bundles, retiredEntries, retiredSources })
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
  expect(contentSnapshot(state().homebrewLibrary!)).toEqual(contentSnapshot(snapshot!))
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
  expect(state().homebrewLibrary?.supportValidation?.basis).toBe(
    computeGameDataFingerprint(state().homebrewBase!),
  )
  expect(contentSnapshot((await readGameDataCachePair()).homebrew!)).toEqual(
    contentSnapshot(snapshot!),
  )

  useGameDataStore.setState(initialGameData)
  await state().loadFromCache()
  expect(contentSnapshot(state().homebrewLibrary!)).toEqual(contentSnapshot(snapshot!))
  expect(importedItem()).toBeUndefined()

  typeAvailable = true
  expect(await state().loadCatalog(state().dataSourceConfig!, true)).toEqual({ kind: 'staged' })
  const restore = state().pendingCatalog!.candidate
  expect(
    await state().loadCatalog(restore.config, false, { prepared: restore, confirmed: true }),
  ).toMatchObject({ kind: 'applied' })
  expect(importedItem()?.name).toBe('Canvas Wrap')
  expect(missing(state().gameData!)).not.toContainEqual(wrap)
  expect(contentSnapshot((await readGameDataCachePair()).homebrew!)).toEqual(
    contentSnapshot(snapshot!),
  )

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

test('independent groups and permanent entry deletion preserve character choices and missing-file receipts', async () => {
  await openCatalog()
  const original = (await state().changeHomebrew(state().gameData!, install))!
  const collection = homebrewCollection(state().homebrewLibrary!)
  const entry = collection.entries.find(({ family }) => family === 'item')!
  const character = makeCharacterFixture({
    allowedSources: [homebrewSource],
    equipment: [equipmentFromItem(importedItem()!, 'saved-wrap')],
  })
  const [saved] = await useCharacterStore.getState().importCharacters([character])
  const manifest = collectHomebrewDependencies([saved], collection.packs)!
  const change = (operation: HomebrewCollectionChange) =>
    state().changeHomebrew(state().gameData!, {
      kind: 'collection',
      change: operation,
      expectedLibraryRevision: state().homebrewLibrary!.revision,
    })
  await change({
    kind: 'create-bundle',
    bundle: {
      id: 'group',
      name: 'A group',
      description: 'Shared',
      entryIds: [entry.id],
      referenceOriginIds: [],
    },
  })
  const accepted = state().gameData
  await change({ kind: 'duplicate-bundle', id: 'group' })
  await change({ kind: 'members', id: 'group', entryIds: [entry.id], remove: true })
  expect(state().gameData).not.toBe(accepted)
  expect(state().gameData!.homebrewActivation!.bundles['HB-BUNDLE:GROUP']).toEqual([])
  expect(state().homebrewLibrary!.packs[0].document).toBe(original.document)
  await change({ kind: 'members', id: 'group', entryIds: [entry.id] })
  await change({ kind: 'delete-bundle', id: 'group' })
  expect(importedItem()).toBeDefined()
  await change({ kind: 'delete-entry', id: entry.id })
  expect(importedItem()).toBeUndefined()
  await state().loadFromCache()
  expect(importedItem()).toBeUndefined()
  const restored = homebrewCollection(state().homebrewLibrary!)
  expect(restored.bundles.every(({ entryIds }) => !entryIds.includes(entry.id))).toBe(true)
  expect(
    useCharacterStore.getState().characters.find(({ id }) => id === saved.id)?.equipment,
  ).toEqual(saved.equipment)
  expect(collectHomebrewDependencies([saved], restored.packs, restored.retiredEntries)).toEqual(
    manifest,
  )
  expect(createHomebrewTransferNotice(restored.packs)(manifest[0])).toContain('Missing')
  expect(state().homebrewLibrary!.deletedEntries).toEqual([])
  expect(state().homebrewLibrary!.entries!.some(({ id }) => id === entry.id)).toBe(false)
})

test('multi-source bundle import commits its class before a dependent subclass and survives strict reopen', async () => {
  await openCatalog()
  const parentSource = 'IndependentParent'
  const childSource = 'IndependentChild'
  const metadata = (source: string) => ({
    edition: 'one',
    sources: [{ json: source, full: source, abbreviation: source, version: '1.0.0' }],
  })
  const parent = {
    _meta: metadata(parentSource),
    class: [
      {
        name: 'Bridge Mage',
        source: parentSource,
        hd: { number: 1, faces: 8 },
        proficiency: ['int', 'wis'],
        classFeatures: [
          `Bridge Basics|Bridge Mage|${parentSource}|1|${parentSource}`,
          {
            classFeature: `Bridge Specialty|Bridge Mage|${parentSource}|3|${parentSource}`,
            gainSubclassFeature: true,
          },
        ],
      },
    ],
    classFeature: [
      {
        name: 'Bridge Basics',
        source: parentSource,
        className: 'Bridge Mage',
        classSource: parentSource,
        level: 1,
        entries: ['You learn the basics.'],
      },
      {
        name: 'Bridge Specialty',
        source: parentSource,
        className: 'Bridge Mage',
        classSource: parentSource,
        level: 3,
        entries: ['Choose your specialty.'],
      },
    ],
  }
  const child = {
    _meta: metadata(childSource),
    subclass: [
      {
        name: 'Bridge Warden',
        shortName: 'Warden',
        source: childSource,
        className: 'Bridge Mage',
        classSource: parentSource,
        subclassFeatures: [
          `Bridge Ward|Bridge Mage|${parentSource}|Warden|${childSource}|3|${childSource}`,
        ],
      },
    ],
    subclassFeature: [
      {
        name: 'Bridge Ward',
        source: childSource,
        className: 'Bridge Mage',
        classSource: parentSource,
        subclassShortName: 'Warden',
        subclassSource: childSource,
        level: 3,
        entries: ['You guard a crossing.'],
      },
    ],
  }
  const envelope = {
    _tavernBornBundle: { version: 1, name: 'Bridge group', description: 'Across sources.' },
    documents: [parent, child],
  }
  const plan = planHomebrewImport(
    JSON.stringify(envelope),
    'bridge.json',
    state().homebrewLibrary!,
    false,
  )
  await state().changeHomebrew(state().gameData!, {
    kind: 'import',
    documents: plan.documents,
    bundle: plan.bundle,
    bundleIdentities: plan.bundleIdentities,
  })
  expect(state().gameData?.classes.find(({ name }) => name === 'Bridge Mage')).toBeDefined()
  expect(
    state()
      .gameData?.classes.find(({ name }) => name === 'Bridge Mage')
      ?.subclasses?.find(({ name }) => name === 'Bridge Warden'),
  ).toBeDefined()
  await state().loadFromCache()
  expect(
    homebrewCollection(state().homebrewLibrary!).bundles.find(({ name }) => name === 'Bridge group')
      ?.entryIds,
  ).toHaveLength(2)
  expect(
    state()
      .gameData?.classes.find(({ name }) => name === 'Bridge Mage')
      ?.subclasses?.find(({ name }) => name === 'Bridge Warden'),
  ).toBeDefined()
  const character = makeCharacterFixture({
    originSystem: '2024',
    allowedSources: [parentSource, childSource],
    initialClass: { name: 'Bridge Mage', source: parentSource },
    classProgression: [
      {
        name: 'Bridge Mage',
        source: parentSource,
        levels: 3,
        subclass: 'Bridge Warden',
        subclassSource: childSource,
      },
    ],
  })
  const [saved] = await useCharacterStore.getState().importCharacters([character])
  const manifest = collectHomebrewDependencies(
    [saved],
    state().homebrewLibrary!.packs,
    state().homebrewLibrary!.retiredEntries,
  )
  const group = homebrewCollection(state().homebrewLibrary!).bundles.find(
    ({ name }) => name === 'Bridge group',
  )!
  await state().changeHomebrew(state().gameData!, {
    kind: 'collection',
    expectedLibraryRevision: state().homebrewLibrary!.revision,
    change: { kind: 'delete-bundle', id: group.id, deleteEntries: true },
  })
  await state().loadFromCache()
  expect(state().gameData?.classes.find(({ name }) => name === 'Bridge Mage')).toBeUndefined()
  expect(
    useCharacterStore.getState().characters.find(({ id }) => id === saved.id)?.classProgression,
  ).toEqual(saved.classProgression)
  expect(
    collectHomebrewDependencies(
      [saved],
      state().homebrewLibrary!.packs,
      state().homebrewLibrary!.retiredEntries,
    ),
  ).toEqual(manifest)
  expect(homebrewCollection(state().homebrewLibrary!).deletedEntries).toHaveLength(0)
})

test('deleting the final item family keeps another saved family live without invalid empty arrays', async () => {
  await openCatalog()
  await state().changeHomebrew(state().gameData!, {
    ...install,
    allowMixed: true,
    document: JSON.stringify({
      _meta: homebrewPackFixture._meta,
      item: homebrewPackFixture.item,
      feat: [
        {
          name: 'Stored Focus',
          source: homebrewSource,
          category: 'G',
          entries: ['Keep your focus.'],
        },
      ],
    }),
  })
  const library = homebrewCollection(state().homebrewLibrary!)
  const entry = library.entries.find(({ family }) => family === 'item')!
  await state().changeHomebrew(state().gameData!, {
    kind: 'collection',
    expectedLibraryRevision: library.revision,
    change: { kind: 'delete-entry', id: entry.id },
  })
  await state().loadFromCache()
  expect(importedItem()).toBeUndefined()
  expect(state().gameData?.feats.find(({ name }) => name === 'Stored Focus')).toBeDefined()
  expect(JSON.parse(state().homebrewLibrary!.packs[0].document).item).toBeUndefined()
  expect(state().homebrewBlocked).toEqual({})
})

test('deleting a magic variant keeps only missing-file metadata for its generated equipment printing', async () => {
  await writeGameDataCache(
    makeGameDataFixture({
      itemsBase: [
        {
          name: 'Shield',
          source: 'XPHB',
          type: 'S|XPHB',
          ac: 2,
          rarity: 'none',
          edition: 'one',
          srd52: true,
          startingEquipmentCategory: 'Basic',
          entries: ['A shield.'],
        },
      ],
      itemTypes: [{ abbreviation: 'S', source: 'XPHB', name: 'Shield' }],
    }),
    source,
    { config: source },
  )
  await state().loadFromCache()
  await state().changeHomebrew(state().gameData!, {
    kind: 'install',
    filename: 'variant.json',
    allowMixed: true,
    document: JSON.stringify({
      $schema: 'https://example.test/homebrew.schema.json',
      _meta: homebrewPackFixture._meta,
      magicvariant: [
        {
          name: 'Warding',
          type: 'GV|XDMG',
          requires: [{ name: 'Shield', source: 'XPHB' }],
          inherits: {
            source: homebrewSource,
            nameSuffix: ' of Warding',
            rarity: 'uncommon',
            bonusAc: 1,
            entries: ['A warding shield.'],
          },
        },
      ],
    }),
  })
  const generated = state().gameData?.items.find(({ name }) => name === 'Shield of Warding')
  expect(generated).toBeDefined()
  const [character] = await useCharacterStore.getState().importCharacters([
    makeCharacterFixture({
      allowedSources: [homebrewSource],
      equipment: [equipmentFromItem(generated!, 'warding-shield')],
    }),
  ])
  const manifest = collectHomebrewDependencies(
    [character],
    state().homebrewLibrary!.packs,
    state().homebrewLibrary!.retiredEntries,
  )
  const entry = homebrewCollection(state().homebrewLibrary!).entries.find(
    ({ family }) => family === 'magicvariant',
  )!
  await state().changeHomebrew(state().gameData!, {
    kind: 'collection',
    expectedLibraryRevision: state().homebrewLibrary!.revision,
    change: { kind: 'delete-entry', id: entry.id },
  })
  await state().loadFromCache()
  expect(state().gameData?.items.some(({ name }) => name === generated!.name)).toBe(false)
  expect(
    useCharacterStore.getState().characters.find(({ id }) => id === character.id)?.equipment,
  ).toEqual(character.equipment)
  expect(
    collectHomebrewDependencies(
      [character],
      state().homebrewLibrary!.packs,
      state().homebrewLibrary!.retiredEntries,
    ),
  ).toEqual(manifest)
  expect(state().homebrewLibrary!.packs).toEqual([])
  expect(state().homebrewLibrary!.retiredEntries?.[0]).not.toHaveProperty('row')
})

test('large mixed imports admit every valid direct entry through native reopen', async () => {
  await openCatalog()
  const feats = Array.from({ length: 201 }, (_, index) => ({
    name: `Focus ${index}`,
    source: homebrewSource,
    entries: ['Practice focus.'],
  }))
  const raw = JSON.stringify({ _meta: homebrewPackFixture._meta, feat: feats })
  const plan = planHomebrewImport(raw, 'large-feats.json', state().homebrewLibrary!, false)
  await state().changeHomebrew(state().gameData!, {
    kind: 'import',
    documents: plan.documents,
    bundle: plan.bundle,
    bundleIdentities: plan.bundleIdentities,
  })
  await state().loadFromCache()
  const library = state().homebrewLibrary!
  expect(library.entries).toHaveLength(201)
  expect(library.bundles![0].entryIds).toHaveLength(201)
  expect(library.entries!.filter(({ approved }) => approved)).toHaveLength(201)
  expect(state().gameData!.feats.filter(({ source }) => source === homebrewSource)).toHaveLength(
    201,
  )
  expect(library.origins![0].originalDocument).toBe(raw)
})

test('unchanged cached catalogs recheck prior citation references once under the new support revision', async () => {
  await openCatalog()
  const document = JSON.stringify({
    _meta: homebrewPackFixture._meta,
    feat: [
      {
        name: 'Armor Practice',
        page: 'Revised Feats',
        source: homebrewSource,
        prerequisite: [{ proficiency: [{ armor: 'shield' }] }],
        entries: ['Practice with shields.'],
      },
      {
        name: 'Narrative Practice',
        source: homebrewSource,
        prerequisite: [{ other: 'Custom approval' }],
        entries: ['A manual condition.'],
      },
    ],
  })
  await state().changeHomebrew(state().gameData!, { ...install, document, allowMixed: true })
  const previous = serializeHomebrewLibrary(state().homebrewLibrary!)
  previous.supportValidation = { ...previous.supportValidation!, version: 8 }
  previous.entries = previous.entries.map((entry) => ({ ...entry, approved: false }))
  previous.origins = previous.origins.map((origin) => ({
    ...origin,
    selection: { spell: [], item: [], feat: [] },
  }))
  await set(HOMEBREW_LIBRARY_KEY, previous)
  await state().loadFromCache()
  const current = state().homebrewLibrary!
  expect(current.supportValidation?.version).toBe(15)
  expect(
    asObject(current.entries!.find((entry) => asObject(entry.row).name === 'Armor Practice')!.row)
      .page,
  ).toBe('Revised Feats')
  expect(
    current.entries!.find((entry) => asObject(entry.row).name === 'Armor Practice')?.approved,
  ).toBe(true)
  expect(
    current.entries!.find((entry) => asObject(entry.row).name === 'Narrative Practice')?.approved,
  ).toBe(false)
  expect(current.bundles).toEqual(previous.bundles)
  const revision = current.revision
  await state().loadFromCache()
  expect(state().homebrewLibrary!.revision).toBe(revision)
})

test('fresh catalog activation persists reviewed legacy spell approvals together with its catalog', async () => {
  await openCatalog()
  await writeGameDataCache(
    makeGameDataFixture({ classes: [makeClassFixture({ source: 'XPHB' })] }),
    source,
    { config: source },
  )
  await state().loadFromCache()
  const spell = homebrewPackFixture.spell[0]
  await state().changeHomebrew(state().gameData!, {
    kind: 'install',
    filename: 'spell.json',
    document: JSON.stringify({ _meta: homebrewPackFixture._meta, spell: [spell] }),
  })
  const old = serializeHomebrewLibrary(state().homebrewLibrary!)
  delete old.spellValidation
  delete old.supportValidation
  old.entries = old.entries.map((entry) => ({ ...entry, approved: false }))
  old.origins = old.origins.map((origin) => ({ ...origin, selection: { spell: [], item: [] } }))
  await set(HOMEBREW_LIBRARY_KEY, old)
  const frozen = readHomebrewLibrary(old)!
  useGameDataStore.setState({ homebrewLibrary: frozen })
  vi.stubGlobal('fetch', (input: string) =>
    Promise.resolve(
      input.endsWith('/feats.json')
        ? Response.json({ feat: [{ name: 'Base Feat', source: 'XPHB' }] })
        : input.endsWith('/class/index.json')
          ? Response.json({ XPHB: 'class-xphb.json' })
          : input.endsWith('/class/class-xphb.json')
            ? Response.json({
                class: [
                  {
                    name: 'Wizard',
                    source: 'XPHB',
                    hd: { number: 1, faces: 6 },
                    spellcastingAbility: 'int',
                    casterProgression: 'full',
                    classFeatures: [],
                  },
                ],
              })
            : new Response(null, { status: 404 }),
    ),
  )
  expect(await state().loadCatalog({ ...source, path: `${source.path}/new` })).toMatchObject({
    kind: 'staged',
  })
  const pending = state().pendingCatalog!
  expect(
    await state().loadCatalog(pending.candidate.config, false, {
      prepared: pending.candidate,
      confirmed: true,
    }),
  ).toMatchObject({ kind: 'applied' })
  expect(state().homebrewLibrary!.entries![0]).toMatchObject({
    id: frozen.entries![0].id,
    approved: true,
  })
  const stored = (await readGameDataCachePair()).homebrew!
  expect(stored.entries![0].approved).toBe(true)
  expect(stored.supportValidation).toEqual(state().homebrewLibrary!.supportValidation)
  expect(stored.revision).not.toBe(frozen.revision)
})

test('credits-only native activation preserves reference-only mechanics and stale review cannot overwrite newer credits', async () => {
  await openCatalog()
  const raw = JSON.stringify({
    _meta: homebrewPackFixture._meta,
    item: homebrewPackFixture.item,
    feat: [
      {
        name: 'Manual Practice',
        source: homebrewSource,
        prerequisite: [{ other: 'A custom condition' }],
        entries: ['Keep the original mechanic.'],
      },
    ],
  })
  await state().changeHomebrew(state().gameData!, { ...install, document: raw, allowMixed: true })
  const before = state().homebrewLibrary!
  const entry = before.entries!.find(({ family }) => family === 'feat')!
  expect(entry.approved).toBe(false)
  const saved = await state().changeHomebrew(state().gameData!, {
    kind: 'collection',
    expectedLibraryRevision: before.revision,
    change: {
      kind: 'source-credits',
      id: entry.id,
      credits: { authors: ['A writer'], dateReleased: '2026-12-24' },
    },
  })
  expect(saved).toBeDefined()
  expect(state().homebrewLibrary!.entries).toEqual(before.entries)
  expect(state().homebrewLibrary!.bundles).toEqual(before.bundles)
  expect(state().homebrewLibrary!.packs[0].selection).toEqual(before.packs[0].selection)
  await expect(
    state().changeHomebrew(state().gameData!, {
      kind: 'collection',
      expectedLibraryRevision: before.revision,
      change: { kind: 'source-credits', id: entry.id, credits: { authors: ['Stale writer'] } },
    }),
  ).rejects.toThrow('changed')
  await state().loadFromCache()
  const reopened = state().homebrewLibrary!
  expect(reopened.entries!.find(({ id }) => id === entry.id)?.approved).toBe(false)
  expect(JSON.parse(reopened.packs[0].document).feat).toEqual(JSON.parse(raw).feat)
  expect(JSON.parse(reopened.packs[0].document)._meta.sources[0].authors).toEqual(['A writer'])
  expect(state().isCatalogActivating).toBe(false)
})

test.each([
  'workflow',
  'catalog',
] as const)('Homebrew activation rejects a %s change arriving during native fingerprinting', async (change) => {
  await openCatalog()
  const prior = state().gameData
  const library = state().homebrewLibrary
  let resume!: () => void
  let entered!: () => void
  const waiting = new Promise<void>((resolve) => {
    resume = resolve
  })
  const hashing = new Promise<void>((resolve) => {
    entered = resolve
  })
  const digest = webcrypto.subtle.digest.bind(webcrypto.subtle)
  vi.stubGlobal('crypto', {
    randomUUID,
    subtle: {
      digest: async (...args: Parameters<typeof digest>) => {
        entered()
        await waiting
        return digest(...args)
      },
    },
  })
  const applying = state().changeHomebrew(prior!, install)
  await hashing
  if (change === 'workflow') useGameDataStore.setState({ catalogDraftDirty: true })
  else
    await writeGameDataCache(
      makeGameDataFixture({ feats: [{ name: 'Foreign update', source: 'XPHB' }] }),
      source,
      { config: source },
    )
  resume()
  await expect(applying).rejects.toThrow(
    change === 'workflow'
      ? 'Finish the character workflow'
      : 'Game data or saved characters changed',
  )
  expect(state().gameData).toBe(prior)
  expect(state().homebrewLibrary).toBe(library)
  expect(state().isCatalogActivating).toBe(false)
  expect((await readGameDataCachePair()).homebrew?.packs ?? []).toHaveLength(0)
})

test('ordinary Homebrew changes reuse the accepted playtest base and explicit catalog reopen composes it again', async () => {
  vi.stubEnv('BUNDLED_PLAYTEST', 'true')
  composePlaytest.mockClear()
  await openCatalog()
  expect(composePlaytest).toHaveBeenCalledTimes(1)
  const base = state().homebrewBase
  const context = state().homebrewContext!
  const read = vi.spyOn(dataCache, 'readCatalogActivationBasis')
  await state().changeHomebrew(state().gameData!, install)
  expect(read).not.toHaveBeenCalled()
  expect(state().homebrewBase).toBe(base)
  expect(state().homebrewContext!.entry).toBe(context.entry)
  expect(state().homebrewContext!.effective?.data).toBe(state().gameData)
  expect(state().playtestError).toBe('Accepted playtest warning')
  expect(state().gameData?.feats.some(({ name }) => name === 'Accepted playtest provider')).toBe(
    true,
  )
  await state().changeHomebrew(state().gameData!, {
    kind: 'collection',
    change: {
      kind: 'create-bundle',
      bundle: {
        id: 'context-pack',
        name: 'Context pack',
        description: '',
        entryIds: [],
        referenceOriginIds: [],
      },
    },
  })
  expect(composePlaytest).toHaveBeenCalledTimes(1)
  expect(read).not.toHaveBeenCalled()
  await state().loadFromCache()
  expect(composePlaytest).toHaveBeenCalledTimes(2)
  expect(state().homebrewContext!.base).toBe(state().homebrewBase)
})

test.each([
  'missing body',
  'changed generation',
] as const)('retained Homebrew preparation still rejects a %s at final native acceptance', async (change) => {
  await openCatalog()
  const before = state().gameData
  const library = state().homebrewLibrary
  expect(state().homebrewContext?.entry.generation).toBe(state().cacheExpectation?.generation)
  if (change === 'missing body') await del('tb:game-data-cache')
  else await set('tb:game-data-cache-generation', 'foreign-generation')
  const read = vi.spyOn(dataCache, 'readCatalogActivationBasis')
  await expect(state().changeHomebrew(before!, install)).rejects.toThrow(
    'Game data or saved characters changed',
  )
  expect(read).not.toHaveBeenCalled()
  expect(state().gameData).toBe(before)
  expect(state().homebrewLibrary).toBe(library)
  expect(state().isCatalogActivating).toBe(false)
  expect((await readGameDataCachePair()).homebrew?.packs ?? []).toHaveLength(0)
})

test.each([
  'activation',
  'cache open',
] as const)('a stalled native digest respects the %s deadline and never publishes after abort', async (stage) => {
  await openCatalog()
  if (stage === 'cache open') await state().changeHomebrew(state().gameData!, install)
  const before = state().gameData
  const library = state().homebrewLibrary
  const deadline = new AbortController()
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
  let started!: () => void
  const entered = new Promise<void>((resolve) => {
    started = resolve
  })
  let complete!: (value: ArrayBuffer) => void
  const digest = new Promise<ArrayBuffer>((resolve) => {
    complete = resolve
  })
  vi.stubGlobal('crypto', {
    randomUUID,
    subtle: {
      digest: () => {
        started()
        return digest
      },
    },
  })
  const pending =
    stage === 'cache open' ? state().loadFromCache() : state().changeHomebrew(before!, install)
  await entered
  deadline.abort(new DOMException('Activation deadline', 'TimeoutError'))
  await expect(pending).rejects.toThrow('Activation deadline')
  expect(state().isCatalogActivating).toBe(false)
  expect(state().gameData).toBe(before)
  if (stage === 'activation') expect(state().homebrewLibrary).toBe(library)
  else expect(state().homebrewLibrary).toEqual(library)
  complete(new Uint8Array(32).buffer)
  await Promise.resolve()
  expect((await readGameDataCachePair()).homebrew?.packs ?? []).toHaveLength(
    library?.packs.length ?? 0,
  )
})

test('worker-prepared Homebrew still rejects a native cache body removed before atomic acceptance', async () => {
  await openCatalog()
  const prior = state().gameData
  const library = state().homebrewLibrary
  const listeners = new Set<(message: CatalogWorkerMessage) => void>()
  const commands: string[] = []
  const receive = createCatalogWorkerRunner((message) =>
    queueMicrotask(() => {
      for (const listener of listeners) listener(structuredClone(message))
    }),
  )
  registerCatalogTransport({
    onCatalogMessage(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    sendCatalogMessage(message) {
      if (message.kind === 'run') commands.push(message.command.kind)
      const snapshot = structuredClone(message)
      queueMicrotask(() => receive(snapshot))
    },
  })
  const write = dataCache.writeHomebrewLibrary
  vi.spyOn(dataCache, 'writeHomebrewLibrary').mockImplementationOnce(async (...args) => {
    await del('tb:game-data-cache')
    return write(...args)
  })
  await expect(state().changeHomebrew(prior!, install)).rejects.toThrow(
    'Game data or saved characters changed',
  )
  expect(commands).toContain('homebrew-change')
  expect(state().gameData).toBe(prior)
  expect(state().homebrewLibrary).toBe(library)
  expect((await readGameDataCachePair()).homebrew?.packs ?? []).toHaveLength(0)
})

test('cache open promotes legacy psionic references while retaining current creatures and persists deletion without recovery', async () => {
  await openCatalog()
  const raw = JSON.stringify({
    _meta: homebrewPackFixture._meta,
    monster: [homebrewCreatureFixture],
    psionic: [homebrewPsionicFixture],
  })
  const origin = {
    id: 'creatures',
    filename: 'creatures.json',
    document: raw,
    sources: [{ id: homebrewSource, name: 'Workshop', version: '1.0.0' }],
  }
  await set(HOMEBREW_LIBRARY_KEY, {
    version: 6,
    revision: 'old-creatures',
    origins: [origin],
    entries: [
      {
        id: 'old-creature',
        originId: origin.id,
        family: 'monster',
        row: homebrewCreatureFixture,
        approved: true,
      },
    ],
    deletedEntries: [],
    bundles: [
      {
        id: 'creatures',
        name: 'Creatures',
        description: '',
        entryIds: ['old-creature'],
        referenceOriginIds: [origin.id],
      },
    ],
  })
  await state().loadFromCache()
  const current = state().homebrewLibrary!
  expect(current.schemaVersion).toBe(7)
  expect(current.supportValidation?.version).toBe(15)
  expect(current.entries).toEqual([
    expect.objectContaining({
      id: 'old-creature',
      family: 'monster',
      approved: true,
      row: homebrewCreatureFixture,
    }),
    expect.objectContaining({ family: 'psionic', approved: true, row: homebrewPsionicFixture }),
  ])
  expect(state().gameData!.psionics).toContainEqual(homebrewPsionicFixture)
  expect(state().gameData!.creatures).toContainEqual({ ...homebrewCreatureFixture, edition: 'one' })
  const stored = (await readGameDataCachePair()).homebrew!
  expect(stored.schemaVersion).toBe(7)
  expect(stored.supportValidation).toEqual(current.supportValidation)
  expect(stored.pendingCollectionMigration).toBeUndefined()
  await state().changeHomebrew(state().gameData!, {
    kind: 'collection',
    expectedLibraryRevision: current.revision,
    change: {
      kind: 'delete-entry',
      id: current.entries!.find(({ family }) => family === 'psionic')!.id,
    },
  })
  await state().loadFromCache()
  expect(state().homebrewLibrary!.entries).toEqual([current.entries![0]])
  expect(
    (state().gameData!.psionics ?? []).filter(({ source }) => source === homebrewSource),
  ).toEqual([])
  expect(state().gameData!.creatures).toContainEqual({ ...homebrewCreatureFixture, edition: 'one' })
})
