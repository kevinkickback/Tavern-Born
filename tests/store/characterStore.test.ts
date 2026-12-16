import { beforeEach, describe, expect, test, vi } from 'vitest'

const storageMocks = vi.hoisted(() => ({
  getItem: vi.fn<() => Promise<unknown>>(async () => null),
  setItem: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
  removeItem: vi.fn(async () => undefined),
}))

vi.mock('@/lib/storage/idb-storage', () => ({
  characterLibraryStorage: {
    read: async () => ({ snapshot: await storageMocks.getItem(), revision: null }),
    write: async (_revision: unknown, snapshot: unknown) => {
      if (snapshot) await storageMocks.setItem('character-storage', snapshot)
      else await storageMocks.removeItem()
      return null
    },
  },
  createIdbStorage: () => ({
    ...storageMocks,
    // Catalog-setting persistence is a different transaction from character saves.
    setItem: (name: string, ...args: unknown[]) =>
      name === 'game-data-storage' ? Promise.resolve() : storageMocks.setItem(name, ...args),
  }),
}))

import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { applyRaceSelectionCommand } from '@/lib/character/commands/raceCommands'
import {
  CURRENT_CHARACTER_SCHEMA_VERSION,
  NEWER_CHARACTER_SCHEMA_VERSION_MESSAGE,
  UNSUPPORTED_CHARACTER_SCHEMA_VERSION_MESSAGE,
  V1_0_CHARACTER_SCHEMA_VERSION,
} from '@/lib/schema/characterSchemaVersion'
import {
  useCharacterStore,
  validateCharacterData,
  withStableCharacterLibrary,
} from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Race5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture, makeSpellFixture } from '../fixtures/gameDataFixtures'
import { nativeChoiceSpells } from '../fixtures/nativeRacialCharacter'
import { makeNonracialSourceCharacter } from '../fixtures/nonracialSourceCharacter'
import { selectRace } from '../fixtures/racialAbilityCharacter'
import { defenseSelection, manualFire } from '../fixtures/racialDefenseCharacter'
import { makeRacialRefreshCharacter, racialRefreshRace } from '../fixtures/racialSpellRefresh'

describe('characterStore', () => {
  describe('acknowledged racial defense refresh', () => {
    const { race, child } = defenseSelection()
    const install = (resist: string[]) => {
      const data = makeGameDataFixture({ races: [{ ...race, subraces: [{ ...child, resist }] }] })
      data.lookups = buildGameDataLookups(data)
      useGameDataStore.setState({ gameData: data })
    }
    const start = async () => {
      useGameDataStore.setState({ gameData: null })
      const [character] = await useCharacterStore
        .getState()
        .importCharacters([manualFire(defenseSelection().character)])
      useCharacterStore.getState().setActiveCharacter(character.id)
      storageMocks.setItem.mockClear()
      return character
    }
    test('immediate Save acknowledges the coherent snapshot; repeat/missing rules preserve identity', async () => {
      await start()
      install([])
      expect(useCharacterStore.getState().activeCharacter?.racialDefenses?.resist.values).toEqual(
        [],
      )
      await useCharacterStore.getState().saveActiveCharacter()
      expect(storageMocks.setItem).toHaveBeenCalledTimes(1)
      const state = useCharacterStore.getState()
      const reopened = characterPersistenceSchema.parse(
        JSON.parse(JSON.stringify(state.characters[0])),
      )
      expect(reopened.racialDefenses?.resist.values).toEqual([])
      expect(reopened.manualEffects).toHaveLength(1)
      install([])
      expect(useCharacterStore.getState()).toBe(state)
      useGameDataStore.setState({ gameData: null })
      expect(useCharacterStore.getState()).toBe(state)
      expect(state.hasUnsavedChanges()).toBe(false)
    })
    test('older acknowledgments cannot overwrite newer defense rules or dirty edits', async () => {
      const original = await start()
      let finish = () => {}
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve
          }),
      )
      install([])
      await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
      useCharacterStore.getState().updateCharacter(original.id, { name: 'Newer edit' })
      install(['cold'])
      finish()
      await vi.waitFor(() =>
        expect(useCharacterStore.getState().characters[0].racialDefenses?.resist.values).toEqual(
          [],
        ),
      )
      expect(useCharacterStore.getState().activeCharacter?.racialDefenses?.resist.values).toEqual([
        'cold',
      ])
      expect(useCharacterStore.getState().activeCharacter?.name).toBe('Newer edit')
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
      await useCharacterStore.getState().saveActiveCharacter()
      expect(useCharacterStore.getState().characters[0].racialDefenses?.resist.values).toEqual([
        'cold',
      ])
      useGameDataStore.setState({ gameData: null })
    })
    test('failed correction leaves recoverable coherent draft and unchanged saved library until retry', async () => {
      await start()
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      try {
        storageMocks.setItem.mockRejectedValueOnce(new Error('Defense correction write failed'))
        install([])
        await vi.waitFor(() =>
          expect(log).toHaveBeenCalledWith('Rule reconciliation failed:', expect.any(Error)),
        )
        expect(useCharacterStore.getState().characters[0].racialDefenses?.resist.values).toEqual([
          'fire',
        ])
        expect(useCharacterStore.getState().activeCharacter?.racialDefenses?.resist.values).toEqual(
          [],
        )
        expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
        useGameDataStore.setState({ gameData: null })
        await useCharacterStore.getState().saveActiveCharacter()
        expect(useCharacterStore.getState().characters[0].racialDefenses?.resist.values).toEqual([])
      } finally {
        log.mockRestore()
        useGameDataStore.setState({ gameData: null })
      }
    })
    test('discard waits for a prior correction and does not retry its failed write', async () => {
      await start()
      const saved = useCharacterStore.getState().characters[0]
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      let finishCorrection: (error?: Error) => void = () => undefined
      storageMocks.setItem.mockReturnValueOnce(
        new Promise<void>((resolve, reject) => {
          finishCorrection = (error) => {
            if (error) reject(error)
            else resolve()
          }
        }),
      )

      try {
        install([])
        await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledOnce())
        const state = useCharacterStore.getState()
        state.updateActiveCharacter({ name: 'Unsaved edits' })
        const discard = state.discardActiveCharacterDraft(state.editSession)
        expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
        finishCorrection(new Error('Defense correction write failed'))
        await expect(discard).resolves.toBe(true)

        const restored = useCharacterStore.getState()
        expect(restored.activeCharacter).toBe(saved)
        expect(restored.characters[0]).toBe(saved)
        expect(restored.hasUnsavedChanges()).toBe(false)
        expect(restored.editSession).not.toBe(state.editSession)
        expect(useGameDataStore.getState().catalogDraftDirty).toBe(false)
        expect(storageMocks.setItem).toHaveBeenCalledOnce()
      } finally {
        finishCorrection()
        useGameDataStore.setState({ gameData: null })
        log.mockRestore()
      }
    })
  })
  describe('acknowledged native racial refresh', () => {
    const native = (c: ReturnType<typeof makeRacialRefreshCharacter>) =>
      c.spells.spellProfiles.find((p) => p.type === 'racial')!
    const install = (count = 2, pool = false) => {
      const owner: Race5e = {
        ...racialRefreshRace,
        additionalSpells: [
          {
            ability: { choose: ['wis', 'cha'] },
            known: {
              1: [{ choose: pool ? { from: ['mage hand#c'] } : 'level=0|class=Wizard', count }],
            },
          },
        ],
      }
      useGameDataStore
        .getState()
        .setGameData(makeGameDataFixture({ races: [owner], spells: nativeChoiceSpells }))
    }
    const start = async () => {
      useGameDataStore.setState({ gameData: null })
      const [original] = await useCharacterStore
        .getState()
        .importCharacters([makeRacialRefreshCharacter()])
      useCharacterStore.getState().setActiveCharacter(original.id)
      storageMocks.setItem.mockClear()
      return original
    }

    test('a clean correction is acknowledged once, then equal rules preserve identity and timestamps', async () => {
      await start()
      install(1)
      expect(native(useCharacterStore.getState().activeCharacter!).cantrips).toEqual(['Light|PHB'])
      await useCharacterStore.getState().saveActiveCharacter()
      const state = useCharacterStore.getState()
      expect(state.hasUnsavedChanges()).toBe(false)
      expect(storageMocks.setItem).toHaveBeenCalledTimes(1)
      storageMocks.setItem.mockClear()
      const notify = vi.fn()
      const unsubscribe = useCharacterStore.subscribe(notify)
      install(1)
      unsubscribe()
      expect(useCharacterStore.getState()).toBe(state)
      expect(notify).not.toHaveBeenCalled()
      expect(storageMocks.setItem).not.toHaveBeenCalled()
      useGameDataStore.setState({ gameData: null })
    })

    test('dirty corrections wait for Save, preserve later edits and rules, and cannot overwrite a switched selection', async () => {
      const original = await start()
      const neighbor = await useCharacterStore
        .getState()
        .createNewCharacter({ name: 'Other character' })
      storageMocks.setItem.mockClear()
      useCharacterStore.getState().updateCharacter(original.id, { name: 'Unsaved name' })
      install(1)
      expect(native(useCharacterStore.getState().activeCharacter!).cantrips).toEqual(['Light|PHB'])
      expect(native(useCharacterStore.getState().characters[0]).cantrips).toEqual([
        'Light|PHB',
        'Mage Hand|PHB',
      ])
      expect(storageMocks.setItem).not.toHaveBeenCalled()
      let finish = () => {}
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve
          }),
      )
      const saved = useCharacterStore.getState().saveActiveCharacter()
      await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
      useCharacterStore.getState().updateCharacter(original.id, { name: 'Later edit' })
      install(2, true)
      expect(useCharacterStore.getState().activeCharacter?.name).toBe('Later edit')
      expect(native(useCharacterStore.getState().activeCharacter!).cantrips).toEqual([])
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
      useCharacterStore.getState().setActiveCharacter(neighbor.id)
      finish()
      await saved
      expect(useCharacterStore.getState().activeCharacter?.id).toBe(neighbor.id)
      expect(useCharacterStore.getState().activeCharacter?.name).toBe(neighbor.name)
      expect(native(useCharacterStore.getState().characters[0]).cantrips).toEqual(['Light|PHB'])
      expect(useCharacterStore.getState().characters[0].name).toBe('Unsaved name')
      useGameDataStore.setState({ gameData: null })
    })

    test('a failed correction retains a dirty coherent draft until explicit acknowledged retry', async () => {
      await start()
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      try {
        storageMocks.setItem.mockRejectedValueOnce(new Error('Native refresh write failed'))
        install(1)
        await vi.waitFor(() => expect(error).toHaveBeenCalled())
        expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
        expect(native(useCharacterStore.getState().characters[0]).cantrips).toHaveLength(2)
        expect(native(useCharacterStore.getState().activeCharacter!).cantrips).toEqual([
          'Light|PHB',
        ])
        await useCharacterStore.getState().saveActiveCharacter()
        expect(storageMocks.setItem).toHaveBeenCalledTimes(2)
        expect(native(useCharacterStore.getState().characters[0]).cantrips).toEqual(['Light|PHB'])
        expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
      } finally {
        error.mockRestore()
        useGameDataStore.setState({ gameData: null })
      }
    })
  })
  describe('loaded special spell reconciliation', () => {
    const special = (character: ReturnType<typeof makeNonracialSourceCharacter>) =>
      character.spells.spellProfiles.find((profile) => profile.type === 'special')!
    const install = (level: number, indexed = true) => {
      const gameData = makeGameDataFixture({
        spells: [makeSpellFixture({ name: 'Toll the Dead', source: 'XPHB', level })],
      })
      if (indexed) gameData.lookups = buildGameDataLookups(gameData)
      useGameDataStore.getState().setGameData(gameData)
    }
    const start = async () => {
      useGameDataStore.setState({ gameData: null })
      const [character] = await useCharacterStore
        .getState()
        .importCharacters([makeNonracialSourceCharacter()])
      useCharacterStore.getState().setActiveCharacter(character.id)
      storageMocks.setItem.mockClear()
      return character
    }

    test('dirty corrections wait for Save, retain later edits, and do not follow a selection switch', async () => {
      const original = await start()
      const neighbor = await useCharacterStore.getState().createNewCharacter({ name: 'Neighbor' })
      storageMocks.setItem.mockClear()
      useCharacterStore.getState().updateCharacter(original.id, { name: 'Unsaved name' })
      install(1, false)
      expect(special(useCharacterStore.getState().activeCharacter!).spellsKnown).toEqual([
        'Toll the Dead|XPHB',
      ])
      expect(special(useCharacterStore.getState().characters[0]).cantrips).toEqual([
        'Toll the Dead|XPHB',
      ])
      expect(storageMocks.setItem).not.toHaveBeenCalled()
      let finish: () => void = () => undefined
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve
          }),
      )
      const saved = useCharacterStore.getState().saveActiveCharacter()
      await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
      useCharacterStore.getState().updateCharacter(original.id, { name: 'Later edit' })
      install(0)
      finish()
      await saved
      expect(useCharacterStore.getState().activeCharacter?.name).toBe('Later edit')
      expect(special(useCharacterStore.getState().activeCharacter!).cantrips).toEqual([
        'Toll the Dead|XPHB',
      ])
      expect(special(useCharacterStore.getState().characters[0]).spellsKnown).toEqual([
        'Toll the Dead|XPHB',
      ])
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
      useGameDataStore.setState({ gameData: null })
      await useCharacterStore.getState().saveActiveCharacter()
      useCharacterStore.getState().setActiveCharacter(neighbor.id)
      install(1)
      expect(useCharacterStore.getState().activeCharacter?.id).toBe(neighbor.id)
      expect(special(useCharacterStore.getState().characters[0]).cantrips).toEqual([
        'Toll the Dead|XPHB',
      ])
      useGameDataStore.setState({ gameData: null })
    })

    test('failed passive correction is retryable and same-kind metadata is a no-op', async () => {
      await start()
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      try {
        const before = useCharacterStore.getState()
        install(0)
        expect(useCharacterStore.getState()).toBe(before)
        expect(storageMocks.setItem).not.toHaveBeenCalled()
        storageMocks.setItem.mockRejectedValueOnce(new Error('Spell refresh storage failure'))
        install(1)
        await vi.waitFor(() =>
          expect(log).toHaveBeenCalledWith('Rule reconciliation failed:', expect.any(Error)),
        )
        expect(special(useCharacterStore.getState().characters[0]).cantrips).toEqual([
          'Toll the Dead|XPHB',
        ])
        expect(special(useCharacterStore.getState().activeCharacter!).spellsKnown).toEqual([
          'Toll the Dead|XPHB',
        ])
        expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
        useGameDataStore.setState({ gameData: null })
        await useCharacterStore.getState().saveActiveCharacter()
        expect(special(useCharacterStore.getState().characters[0]).spellsKnown).toEqual([
          'Toll the Dead|XPHB',
        ])
        expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
      } finally {
        useGameDataStore.setState({ gameData: null })
        log.mockRestore()
      }
    })
  })
  describe('loaded racial ability reconciliation', () => {
    const race = {
      name: 'Queued refresh',
      source: 'PHB',
      ability: [{ choose: { from: ['str', 'dex'], amount: 2 } }],
    } as Race5e
    const install = (amount: number, count = 1) => {
      const gameData = makeGameDataFixture({
        races: [{ ...race, ability: [{ choose: { from: ['str', 'dex'], amount, count } }] }],
      })
      gameData.lookups = buildGameDataLookups(gameData)
      useGameDataStore.setState({ gameData })
    }
    const start = async () => {
      install(2)
      const [character] = await useCharacterStore
        .getState()
        .importCharacters([selectRace(race, 0, [['strength']])])
      useCharacterStore.getState().setActiveCharacter(character.id)
      storageMocks.setItem.mockClear()
      return character
    }

    test('unchanged catalog replacement is a complete no-op', async () => {
      await start()
      const before = useCharacterStore.getState()
      const notify = vi.fn()
      const unsubscribe = useCharacterStore.subscribe(notify)
      install(2)
      unsubscribe()
      expect(useCharacterStore.getState()).toBe(before)
      expect(notify).not.toHaveBeenCalled()
      expect(storageMocks.setItem).not.toHaveBeenCalled()
    })

    test('an acknowledged older correction preserves newer dirty edits and newer rules', async () => {
      const character = await start()
      let finish: () => void = () => undefined
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve
          }),
      )
      install(1, 2)
      await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
      useCharacterStore.getState().updateCharacter(character.id, { name: 'Newer unsaved edit' })
      install(3)
      expect(useCharacterStore.getState().activeCharacter?.provenance.choices[0].amount).toBe(3)
      finish()
      await vi.waitFor(() =>
        expect(useCharacterStore.getState().characters[0].provenance.choices[0].amount).toBe(1),
      )
      expect(useCharacterStore.getState().activeCharacter?.name).toBe('Newer unsaved edit')
      expect(useCharacterStore.getState().activeCharacter?.provenance.choices[0].amount).toBe(3)
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
      expect(storageMocks.setItem).toHaveBeenCalledTimes(1)
      await useCharacterStore.getState().saveActiveCharacter()
      expect(useCharacterStore.getState().characters[0].name).toBe('Newer unsaved edit')
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
    })

    test('failed automatic correction retains the old library and allows explicit durable retry', async () => {
      await start()
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      try {
        storageMocks.setItem.mockRejectedValueOnce(new Error('Storage unavailable'))
        install(1)
        await vi.waitFor(() =>
          expect(log).toHaveBeenCalledWith('Rule reconciliation failed:', expect.any(Error)),
        )
        expect(useCharacterStore.getState().characters[0].provenance.choices[0].amount).toBe(2)
        expect(useCharacterStore.getState().activeCharacter?.provenance.choices[0].amount).toBe(1)
        expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
        await useCharacterStore.getState().saveActiveCharacter()
        expect(useCharacterStore.getState().characters[0].provenance.choices[0].amount).toBe(1)
        expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
      } finally {
        log.mockRestore()
      }
    })
  })
  beforeEach(async () => {
    storageMocks.getItem.mockReset().mockResolvedValue(null)
    storageMocks.setItem.mockReset().mockResolvedValue(undefined)
    storageMocks.removeItem.mockReset().mockResolvedValue(undefined)
    await useCharacterStore.setState({
      characters: [],
      activeCharacterId: null,
      activeCharacter: null,
      isActiveCharacterDirty: false,
      unsupportedCharacters: [],
    })
  })

  describe('durable library transactions', () => {
    test.each([
      false,
      true,
    ])('overlapping saves of the same draft share an outcome, including rejection=%s', async (rejectWrite) => {
      const character = await useCharacterStore.getState().createNewCharacter({ name: 'Saved' })
      useCharacterStore.getState().setActiveCharacter(character.id)
      useCharacterStore.getState().updateActiveCharacter({ name: 'Draft' })
      storageMocks.setItem.mockClear()
      let finishWrite: () => void = () => undefined
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            finishWrite = () => (rejectWrite ? reject(new Error('Storage unavailable')) : resolve())
          }),
      )
      const first = useCharacterStore.getState().saveActiveCharacter()
      const second = useCharacterStore.getState().saveActiveCharacter()
      await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
      expect(useCharacterStore.getState().characters[0].name).toBe('Saved')
      finishWrite()
      const outcomes = await Promise.allSettled([first, second])
      expect(outcomes.map((outcome) => outcome.status)).toEqual(
        rejectWrite ? ['rejected', 'rejected'] : ['fulfilled', 'fulfilled'],
      )
      expect(storageMocks.setItem).toHaveBeenCalledTimes(1)
      if (rejectWrite) {
        expect(useCharacterStore.getState().characters[0].name).toBe('Saved')
        expect(useCharacterStore.getState().activeCharacter?.name).toBe('Draft')
        expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
        await useCharacterStore.getState().saveActiveCharacter()
        expect(storageMocks.setItem).toHaveBeenCalledTimes(2)
      }
      expect(useCharacterStore.getState().characters[0].name).toBe('Draft')
      expect(useCharacterStore.getState().activeCharacter).toBe(
        useCharacterStore.getState().characters[0],
      )
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
    })

    test('failed quarantine acknowledgment retains backups through later writes and allows durable retry', async () => {
      const saved = makeCharacterFixture({ id: 'supported', name: 'Supported' })
      const unsupported = { ...makeCharacterFixture({ id: 'backup' }), schemaVersion: 0 }
      await useCharacterStore.setState({
        characters: [saved],
        unsupportedCharacters: [unsupported],
      })
      storageMocks.setItem.mockClear()
      let rejectWrite: (error: Error) => void = () => undefined
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectWrite = reject
          }),
      )
      const dismissed = useCharacterStore.getState().dismissUnsupportedCharacters()
      const rejection = expect(dismissed).rejects.toThrow('Storage unavailable')
      const added = useCharacterStore.getState().createNewCharacter({ name: 'Later' })
      await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
      expect(useCharacterStore.getState().unsupportedCharacters).toEqual([unsupported])
      rejectWrite(new Error('Storage unavailable'))
      await rejection
      const created = await added
      expect(useCharacterStore.getState().unsupportedCharacters).toEqual([unsupported])
      expect(storageMocks.setItem).toHaveBeenLastCalledWith(
        'character-storage',
        expect.objectContaining({
          state: { characters: [saved, created], unsupportedCharacters: [unsupported] },
        }),
      )

      storageMocks.setItem.mockClear()
      let finishWrite: () => void = () => undefined
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishWrite = () => resolve()
          }),
      )
      const retried = useCharacterStore.getState().dismissUnsupportedCharacters()
      const repeated = useCharacterStore.getState().dismissUnsupportedCharacters()
      await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
      expect(useCharacterStore.getState().unsupportedCharacters).toEqual([unsupported])
      finishWrite()
      await Promise.all([retried, repeated])
      expect(useCharacterStore.getState().unsupportedCharacters).toEqual([])
      expect(useCharacterStore.getState().characters).toEqual([saved, created])
      expect(storageMocks.setItem).toHaveBeenCalledTimes(1)
    })

    test('an ignored clean-correction failure stays handled and dirty until explicit Save retry', async () => {
      const character = makeCharacterFixture({ id: 'correction-retry', name: 'Saved' })
      await useCharacterStore.setState({ characters: [character] })
      useCharacterStore.getState().setActiveCharacter(character.id)
      storageMocks.setItem.mockClear()
      storageMocks.setItem.mockRejectedValueOnce(new Error('Storage unavailable'))
      void useCharacterStore.getState().reconcileCharacter(character.id, { name: 'Corrected' })
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(useCharacterStore.getState().characters[0].name).toBe('Saved')
      expect(useCharacterStore.getState().activeCharacter?.name).toBe('Corrected')
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
      expect(storageMocks.setItem).toHaveBeenCalledTimes(1)
      await useCharacterStore.getState().saveActiveCharacter()
      expect(useCharacterStore.getState().characters[0].name).toBe('Corrected')
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
    })

    test('an already queued transaction continues after an earlier write fails', async () => {
      const first = makeCharacterFixture({ id: 'first', name: 'First' })
      await useCharacterStore.setState({ characters: [first] })
      storageMocks.setItem.mockClear()
      let rejectWrite: (error: Error) => void = () => undefined
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            rejectWrite = reject
          }),
      )
      const addition = useCharacterStore
        .getState()
        .addCharacter(makeCharacterFixture({ id: 'failed', name: 'Failed' }))
      const rejection = expect(addition).rejects.toThrow('Storage unavailable')
      const update = useCharacterStore
        .getState()
        .updateCharacter(first.id, { name: 'Updated First' })
      await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
      rejectWrite(new Error('Storage unavailable'))
      await rejection
      await update
      expect(
        useCharacterStore.getState().characters.map((character) => [character.id, character.name]),
      ).toEqual([['first', 'Updated First']])
      expect(storageMocks.setItem).toHaveBeenCalledTimes(2)
    })
    test('serializes multiple clean corrections and leaves the final acknowledged draft clean', async () => {
      const character = makeCharacterFixture({ id: 'corrected' })
      await useCharacterStore.setState({
        characters: [character],
        activeCharacterId: character.id,
        activeCharacter: character,
      })
      storageMocks.setItem.mockClear()
      let finishWrite: () => void = () => undefined
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishWrite = resolve
          }),
      )
      const first = useCharacterStore
        .getState()
        .reconcileCharacter(character.id, { name: 'Corrected name' })
      const second = useCharacterStore.getState().reconcileCharacter(character.id, {
        movement: { ...character.movement, speeds: { walk: 35 } },
      })
      await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
      finishWrite()
      await Promise.all([first, second])
      expect(useCharacterStore.getState().characters[0]).toMatchObject({
        name: 'Corrected name',
        movement: { speeds: { walk: 35 } },
      })
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
      expect(storageMocks.setItem).toHaveBeenCalledTimes(2)
    })

    test('keeps user edits and later corrections out of a pending clean correction write', async () => {
      const character = makeCharacterFixture({ id: 'corrected' })
      await useCharacterStore.setState({
        characters: [character],
        activeCharacterId: character.id,
        activeCharacter: character,
      })
      storageMocks.setItem.mockClear()
      let finishWrite: () => void = () => undefined
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishWrite = resolve
          }),
      )
      const correction = useCharacterStore
        .getState()
        .reconcileCharacter(character.id, { name: 'Corrected name' })
      await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
      useCharacterStore.getState().updateActiveCharacter({ name: 'Player edit' })
      useCharacterStore.getState().reconcileCharacter(character.id, {
        movement: { ...character.movement, speeds: { walk: 35 } },
      })
      finishWrite()
      await correction
      expect(useCharacterStore.getState().characters[0]).toMatchObject({
        name: 'Corrected name',
        movement: { speeds: { walk: 30 } },
      })
      expect(useCharacterStore.getState().activeCharacter).toMatchObject({
        name: 'Player edit',
        movement: { speeds: { walk: 35 } },
      })
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
      expect(storageMocks.setItem).toHaveBeenCalledTimes(1)
    })

    test.each([
      'create',
      'duplicate',
      'delete',
      'bulk delete',
      'inactive update',
      'replace',
    ] as const)('preserves the library and active draft when %s fails, then allows retry', async (operation) => {
      const first = makeCharacterFixture({ id: 'first', name: 'First' })
      const second = makeCharacterFixture({ id: 'second', name: 'Second' })
      const draft = { ...first, name: 'Unsaved First' }
      await useCharacterStore.setState({
        characters: [first, second],
        activeCharacterId: first.id,
        activeCharacter: draft,
        isActiveCharacterDirty: true,
      })
      storageMocks.setItem.mockClear()
      let rejectWrite: (error: Error) => void = () => undefined
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectWrite = reject
          }),
      )
      const store = useCharacterStore.getState()
      const actions = {
        create: () => store.addCharacter(makeCharacterFixture({ id: 'new', name: 'New' })),
        duplicate: () => store.duplicateCharacter(first.id),
        delete: () => store.deleteCharacter(first.id),
        'bulk delete': () => store.deleteCharacters([first.id, second.id]),
        'inactive update': () => store.updateCharacter(second.id, { name: 'Updated Second' }),
        replace: () => store.setCharacters([second]),
      }
      const pending = actions[operation]()
      await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
      expect(useCharacterStore.getState().characters).toEqual([first, second])
      expect(useCharacterStore.getState().activeCharacter).toBe(draft)
      const rejection = expect(pending).rejects.toThrow('Storage full')
      rejectWrite(new Error('Storage full'))
      await rejection
      expect(useCharacterStore.getState().characters).toEqual([first, second])
      expect(useCharacterStore.getState().activeCharacter).toBe(draft)
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
      expect(storageMocks.setItem).toHaveBeenCalledTimes(1)

      await actions[operation]()
      const expectedNames = {
        create: ['First', 'Second', 'New'],
        duplicate: ['First', 'Second', 'First (Copy)'],
        delete: ['Second'],
        'bulk delete': [],
        'inactive update': ['First', 'Updated Second'],
        replace: ['Second'],
      }
      expect(useCharacterStore.getState().characters.map((character) => character.name)).toEqual(
        expectedNames[operation],
      )
      expect(storageMocks.setItem).toHaveBeenCalledTimes(2)
    })

    test('serializes overlapping additions, duplication, imports, updates and one batch deletion', async () => {
      const first = makeCharacterFixture({ id: 'first', name: 'First' })
      const second = makeCharacterFixture({ id: 'second', name: 'Second' })
      await useCharacterStore.setState({
        characters: [first, second],
        activeCharacterId: first.id,
        activeCharacter: first,
      })
      storageMocks.setItem.mockClear()
      let finishWrite: () => void = () => undefined
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishWrite = resolve
          }),
      )
      const store = useCharacterStore.getState()
      const addition = store.addCharacter(makeCharacterFixture({ id: 'added', name: 'Added' }))
      const copy = store.duplicateCharacter(first.id)
      const imported = store.importCharacters([
        makeCharacterFixture({ id: 'added', name: 'Added' }),
      ])
      const updated = store.updateCharacter(second.id, { name: 'Updated Second' })
      const deleted = store.deleteCharacters(['added', first.id])
      await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
      store.updateActiveCharacter({ name: 'Pending draft edit' })
      expect(storageMocks.setItem).toHaveBeenCalledTimes(1)
      expect(useCharacterStore.getState().characters.map((character) => character.name)).toEqual([
        'First',
        'Second',
      ])
      finishWrite()
      const [, copied, imports] = await Promise.all([addition, copy, imported, updated, deleted])
      expect(copied.name).toBe('First (Copy)')
      expect(imports[0]?.name).toBe('Added (Imported)')
      expect(imports[0]?.id).not.toBe('added')
      expect(useCharacterStore.getState().characters.map((character) => character.name)).toEqual([
        'Updated Second',
        'First (Copy)',
        'Added (Imported)',
      ])
      expect(storageMocks.setItem).toHaveBeenCalledTimes(5)
      expect(useCharacterStore.getState().activeCharacterId).toBeNull()
    })

    test('holds the acknowledged library across transfer and releases queued writes on failure', async () => {
      const character = makeCharacterFixture({ id: 'first', name: 'Saved character' })
      const store = useCharacterStore.getState()
      await store.setCharacters([character])
      storageMocks.setItem.mockClear()

      let acknowledgeSave = () => {}
      let finishTransfer = () => {}
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            acknowledgeSave = resolve
          }),
      )
      const transferResponse = new Promise<void>((resolve) => {
        finishTransfer = resolve
      })
      const snapshot = vi.fn(() => useCharacterStore.getState().characters.map(({ name }) => name))

      const earlier = store.updateCharacter(character.id, { name: 'Saved before transfer' })
      const transfer = withStableCharacterLibrary(async () => {
        snapshot()
        await transferResponse
        throw new Error('The destination is busy')
      })
      const rejected = expect(transfer).rejects.toThrow('The destination is busy')
      const later = store.addCharacter(
        makeCharacterFixture({ id: 'second', name: 'Saved after transfer' }),
      )
      try {
        await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
        expect(snapshot).not.toHaveBeenCalled()
        acknowledgeSave()
        await earlier
        await vi.waitFor(() => expect(snapshot).toHaveReturnedWith(['Saved before transfer']))
        expect(storageMocks.setItem).toHaveBeenCalledTimes(1)
      } finally {
        acknowledgeSave()
        finishTransfer()
        await Promise.all([earlier, rejected, later])
      }
      expect(snapshot).toHaveBeenCalledTimes(1)
      expect(useCharacterStore.getState().characters.map(({ name }) => name)).toEqual([
        'Saved before transfer',
        'Saved after transfer',
      ])
    })

    test('saves the requested draft after a queued write even if another character becomes active', async () => {
      const first = makeCharacterFixture({ id: 'first', name: 'First' })
      const second = makeCharacterFixture({ id: 'second', name: 'Second' })
      await useCharacterStore.setState({
        characters: [first, second],
        activeCharacterId: first.id,
        activeCharacter: { ...first, name: 'Requested First' },
        isActiveCharacterDirty: true,
      })
      storageMocks.setItem.mockClear()
      let finishWrite: () => void = () => undefined
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishWrite = resolve
          }),
      )
      const added = useCharacterStore.getState().addCharacter(makeCharacterFixture({ id: 'third' }))
      const saved = useCharacterStore.getState().saveActiveCharacter()
      useCharacterStore.getState().setActiveCharacter(second.id)
      useCharacterStore.getState().updateActiveCharacter({ name: 'Unsaved Second' })
      await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
      finishWrite()
      await Promise.all([added, saved])
      expect(useCharacterStore.getState().characters.map((character) => character.name)).toEqual([
        'Requested First',
        'Second',
        'Fixture Character',
      ])
      expect(useCharacterStore.getState().activeCharacter?.name).toBe('Unsaved Second')
      expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
    })

    test('does not resurrect a character deleted before its queued save starts', async () => {
      const first = makeCharacterFixture({ id: 'first', name: 'First' })
      await useCharacterStore.setState({
        characters: [first],
        activeCharacterId: first.id,
        activeCharacter: first,
      })
      const deleted = useCharacterStore.getState().deleteCharacter(first.id)
      const saved = useCharacterStore.getState().saveActiveCharacter()
      const rejected = expect(saved).rejects.toThrow('no longer in the library')
      await deleted
      await rejected
      expect(useCharacterStore.getState().characters).toEqual([])
      expect(useCharacterStore.getState().activeCharacterId).toBeNull()
    })

    test('a queued Save cannot overwrite a different edit acknowledged after opening', async () => {
      const original = makeCharacterFixture({ name: 'Saved name' })
      await useCharacterStore.getState().setCharacters([original])
      const store = useCharacterStore.getState()
      const external = store.updateCharacter(original.id, { name: 'Acknowledged name' })
      store.setActiveCharacter(original.id)
      store.updateActiveCharacterDetails({ alignment: 'Neutral' })
      const stale = expect(store.saveActiveCharacter()).rejects.toThrow(
        'The saved character changed',
      )
      await external
      await stale
      const state = useCharacterStore.getState()
      expect(state.characters[0].name).toBe('Acknowledged name')
      expect(state.characters[0].details.alignment).toBe(original.details.alignment)
      expect(state.activeCharacter?.details.alignment).toBe('Neutral')
      expect(state.hasUnsavedChanges()).toBe(true)
    })

    test('successive queued draft saves publish each draft against its acknowledged predecessor', async () => {
      const original = makeCharacterFixture({ name: 'Saved name' })
      await useCharacterStore.getState().setCharacters([original])
      const store = useCharacterStore.getState()
      store.setActiveCharacter(original.id)
      storageMocks.setItem.mockClear()
      let acknowledge = () => {}
      storageMocks.setItem.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            acknowledge = resolve
          }),
      )
      store.updateActiveCharacter({ name: 'First draft' })
      const first = store.saveActiveCharacter()
      await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
      store.updateActiveCharacterDetails({ alignment: 'Neutral' })
      const second = store.saveActiveCharacter()
      acknowledge()
      await first
      await second
      const state = useCharacterStore.getState()
      expect(state.characters[0]).toMatchObject({
        name: 'First draft',
        details: { alignment: 'Neutral' },
      })
      expect(state.activeCharacter).toBe(state.characters[0])
      expect(state.hasUnsavedChanges()).toBe(false)
    })

    test('does not write the saved library for draft edits or active selection', async () => {
      const first = makeCharacterFixture({ id: 'first' })
      await useCharacterStore.setState({ characters: [first] })
      storageMocks.setItem.mockClear()
      useCharacterStore.getState().setActiveCharacter(first.id)
      useCharacterStore.getState().updateCharacter(first.id, { name: 'Draft' })
      useCharacterStore.getState().updateActiveCharacterDetails({ alignment: 'Neutral' })
      await Promise.resolve()
      expect(storageMocks.setItem).not.toHaveBeenCalled()
      await useCharacterStore.getState().saveActiveCharacter()
      expect(storageMocks.setItem).toHaveBeenCalledTimes(1)
    })
  })

  test('validateCharacterData accepts full character payload', () => {
    const fixture = makeCharacterFixture()
    expect(validateCharacterData(fixture)).toBeNull()
  })

  test('validateCharacterData rejects malformed payload', () => {
    expect(validateCharacterData({ foo: 'bar' })).toContain('Invalid character structure')
  })

  test.each([
    0,
    V1_0_CHARACTER_SCHEMA_VERSION - 1,
    String(CURRENT_CHARACTER_SCHEMA_VERSION),
  ])('rejects unsupported schema version %s', (schemaVersion) => {
    expect(validateCharacterData({ ...makeCharacterFixture(), schemaVersion })).toContain(
      UNSUPPORTED_CHARACTER_SCHEMA_VERSION_MESSAGE,
    )
  })

  test('reports numeric future saves as requiring a newer app version', () => {
    expect(
      validateCharacterData({
        ...makeCharacterFixture(),
        schemaVersion: CURRENT_CHARACTER_SCHEMA_VERSION + 1,
      }),
    ).toBe(`Invalid character structure: ${NEWER_CHARACTER_SCHEMA_VERSION_MESSAGE}`)
  })

  test('accepts the supported v1.0 save at the import boundary', () => {
    expect(
      validateCharacterData({
        ...makeCharacterFixture(),
        schemaVersion: V1_0_CHARACTER_SCHEMA_VERSION,
      }),
    ).toBeNull()
  })

  test('rejects a partial racial identity update atomically and permits its complete replacement', async () => {
    const saved = makeCharacterFixture({ id: 'racial-owner' })
    saved.provenance.proficiencies.skills.arcana = [
      {
        sourceType: 'race',
        sourceName: 'Human',
        sourceRef: 'PHB',
        grantType: 'fixed',
        label: 'Human',
      },
    ]
    await useCharacterStore.getState().addCharacter(saved)
    useCharacterStore.getState().setActiveCharacter(saved.id)
    const before = structuredClone(useCharacterStore.getState().activeCharacter)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    useCharacterStore.getState().updateActiveCharacter({ raceSource: 'OTHER' })
    expect(useCharacterStore.getState().activeCharacter).toEqual(before)
    expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(false)
    const provenance = structuredClone(saved.provenance)
    provenance.proficiencies.skills.arcana[0].sourceRef = 'OTHER'
    useCharacterStore.getState().updateActiveCharacter({
      raceSource: 'OTHER',
      provenance,
      racialDefenses: makeCharacterFixture({ raceSource: 'OTHER' }).racialDefenses,
    })
    expect(useCharacterStore.getState().activeCharacter?.raceSource).toBe('OTHER')
    expect(
      useCharacterStore.getState().activeCharacter?.provenance.proficiencies.skills.arcana[0]
        .sourceRef,
    ).toBe('OTHER')
    expect(useCharacterStore.getState().isActiveCharacterDirty).toBe(true)
    error.mockRestore()
  })

  test('rejects removed top-level class and level mirrors', () => {
    expect(
      validateCharacterData({
        ...makeCharacterFixture(),
        class: 'Fighter',
        classSource: 'PHB',
        level: 1,
      }),
    ).toContain('Unrecognized key')
  })

  test.each([
    { raceSource: undefined },
    { backgroundSource: undefined },
    { subrace: 'High Elf', subraceSource: undefined },
    {
      classProgression: [
        {
          name: 'Rogue',
          source: 'PHB',
          levels: 3,
          subclass: 'Arcane Trickster',
        },
      ],
    },
  ])('rejects named origin selections without exact sources: %o', (updates) => {
    expect(validateCharacterData({ ...makeCharacterFixture(), ...updates })).toContain(
      'is required when',
    )
  })

  test('validateCharacterData rejects payloads missing proficiencies.skills', () => {
    const fixture = makeCharacterFixture()
    const invalid = {
      ...fixture,
      proficiencies: {
        armor: [],
        weapons: [],
        tools: [],
        languages: [],
        savingThrows: [],
      },
    }

    expect(validateCharacterData(invalid)).toContain('proficiencies.skills')
  })

  test('createNewCharacter adds a character and returns it', async () => {
    const created = await useCharacterStore.getState().createNewCharacter({ name: 'New Hero' })

    const state = useCharacterStore.getState()

    expect(created.name).toBe('New Hero')
    expect(created.originSystem).toBe('2014')
    expect(state.characters).toHaveLength(1)
    expect(state.characters[0]?.id).toBe(created.id)
  })

  test('addCharacter assigns a fresh ID when an imported ID already exists', async () => {
    const existing = makeCharacterFixture({ id: 'duplicate-id', name: 'Original' })
    const imported = makeCharacterFixture({ id: 'duplicate-id', name: 'Imported Copy' })
    await useCharacterStore.setState({ characters: [existing] })

    const added = await useCharacterStore.getState().addCharacter(imported)
    const state = useCharacterStore.getState()

    expect(added.id).not.toBe(existing.id)
    expect(state.characters).toHaveLength(2)
    expect(new Set(state.characters.map((character) => character.id)).size).toBe(2)
    expect(state.characters[1]).toEqual(added)
  })

  test('importCharacters waits for one durable write of the whole batch', async () => {
    const existing = makeCharacterFixture({ id: 'duplicate-id', name: 'Original' })
    await useCharacterStore.setState({ characters: [existing] })
    storageMocks.setItem.mockClear()
    let finishWrite: (() => void) | undefined
    storageMocks.setItem.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishWrite = resolve
        }),
    )

    const importPromise = useCharacterStore
      .getState()
      .importCharacters([
        makeCharacterFixture({ id: 'duplicate-id', name: 'First' }),
        makeCharacterFixture({ id: 'second-id', name: 'Second' }),
      ])
    await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalledTimes(1))
    expect(useCharacterStore.getState().characters).toHaveLength(1)
    finishWrite?.()

    const imported = await importPromise
    expect(imported).toHaveLength(2)
    expect(imported[0]?.id).not.toBe(existing.id)
    expect(
      new Set(useCharacterStore.getState().characters.map((character) => character.id)).size,
    ).toBe(3)
    expect(storageMocks.setItem).toHaveBeenCalledTimes(1)
  })

  test('importCharacters resolves names against the latest committed library', async () => {
    const addPromise = useCharacterStore
      .getState()
      .addCharacter(makeCharacterFixture({ id: 'newly-added', name: 'Hero' }))
    const importPromise = useCharacterStore
      .getState()
      .importCharacters([
        makeCharacterFixture({ id: 'first-import', name: 'Hero' }),
        makeCharacterFixture({ id: 'second-import', name: 'Hero' }),
      ])
    await addPromise
    const imported = await importPromise
    expect(imported.map((character) => character.name)).toEqual([
      'Hero (Imported)',
      'Hero (Imported 2)',
    ])
    expect(useCharacterStore.getState().characters.map((character) => character.name)).toEqual([
      'Hero',
      'Hero (Imported)',
      'Hero (Imported 2)',
    ])
  })

  test('importCharacters leaves the batch unpublished when persistence fails', async () => {
    const existing = makeCharacterFixture({ id: 'existing', name: 'Original' })
    await useCharacterStore.setState({ characters: [existing] })
    storageMocks.setItem.mockClear()
    storageMocks.setItem.mockRejectedValueOnce(
      new DOMException('Storage full', 'QuotaExceededError'),
    )

    await expect(
      useCharacterStore
        .getState()
        .importCharacters([makeCharacterFixture({ id: 'imported', name: 'Imported' })]),
    ).rejects.toMatchObject({ name: 'QuotaExceededError' })
    expect(useCharacterStore.getState().characters).toEqual([existing])
    expect(storageMocks.setItem).toHaveBeenCalledTimes(1)
  })

  test('setCharacters repairs duplicate IDs from persisted data', async () => {
    const first = makeCharacterFixture({ id: 'duplicate-id', name: 'First' })
    const second = makeCharacterFixture({ id: 'duplicate-id', name: 'Second' })

    await useCharacterStore.getState().setCharacters([first, second])

    const characters = useCharacterStore.getState().characters
    expect(characters[0]?.id).toBe('duplicate-id')
    expect(characters[1]?.id).not.toBe('duplicate-id')
    expect(new Set(characters.map((character) => character.id)).size).toBe(2)
  })

  test('updateCharacter updates active character as draft and not persisted list', async () => {
    const existing = makeCharacterFixture({ id: 'c1', name: 'Before' })
    await useCharacterStore.setState({
      characters: [existing],
      activeCharacterId: existing.id,
      activeCharacter: existing,
    })

    useCharacterStore.getState().updateCharacter(existing.id, { name: 'After' })

    const state = useCharacterStore.getState()
    expect(state.activeCharacter?.name).toBe('After')
    expect(state.characters[0]?.name).toBe('Before')
    expect(state.hasUnsavedChanges()).toBe(true)
  })

  test('reconcileCharacter keeps a clean system correction synchronized and clean', async () => {
    const existing = makeCharacterFixture({ id: 'clean-reconciliation' })
    await useCharacterStore.setState({
      characters: [existing],
      activeCharacterId: existing.id,
      activeCharacter: existing,
      isActiveCharacterDirty: false,
    })

    await useCharacterStore.getState().reconcileCharacter(existing.id, {
      movement: { ...existing.movement, speeds: { walk: 35 } },
    })

    const state = useCharacterStore.getState()
    expect(state.activeCharacter?.movement.speeds.walk).toBe(35)
    expect(state.characters[0]?.movement.speeds.walk).toBe(35)
    expect(state.hasUnsavedChanges()).toBe(false)
  })

  test('reconcileCharacter never persists a system correction over an existing dirty draft', async () => {
    const existing = makeCharacterFixture({
      id: 'dirty-reconciliation',
      name: 'Persisted Name',
    })
    await useCharacterStore.setState({
      characters: [existing],
      activeCharacterId: existing.id,
      activeCharacter: existing,
      isActiveCharacterDirty: false,
    })
    useCharacterStore.getState().updateCharacter(existing.id, { name: 'Unsaved Name' })

    useCharacterStore.getState().reconcileCharacter(existing.id, {
      movement: { ...existing.movement, speeds: { walk: 35 } },
    })

    const state = useCharacterStore.getState()
    expect(state.activeCharacter?.name).toBe('Unsaved Name')
    expect(state.activeCharacter?.movement.speeds.walk).toBe(35)
    expect(state.characters[0]?.name).toBe('Persisted Name')
    expect(state.characters[0]?.movement.speeds.walk).toBe(30)
    expect(state.hasUnsavedChanges()).toBe(true)
  })

  test('saveActiveCharacter writes draft into persisted characters', async () => {
    const existing = makeCharacterFixture({ id: 'c2', name: 'Before Save' })
    await useCharacterStore.setState({
      characters: [existing],
      activeCharacterId: existing.id,
      activeCharacter: { ...existing, name: 'After Save' },
    })

    await useCharacterStore.getState().saveActiveCharacter()

    const state = useCharacterStore.getState()
    expect(state.characters[0]?.name).toBe('After Save')
    expect(state.hasUnsavedChanges()).toBe(false)
  })

  test('keeps an edit dirty when save and update occur in the same millisecond', async () => {
    vi.useFakeTimers()
    const savedAt = new Date('2026-09-13T12:00:00.000Z')
    vi.setSystemTime(savedAt)
    const existing = makeCharacterFixture({
      id: 'same-millisecond',
      name: 'Before Save',
      lastModified: '2026-01-01T00:00:00.000Z',
    })
    await useCharacterStore.setState({
      characters: [existing],
      activeCharacterId: existing.id,
      activeCharacter: existing,
      isActiveCharacterDirty: false,
    })

    await useCharacterStore.getState().saveActiveCharacter()
    expect(useCharacterStore.getState().characters[0]?.lastModified).toBe(savedAt.toISOString())
    useCharacterStore.getState().updateCharacter(existing.id, { name: 'After Save' })

    expect(useCharacterStore.getState().activeCharacter?.lastModified).toBe(
      useCharacterStore.getState().characters[0]?.lastModified,
    )
    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
    vi.useRealTimers()
  })

  test('keeps the draft dirty until the durable save finishes', async () => {
    const existing = makeCharacterFixture({ id: 'pending-save', name: 'Before' })
    const draft = { ...existing, name: 'After' }
    await useCharacterStore.setState({
      characters: [existing],
      activeCharacterId: existing.id,
      activeCharacter: draft,
      isActiveCharacterDirty: true,
    })
    let finishWrite: (() => void) | undefined
    storageMocks.setItem.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishWrite = resolve
        }),
    )

    const save = useCharacterStore.getState().saveActiveCharacter()
    await vi.waitFor(() => expect(finishWrite).toBeTypeOf('function'))

    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(true)
    finishWrite?.()
    await save
    expect(useCharacterStore.getState().characters[0]?.name).toBe('After')
    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
  })

  test('preserves the saved snapshot and dirty draft when durable persistence fails', async () => {
    const existing = makeCharacterFixture({ id: 'failed-save', name: 'Before' })
    const draft = { ...existing, name: 'After' }
    await useCharacterStore.setState({
      characters: [existing],
      activeCharacterId: existing.id,
      activeCharacter: draft,
      isActiveCharacterDirty: true,
    })
    storageMocks.setItem.mockRejectedValueOnce(
      new DOMException('Storage full', 'QuotaExceededError'),
    )

    await expect(useCharacterStore.getState().saveActiveCharacter()).rejects.toMatchObject({
      name: 'QuotaExceededError',
    })

    const state = useCharacterStore.getState()
    expect(state.characters[0]?.name).toBe('Before')
    expect(state.activeCharacter?.name).toBe('After')
    expect(state.hasUnsavedChanges()).toBe(true)

    await useCharacterStore.getState().saveActiveCharacter()
    expect(useCharacterStore.getState().characters[0]?.name).toBe('After')
    expect(useCharacterStore.getState().hasUnsavedChanges()).toBe(false)
  })

  test('does not clear an edit made while a save is pending', async () => {
    const existing = makeCharacterFixture({ id: 'edit-during-save', name: 'Before' })
    await useCharacterStore.setState({
      characters: [existing],
      activeCharacterId: existing.id,
      activeCharacter: existing,
      isActiveCharacterDirty: false,
    })
    const updateRace = (raceName: string, name: string) => {
      const store = useCharacterStore.getState()
      const opening = store.activeCharacter!
      const change = applyRaceSelectionCommand(
        opening,
        opening.provenance,
        { name: raceName, source: 'PHB', size: ['M'] },
        undefined,
        0,
        () => [],
      )
      store.updateCharacter(existing.id, {
        ...change.characterPatch,
        provenance: change.provenanceUpdate,
        name,
      })
    }
    updateRace('Dwarf', 'Saving')
    const draft = useCharacterStore.getState().activeCharacter!
    const [firstChange] = useCharacterStore.getState().getDraftHistory(draft) ?? []
    expect(firstChange).toMatchObject({ kind: 'origin-race', after: { parent: { name: 'Dwarf' } } })
    let finishWrite: (() => void) | undefined
    storageMocks.setItem.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishWrite = resolve
        }),
    )

    const save = useCharacterStore.getState().saveActiveCharacter()
    await vi.waitFor(() => expect(finishWrite).toBeTypeOf('function'))
    updateRace('Elf', 'Edited Again')
    finishWrite?.()
    await save

    const state = useCharacterStore.getState()
    expect(state.characters[0]?.name).toBe('Saving')
    expect(state.activeCharacter?.name).toBe('Edited Again')
    expect(state.hasUnsavedChanges()).toBe(true)
    expect(state.characters[0]?.history?.entries).toEqual([{ ...firstChange, order: 1 }])
    expect(state.getDraftHistory(state.activeCharacter!)).toEqual([
      expect.objectContaining({
        kind: 'origin-race',
        after: { parent: { name: 'Elf', source: 'PHB' } },
      }),
    ])
  })

  test('updateCharacter updates non-active character directly', async () => {
    const a = makeCharacterFixture({ id: 'c3', name: 'A' })
    const b = makeCharacterFixture({ id: 'c4', name: 'B' })
    await useCharacterStore.setState({
      characters: [a, b],
      activeCharacterId: a.id,
      activeCharacter: a,
    })

    await useCharacterStore.getState().updateCharacter(b.id, { name: 'B2' })

    const state = useCharacterStore.getState()
    expect(state.characters.find((c) => c.id === 'c4')?.name).toBe('B2')
    expect(state.activeCharacter?.name).toBe('A')
  })

  test('setActiveCharacter hydrates activeCharacter from characters list', async () => {
    const a = makeCharacterFixture({ id: 'c5', name: 'Pick Me' })
    await useCharacterStore.setState({
      characters: [a],
      activeCharacterId: null,
      activeCharacter: null,
    })

    useCharacterStore.getState().setActiveCharacter('c5')

    expect(useCharacterStore.getState().activeCharacter?.name).toBe('Pick Me')
  })

  test('updateActiveCharacterDetails merges details object', async () => {
    const existing = makeCharacterFixture({
      id: 'c6',
      details: { alignment: 'Neutral', personality: 'Calm' },
    })
    await useCharacterStore.setState({
      characters: [existing],
      activeCharacterId: existing.id,
      activeCharacter: existing,
    })

    useCharacterStore.getState().updateActiveCharacterDetails({ alignment: 'Chaotic Good' })

    expect(useCharacterStore.getState().activeCharacter?.details).toEqual({
      alignment: 'Chaotic Good',
      personality: 'Calm',
    })
  })

  test('deleteCharacter clears active selection when deleting active id', async () => {
    const existing = makeCharacterFixture({ id: 'c7' })
    await useCharacterStore.setState({
      characters: [existing],
      activeCharacterId: existing.id,
      activeCharacter: existing,
    })

    await useCharacterStore.getState().deleteCharacter(existing.id)

    const state = useCharacterStore.getState()
    expect(state.characters).toHaveLength(0)
    expect(state.activeCharacterId).toBeNull()
    expect(state.activeCharacter).toBeNull()
  })

  test('persist rehydrate durably quarantines unsupported characters until acknowledgment', async () => {
    const persisted = {
      ...makeCharacterFixture({ id: 'c8', name: 'Persisted' }),
      schemaVersion: V1_0_CHARACTER_SCHEMA_VERSION - 1,
    }

    storageMocks.getItem.mockResolvedValueOnce({
      state: { characters: [persisted], unsupportedCharacters: [] },
      version: 0,
    })
    storageMocks.setItem.mockClear()
    const subscriber = vi.fn()
    const unsubscribe = useCharacterStore.subscribe(subscriber)
    await useCharacterStore.persist.rehydrate()

    const state = useCharacterStore.getState()
    expect(state.characters).toEqual([])
    expect(state.activeCharacterId).toBeNull()
    expect(state.activeCharacter).toBeNull()
    expect(state.unsupportedCharacters).toEqual([persisted])
    expect(subscriber).toHaveBeenCalled()
    const quarantined = {
      state: { characters: [], unsupportedCharacters: [persisted] },
      version: 0,
    }
    await vi.waitFor(() =>
      expect(storageMocks.setItem).toHaveBeenCalledExactlyOnceWith(
        'character-storage',
        quarantined,
      ),
    )
    storageMocks.getItem.mockResolvedValueOnce(quarantined)
    await useCharacterStore.persist.rehydrate()
    expect(useCharacterStore.getState().unsupportedCharacters).toEqual([persisted])
    expect(storageMocks.setItem).toHaveBeenCalledTimes(1)
    storageMocks.setItem.mockClear()
    await state.dismissUnsupportedCharacters()
    expect(useCharacterStore.getState().unsupportedCharacters).toEqual([])
    await vi.waitFor(() => expect(storageMocks.setItem).toHaveBeenCalled())
    expect(storageMocks.setItem).toHaveBeenLastCalledWith(
      'character-storage',
      expect.objectContaining({
        state: { characters: [], unsupportedCharacters: [] },
      }),
    )
    unsubscribe()
  })

  test('persist rehydrate quarantines malformed current-version characters', async () => {
    const malformed = {
      ...makeCharacterFixture({ id: 'malformed-current', name: 'Malformed Current' }),
      proficiencies: { armor: [] },
    }

    await useCharacterStore.setState({
      characters: [malformed as unknown as ReturnType<typeof makeCharacterFixture>],
      activeCharacterId: malformed.id,
      activeCharacter: malformed as unknown as ReturnType<typeof makeCharacterFixture>,
    })

    useCharacterStore.getState().finishCharacterHydration()

    const state = useCharacterStore.getState()
    expect(state.characters).toEqual([])
    expect(state.activeCharacterId).toBeNull()
    expect(state.activeCharacter).toBeNull()
    expect(state.unsupportedCharacters).toEqual([malformed])
  })

  test('persist partialize stores characters and the durable unsupported quarantine', async () => {
    const fixture = makeCharacterFixture({ id: 'persist-id', name: 'Persist' })
    await useCharacterStore.setState({
      characters: [fixture],
      activeCharacterId: fixture.id,
      activeCharacter: fixture,
    })

    const storeWithPersist = useCharacterStore as unknown as {
      persist: {
        getOptions: () => {
          partialize?: (state: {
            characters: (typeof fixture)[]
            unsupportedCharacters: unknown[]
          }) => {
            characters: (typeof fixture)[]
            unsupportedCharacters: unknown[]
          }
        }
      }
      getState: () => {
        characters: (typeof fixture)[]
        unsupportedCharacters: unknown[]
      }
    }

    const partialize = storeWithPersist.persist.getOptions().partialize
    expect(partialize).toBeTypeOf('function')

    const persisted = partialize?.(storeWithPersist.getState())
    expect(persisted).toEqual({ characters: [fixture], unsupportedCharacters: [] })
  })
})
