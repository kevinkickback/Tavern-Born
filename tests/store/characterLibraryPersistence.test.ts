import { readFileSync } from 'node:fs'
import { del } from 'idb-keyval'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { composeGameDataLayers } from '@/lib/5etools/contentLayers'
import { filterCharacterGameData, filterGameData } from '@/lib/5etools/filterGameData'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { parseFeats } from '@/lib/5etools/parsers/basic'
import { parseRaces } from '@/lib/5etools/parsers/races'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { MAX_CHARACTER_SIZE } from '@/lib/calculations/gameRules'
import {
  captureCatalogCharacterHistory,
  catalogWorkCheckpoint,
} from '@/lib/character/catalogCharacterHistory'
import { appendCharacterHistory, captureSpellHistory } from '@/lib/character/characterSpellHistory'
import {
  prepareCharacterDownload,
  prepareLibraryDownload,
  prepareUnsupportedCharacterDownload,
} from '@/lib/character/characterTransfer'
import { setDailyClassSpellPreparedCommand } from '@/lib/character/commands/dailyClassSpellCommands'
import {
  commitFeatOptionsCommand,
  editFeatOptionsCommand,
  replaceBonusFeatSelectionsCommand,
  resolveProficiencyChoiceCommand,
} from '@/lib/character/commands/featCommands'
import { setManagedClassSpellChoiceCommand } from '@/lib/character/commands/managedClassSpellCommands'
import { buildInitialCharacter } from '@/lib/character/commands/originSelectionCommand'
import { setRacialSpellChoice } from '@/lib/character/commands/spellCommands'
import { applyRaceGrants } from '@/lib/provenance'
import { applyFeatGrantBlocks } from '@/lib/provenance/applyFeatAndOptionalFeatureGrants'
import {
  CURRENT_CHARACTER_SCHEMA_VERSION,
  V1_0_CHARACTER_SCHEMA_VERSION,
} from '@/lib/schema/characterSchemaVersion'
import { pruneSpellsForDisabledSources } from '@/lib/sourceConflicts'
import { CHARACTER_LIBRARY_REVISION_KEY } from '@/lib/storage/characterLibrarySnapshot'
import {
  CatalogRestoreLibraryChanged,
  cacheMetadata,
  clearGameDataCache,
  computeGameDataFingerprint,
  readCatalogActivationBasis,
  readGameDataCachePair,
  writeGameDataCache,
} from '@/lib/storage/dataCache'
import { characterLibraryStorage, createIdbStorage } from '@/lib/storage/idb-storage'
import { activateWithCharacterHistory } from '@/store/catalogCharacterActivation'
import { createCharacterEditingDraft } from '@/store/characterEditingContext'
import { useCharacterStore, validateCharacterData } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Background5e, DataSourceConfig, Feat5e, Race5e, Spell5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import type { CharacterHistory, PendingSpellHistoryEntry } from '@/types/characterHistory'
import { characterPersistenceSchema, readSavedCharacter } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture, makeSpellFixture } from '../fixtures/gameDataFixtures'
import {
  authorManagedClassSpellFixture,
  makeManagedClassSpellFixtures,
} from '../fixtures/managedClassSpellFixtures'
import {
  nativeChoiceSpellLookup,
  nativeChoiceSpells,
  nativeRaceResolution,
} from '../fixtures/nativeRacialCharacter'
import { makeNonracialSourceCharacter } from '../fixtures/nonracialSourceCharacter'
import { selectRace } from '../fixtures/racialAbilityCharacter'
import { makeRacialSourceCharacter } from '../fixtures/racialSourceCharacter'
import { makeRacialRefreshCharacter, racialRefreshRace } from '../fixtures/racialSpellRefresh'
import { prepareCharacterImport } from '../fixtures/validatedCharacterTransfer'

vi.unmock('@/lib/storage/idb-storage')

const reader = createIdbStorage<{ characters: Character[]; unsupportedCharacters: unknown[] }>()
const readCharacters = async () => (await reader.getItem('character-storage'))?.state.characters

function readBackupText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fileReader = new FileReader()
    fileReader.onload = () => resolve(String(fileReader.result))
    fileReader.onerror = () => reject(fileReader.error)
    fileReader.readAsText(blob)
  })
}

describe('acknowledged character library in IndexedDB', () => {
  test('stamps an unstamped library without rewriting the stored original', async () => {
    const original = { state: { characters: [], unsupportedCharacters: [{ schemaVersion: 2 }] } }
    await reader.setItem('character-storage', original)
    await del(CHARACTER_LIBRARY_REVISION_KEY)

    const observed = await characterLibraryStorage.read()
    expect(observed.snapshot).toEqual(original)
    expect(observed.revision).toEqual(expect.any(String))
    expect(await characterLibraryStorage.read()).toEqual(observed)

    await useCharacterStore.persist.rehydrate()
    expect(await characterLibraryStorage.read()).toEqual(observed)
  })

  test('a sibling write defeats catalog activation without history and a stale Save', async () => {
    const library = useCharacterStore.getState()
    await library.setCharacters([makeCharacterFixture({ id: 'sibling-race', name: 'Opening' })])
    const acknowledged = await characterLibraryStorage.read()
    await useCharacterStore.persist.rehydrate()
    expect(await characterLibraryStorage.read()).toEqual(acknowledged)
    library.setActiveCharacter('sibling-race')
    library.updateCharacter('sibling-race', { name: 'Local draft' })
    const opening = await characterLibraryStorage.read()
    const data = makeGameDataFixture()
    const config = { type: 'remote', path: 'https://catalog.example/', isValid: true } as const
    await clearGameDataCache(true)
    const start = await writeGameDataCache(data, config, { config })
    const expectedCache = cacheMetadata(start)
    const publish = vi.fn()
    try {
      await expect(
        activateWithCharacterHistory({
          signal: new AbortController().signal,
          readPrior: async () => null,
          next: { data, contentFingerprint: computeGameDataFingerprint(data) },
          commit: async (characterLibrary) => {
            expect(characterLibrary).toEqual({ expected: opening.revision })
            await characterLibraryStorage.write(opening.revision, {
              ...opening.snapshot,
              state: {
                ...opening.snapshot!.state,
                characters: [{ ...opening.snapshot!.state.characters[0], name: 'Sibling save' }],
              },
            })
            return writeGameDataCache(data, config, { config, expectedCache, characterLibrary })
          },
          publish,
        }),
      ).rejects.toBeInstanceOf(CatalogRestoreLibraryChanged)
      expect(publish).not.toHaveBeenCalled()
      expect((await readGameDataCachePair()).cache?.generation).toBe(start.generation)

      await expect(library.saveActiveCharacter()).rejects.toThrow('saved character library changed')
      expect(useCharacterStore.getState().activeCharacter?.name).toBe('Local draft')
      expect(library.hasUnsavedChanges()).toBe(true)
      expect((await readCharacters())?.[0].name).toBe('Sibling save')
    } finally {
      await useCharacterStore.persist.rehydrate()
      await clearGameDataCache(true)
    }
  })

  test('queued proficiency edits cannot overwrite a different accepted choice or repeat its history', async () => {
    const character = makeCharacterFixture({
      name: 'Choice opening',
      race: 'Learner',
      raceSource: 'TB',
    })
    character.provenance = applyRaceGrants(
      {
        name: character.race,
        source: character.raceSource,
        skillProficiencies: [
          { choose: { from: ['arcana'], count: 1 } },
          { choose: { from: ['nature'], count: 1 } },
        ],
      },
      undefined,
      character.provenance,
    )
    const store = useCharacterStore.getState()
    await store.setCharacters([character])
    const opening = useCharacterStore.getState().characters[0]
    const command = (name: string) => {
      const choice = opening.provenance.choices.find(({ optionPool }) => optionPool.includes(name))!
      return resolveProficiencyChoiceCommand(
        opening,
        opening.provenance,
        'skills',
        name,
        true,
        choice.id,
      )
    }
    const submit = ({
      characterPatch,
      provenanceUpdate,
      proficiencyEdit,
    }: ReturnType<typeof command>) =>
      store.updateCharacter(
        opening.id,
        { ...characterPatch, provenance: provenanceUpdate },
        [],
        proficiencyEdit,
      )

    const nature = command('nature')
    const savedFirst = submit(nature)
    const stale = submit(command('arcana'))
    await expect(stale).rejects.toThrow('The proficiency choice changed')
    await savedFirst
    await expect(submit(nature)).rejects.toThrow('The proficiency choice changed')

    const saved = (await readCharacters())?.[0]
    expect(saved?.proficiencies.skills).toEqual(['nature'])
    expect(saved?.history?.entries).toEqual([
      expect.objectContaining({ kind: 'proficiency-choice', before: [], after: ['nature'] }),
    ])
  })

  test('native refresh without a mounted page survives immediate Save, absence and actual durable reopen', async () => {
    useGameDataStore.setState({ gameData: null })
    const [original] = await useCharacterStore
      .getState()
      .importCharacters([makeRacialRefreshCharacter()])
    const neighbor = await useCharacterStore
      .getState()
      .createNewCharacter({ name: 'Inactive neighbor' })
    useCharacterStore.getState().setActiveCharacter(original.id)
    const owner: Race5e = {
      ...racialRefreshRace,
      additionalSpells: [
        {
          ability: { choose: ['wis', 'cha'] },
          known: { 1: [{ choose: 'level=0|class=Wizard', count: 1 }] },
        },
      ],
    }
    useGameDataStore
      .getState()
      .setGameData(makeGameDataFixture({ races: [owner], spells: nativeChoiceSpells }))
    const saved = useCharacterStore.getState().saveActiveCharacter()
    useGameDataStore.setState({ gameData: null })
    await saved
    useCharacterStore.getState().setActiveCharacter(null)
    await useCharacterStore.persist.rehydrate()
    useCharacterStore.getState().setActiveCharacter(original.id)
    const reopened = useCharacterStore.getState().activeCharacter!
    const profile = reopened.spells.spellProfiles.find((p) => p.type === 'racial')!
    expect(profile.cantrips).toEqual(['Light|PHB'])
    expect(profile.castingAbility).toBe('wis')
    expect(profile.choices![0].count).toBe(1)
    expect(reopened.provenance.spells.light).toHaveLength(2)
    expect(reopened.provenance.spells['mage hand']).toBeUndefined()
    expect(reopened.spells.spellSlots[1]?.used).toBe(2)
    expect(reopened.spells.pactSpellSlots?.[2]?.used).toBe(1)
    expect(useCharacterStore.getState().characters.find((c) => c.id === neighbor.id)).toEqual(
      neighbor,
    )
    expect(await readCharacters()).toEqual(useCharacterStore.getState().characters)
    useGameDataStore
      .getState()
      .setGameData(makeGameDataFixture({ races: [racialRefreshRace], spells: nativeChoiceSpells }))
    await useCharacterStore.getState().saveActiveCharacter()
    expect(
      useCharacterStore
        .getState()
        .activeCharacter!.spells.spellProfiles.find((p) => p.type === 'racial')!.cantrips,
    ).toEqual(['Light|PHB'])
    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
    useGameDataStore.setState({ gameData: null })
  })
  test.each(
    [0, 1].flatMap((level) => [false, true].map((indexed) => ({ level, indexed }))),
  )('passive special spell refresh $level, indexed=$indexed survives absence and strict durable reopen', async ({
    level,
    indexed,
  }) => {
    useGameDataStore.setState({ gameData: null })
    const original = makeNonracialSourceCharacter()
    const feat = {
      name: 'Magic Initiate',
      source: 'XPHB',
      fixedGrant: true,
      grantVariant: 'cleric',
    }
    const reference = 'Toll the Dead|XPHB'
    const old = makeSpellFixture({
      name: 'Toll the Dead',
      source: 'XPHB',
      level: level === 0 ? 1 : 0,
    })
    const configured = commitFeatOptionsCommand(
      original,
      original.provenance,
      feat,
      { spells: [reference] },
      [old],
    )
    const [imported] = await useCharacterStore
      .getState()
      .importCharacters([
        { ...original, ...configured.characterPatch, provenance: configured.provenanceUpdate },
      ])
    const neighbor = await useCharacterStore
      .getState()
      .createNewCharacter({ name: 'Unrelated library entry' })
    useCharacterStore.getState().setActiveCharacter(imported.id)
    const data = makeGameDataFixture({ spells: [{ ...old, level }] })
    if (indexed) data.lookups = buildGameDataLookups(data)
    useGameDataStore.getState().setGameData(data)
    expect(useGameDataStore.getState().gameData === data).toBe(indexed)
    if (!indexed) expect(data.lookups).toBeUndefined()
    const saved = useCharacterStore.getState().saveActiveCharacter()
    useGameDataStore.setState({ gameData: null })
    await saved
    useCharacterStore.getState().setActiveCharacter(null)
    await useCharacterStore.persist.rehydrate()
    useCharacterStore.getState().setActiveCharacter(imported.id)
    const reopened = useCharacterStore.getState().activeCharacter!
    const profile = reopened.spells.spellProfiles.find((profile) => profile.type === 'special')!
    expect(profile.cantrips).toEqual(level === 0 ? [reference] : [])
    expect(profile.spellsKnown).toEqual(level === 1 ? [reference] : [])
    expect(profile.fixedSpells).toEqual([reference])
    expect(reopened.provenance.spells).toEqual(imported.provenance.spells)
    expect(
      reopened.spells.spellProfiles.find((profile) => profile.type === 'class')?.cantrips,
    ).toEqual(['Toll the Dead|XGE'])
    expect(
      useCharacterStore.getState().characters.find((character) => character.id === neighbor.id),
    ).toEqual(neighbor)
    expect(await readCharacters()).toEqual(useCharacterStore.getState().characters)
    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
    expect(useCharacterStore.getState().unsupportedCharacters).toEqual([])
  })
  test('passive exact ability refresh is durable before metadata disappears and reopens without a page', async () => {
    const old = {
      name: 'Durable refresh',
      source: 'PHB',
      ability: [{ choose: { from: ['str', 'dex'], amount: 2 } }],
    } as Race5e
    const install = (races: Race5e[]) => {
      const gameData = makeGameDataFixture({ races })
      gameData.lookups = buildGameDataLookups(gameData)
      useGameDataStore.setState({ gameData })
    }
    install([old])
    const [imported] = await useCharacterStore
      .getState()
      .importCharacters([selectRace(old, 0, [['strength']])])
    useCharacterStore.getState().setActiveCharacter(imported.id)
    install([{ ...old, ability: [{ choose: { from: ['str', 'wis'], amount: 1, count: 2 } }] }])
    const saved = useCharacterStore.getState().saveActiveCharacter()
    install([])
    await saved
    useCharacterStore.getState().setActiveCharacter(null)
    await useCharacterStore.persist.rehydrate()
    useCharacterStore.getState().setActiveCharacter(imported.id)
    const reopened = useCharacterStore.getState().activeCharacter!
    expect(createCharacterCalculationContext(reopened, {}).abilityScores.racialBonuses).toEqual({
      strength: 1,
    })
    expect(reopened.provenance.choices).toMatchObject([
      { amount: 1, chooseCount: 2, selected: ['strength'], optionPool: ['strength', 'wisdom'] },
    ])
    expect(await readCharacters()).toEqual(useCharacterStore.getState().characters)
    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
    expect(useCharacterStore.getState().unsupportedCharacters).toEqual([])
  })
  beforeEach(async () => {
    await vi.waitFor(() => expect(useCharacterStore.persist.hasHydrated()).toBe(true))
    await useCharacterStore.persist.clearStorage()
    await useCharacterStore.setState({
      characters: [],
      activeCharacterId: null,
      activeCharacter: null,
      isActiveCharacterDirty: false,
      unsupportedCharacters: [],
    })
  })

  test('a new character is available to a fresh storage read when creation completes', async () => {
    const created = await useCharacterStore.getState().createNewCharacter({ name: 'Durable Hero' })
    expect(await readCharacters()).toEqual([created])
  })

  test('rejects a portable class progression event with a blank class printing', () => {
    const character = makeCharacterFixture({
      history: {
        version: 1,
        entries: [
          {
            id: crypto.randomUUID(),
            operationId: crypto.randomUUID(),
            at: new Date().toISOString(),
            order: 1,
            actor: 'player',
            kind: 'class-progression',
            ownerLabel: 'Fighter',
            before: null,
            after: { name: 'Fighter', source: ' ', levels: 1 },
          },
        ],
      },
    })
    const { text, filename } = prepareCharacterDownload(character)
    const prepared = prepareCharacterImport(text, filename, validateCharacterData)
    expect(prepared.characters).toEqual([])
    expect(prepared.failures[0]).toMatchObject({
      kind: 'validation',
      reason: expect.stringContaining('History identity text cannot be blank'),
    })
  })

  test('acknowledges exact catalog withdrawal and restoration with the character library', async () => {
    const fixture = makeManagedClassSpellFixtures()
    const wizard = { name: 'Wizard', source: 'PHB', levels: 1 }
    const selected = { name: 'Mind Sliver', source: 'TCE' }
    const fireBolt = { name: 'Fire Bolt', source: 'PHB' }
    const saved = authorManagedClassSpellFixture(
      makeCharacterFixture({ classProgression: [wizard], allowedSources: ['PHB', 'TCE', 'XGE'] }),
      fixture,
      [
        {
          owner: wizard,
          domain: 'class-cantrip',
          gain: 1,
          policy: 'ignore-class-list',
          targets: [selected],
        },
      ],
    )
    const acolyte: Background5e = {
      name: 'Acolyte',
      source: 'XPHB',
      edition: 'one',
      ability: [{ choose: { weighted: { from: ['wis', 'int', 'cha'], weights: [2, 1] } } }],
    }
    const spellFree = makeCharacterFixture({
      id: 'inactive-catalog-benefit',
      name: 'Inactive Acolyte',
      originSystem: '2024',
      background: 'Acolyte',
      backgroundSource: 'XPHB',
      allowedSources: ['PHB', 'XPHB'],
      backgroundAsiChoices: ['wisdom', 'charisma'],
      abilityScores: {
        strength: 10,
        dexterity: 14,
        constitution: 12,
        intelligence: 10,
        wisdom: 15,
        charisma: 8,
      },
    })
    const library = useCharacterStore.getState()
    const [created, inactive] = await library.importCharacters([saved, spellFree])
    library.setActiveCharacter(created.id)
    const config: DataSourceConfig = {
      type: 'remote',
      path: 'https://catalog.example/',
      isValid: true,
    }
    const alternate = makeSpellFixture({ name: selected.name, source: 'XGE', level: 0 })
    const classicAcolyte = { name: 'Acolyte', source: 'PHB' }
    const relevantSpells = fixture.spells.filter(({ name, source }) =>
      [selected, fireBolt].some(
        (reference) => name === reference.name && source === reference.source,
      ),
    )
    const data = {
      ...fixture.data,
      backgrounds: [acolyte, classicAcolyte],
      spells: [...relevantSpells, alternate],
      lookups: undefined,
    }
    const withdrawn = {
      ...data,
      backgrounds: [classicAcolyte],
      spells: data.spells.filter(
        ({ name, source }) => name !== selected.name || source !== selected.source,
      ),
    }
    expect(
      filterCharacterGameData(withdrawn, created).spells.some(
        ({ name, source }) => name === selected.name && source === 'XGE',
      ),
    ).toBe(true)
    await clearGameDataCache(true)
    const start = await writeGameDataCache(data, config, {
      config,
      contentFingerprint: 'z'.repeat(64),
    })
    const publish = vi.fn()
    function activate(
      previous: typeof start,
      next: typeof data,
      beforeCommit?: () => Promise<void>,
    ) {
      const expected = cacheMetadata(previous)
      return activateWithCharacterHistory({
        signal: new AbortController().signal,
        readPrior: () => readCatalogActivationBasis(expected),
        next: { data: next, contentFingerprint: computeGameDataFingerprint(next) },
        commit: async (characterLibrary) => {
          await beforeCommit?.()
          return writeGameDataCache(next, config, {
            config,
            expectedCache: expected,
            characterLibrary,
          })
        },
        publish,
      })
    }
    try {
      const put = vi.spyOn(IDBObjectStore.prototype, 'put')
      const originalPut = put.getMockImplementation()!
      put.mockImplementation(function (this: IDBObjectStore, value, key) {
        if (key === 'character-storage') this.transaction.abort()
        return originalPut.apply(this, [value, key])
      })
      try {
        await expect(activate(start, withdrawn)).rejects.toThrow()
        expect((await readGameDataCachePair()).cache?.generation).toBe(start.generation)
        expect(await readCharacters()).toEqual([created, inactive])
        expect(useCharacterStore.getState().characters).toEqual([created, inactive])
        expect(publish).not.toHaveBeenCalled()
      } finally {
        put.mockRestore()
      }

      let markCommitStarted!: () => void
      const atCommit = new Promise<void>((resolve) => {
        markCommitStarted = resolve
      })
      let releaseCommit!: () => void
      const paused = new Promise<void>((resolve) => {
        releaseCommit = resolve
      })
      const pendingRemoval = activate(start, withdrawn, async () => {
        markCommitStarted()
        await paused
      })
      await atCommit
      const exact = useCharacterStore.getState().activeCharacter!
      const newSlot = structuredClone(exact.managedClassSpellChoices![0].slot)
      newSlot[4] = 1
      const result = setManagedClassSpellChoiceCommand(
        exact,
        exact.provenance,
        {
          slot: newSlot,
          target: fireBolt,
          expected: null,
          policy: 'default',
          expectedEmptyRevision: exact.managedClassSpellRevision,
        },
        fixture.context,
      )
      const patch = { ...result.characterPatch, provenance: result.provenanceUpdate }
      library.updateCharacter(
        exact.id,
        patch,
        captureSpellHistory(exact, { ...exact, ...patch }, [newSlot]),
      )
      const trailingSave = library.saveActiveCharacter()
      releaseCommit()
      const removal = await pendingRemoval
      await trailingSave
      expect(library.hasUnsavedChanges()).toBe(false)
      expect((await readGameDataCachePair()).cache?.generation).toBe(removal.generation)
      expect(publish).toHaveBeenCalledExactlyOnceWith(removal)
      const [dormant, inactiveWithdrawal] = (await readCharacters())!
      expect(dormant.managedClassSpellChoices?.map(({ target }) => target)).toEqual([
        selected,
        fireBolt,
      ])
      expect(dormant.history?.entries).toEqual([
        expect.objectContaining({
          actor: 'catalog',
          order: 1,
          catalogBefore: computeGameDataFingerprint(data),
          catalogAfter: removal.contentFingerprint,
          before: expect.objectContaining({ ...selected, available: true }),
          after: expect.objectContaining({ ...selected, available: false }),
        }),
        expect.objectContaining({
          actor: 'player',
          order: 2,
          after: expect.objectContaining(fireBolt),
        }),
      ])
      const transition = dormant.history?.entries[0].operationId
      const { history: inactiveHistory, ...inactiveIntent } = inactiveWithdrawal
      expect(inactiveIntent).toEqual(inactive)
      expect(inactiveHistory?.entries).toMatchObject([
        {
          kind: 'catalog-reference-status',
          operationId: transition,
          reference: { kind: 'background', name: 'Acolyte', source: 'XPHB' },
          before: true,
          after: false,
        },
        {
          kind: 'catalog-ability',
          ability: 'wisdom',
          before: 17,
          after: 15,
          operationId: transition,
        },
        {
          kind: 'catalog-ability',
          ability: 'charisma',
          before: 9,
          after: 8,
          operationId: transition,
        },
      ])
      expect(useCharacterStore.getState().activeCharacter?.id).toBe(created.id)
      await expect(activate(start, data)).rejects.toThrow('saved game data changed')
      expect(await readCharacters()).toEqual([dormant, inactiveWithdrawal])
      const unchanged = await activate(removal, withdrawn)
      expect(await readCharacters()).toEqual([dormant, inactiveWithdrawal])
      const unrelated = await activate(unchanged, {
        ...withdrawn,
        languages: [...withdrawn.languages, { name: 'Unrelated', source: 'PHB' }],
      })
      expect(await readCharacters()).toEqual([dormant, inactiveWithdrawal])

      library.updateCharacter(dormant.id, { name: 'Edited before restoration' })
      const leadingSave = library.saveActiveCharacter()
      await activate(unrelated, data)
      await leadingSave
      await useCharacterStore.persist.rehydrate()
      const [reopened, inactiveRestored] = useCharacterStore.getState().characters
      expect(reopened.name).toBe('Edited before restoration')
      expect(reopened.managedClassSpellChoices).toEqual(dormant.managedClassSpellChoices)
      expect(reopened.history?.entries).toEqual([
        ...dormant.history!.entries,
        expect.objectContaining({
          actor: 'catalog',
          order: 3,
          before: expect.objectContaining({ ...selected, available: false }),
          after: expect.objectContaining({ ...selected, available: true }),
        }),
      ])
      expect(inactiveRestored.history?.entries.slice(0, 3)).toEqual(inactiveHistory?.entries)
      expect(inactiveRestored.history?.entries.slice(3)).toMatchObject([
        {
          kind: 'catalog-reference-status',
          reference: { kind: 'background', name: 'Acolyte', source: 'XPHB' },
          before: false,
          after: true,
        },
        { kind: 'catalog-ability', ability: 'wisdom', before: 15, after: 17 },
        { kind: 'catalog-ability', ability: 'charisma', before: 8, after: 9 },
      ])
      for (const file of [
        prepareCharacterDownload(inactiveRestored),
        prepareLibraryDownload([inactiveRestored]),
      ]) {
        const restored = prepareCharacterImport(file.text, file.filename, validateCharacterData)
        expect(restored.failures).toEqual([])
        expect(restored.characters[0].character).toEqual(inactiveRestored)
      }
    } finally {
      await clearGameDataCache(true)
    }
  })

  test('catalog history recognizes a revised Sorcerer spell prepared at level-up', async () => {
    const fixture = makeManagedClassSpellFixtures()
    const sorcerer = { name: 'Sorcerer', source: 'XPHB', levels: 1 }
    const target = { name: 'Shield', source: 'XPHB' }
    const character = authorManagedClassSpellFixture(
      makeCharacterFixture({
        originSystem: '2024',
        classProgression: [sorcerer],
        allowedSources: ['XPHB'],
      }),
      fixture,
      [{ owner: sorcerer, domain: 'class-known', gain: 1, targets: [target] }],
    )
    const data = {
      ...fixture.data,
      spells: fixture.spells.filter(({ name }) => name === target.name),
      lookups: undefined,
    }
    const without = {
      ...data,
      spells: data.spells.filter(
        ({ name, source }) => name !== target.name || source !== target.source,
      ),
    }
    const prior = { data, contentFingerprint: computeGameDataFingerprint(data) }
    const next = { data: without, contentFingerprint: computeGameDataFingerprint(without) }
    const affected = await captureCatalogCharacterHistory(
      prior,
      next,
      [character],
      catalogWorkCheckpoint(new AbortController().signal),
    )
    expect(affected.get(character)).toEqual([
      expect.objectContaining({
        before: { ...target, policy: 'default', available: true, prepared: true },
        after: { ...target, policy: 'default', available: false, prepared: false },
      }),
    ])
  })

  test('catalog history suspends and restores an exact daily preparation and fixed feat despite same-name printings', async () => {
    const fixture = makeManagedClassSpellFixtures()
    const owner = { name: 'Druid', source: 'PHB', levels: 1 }
    const original = makeCharacterFixture({
      classProgression: [owner],
      allowedSources: ['PHB', 'XGE'],
    })
    const spell = { name: 'Entangle', source: 'PHB' }
    const feat = { name: 'Magic Initiate', source: 'PHB' }
    const spellAlternative = makeSpellFixture({ ...spell, source: 'XGE', level: 1 })
    const prepared = setDailyClassSpellPreparedCommand(
      original,
      original.provenance,
      'class:Druid|PHB',
      'Entangle|PHB',
      true,
      { ...fixture.context, abilityScores: original.abilityScores },
    )
    const character = characterPersistenceSchema.parse({
      ...original,
      ...prepared.characterPatch,
      provenance: applyFeatGrantBlocks(
        prepared.provenanceUpdate,
        [{ 'Magic Initiate|PHB': true }],
        'background',
        'Soldier',
        'PHB',
      ),
    })
    const originalFeat = { ...feat, entries: [], resist: ['fire'] }
    const otherFeat = { ...originalFeat, source: 'XGE' }
    const current = {
      ...fixture.data,
      feats: [originalFeat, otherFeat],
      spells: [
        ...fixture.spells.filter(
          ({ name, source }) => name === spell.name && source === spell.source,
        ),
        spellAlternative,
      ],
      lookups: undefined,
    }
    const withdrawn = {
      ...current,
      feats: [otherFeat],
      spells: current.spells.filter(
        ({ name, source }) => name !== spell.name || source !== spell.source,
      ),
    }
    const compare = (old: typeof fixture.data, next: typeof fixture.data) =>
      captureCatalogCharacterHistory(
        { data: old, contentFingerprint: computeGameDataFingerprint(old) },
        { data: next, contentFingerprint: computeGameDataFingerprint(next) },
        [character],
        catalogWorkCheckpoint(new AbortController().signal),
      )
    const before = structuredClone(character)
    const removed = (await compare(current, withdrawn)).get(character)
    const restored = (await compare(withdrawn, current)).get(character)
    const daily = {
      actor: 'catalog',
      kind: 'catalog-daily-preparation-status',
      owner: { name: 'Druid', source: 'PHB' },
      declaration: 'class-feature|spellcasting|druid|phb|1|phb',
      spell,
    }
    const featStatus = {
      actor: 'catalog',
      kind: 'catalog-reference-status',
      reference: { ...feat, kind: 'feat' },
    }
    expect(removed).toMatchObject([
      { ...daily, before: true, after: false },
      { ...featStatus, before: true, after: false },
    ])
    expect(restored).toMatchObject([
      { ...daily, before: false, after: true },
      { ...featStatus, before: false, after: true },
    ])
    expect(removed?.[0].operationId).toBe(removed?.[1].operationId)
    expect((await compare(withdrawn, withdrawn)).size).toBe(0)

    const ambiguousLayer = {
      ...current,
      feats: [...current.feats, { ...originalFeat, entries: ['Conflicting entry'] }],
    }
    const composed = composeGameDataLayers([current])
    const ambiguous = composeGameDataLayers([ambiguousLayer])
    const overlaid = composeGameDataLayers([
      ambiguousLayer,
      makeGameDataFixture({ feats: [originalFeat] }),
    ])
    const malformedFeat = { ...otherFeat, name: 42 } as unknown as Feat5e
    const malformed = composeGameDataLayers([
      { ...current, feats: [...current.feats, malformedFeat] },
    ])
    expect((await compare(composed, malformed)).size).toBe(0)
    const parsed = { ...ambiguousLayer, feats: parseFeats({ feat: ambiguousLayer.feats }) }
    expect(parsed.feats.filter((row) => row.sourceIdentityConflict === true)).toHaveLength(2)
    const selected: Character = {
      ...character,
      feats: [{ ...feat, id: 'selected-feat', description: '' }],
    }
    const resistanceFromExactRawFeat = (data: typeof fixture.data) => {
      const active = filterGameData(data, {})
      const primary = buildGameDataLookups(active)
      const raw = buildGameDataLookups(data)
      return createCharacterCalculationContext(selected, primary, raw).effects.sourceDeclarations
    }
    expect(resistanceFromExactRawFeat(composed)).toContainEqual(
      expect.objectContaining({ target: { kind: 'damage-resistance', damageType: 'fire' } }),
    )
    expect(resistanceFromExactRawFeat(ambiguous)).toEqual([])
    expect(resistanceFromExactRawFeat(parsed)).toEqual([])
    expect((await compare(composed, ambiguous)).get(character)).toMatchObject([
      { ...featStatus, before: true, after: false },
    ])
    expect((await compare(ambiguous, overlaid)).get(character)).toMatchObject([
      { ...featStatus, before: false, after: true },
    ])
    expect(character).toEqual(before)
    const saved = characterPersistenceSchema.parse({
      ...character,
      history: appendCharacterHistory(undefined, [...(removed ?? []), ...(restored ?? [])]),
    })
    const file = prepareLibraryDownload([saved])
    const imported = prepareCharacterImport(file.text, file.filename, validateCharacterData)
    expect(imported.failures).toEqual([])
    expect(imported.characters[0].character.history).toEqual(saved.history)
  })

  test('a revised subclass can filter a saved printing without withdrawing it from the catalog', async () => {
    const classic = {
      name: 'Knowledge Domain',
      shortName: 'Knowledge',
      source: 'PHB',
      className: 'Cleric',
      classSource: 'PHB',
      reprintedAs: ['Knowledge|Cleric|XPHB|FRHoF'],
    }
    const revised = {
      name: 'Revised Knowledge Domain',
      shortName: 'Knowledge',
      source: 'FRHoF',
      className: 'Cleric',
      classSource: 'XPHB',
    }
    const original = { name: 'Cleric', source: 'PHB', subclasses: [classic] }
    const alternate = { name: 'Cleric', source: 'XPHB', subclasses: [revised] }
    const character = makeCharacterFixture({
      classProgression: [
        {
          name: 'Cleric',
          source: 'PHB',
          levels: 1,
          subclass: classic.name,
          subclassSource: classic.source,
        },
      ],
      allowedSources: ['PHB', 'XPHB', 'FRHoF'],
      variantRules: { preferNewerPrintings: true },
    })
    const prior = makeGameDataFixture({ classes: [original, { ...alternate, subclasses: [] }] })
    const next = makeGameDataFixture({ classes: [original, alternate] })
    const filtered = filterCharacterGameData(next, {
      allowedSources: character.allowedSources,
      originSystem: character.originSystem,
      preferNewerPrintings: true,
    })
    expect(filtered.classes.find(({ source }) => source === 'PHB')?.subclasses).toEqual([])
    const affected = await captureCatalogCharacterHistory(
      { data: prior, contentFingerprint: computeGameDataFingerprint(prior) },
      { data: next, contentFingerprint: computeGameDataFingerprint(next) },
      [character],
      catalogWorkCheckpoint(new AbortController().signal),
    )
    expect(affected.has(character)).toBe(false)
  })

  test('an unrelated same-name race cannot replace a withdrawn child under its selected parent', async () => {
    const [parent] = parseRaces({
      race: [{ name: 'Siltfolk', source: 'PHB' }],
      subrace: [
        {
          name: 'Coastal',
          source: 'PHB',
          raceName: 'Siltfolk',
          raceSource: 'PHB',
        },
      ],
    }) as Race5e[]
    const child = parent.subraces?.[0]
    if (!child) throw new Error('Missing the parsed child race')
    const sameNamed = { name: child.name, source: child.source }
    const actor = makeCharacterFixture({
      race: parent.name,
      raceSource: parent.source,
      subrace: child.name,
      subraceSource: child.source,
      allowedSources: ['PHB'],
    })
    const prior = makeGameDataFixture({ races: [parent, sameNamed] })
    const next = makeGameDataFixture({ races: [{ ...parent, subraces: [] }, sameNamed] })
    const affected = await captureCatalogCharacterHistory(
      { data: prior, contentFingerprint: computeGameDataFingerprint(prior) },
      { data: next, contentFingerprint: computeGameDataFingerprint(next) },
      [actor],
      catalogWorkCheckpoint(new AbortController().signal),
    )
    expect(affected.get(actor)).toMatchObject([
      {
        kind: 'catalog-reference-status',
        reference: {
          kind: 'subrace',
          ...sameNamed,
          parent: { name: parent.name, source: parent.source },
        },
        before: true,
        after: false,
      },
    ])
  })

  test('transfers history at the exact character limit and rejects oversized collision renames', async () => {
    const uuid = (value: number) =>
      `00000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
    const choices = ['Fire Bolt', 'Ray of Frost'].map((name) => ({
      name,
      source: 'PHB',
      policy: 'default' as const,
      prepared: false,
    }))
    const entryCount = 256
    const entries = Array.from(
      { length: entryCount },
      (_, index): CharacterHistory['entries'][number] => ({
        id: uuid(index + 1),
        operationId: uuid(index + entryCount + 1),
        at: '2026-12-03T00:00:00.000Z',
        actor: 'player',
        kind: 'managed-spell',
        slot: [
          ['class', 'wizard', 'phb'],
          'class-cantrip',
          'class-feature|spellcasting|wizard|phb|1|phb',
          1,
          0,
        ],
        ownerLabel: 'Wizard',
        before: choices[index % 2],
        after: choices[(index + 1) % 2],
        order: index + 1,
      }),
    )
    const character = characterPersistenceSchema.parse(
      makeCharacterFixture({
        name: 'Long-running Wizard',
        details: { backstory: '' },
        history: { version: 1, entries },
      }),
    )
    const paddingSize = MAX_CHARACTER_SIZE - new Blob([JSON.stringify(character)]).size
    character.details = { ...character.details, backstory: 'A'.repeat(paddingSize) }
    const withoutHistory = { ...character, history: undefined }
    expect(new Blob([JSON.stringify(withoutHistory, null, 2)]).size).toBeLessThan(
      MAX_CHARACTER_SIZE,
    )
    expect(new Blob([JSON.stringify(character, null, 2)]).size).toBeGreaterThan(MAX_CHARACTER_SIZE)
    const { text, filename } = prepareCharacterDownload(character)
    expect(new Blob([text]).size).toBe(MAX_CHARACTER_SIZE)
    const prepared = prepareCharacterImport(text, filename, validateCharacterData)
    expect(prepared.failures).toEqual([])
    const [candidate] = prepared.characters.map(({ character }) => character)
    const library = useCharacterStore.getState()
    const [neighbor] = await library.importCharacters([
      makeCharacterFixture({ id: character.id, name: character.name }),
    ])
    await expect(library.importCharacters([candidate])).rejects.toThrow('exceeds maximum allowed')
    expect(await readCharacters()).toEqual([neighbor])
    const onRejected = vi.fn()
    const [other] = await library.importCharacters(
      [candidate, makeCharacterFixture({ id: 'other-import', name: 'Other import' })],
      onRejected,
    )
    expect(onRejected).toHaveBeenCalledExactlyOnceWith(
      0,
      expect.stringContaining('exceeds maximum allowed'),
    )
    expect(other.name).toBe('Other import')
    expect(await readCharacters()).toEqual([neighbor, other])

    await library.setCharacters([])
    await library.importCharacters([candidate])
    await useCharacterStore.persist.rehydrate()
    const reopenedEntries = useCharacterStore.getState().characters[0].history?.entries
    expect(reopenedEntries).toHaveLength(entries.length)
    expect(reopenedEntries?.[entries.length - 1]).toEqual(entries[entries.length - 1])
  })

  test('opens and imports a v1.0 companion choice save at the character size limit', async () => {
    const saved = readSavedCharacter(
      JSON.parse(readFileSync('tests/fixtures/companion-choice-character-2024.tbc', 'utf8')),
    )
    if (!saved.success) throw saved.error
    const fixture = saved.data
    // The released fixture differs from this copy only in its schema version.
    const character = characterPersistenceSchema.parse({
      ...fixture,
      details: { ...fixture.details, backstory: '' },
    })
    const original = { ...character, schemaVersion: V1_0_CHARACTER_SCHEMA_VERSION }
    const paddingSize = MAX_CHARACTER_SIZE - new Blob([JSON.stringify(original)]).size
    original.details = { ...original.details, backstory: 'A'.repeat(paddingSize) }
    const { filename, text } = prepareCharacterDownload(original)
    expect(new Blob([text]).size).toBe(MAX_CHARACTER_SIZE)

    await reader.setItem('character-storage', {
      state: { characters: [original], unsupportedCharacters: [] },
    })
    await useCharacterStore.persist.rehydrate()
    const { characters, unsupportedCharacters, setCharacters, importCharacters } =
      useCharacterStore.getState()
    expect(unsupportedCharacters).toHaveLength(0)
    expect(characters.map(({ schemaVersion }) => schemaVersion)).toEqual([
      CURRENT_CHARACTER_SCHEMA_VERSION,
    ])
    expect((await readCharacters())?.[0].schemaVersion).toBe(V1_0_CHARACTER_SCHEMA_VERSION)

    await setCharacters([])
    const prepared = prepareCharacterImport(text, filename, validateCharacterData)
    expect(prepared.failures).toEqual([])
    await importCharacters(prepared.characters.map(({ character }) => character))
    await useCharacterStore.persist.rehydrate()
    const [reopened] = useCharacterStore.getState().characters
    expect(reopened).toMatchObject({
      schemaVersion: CURRENT_CHARACTER_SCHEMA_VERSION,
      classChoiceSelections: original.classChoiceSelections,
    })
    expect(reopened.details.backstory === original.details.backstory).toBe(true)
    expect((await readCharacters())?.[0].schemaVersion).toBe(CURRENT_CHARACTER_SCHEMA_VERSION)
    await expect(
      importCharacters([
        {
          ...original,
          details: { ...original.details, backstory: `${original.details.backstory}A` },
        },
      ]),
    ).rejects.toThrow('exceeds maximum allowed')
  })

  test('acknowledges overlapping managed spell history and preserves it on reopen and both transfer formats', async () => {
    const fixture = makeManagedClassSpellFixtures()
    const wizard = { name: 'Wizard', source: 'PHB', levels: 1 }
    const sorcerer = { name: 'Sorcerer', source: 'PHB', levels: 1 }
    const original = makeCharacterFixture({
      id: 'spell-history-pilot',
      originSystem: '2014',
      allowedSources: ['PHB'],
      classProgression: [wizard, sorcerer],
    })
    const wizardSlot = ['class', 'wizard', 'phb']
    const sorcererSlot = ['class', 'sorcerer', 'phb']
    const fireBolt = { name: 'Fire Bolt', source: 'PHB' }
    const ray = { name: 'Ray of Frost', source: 'PHB' }
    const shield = { name: 'Shield', source: 'PHB' }
    const creation = createCharacterEditingDraft(original)
    const selected = authorManagedClassSpellFixture(original, fixture, [
      { owner: wizard, domain: 'class-cantrip', gain: 1, targets: [fireBolt] },
      { owner: sorcerer, domain: 'class-cantrip', gain: 1, targets: [fireBolt] },
      { owner: wizard, domain: 'class-spellbook', gain: 1, targets: [shield] },
    ])
    creation.getState().updateCharacter(
      original.id,
      selected,
      captureSpellHistory(
        original,
        selected,
        selected.managedClassSpellChoices!.map(({ slot }) => slot),
      ),
    )
    const creatorState = creation.getState()
    const created = await useCharacterStore
      .getState()
      .addCharacter(creatorState.activeCharacter!, creatorState.pendingHistory)
    expect(created.history?.entries[0].operationId).toBe(created.history?.entries[1].operationId)
    useCharacterStore.getState().setActiveCharacter(created.id)
    function editWizardSpell(
      domain: 'class-cantrip' | 'class-spellbook',
      target: typeof fireBolt,
      prepare?: boolean,
    ) {
      const state = useCharacterStore.getState()
      const active = state.activeCharacter!
      const expected = active.managedClassSpellChoices!.find(
        ({ slot }) => slot[0][1] === 'wizard' && slot[1] === domain,
      )!
      const result = setManagedClassSpellChoiceCommand(
        active,
        active.provenance,
        { slot: expected.slot, expected, target, policy: 'default', prepare },
        { ...fixture.context, abilityScores: active.abilityScores },
      )
      const patch = {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      }
      state.updateCharacter(
        active.id,
        patch,
        captureSpellHistory(active, { ...active, ...patch }, [expected.slot]),
      )
    }
    editWizardSpell('class-cantrip', ray)
    useCharacterStore.getState().setActiveCharacter(created.id)
    expect((await readCharacters())?.[0].history).toEqual(created.history)
    editWizardSpell('class-cantrip', ray)
    editWizardSpell('class-cantrip', fireBolt)
    editWizardSpell('class-spellbook', shield, true)
    editWizardSpell('class-spellbook', shield, false)
    await useCharacterStore.getState().saveActiveCharacter()
    await useCharacterStore.persist.rehydrate()
    useCharacterStore.getState().setActiveCharacter(created.id)
    const reopened = useCharacterStore.getState().activeCharacter!
    const spellEvents = (reopened.history?.entries ?? []).filter(
      (entry): entry is PendingSpellHistoryEntry & { order: number } =>
        entry.kind === 'managed-spell',
    )
    expect(
      spellEvents.map(({ order, slot, before, after }) => [
        order,
        slot[0],
        before && { name: before.name, source: before.source },
        after && { name: after.name, source: after.source },
      ]),
    ).toEqual([
      [1, wizardSlot, null, fireBolt],
      [2, sorcererSlot, null, fireBolt],
      [3, wizardSlot, null, shield],
      [4, wizardSlot, fireBolt, ray],
      [5, wizardSlot, ray, fireBolt],
      [6, wizardSlot, shield, shield],
      [7, wizardSlot, shield, shield],
    ])
    expect(
      spellEvents.slice(-2).map(({ before, after }) => [before?.prepared, after?.prepared]),
    ).toEqual([
      [false, true],
      [true, false],
    ])
    expect(
      reopened.managedClassSpellChoices?.filter(({ target }) => target.name === 'Fire Bolt'),
    ).toHaveLength(2)
    for (const file of [prepareCharacterDownload(reopened), prepareLibraryDownload([reopened])]) {
      const parsed = prepareCharacterImport(file.text, file.filename, validateCharacterData)
      expect(parsed.failures).toEqual([])
      const [copy] = await useCharacterStore
        .getState()
        .importCharacters(parsed.characters.map(({ character }) => character))
      expect(copy.id).not.toBe(reopened.id)
      expect(copy.history).toEqual(reopened.history)
    }
    const malformed = structuredClone(reopened)
    malformed.history!.entries[1].id = malformed.history!.entries[0].id
    const rejected = prepareCharacterImport(
      JSON.stringify(malformed),
      'malformed-history.tbc',
      validateCharacterData,
    )
    expect(rejected.characters).toEqual([])
    expect(rejected.failures[0]?.reason).toContain('unique event IDs')
    const impossible = structuredClone(reopened)
    const [cantrip, secondCantrip] = impossible.history!.entries
    if (cantrip.kind !== 'managed-spell' || secondCantrip.kind !== 'managed-spell')
      throw new Error('Expected the exact spell events under test')
    cantrip.after!.prepared = true
    secondCantrip.slot[2] = 'unknown-grant'
    const reason = validateCharacterData(impossible)
    expect(reason).toContain('preparation and list policy must match the slot')
    expect(reason).toContain('requires a valid managed spell slot')
    const copy = await useCharacterStore.getState().duplicateCharacter(reopened.id)
    expect(copy.history).toBeUndefined()
    expect(copy.managedClassSpellChoices).toEqual(reopened.managedClassSpellChoices)
  })

  test.each([
    '2014',
    '2024',
  ] as const)('%s feat printing survives durable Save, offline Edit and Clear', async (origin) => {
    let original = makeNonracialSourceCharacter(origin)
    const feat =
      origin === '2024'
        ? { name: 'Magic Initiate', source: 'XPHB', fixedGrant: true, grantVariant: 'cleric' }
        : { name: 'Magic Initiate', source: 'PHB', selectionKind: 'bonus' as const }
    if (origin === '2014') {
      const selected = replaceBonusFeatSelectionsCommand(original, original.provenance, [feat])
      original = { ...original, ...selected.characterPatch, provenance: selected.provenanceUpdate }
    }
    const name = 'Toll the Dead'
    const source = 'XGE'
    const manual = 'Toll the Dead|XPHB'
    const options = { spells: [`${name}|${source}`] }
    await useCharacterStore.getState().importCharacters([original])
    useCharacterStore.getState().setActiveCharacter(original.id)
    const commit = async (result: ReturnType<typeof commitFeatOptionsCommand>) => {
      useCharacterStore.getState().updateCharacter(original.id, {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      })
      await useCharacterStore.getState().saveActiveCharacter()
      useCharacterStore.getState().setActiveCharacter(null)
      await useCharacterStore.persist.rehydrate()
      useCharacterStore.getState().setActiveCharacter(original.id)
      expect(await readCharacters()).toEqual(useCharacterStore.getState().characters)
      expect(useCharacterStore.getState().unsupportedCharacters).toEqual([])
      return useCharacterStore.getState().activeCharacter!
    }
    const configured = await commit(
      commitFeatOptionsCommand(original, original.provenance, feat, options, [
        { name, source, level: 0 },
      ] as Spell5e[]),
    )
    const unchanged = await commit(
      editFeatOptionsCommand(configured, configured.provenance, feat, options, options, []),
    )
    expect(
      unchanged.spells.spellProfiles.find((profile) => profile.type === 'special')?.cantrips,
    ).toEqual([manual, `${name}|${source}`])
    expect(unchanged.provenance.spells[name.toLowerCase()]).toContainEqual(
      expect.objectContaining({ sourceType: 'feat', sourceRef: feat.source, grantSource: source }),
    )
    const cleared = await commit(
      editFeatOptionsCommand(unchanged, unchanged.provenance, feat, options, {}, []),
    )
    const special = cleared.spells.spellProfiles.find((profile) => profile.type === 'special')!
    expect(special.cantrips).toEqual([manual])
    expect(special.fixedSpells).toEqual([])
    expect(
      cleared.spells.spellProfiles.find((profile) => profile.type === 'class')?.cantrips,
    ).toEqual([`${name}|${source}`])
  })

  test('racial source removal survives an acknowledged save and fresh library reopen', async () => {
    const original = makeRacialSourceCharacter()
    const neighbor = makeCharacterFixture({ id: 'neighbor', allowedSources: [] })
    await useCharacterStore.getState().importCharacters([original, neighbor])
    useCharacterStore.getState().setActiveCharacter(original.id)
    const prune = pruneSpellsForDisabledSources(original, ['XPHB'])!
    useCharacterStore.getState().updateCharacter(original.id, { ...prune, allowedSources: [] })
    expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(true)
    await useCharacterStore.getState().saveActiveCharacter()

    useCharacterStore.getState().setActiveCharacter(null)
    await useCharacterStore.persist.rehydrate()
    useCharacterStore.getState().setActiveCharacter(original.id)
    const reopened = useCharacterStore.getState().activeCharacter!
    expect(reopened.allowedSources).toEqual([])
    expect(
      reopened.spells.spellProfiles.find((profile) => profile.type === 'racial')?.choices?.[0]
        ?.selected,
    ).toEqual([])
    expect(
      reopened.spells.spellProfiles.find((profile) => profile.type === 'special')?.cantrips,
    ).toEqual(['Toll the Dead|XPHB'])
    expect(reopened.provenance.spells['toll the dead']).toEqual([
      expect.objectContaining({ sourceType: 'manual', grantSource: 'XPHB' }),
    ])
    expect(
      useCharacterStore.getState().characters.find((character) => character.id === neighbor.id),
    ).toEqual(neighbor)
    expect(useCharacterStore.getState().unsupportedCharacters).toEqual([])
    expect(await readCharacters()).toEqual(useCharacterStore.getState().characters)
  })

  test.each([
    '2014',
    '2024',
  ] as const)('%s class source removal survives Save, reopen and source re-enable', async (originSystem) => {
    const original = makeNonracialSourceCharacter(originSystem)
    const neighbor = makeCharacterFixture({ id: 'source-neighbor', allowedSources: [] })
    const fixture = makeManagedClassSpellFixtures()
    const allowedSources = originSystem === '2024' ? [] : ['XPHB']
    await useCharacterStore.getState().importCharacters([original, neighbor])
    useCharacterStore.getState().setActiveCharacter(original.id)
    const prune = pruneSpellsForDisabledSources(original, ['PHB', 'XPHB'])
    expect(prune).toBeNull()
    useCharacterStore.getState().updateCharacter(original.id, { allowedSources })
    await useCharacterStore.getState().saveActiveCharacter()
    useCharacterStore.getState().setActiveCharacter(null)
    await useCharacterStore.persist.rehydrate()
    useCharacterStore.getState().setActiveCharacter(original.id)
    const reopened = useCharacterStore.getState().activeCharacter!
    expect(reopened.allowedSources).toEqual(allowedSources)
    expect(reopened.spells).toEqual(original.spells)
    expect(reopened.managedClassSpellChoices).toEqual(original.managedClassSpellChoices)
    expect(reopened.provenance.spells['toll the dead']).toEqual([
      expect.objectContaining({ sourceType: 'class', grantSource: 'XGE' }),
      expect.objectContaining({ sourceType: 'manual', grantSource: 'XPHB' }),
    ])
    const primary = {
      ...fixture.lookups,
      spellsByKey: Object.fromEntries(
        Object.entries(fixture.lookups.spellsByKey).filter(([, row]) => row.source !== 'XGE'),
      ),
    }
    const suspended = createCharacterCalculationContext(reopened, primary, fixture.lookups)
    expect(suspended.managedClassSpellStatuses[0].active).toBe(false)
    expect(
      suspended.character.spells.spellProfiles.find((profile) => profile.type === 'class')!
        .cantrips,
    ).toEqual([])
    expect(
      suspended.character.spells.spellProfiles.find((profile) => profile.type === 'special')!
        .cantrips,
    ).toEqual(['Toll the Dead|XPHB'])
    useCharacterStore
      .getState()
      .updateCharacter(original.id, { allowedSources: original.allowedSources })
    await useCharacterStore.getState().saveActiveCharacter()
    await useCharacterStore.persist.rehydrate()
    const restored = useCharacterStore
      .getState()
      .characters.find((character) => character.id === original.id)!
    expect(
      createCharacterCalculationContext(restored, fixture.lookups).managedClassSpellStatuses[0]
        .active,
    ).toBe(true)
    expect(restored.spells).toEqual(reopened.spells)
    expect(restored.provenance).toEqual(reopened.provenance)
    expect(
      useCharacterStore.getState().characters.find((character) => character.id === neighbor.id),
    ).toEqual(neighbor)
    expect(useCharacterStore.getState().unsupportedCharacters).toEqual([])
    expect(await readCharacters()).toEqual(useCharacterStore.getState().characters)
  })

  test('quarantine acknowledgment is durable and retains the supported library', async () => {
    const saved = await useCharacterStore.getState().createNewCharacter({ name: 'Supported' })
    const unsupported = { ...makeCharacterFixture({ id: 'backup' }), schemaVersion: 0 }
    await useCharacterStore.setState({ unsupportedCharacters: [unsupported] })
    await useCharacterStore.getState().dismissUnsupportedCharacters()
    expect((await reader.getItem('character-storage'))?.state).toEqual({
      characters: [saved],
      unsupportedCharacters: [],
    })
  })

  test('unsupported variant settings remain unchanged and exportable through reload and later writes', async () => {
    const valid = makeCharacterFixture({
      id: 'canonical',
      name: 'Canonical settings',
      allowedSources: [],
    })
    const neighbor = makeCharacterFixture({
      id: 'neighbor',
      name: 'Valid neighbor',
      allowedSources: [],
    })
    const originals = [
      { bladesingerAnyRace: true },
      { bladesingerAnyRace: false },
      { battleragerAnyRace: true },
      { battleragerAnyRace: false },
      { anyRaceSubclasses: false, bladesingerAnyRace: true },
      { anyRaceSubclasses: true, unknownRule: false },
    ].map((variantRules, index) => ({
      ...makeCharacterFixture({
        id: `unsupported-settings-${index}`,
        name: `Unsupported ${index}`,
      }),
      variantRules,
    }))
    const before = structuredClone(originals)
    const rawStorage = createIdbStorage<{
      characters: unknown[]
      unsupportedCharacters: unknown[]
    }>()
    await rawStorage.setItem('character-storage', {
      state: { characters: [valid, ...originals, neighbor], unsupportedCharacters: [] },
      version: 0,
    })
    await useCharacterStore.persist.rehydrate()
    expect(useCharacterStore.getState().characters).toEqual([valid, neighbor])
    expect(useCharacterStore.getState().unsupportedCharacters).toEqual(before)

    const created = await useCharacterStore
      .getState()
      .createNewCharacter({ name: 'Later canonical write' })
    await useCharacterStore.persist.rehydrate()
    const persisted = (await reader.getItem('character-storage'))?.state
    expect(persisted).toEqual({
      characters: [valid, neighbor, created],
      unsupportedCharacters: before,
    })
    const backup = prepareUnsupportedCharacterDownload(
      useCharacterStore.getState().unsupportedCharacters,
    )
    if (!('blob' in backup)) throw new Error('Expected a recovery library backup.')
    expect(JSON.parse(await readBackupText(backup.blob)).characters).toEqual(before)
    await expect(
      useCharacterStore.getState().importCharacters([valid, originals[0] as unknown as Character]),
    ).rejects.toThrow()
    expect((await reader.getItem('character-storage'))?.state).toEqual(persisted)
    expect(originals).toEqual(before)
  })

  test('rejected old, newer and malformed current originals survive reload and later durable writes unchanged', async () => {
    const valid = makeCharacterFixture({ id: 'supported', name: 'Supported', allowedSources: [] })
    const malformed = buildInitialCharacter(
      {
        initial: { name: 'Ambiguous blocks', originSystem: '2014' },
        race: {
          name: 'Native',
          source: 'TEST',
          ability: [{ choose: { from: ['str', 'dex'], amount: 2 } }],
        } as Race5e,
        raceAsiChoices: [['strength']],
      },
      new Map(),
      () => [],
    )
    const malformedRevised = structuredClone(malformed)
    malformedRevised.originSystem = '2024'
    malformedRevised.provenance!.choices[0].selected = ['dexterity']
    malformedRevised.provenance!.choices[0].status = 'pending'
    malformed.provenance!.choices.push(structuredClone(malformed.provenance!.choices[0]))
    const missingTarget = makeCharacterFixture({ id: 'missing-spell-target' })
    missingTarget.provenance.spells.light = [
      {
        sourceType: 'race',
        sourceName: missingTarget.race,
        sourceRef: missingTarget.raceSource,
        grantType: 'fixed',
        label: missingTarget.race,
      },
    ]
    const sharedSetup = makeCharacterFixture({
      id: 'shared-selected-setup',
      feats: [
        {
          id: 'ordinary',
          name: 'Skilled',
          source: 'XPHB',
          description: '',
          options: { skills: ['Arcana'] },
        },
      ],
      specialFeats: [
        {
          id: 'bonus',
          name: 'Skilled',
          source: 'XPHB',
          description: '',
          options: { skills: ['Arcana'] },
        },
      ],
    })
    sharedSetup.proficiencies.skills = ['arcana']
    sharedSetup.provenance.proficiencies.skills.arcana = [
      {
        sourceType: 'feat',
        sourceName: 'Skilled',
        sourceRef: 'XPHB',
        grantType: 'choice',
        label: 'Skilled',
      },
    ]
    const originals = [
      {
        ...makeCharacterFixture({ id: 'old', name: 'Old' }),
        schemaVersion: V1_0_CHARACTER_SCHEMA_VERSION - 1,
      },
      {
        ...makeCharacterFixture({ id: 'newer', name: 'Newer' }),
        schemaVersion: CURRENT_CHARACTER_SCHEMA_VERSION + 1,
      },
      malformed,
      malformedRevised,
      missingTarget,
      { ...sharedSetup, schemaVersion: V1_0_CHARACTER_SCHEMA_VERSION },
      { ...sharedSetup, id: 'relabeled-shared-setup' },
      (() => {
        const contradictory = makeNonracialSourceCharacter()
        contradictory.spells.spellProfiles.find(
          (profile) => profile.type === 'special',
        )!.spellsKnown = ['Toll the Dead|XPHB']
        return contradictory
      })(),
    ]
    const before = structuredClone(originals)
    const rawStorage = createIdbStorage<{
      characters: unknown[]
      unsupportedCharacters: unknown[]
    }>()
    await rawStorage.setItem('character-storage', {
      state: { characters: [valid, ...originals], unsupportedCharacters: [] },
      version: 0,
    })
    await useCharacterStore.persist.rehydrate()
    expect(useCharacterStore.getState().characters).toEqual([valid])
    expect(useCharacterStore.getState().unsupportedCharacters).toEqual(before)
    const created = await useCharacterStore
      .getState()
      .createNewCharacter({ name: 'Later valid write' })
    await useCharacterStore.persist.rehydrate()
    expect((await reader.getItem('character-storage'))?.state).toEqual({
      characters: [valid, created],
      unsupportedCharacters: before,
    })
    const backup = prepareUnsupportedCharacterDownload(
      useCharacterStore.getState().unsupportedCharacters,
    )
    if (!('blob' in backup)) throw new Error('Expected a recovery library backup.')
    expect(JSON.parse(await readBackupText(backup.blob)).characters).toEqual(before)
    expect(originals).toEqual(before)
    const library = useCharacterStore.getState().characters
    await expect(
      useCharacterStore.getState().importCharacters([valid, malformedRevised]),
    ).rejects.toThrow()
    expect(useCharacterStore.getState().characters).toBe(library)
    expect((await reader.getItem('character-storage'))?.state.characters).toEqual(library)
    expect(originals).toEqual(before)
    await expect(
      useCharacterStore.getState().importCharacters([valid, malformed]),
    ).rejects.toThrow()
    expect(useCharacterStore.getState().characters).toBe(library)
    expect((await reader.getItem('character-storage'))?.state.characters).toEqual(library)
    expect(originals).toEqual(before)
  })

  test.each([
    'mismatched target',
    'unaccounted materialization',
    'active other owner',
    'outside declared pool',
    'missing fixed ownership',
    'manual fixed ownership',
    'other fixed printing',
    'duplicate fixed ownership',
    'duplicate choice ownership',
    'malformed saved reference',
  ])('racial %s stays quarantined and exportable after durable writes', async (corruption) => {
    const fixed = corruption.includes('fixed')
    const race = {
      name: corruption === 'active other owner' ? 'Parent' : 'Choosing Caster',
      source: 'OWNER',
      additionalSpells:
        corruption === 'active other owner'
          ? undefined
          : [{ known: { _: fixed ? ['light|PHB#c'] : [{ choose: 'level=0|class=Wizard' }] } }],
    } as Race5e
    const child =
      corruption === 'active other owner'
        ? ({
            name: 'Child',
            source: 'CHILD',
            additionalSpells: [{ known: { _: [{ choose: 'level=0|class=Wizard' }] } }],
          } as Race5e)
        : undefined
    const initial = buildInitialCharacter(
      { initial: { name: 'Canonical racial choice', originSystem: '2014' }, race, subrace: child },
      new Map(),
      () => [],
    )
    const id = initial.spells.spellProfiles.find((profile) => profile.type === 'racial')!.id
    const result = fixed
      ? { characterPatch: {}, provenanceUpdate: initial.provenance }
      : setRacialSpellChoice(
          initial,
          initial.provenance,
          id,
          initial.spells.spellProfiles.find((profile) => profile.id === id)!.choices![0].id,
          ['Light|PHB'],
          nativeRaceResolution(race, child),
          nativeChoiceSpellLookup,
        )
    const valid = {
      ...initial,
      ...result.characterPatch,
      provenance: result.provenanceUpdate,
      allowedSources: [],
    }
    const malformed = structuredClone(valid)
    malformed.id = corruption
    if (corruption === 'missing fixed ownership') delete malformed.provenance.spells.light
    else if (corruption === 'manual fixed ownership')
      Object.assign(malformed.provenance.spells.light[0], {
        sourceType: 'manual',
        sourceName: 'User Choice',
        sourceRef: undefined,
      })
    else if (corruption === 'other fixed printing')
      malformed.provenance.spells.light[0].grantSource = 'TCE'
    else if (corruption.startsWith('duplicate'))
      malformed.provenance.spells.light.push({
        ...malformed.provenance.spells.light[0],
        sourceName: ' CHOOSING CASTER ',
        sourceRef: ' owner ',
        grantSource: ' phb ',
        label: 'Duplicate with another label',
      })
    else if (corruption === 'malformed saved reference')
      malformed.spells.spellProfiles.find((profile) => profile.type === 'racial')!.cantrips[0] =
        'Light|PHB|ignored'
    else if (corruption === 'mismatched target')
      malformed.provenance.spells.light[0].grantSource = 'XPHB'
    else if (corruption === 'active other owner')
      Object.assign(malformed.provenance.spells.light[0], {
        sourceType: 'race',
        sourceName: 'Parent',
        sourceRef: 'OWNER',
      })
    else if (corruption === 'outside declared pool')
      malformed.spells.spellProfiles.find((profile) => profile.type === 'racial')!
        .choices![0].pool = ['Mage Hand|PHB']
    else
      malformed.spells.spellProfiles
        .find((profile) => profile.type === 'racial')!
        .cantrips.push('Mage Hand|PHB')
    const original = structuredClone(malformed)
    const neighbor = makeCharacterFixture({
      id: 'valid-neighbor',
      name: 'Valid neighbor',
      allowedSources: [],
    })
    const rawStorage = createIdbStorage<{
      characters: unknown[]
      unsupportedCharacters: unknown[]
    }>()
    await rawStorage.setItem('character-storage', {
      state: { characters: [valid, malformed, neighbor], unsupportedCharacters: [] },
      version: 0,
    })
    await useCharacterStore.persist.rehydrate()
    expect(useCharacterStore.getState().characters).toEqual([valid, neighbor])
    expect(useCharacterStore.getState().unsupportedCharacters).toEqual([original])
    const created = await useCharacterStore.getState().createNewCharacter({ name: 'Later write' })
    await useCharacterStore.persist.rehydrate()
    const persisted = (await reader.getItem('character-storage'))?.state
    expect(persisted).toEqual({
      characters: [valid, neighbor, created],
      unsupportedCharacters: [original],
    })
    const backup = prepareUnsupportedCharacterDownload(
      useCharacterStore.getState().unsupportedCharacters,
    )
    expect(backup).toHaveProperty('text', JSON.stringify(original, null, 2))
    for (const batch of [
      [valid, malformed],
      [malformed, valid],
    ]) {
      await expect(useCharacterStore.getState().importCharacters(batch)).rejects.toThrow()
      expect((await reader.getItem('character-storage'))?.state).toEqual(persisted)
    }
    expect(malformed).toEqual(original)
  })

  test('admits streamed imports before a failed library read blocks the durable write', async () => {
    const state = useCharacterStore.getState()
    const saved = await state.addCharacter(makeCharacterFixture({ name: 'Existing' }))
    const read = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementationOnce(() => {
      throw new DOMException('Could not read the library', 'UnknownError')
    })
    try {
      await useCharacterStore.persist.rehydrate()
    } finally {
      read.mockRestore()
    }

    const rejected = vi.fn()
    async function* candidates() {
      yield { name: 'Broken' }
      expect(rejected).toHaveBeenCalledExactlyOnceWith(0, expect.any(String))
      expect(await readCharacters()).toEqual([saved])
      yield makeCharacterFixture({ id: 'new-character', name: 'Valid' })
    }

    try {
      await expect(state.importCharacters(candidates(), rejected)).rejects.toThrow(
        'Character library could not be loaded',
      )
      expect(await readCharacters()).toEqual([saved])
    } finally {
      await useCharacterStore.persist.rehydrate()
    }
  })

  test('a pending import file read leaves library writes free and checks collisions at commit', async () => {
    const state = useCharacterStore.getState()
    let resumeRead!: () => void
    const fileRead = new Promise<void>((resolve) => {
      resumeRead = resolve
    })
    async function* candidates() {
      await fileRead
      yield makeCharacterFixture({ id: 'imported', name: 'Shared name' })
    }

    const importing = state.importCharacters(candidates())
    const creating = state.addCharacter(
      makeCharacterFixture({ id: 'created', name: 'Shared name' }),
    )
    try {
      await vi.waitFor(async () => {
        expect(await readCharacters()).toEqual(
          expect.arrayContaining([expect.objectContaining({ id: 'created' })]),
        )
      })
    } finally {
      resumeRead()
    }
    await creating
    const [imported] = await importing
    expect(imported.name).toBe('Shared name (Imported)')
  })

  test('overlapping duplicates receive independent identities and collision-free names', async () => {
    const source = await useCharacterStore
      .getState()
      .addCharacter(makeCharacterFixture({ id: 'source', name: 'Hero' }))
    const [first, second] = await Promise.all([
      useCharacterStore.getState().duplicateCharacter(source.id),
      useCharacterStore.getState().duplicateCharacter(source.id),
    ])
    const saved = await readCharacters()
    expect(saved?.map((character) => character.name)).toEqual([
      'Hero',
      'Hero (Copy)',
      'Hero (Copy 2)',
    ])
    expect(new Set(saved?.map((character) => character.id)).size).toBe(3)
    expect(first.hitPoints).toEqual(source.hitPoints)
    expect(second.hitPoints).toEqual(source.hitPoints)
    expect(first.hitPoints).not.toBe(source.hitPoints)
  })

  test('inactive updates and batch deletion commit before their promises resolve', async () => {
    const characters = await useCharacterStore
      .getState()
      .importCharacters([
        makeCharacterFixture({ id: 'first', name: 'First' }),
        makeCharacterFixture({ id: 'second', name: 'Second' }),
        makeCharacterFixture({ id: 'third', name: 'Third' }),
      ])
    await useCharacterStore.getState().updateCharacter(characters[1].id, { name: 'Updated Second' })
    expect((await readCharacters())?.map((character) => character.name)).toEqual([
      'First',
      'Updated Second',
      'Third',
    ])
    await useCharacterStore.getState().deleteCharacters([characters[0].id, characters[2].id])
    expect((await readCharacters())?.map((character) => [character.id, character.name])).toEqual([
      ['second', 'Updated Second'],
    ])
  })

  test('draft-only changes stay out of durable storage until an acknowledged save', async () => {
    const saved = await useCharacterStore.getState().createNewCharacter({ name: 'Saved Hero' })
    useCharacterStore.getState().setActiveCharacter(saved.id)
    useCharacterStore.getState().updateActiveCharacter({ name: 'Draft Hero' })
    expect((await readCharacters())?.[0].name).toBe('Saved Hero')
    await useCharacterStore.getState().saveActiveCharacter()
    expect((await readCharacters())?.[0].name).toBe('Draft Hero')
    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
  })
})
