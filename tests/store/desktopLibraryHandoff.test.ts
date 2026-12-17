import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { clear, del, get, getMany, set } from 'idb-keyval'
import { beforeEach, expect, test, vi } from 'vitest'
import {
  CATALOG_HANDOFF_KEYS,
  GAME_DATA_CACHE_GENERATION_KEY,
  GAME_DATA_CACHE_KEY,
  GAME_DATA_REFRESH_CHECK_KEY,
  GAME_DATA_SETTINGS_KEY,
  LEGACY_CATALOG_STORAGE_KEYS,
  LEGACY_LOCAL_CATALOG_PATH_KEY,
  MIGRATED_REMOTE_CATALOG_KEY,
} from '@/lib/storage/catalogStorageKeys'
import {
  CHARACTER_LIBRARY_KEY,
  CHARACTER_LIBRARY_REVISION_KEY,
} from '@/lib/storage/characterLibrarySnapshot'
import {
  computeGameDataFingerprint,
  readGameDataCachePair,
  writeCatalogRefreshCheck,
  writeGameDataCache,
} from '@/lib/storage/dataCache'
import {
  importDesktopLibraryHandoff,
  inspectDesktopLibraryDestination,
  probeStagedDesktopLibrary,
  promoteDesktopLibraryHandoff,
  restorePendingDesktopLocalPreferences,
  stageDesktopLibraryHandoff,
  stageDesktopLibraryHandoffWithDiagnostics,
  verifyDesktopLibraryHandoff,
} from '@/lib/storage/desktopLibraryHandoff'
import { characterLibraryStorage } from '@/lib/storage/idb-storage'
import {
  APP_PREFERENCES_STORAGE_KEY,
  PORTRAIT_LIBRARY_STORAGE_KEY,
} from '@/lib/storage/profileStorageKeys'
import type { DataSourceConfig } from '@/types/5etools'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeClassFixture, makeGameDataFixture } from '../fixtures/gameDataFixtures'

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

function restage(prior: ArrayBuffer, revision: string, next: ArrayBuffer) {
  const decoder = new TextDecoder()
  return encodeText(
    JSON.stringify({
      previous: { revision, payload: JSON.parse(decoder.decode(prior)) },
      payload: JSON.parse(decoder.decode(next)),
    }),
  )
}

function profileTransfer(playerState: object, characters = [makeCharacterFixture()]) {
  return encodeText(
    JSON.stringify({
      kind: 'tavern-born-library-handoff',
      version: 2,
      id: crypto.randomUUID(),
      characters,
      unsupportedCharacters: [],
      playerState,
    }),
  )
}

function coldRequest(bytes: ArrayBuffer, revision: string, expectedDigest?: string) {
  return encodeText(
    JSON.stringify({
      revision,
      payload: JSON.parse(new TextDecoder().decode(bytes)),
      expectedDigest,
    }),
  )
}

test('cold verifies a staged payload serialized outside JavaScript', async () => {
  const canonical = transfer([makeCharacterFixture({ name: 'Éowyn' })])
  const json = new TextDecoder().decode(canonical)
  const formatted = JSON.stringify(JSON.parse(json), null, 2).replace('Éowyn', '\\u00c9owyn')
  const bytes = encodeText(formatted)
  const staged = await stageDesktopLibraryHandoff(bytes)
  const saved = await probeStagedDesktopLibrary(encodeText('{}'))
  expect(saved?.digest).toBe(createHash('sha256').update(json).digest('hex'))
  const request = coldRequest(bytes, staged.revision, saved?.digest)
  await expect(verifyDesktopLibraryHandoff(request, { requireDigest: true })).resolves.toEqual(
    staged,
  )
})

function catalogTransfer(tuple: object) {
  return encodeText(
    JSON.stringify({
      kind: 'tavern-born-library-handoff',
      version: 4,
      id: crypto.randomUUID(),
      characters: [makeCharacterFixture()],
      unsupportedCharacters: [],
      catalog: gzipSync(JSON.stringify(tuple)).toString('base64'),
    }),
  )
}

async function releasedCatalogTuple() {
  const source = { type: 'remote', path: 'https://example.test/data' } as const
  const remote = { ...source, isValid: true, availableResources: ['classes'] }
  const base = {
    type: 'bundled',
    path: 'srd/core',
    packId: 'core',
    packVersion: '1.0.0',
    isValid: true,
  } satisfies DataSourceConfig
  await writeGameDataCache(
    makeGameDataFixture({ classes: [makeClassFixture()] }),
    { base, additional: remote },
    { config: remote, externalKeys: ['class:wizard|phb'] },
  )
  await writeCatalogRefreshCheck({
    source,
    lastAttemptAt: Date.parse('2026-01-03'),
    lastSuccessAt: Date.parse('2026-01-02'),
    consecutiveFailures: 1,
  })
  const rows = await getMany([...LEGACY_CATALOG_STORAGE_KEYS])
  await clear()
  return JSON.parse(
    JSON.stringify(Object.fromEntries(LEGACY_CATALOG_STORAGE_KEYS.map((key, i) => [key, rows[i]]))),
  )
}

const preferred = { state: { autoUpdate: false, characterViewMode: 'list' }, version: 0 }
const portraits = [{ id: 'portrait-1', src: 'data:image/png;base64,AAAA' }]

beforeEach(async () => {
  await clear()
})

test('commits the verified receipt in place and restores pending local settings on normal launch', async () => {
  const preferenceKey = 'tb:sheet-export-preferences:v1'
  const localPreferences = JSON.stringify({ exported: { pages: { notes: true }, content: {} } })
  localStorage.removeItem(preferenceKey)
  const original = encodeText(
    JSON.stringify({
      kind: 'tavern-born-library-handoff',
      version: 3,
      id: crypto.randomUUID(),
      characters: [makeCharacterFixture()],
      unsupportedCharacters: [{ type: 'original recovery row' }],
      playerState: {
        'desktop-migration-local-preferences-v1': { [preferenceKey]: localPreferences },
      },
    }),
  )
  const { id, revision } = await stageDesktopLibraryHandoff(original)
  const before = await characterLibraryStorage.read()
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', original)),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('')
  const cold = coldRequest(original, revision)
  await expect(promoteDesktopLibraryHandoff(cold)).rejects.toThrow(/digest/i)
  const request = encodeText(
    JSON.stringify({ ...JSON.parse(new TextDecoder().decode(cold)), expectedDigest: digest }),
  )
  const expectPromoted = { id, revision }
  await set(CHARACTER_LIBRARY_KEY, { ...before.snapshot, version: 1 })
  await expect(promoteDesktopLibraryHandoff(request)).rejects.toThrow(/no longer matches/i)
  await set(CHARACTER_LIBRARY_KEY, before.snapshot)
  localStorage.setItem(preferenceKey, '{}')
  await expect(promoteDesktopLibraryHandoff(request)).rejects.toThrow(/preferences/i)
  expect(await inspectDesktopLibraryDestination()).toBe('staged')
  localStorage.removeItem(preferenceKey)
  await expect(promoteDesktopLibraryHandoff(request)).resolves.toEqual(expectPromoted)
  await expect(promoteDesktopLibraryHandoff(request)).resolves.toEqual(expectPromoted)
  expect(await characterLibraryStorage.read()).toEqual(before)
  expect(await inspectDesktopLibraryDestination()).toBe('transferred')
  expect(localStorage.getItem(preferenceKey)).toBeNull()
  try {
    await restorePendingDesktopLocalPreferences()
    expect(localStorage.getItem(preferenceKey)).toBe(localPreferences)
    await expect(verifyDesktopLibraryHandoff(request, { allowCommitted: true })).resolves.toEqual(
      expectPromoted,
    )
    localStorage.removeItem(preferenceKey)
    await expect(verifyDesktopLibraryHandoff(request, { allowCommitted: true })).rejects.toThrow(
      /preferences/i,
    )
  } finally {
    localStorage.removeItem(preferenceKey)
  }
})

test('cold-verifies a coherent offline cache and never restages across an independent refresh', async () => {
  const tuple = await releasedCatalogTuple()
  const original = catalogTransfer(tuple)
  const { revision } = await stageDesktopLibraryHandoff(original)
  expect(await verifyDesktopLibraryHandoff(coldRequest(original, revision))).toMatchObject({
    revision,
  })
  expect(await getMany([...LEGACY_CATALOG_STORAGE_KEYS])).toEqual(
    LEGACY_CATALOG_STORAGE_KEYS.map((key) => tuple[key]),
  )
  await del(GAME_DATA_REFRESH_CHECK_KEY)
  const folder = catalogTransfer({ [LEGACY_LOCAL_CATALOG_PATH_KEY]: 'C:\\Catalog' })
  await expect(stageDesktopLibraryHandoff(restage(original, revision, folder))).rejects.toThrow()
  expect((await getMany([GAME_DATA_CACHE_KEY]))[0]).toEqual(tuple[GAME_DATA_CACHE_KEY])

  await set(GAME_DATA_REFRESH_CHECK_KEY, tuple[GAME_DATA_REFRESH_CHECK_KEY])
  const local = await stageDesktopLibraryHandoff(restage(original, revision, folder))
  expect(await verifyDesktopLibraryHandoff(coldRequest(folder, local.revision))).toMatchObject({
    revision: local.revision,
  })
  expect(await getMany([...CATALOG_HANDOFF_KEYS])).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
    'C:\\Catalog',
  ])
})

test('reopens a compatible released catalog hashed under another default collation', async () => {
  const tuple = await releasedCatalogTuple()
  const expected = structuredClone(tuple)
  const keys = Object.keys(tuple[GAME_DATA_CACHE_KEY].data)
  const digest = (ordered: string[]) =>
    createHash('sha256')
      .update(
        JSON.stringify(
          Object.fromEntries(ordered.map((key) => [key, tuple[GAME_DATA_CACHE_KEY].data[key]])),
        ),
      )
      .digest('hex')
  const ascii = digest([...keys].sort())
  const english = digest([...keys].sort((a, b) => a.localeCompare(b, 'en-US')))
  expect(ascii).not.toBe(english)
  const local = expected[GAME_DATA_CACHE_KEY].contentFingerprint
  const released = local === english ? ascii : english
  tuple[GAME_DATA_CACHE_KEY].contentFingerprint = released
  tuple[GAME_DATA_SETTINGS_KEY].state.lastContentFingerprint = released

  const wrongSource = structuredClone(tuple)
  wrongSource[GAME_DATA_CACHE_KEY].sourceSnapshot.path = 'https://example.test/other-source'
  await expect(stageDesktopLibraryHandoff(catalogTransfer(wrongSource))).rejects.toThrow(/source/i)

  const bytes = catalogTransfer(tuple)
  const { revision } = await stageDesktopLibraryHandoff(bytes)
  const verification = coldRequest(
    bytes,
    revision,
    createHash('sha256').update(new Uint8Array(bytes)).digest('hex'),
  )
  await expect(verifyDesktopLibraryHandoff(verification)).resolves.toMatchObject({ revision })
  await expect(promoteDesktopLibraryHandoff(verification)).resolves.toMatchObject({ revision })
  await expect(
    verifyDesktopLibraryHandoff(verification, { requireDigest: true, allowCommitted: true }),
  ).resolves.toMatchObject({ revision })
  expect(await getMany([...LEGACY_CATALOG_STORAGE_KEYS])).toEqual(
    LEGACY_CATALOG_STORAGE_KEYS.map((key) => expected[key]),
  )
})

test('preserves an existing catalog and refuses a mismatched source or generation before writing', async () => {
  const tuple = await releasedCatalogTuple()
  const valid = catalogTransfer(tuple)
  const mismatched = catalogTransfer({
    ...tuple,
    [GAME_DATA_CACHE_GENERATION_KEY]: crypto.randomUUID(),
  })
  await expect(stageDesktopLibraryHandoff(mismatched)).rejects.toThrow(/generation/i)
  const altered = structuredClone(tuple)
  altered[GAME_DATA_CACHE_KEY].data.classes[0].name = 'Different class'
  await expect(stageDesktopLibraryHandoff(catalogTransfer(altered))).rejects.toThrow(/fingerprint/i)
  altered[GAME_DATA_CACHE_KEY].data.classes[0].subclasses = {}
  const badFingerprint = computeGameDataFingerprint(altered[GAME_DATA_CACHE_KEY].data)
  altered[GAME_DATA_CACHE_KEY].contentFingerprint = badFingerprint
  altered[GAME_DATA_SETTINGS_KEY].state.lastContentFingerprint = badFingerprint
  await expect(stageDesktopLibraryHandoff(catalogTransfer(altered))).rejects.toThrow(/opened/i)
  await set(GAME_DATA_REFRESH_CHECK_KEY, tuple[GAME_DATA_REFRESH_CHECK_KEY])
  await expect(stageDesktopLibraryHandoff(valid)).rejects.toThrow()
  expect(await probeStagedDesktopLibrary(encodeText('{}'))).toBeNull()
  expect((await getMany([GAME_DATA_REFRESH_CHECK_KEY]))[0]).toEqual(
    tuple[GAME_DATA_REFRESH_CHECK_KEY],
  )
})

test('transfers remote settings and characters when the retained cache uses a retired schema', async () => {
  const tuple = await releasedCatalogTuple()
  tuple[GAME_DATA_CACHE_KEY].cacheSchemaVersion = 109
  tuple[GAME_DATA_CACHE_GENERATION_KEY] = { generation: tuple[GAME_DATA_CACHE_KEY].generation }
  const bytes = catalogTransfer(tuple)
  const { revision } = await stageDesktopLibraryHandoff(bytes)
  await expect(verifyDesktopLibraryHandoff(coldRequest(bytes, revision))).resolves.toMatchObject({
    revision,
  })
  expect(await get(MIGRATED_REMOTE_CATALOG_KEY)).toBeUndefined()
  const digest = createHash('sha256').update(new Uint8Array(bytes)).digest('hex')
  await expect(
    promoteDesktopLibraryHandoff(coldRequest(bytes, revision, digest)),
  ).resolves.toMatchObject({
    revision,
  })
  expect((await readGameDataCachePair()).restoreMigratedRemote).toBe(true)
  const [cache, stamp, settings, refresh] = await getMany([
    GAME_DATA_CACHE_KEY,
    GAME_DATA_CACHE_GENERATION_KEY,
    GAME_DATA_SETTINGS_KEY,
    GAME_DATA_REFRESH_CHECK_KEY,
  ])
  expect(cache).toBeUndefined()
  expect(stamp).toBeUndefined()
  expect(settings).toEqual(tuple[GAME_DATA_SETTINGS_KEY])
  expect(refresh).toEqual(tuple[GAME_DATA_REFRESH_CHECK_KEY])
  expect(await characterLibraryStorage.read()).toMatchObject({
    revision,
    snapshot: { state: { characters: [expect.objectContaining({ id: expect.any(String) })] } },
  })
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
  expect(await inspectDesktopLibraryDestination()).toBe('transferred')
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

  const { revision } = await characterLibraryStorage.read()
  await characterLibraryStorage.write(revision, {
    state: { characters: [], unsupportedCharacters: [] },
    version: 0,
  })
  expect(await inspectDesktopLibraryDestination()).toBe('transferred')
  await expect(importDesktopLibraryHandoff(bytes)).rejects.toThrow('already has')
})

test('refuses to replay a receipt after the library was removed', async () => {
  const bytes = transfer([makeCharacterFixture()])
  await importDesktopLibraryHandoff(bytes)
  await del(CHARACTER_LIBRARY_KEY)

  expect(await inspectDesktopLibraryDestination()).toBe('uncertain')
  await expect(importDesktopLibraryHandoff(bytes)).rejects.toThrow('already has')
  expect((await getMany(libraryKeys))[0]).toBeUndefined()
})

test('cold verification rejects changed stored rows even when the receipt and revision still match', async () => {
  const recovery = [{ original: 'keep intact' }, { original: 'keep intact' }]
  const bytes = transfer([makeCharacterFixture({ id: 'verified' })], recovery)
  const staged = await stageDesktopLibraryHandoff(bytes)
  const payload = JSON.parse(new TextDecoder().decode(bytes))
  const request = encodeText(JSON.stringify({ revision: staged.revision, payload }))
  const initial = await getMany(libraryKeys)

  expect(await inspectDesktopLibraryDestination()).toBe('staged')
  await expect(importDesktopLibraryHandoff(bytes)).rejects.toThrow('already has')
  expect(await verifyDesktopLibraryHandoff(request)).toEqual(staged)
  expect(await inspectDesktopLibraryDestination()).toBe('staged')
  expect(await getMany(libraryKeys)).toEqual(initial)

  const { snapshot } = await characterLibraryStorage.read()
  Object.assign(snapshot?.state.unsupportedCharacters ?? [], { extra: 'unverified data' })
  await set(CHARACTER_LIBRARY_KEY, snapshot)
  const changed = await getMany(libraryKeys)
  await expect(verifyDesktopLibraryHandoff(request)).rejects.toThrow('does not match')
  expect(await getMany(libraryKeys)).toEqual(changed)

  // IndexedDB preserves shared references even when every JSON value appears unchanged.
  const original = structuredClone(initial[0])
  original.state.unsupportedCharacters[1] = original.state.unsupportedCharacters[0]
  await set(CHARACTER_LIBRARY_KEY, original)
  const replacement = restage(
    bytes,
    staged.revision,
    transfer([makeCharacterFixture({ id: 'new' })]),
  )
  await expect(stageDesktopLibraryHandoff(replacement)).rejects.toThrow('already has')
  expect(await getMany(libraryKeys)).toEqual([original, initial[1], initial[2]])
})

test('cold verification binds the Setup report to the persisted canonical payload digest', async () => {
  const bytes = transfer([makeCharacterFixture()])
  const { revision } = await stageDesktopLibraryHandoff(bytes)
  const payload = JSON.parse(new TextDecoder().decode(bytes))
  const hash = async (input: ArrayBuffer) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', input)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('')
  const expectedDigest = await hash(encodeText(JSON.stringify(payload, null, 2)))
  const request = encodeText(JSON.stringify({ revision, payload, expectedDigest }))

  await expect(verifyDesktopLibraryHandoff(request)).rejects.toThrow('reported backup digest')
  await expect(
    verifyDesktopLibraryHandoff(
      encodeText(JSON.stringify({ revision, payload, expectedDigest: await hash(bytes) })),
    ),
  ).resolves.toMatchObject({ revision })
})

test('resumes an exact committed transfer after a lost Setup acknowledgement', async () => {
  const bytes = transfer([makeCharacterFixture({ name: 'Setup Resume' })])
  const staged = await stageDesktopLibraryHandoff(bytes)
  const receipt = await probeStagedDesktopLibrary(encodeText('{}'))
  const committed = encodeText('{"committed":true}')
  await expect(probeStagedDesktopLibrary(committed)).rejects.toThrow('untouched')
  const request = encodeText(
    JSON.stringify({
      revision: staged.revision,
      payload: JSON.parse(new TextDecoder().decode(bytes)),
      expectedDigest: receipt?.digest,
    }),
  )
  await promoteDesktopLibraryHandoff(request)
  const recovered = encodeText('{"resume":true}')
  await expect(probeStagedDesktopLibrary(encodeText('{}'))).rejects.toThrow('untouched')
  await expect(probeStagedDesktopLibrary(recovered)).resolves.toMatchObject(staged)
  await expect(probeStagedDesktopLibrary(committed)).resolves.toMatchObject(staged)
  await expect(verifyDesktopLibraryHandoff(request)).rejects.toThrow('does not match')
  await expect(verifyDesktopLibraryHandoff(request, { allowCommitted: true })).resolves.toEqual(
    staged,
  )
  await expect(promoteDesktopLibraryHandoff(request)).resolves.toEqual(staged)

  const { snapshot, revision } = await characterLibraryStorage.read()
  if (!snapshot || !revision) throw new Error('Expected the migrated character library.')
  snapshot.state.characters[0].name = 'Edited after Setup'
  await characterLibraryStorage.write(revision, snapshot)
  await expect(probeStagedDesktopLibrary(recovered)).rejects.toThrow('untouched')
  await expect(verifyDesktopLibraryHandoff(request, { allowCommitted: true })).rejects.toThrow(
    'does not match',
  )
  await expect(
    stageDesktopLibraryHandoffWithDiagnostics(
      restage(bytes, staged.revision, transfer([])),
      undefined,
      true,
    ),
  ).rejects.toThrow('already has')
  expect((await characterLibraryStorage.read()).snapshot?.state.characters[0].name).toBe(
    'Edited after Setup',
  )
})

test('retries an interrupted Setup with a newer Electron save before native use', async () => {
  const original = transfer([makeCharacterFixture({ name: 'First save' })])
  const staged = await stageDesktopLibraryHandoff(original)
  const probe = await probeStagedDesktopLibrary(encodeText('{}'))
  await promoteDesktopLibraryHandoff(coldRequest(original, staged.revision, probe?.digest))
  const revised = transfer([makeCharacterFixture({ name: 'After interruption' })])
  await expect(
    stageDesktopLibraryHandoff(restage(original, staged.revision, revised)),
  ).rejects.toThrow('already has')
  const retry = await stageDesktopLibraryHandoffWithDiagnostics(
    restage(original, staged.revision, revised),
    undefined,
    true,
  )
  await expect(verifyDesktopLibraryHandoff(coldRequest(revised, retry.revision))).resolves.toEqual(
    retry,
  )
})

test('stages and replaces owned preferences and portraits with the same library', async () => {
  const characters = [makeCharacterFixture()]
  const before = profileTransfer(
    {
      [APP_PREFERENCES_STORAGE_KEY]: preferred,
      [PORTRAIT_LIBRARY_STORAGE_KEY]: portraits,
    },
    characters,
  )
  const staged = await stageDesktopLibraryHandoff(before)
  await expect(verifyDesktopLibraryHandoff(coldRequest(before, staged.revision))).resolves.toEqual(
    staged,
  )
  expect(await getMany([APP_PREFERENCES_STORAGE_KEY, PORTRAIT_LIBRARY_STORAGE_KEY])).toEqual([
    preferred,
    portraits,
  ])

  const modified = { state: { autoUpdate: true }, version: 0 }
  const next = profileTransfer({ [APP_PREFERENCES_STORAGE_KEY]: modified }, characters)
  const replaced = await stageDesktopLibraryHandoff(restage(before, staged.revision, next))
  expect(replaced.revision).not.toBe(staged.revision)
  await expect(verifyDesktopLibraryHandoff(coldRequest(next, replaced.revision))).resolves.toEqual(
    replaced,
  )
  expect(await getMany([APP_PREFERENCES_STORAGE_KEY, PORTRAIT_LIBRARY_STORAGE_KEY])).toEqual([
    modified,
    undefined,
  ])
  expect((await characterLibraryStorage.read()).snapshot?.state.characters).toMatchObject(
    characters.map(({ id }) => ({ id })),
  )
})

test('refuses to claim preferences already present in a version-one destination', async () => {
  const before = transfer([makeCharacterFixture()])
  const staged = await stageDesktopLibraryHandoff(before)
  await set(APP_PREFERENCES_STORAGE_KEY, preferred)
  const owned = await getMany(libraryKeys)

  const next = profileTransfer({ [APP_PREFERENCES_STORAGE_KEY]: preferred })
  await expect(stageDesktopLibraryHandoff(restage(before, staged.revision, next))).rejects.toThrow(
    'already has',
  )
  expect(await getMany([...libraryKeys, APP_PREFERENCES_STORAGE_KEY])).toEqual([
    ...owned,
    preferred,
  ])
})

test('rejects an independently reset portrait library without changing the staged records', async () => {
  const before = profileTransfer({ [PORTRAIT_LIBRARY_STORAGE_KEY]: portraits })
  const staged = await stageDesktopLibraryHandoff(before)
  await set(PORTRAIT_LIBRARY_STORAGE_KEY, [])
  const saved = await getMany(libraryKeys)

  await expect(verifyDesktopLibraryHandoff(coldRequest(before, staged.revision))).rejects.toThrow(
    'does not match',
  )
  const next = profileTransfer({ [APP_PREFERENCES_STORAGE_KEY]: preferred })
  await expect(stageDesktopLibraryHandoff(restage(before, staged.revision, next))).rejects.toThrow(
    'already has',
  )
  expect(await getMany([...libraryKeys, PORTRAIT_LIBRARY_STORAGE_KEY])).toEqual([...saved, []])
})

test('refuses unknown preference fields before opening the migrated library', async () => {
  const bytes = profileTransfer({
    [APP_PREFERENCES_STORAGE_KEY]: { state: { setAutoUpdate: 'invalid' }, version: 0 },
  })
  await expect(importDesktopLibraryHandoff(bytes)).rejects.toThrow()
  expect(await getMany([...libraryKeys, APP_PREFERENCES_STORAGE_KEY])).toEqual(
    Array(libraryKeys.length + 1).fill(undefined),
  )
})

test('restages one competing generation and discovers the result after a lost receipt', async () => {
  const probe = encodeText('{}')
  expect(await probeStagedDesktopLibrary(probe)).toBeNull()
  const prior = transfer([makeCharacterFixture({ id: 'current', name: 'Before retry' })])
  const staged = await stageDesktopLibraryHandoff(prior)
  const before = await probeStagedDesktopLibrary(probe)
  expect(before).toMatchObject(staged)

  const alternatives = ['Newer save A', 'Newer save B'].map((name) =>
    transfer([makeCharacterFixture({ id: 'current', name })], [{ recoveryFor: name }]),
  )
  const requests = alternatives.map((bytes) => restage(prior, staged.revision, bytes))
  const results = await Promise.allSettled(requests.map(stageDesktopLibraryHandoff))
  const winner = results.findIndex(({ status }) => status === 'fulfilled')
  expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
  const after = await probeStagedDesktopLibrary(probe)
  expect(after?.revision).not.toBe(staged.revision)
  expect(after?.digest).not.toBe(before?.digest)
  const payload = JSON.parse(new TextDecoder().decode(alternatives[winner]))
  const verification = encodeText(JSON.stringify({ revision: after?.revision, payload }))
  expect(await verifyDesktopLibraryHandoff(verification)).toEqual({
    id: payload.id,
    revision: after?.revision,
  })

  const saved = await getMany(libraryKeys)
  expect(await stageDesktopLibraryHandoff(requests[winner])).toEqual({
    id: payload.id,
    revision: after?.revision,
  })
  expect(await getMany(libraryKeys)).toEqual(saved)
  expect(await inspectDesktopLibraryDestination()).toBe('staged')
})

test.each([
  'removed after probing',
  'already finalized',
  'receipt modified',
])('refuses replacement when the prior stage is %s', async (conflict) => {
  const prior = transfer([makeCharacterFixture()])
  if (conflict === 'already finalized') await importDesktopLibraryHandoff(prior)
  else await stageDesktopLibraryHandoff(prior)
  const { revision } = await characterLibraryStorage.read()
  if (!revision) throw new Error('Expected a committed destination revision.')
  if (conflict === 'removed after probing') await clear()
  if (conflict === 'receipt modified') {
    const [receipt] = await getMany([receiptKey])
    await set(receiptKey, { ...receipt, extra: true })
  }
  const before = await getMany(libraryKeys)

  await expect(stageDesktopLibraryHandoff(restage(prior, revision, transfer([])))).rejects.toThrow(
    'already has',
  )
  expect(await getMany(libraryKeys)).toEqual(before)
})

test('identifies an independent destination without marking it transferred or changing storage', async () => {
  expect(await inspectDesktopLibraryDestination()).toBe('empty')
  await characterLibraryStorage.write(null, {
    state: { characters: [makeCharacterFixture()], unsupportedCharacters: [] },
    version: 0,
  })
  expect(await inspectDesktopLibraryDestination()).toBe('existing')
  await set(receiptKey, {
    id: crypto.randomUUID(),
    digest: 'invalid',
    revision: crypto.randomUUID(),
  })
  const before = await getMany(libraryKeys)
  expect(await inspectDesktopLibraryDestination()).toBe('existing')
  expect(await getMany(libraryKeys)).toEqual(before)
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

test.each([
  false,
  true,
])('rolls back the library and revision if the receipt transaction aborts (restage %s)', async (replacing) => {
  const next = transfer([makeCharacterFixture({ name: 'Pending' })])
  const prior = transfer([makeCharacterFixture({ name: 'Acknowledged' })])
  const request = replacing
    ? restage(prior, (await stageDesktopLibraryHandoff(prior)).revision, next)
    : next
  const saved = await getMany(libraryKeys)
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
    const run = replacing ? stageDesktopLibraryHandoff : importDesktopLibraryHandoff
    await expect(run(request)).rejects.toThrow()
  } finally {
    interceptor.mockRestore()
  }
  expect(await getMany(libraryKeys)).toEqual(saved)
})
