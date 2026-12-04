import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import { DataSourceConfigurator } from '@/components/settings/DataSourceConfigurator'
import {
  createGameDataAvailabilityIndex,
  getUnavailableCharacterContent,
} from '@/lib/character/additionalContentAvailability'
import { applyFeatGrant } from '@/lib/provenance'
import { clearGameDataCache, readGameDataCachePair } from '@/lib/storage/dataCache'
import { createIdbStorage } from '@/lib/storage/idb-storage'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Character } from '@/types/character'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

vi.unmock('@/lib/storage/idb-storage')

const library = createIdbStorage<{ characters: Character[] }>()
const remote = {
  type: 'remote' as const,
  path: 'https://catalog.example.test/rules',
  isValid: true,
}
const local = { type: 'local' as const, path: 'C:/Rules/5etools', isValid: true }
const initial = useGameDataStore.getState()
const initialCharacters = useCharacterStore.getState()

afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  useGameDataStore.setState(initial)
  useCharacterStore.setState(initialCharacters)
  await library.removeItem('character-storage')
  await clearGameDataCache(true)
})

test.each([
  remote,
  local,
])('keeps transport failures separate from verified $type removals', async (source) => {
  let unavailable: 'temporary' | 'missing' | undefined
  const resource = 'fluff-backgrounds.json'
  const backgrounds = [
    { name: 'Sage', source: 'PHB' },
    { name: 'Sage', source: 'XPHB' },
  ]
  const items = [
    { name: 'Sentinel Shield', source: 'DMG' },
    { name: 'Sentinel Shield', source: 'XDMG' },
  ]
  const files: Record<string, unknown> = {
    'backgrounds.json': { background: backgrounds },
    'items.json': { item: items },
    'feats.json': {
      feat: [
        { name: 'Test Feat', source: 'PHB' },
        { name: 'Retired Feat', source: 'PHB' },
      ],
    },
    [resource]: { backgroundFluff: [] },
  }
  const readRemote = (input: string) => {
    const path = input.slice(remote.path.length + '/data/'.length)
    if (path === resource && unavailable)
      return Promise.resolve(new Response(null, { status: unavailable === 'missing' ? 404 : 503 }))
    return Promise.resolve(
      path in files ? Response.json(files[path]) : new Response(null, { status: 404 }),
    )
  }
  vi.stubGlobal('fetch', readRemote)
  vi.stubGlobal('electronAPI', {
    readLocalJson: (path: string) => {
      const file = path.slice(local.path.length + 1)
      if (file === resource && unavailable === 'temporary')
        return Promise.reject(new Error('EBUSY: file is in use'))
      if (!(file in files) || (file === resource && unavailable === 'missing'))
        return Promise.reject(new Error('ENOENT: file is missing'))
      return Promise.resolve(files[file])
    },
  })

  const { loadCatalog } = useGameDataStore.getState()
  expect(await loadCatalog(source)).toMatchObject({ kind: 'applied' })
  const accepted = useGameDataStore.getState()
  const acceptedPair = await readGameDataCachePair()
  expect(accepted.dataSourceConfig?.type).toBe(source.type)
  expect(acceptedPair.cache?.sourceSnapshot.resources).toContain(resource)

  unavailable = 'temporary'
  expect(await loadCatalog(accepted.dataSourceConfig!, true)).toMatchObject({
    kind: 'rejected',
    message: expect.stringContaining(resource),
  })
  expect(useGameDataStore.getState().pendingCatalog).toBeNull()
  expect(useGameDataStore.getState().gameData).toBe(accepted.gameData)
  expect((await readGameDataCachePair()).cache).toEqual(acceptedPair.cache)

  // A replacement source does not carry the old inventory during preparation.
  const replacement = { ...source, path: `${source.path}/backup` }
  if (source.type === 'remote') {
    vi.stubGlobal('fetch', (input: string) => {
      const path = input.slice(replacement.path.length + '/data/'.length)
      return Promise.resolve(
        path === resource
          ? Response.json({})
          : path in files
            ? Response.json(files[path])
            : new Response(null, { status: 404 }),
      )
    })
    expect(await loadCatalog(replacement)).toMatchObject({
      kind: 'rejected',
      message: expect.stringContaining(resource),
    })
    expect(useGameDataStore.getState().pendingCatalog).toBeNull()
    expect((await readGameDataCachePair()).cache).toEqual(acceptedPair.cache)
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', readRemote)
  }

  unavailable = 'missing'
  files['feats.json'] = {
    feat: [
      { name: 'Test Feat', source: 'PHB' },
      { name: 'New Feat', source: 'PHB' },
    ],
  }
  files['backgrounds.json'] = { background: backgrounds.slice(1) }
  files['items.json'] = { item: items.slice(1) }
  expect(await loadCatalog(accepted.dataSourceConfig!)).toEqual({ kind: 'staged' })
  const staged = useGameDataStore.getState().pendingCatalog!
  expect(staged.removals).toHaveLength(4)
  expect(staged.removals).toEqual(
    expect.arrayContaining([
      resource,
      expect.stringMatching(/retired feat.*phb/i),
      expect.stringMatching(/sage.*\bphb\b/i),
      expect.stringMatching(/sentinel shield.*\bdmg\b/i),
    ]),
  )
  const releaseWorkflow = useGameDataStore.getState().protectCatalog()
  try {
    expect(
      await loadCatalog(staged.candidate.config, false, {
        prepared: staged.candidate,
        confirmed: true,
      }),
    ).toMatchObject({ kind: 'rejected' })
    expect(useGameDataStore.getState().pendingCatalog).toBe(staged)
  } finally {
    releaseWorkflow()
  }
  expect((await readGameDataCachePair()).cache).toEqual(acceptedPair.cache)

  const character = makeCharacterFixture({
    name: 'Affected Hero',
    background: 'Sage',
    backgroundSource: 'PHB',
    feats: [{ id: 'retired', name: 'Retired Feat', source: 'PHB', description: '' }],
    equipment: [
      {
        id: 'shield',
        name: 'Sentinel Shield',
        source: 'DMG',
        type: 'S',
        quantity: 1,
        equipped: true,
      },
    ],
  })
  character.provenance = applyFeatGrant(
    character.provenance,
    'Retired Feat',
    'PHB',
    true,
    'ordinary',
  )
  const [saved] = await useCharacterStore.getState().importCharacters([character])
  const withdrawnReferences = () => [
    ...getUnavailableCharacterContent(
      saved,
      createGameDataAvailabilityIndex(useGameDataStore.getState().gameData!),
    ),
  ]
  const user = userEvent.setup()
  const onSourceLoaded = vi.fn()
  render(<DataSourceConfigurator onSourceLoaded={onSourceLoaded} />)
  await user.click(screen.getByText('Added content'))
  expect(screen.getByText(/new feat.*phb/i)).toBeTruthy()
  await user.click(screen.getByText('Removed content'))
  expect(screen.getByText(resource)).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Check saved characters' }))
  expect(await screen.findByText(/content unavailable in this preview: Affected Hero/)).toBeTruthy()
  expect((await readGameDataCachePair()).cache).toEqual(acceptedPair.cache)
  await user.click(screen.getByRole('button', { name: 'Apply game data update' }))
  await waitFor(() => expect(onSourceLoaded).toHaveBeenCalledOnce())
  const { cache } = await readGameDataCachePair()
  expect(cache?.sourceSnapshot.resources).not.toContain(resource)
  expect(cache?.generation).not.toBe(acceptedPair.cache?.generation)
  const { loadFromCache } = useGameDataStore.getState()
  await loadFromCache()
  expect(useGameDataStore.getState().cacheStatus).toBe('cached')
  expect(withdrawnReferences()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: 'Sage', source: 'PHB' }),
      expect.objectContaining({ name: 'Sentinel Shield', source: 'DMG' }),
    ]),
  )
  const savedLibrary = useCharacterStore.getState().characters
  expect(savedLibrary).toEqual([
    {
      ...saved,
      history: {
        version: 1,
        entries: expect.arrayContaining([
          expect.objectContaining({
            actor: 'catalog',
            kind: 'catalog-reference-status',
            reference: { kind: 'background', name: 'Sage', source: 'PHB' },
            before: true,
            after: false,
          }),
          expect.objectContaining({
            actor: 'catalog',
            kind: 'catalog-reference-status',
            reference: { kind: 'feat', name: 'Retired Feat', source: 'PHB' },
            before: true,
            after: false,
          }),
        ]),
      },
    },
  ])
  expect((await library.getItem('character-storage'))?.state.characters).toEqual(savedLibrary)
  expect(screen.queryByRole('button', { name: 'Restore previous game data' })).toBeNull()
  expect(useGameDataStore.getState().lastContentFingerprint).toMatch(/^[a-f0-9]{64}$/)
})
