import { existsSync, readFileSync } from 'node:fs'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, test } from 'vitest'
import { useCompanionMutations } from '@/hooks/character/useCompanionMutations'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { buildClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import { getCalculatedCompanionRoster } from '@/lib/character/companionDetails'
import {
  CharacterEditingContext,
  createCharacterEditingDraft,
} from '@/store/characterEditingContext'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Class5e, ClassFeature, Creature5e } from '@/types/5etools'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'

const rangerFile = 'data/class/class-ranger.json'
const drakeFile = 'data/bestiary/bestiary-ftd.json'

test.skipIf(!existsSync(rangerFile) || !existsSync(drakeFile))(
  'keeps earned mechanics guarded after catalog refresh and saves an independent cover in the same draft',
  () => {
    const rules = parseClassDocument(JSON.parse(readFileSync(rangerFile, 'utf8')))
    const beasts = JSON.parse(readFileSync(drakeFile, 'utf8')).monster as Creature5e[]
    const drake = beasts.find(({ name }) => name === 'Drake Companion')
    if (!drake) throw new Error('Missing the Drake Companion source fixture.')
    const gameData = makeGameDataFixture({
      classes: rules.classes as Class5e[],
      classFeatures: rules.classFeatures as ClassFeature[],
      creatures: [drake],
    })
    const character = makeCharacterFixture({
      originSystem: '2014',
      allowedSources: ['PHB', 'FTD'],
      classProgression: [
        {
          name: 'Ranger',
          source: 'PHB',
          levels: 3,
          subclass: 'Drakewarden',
          subclassSource: 'FTD',
        },
      ],
    })
    const calculation = createCharacterCalculationContext(character, {
      classChoiceClasses: gameData.classes,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(gameData),
    })
    const companion = getCalculatedCompanionRoster(calculation, character).managed.find(
      ({ name }) => name === 'Drake Companion',
    )
    if (!companion?.creature) throw new Error('The fixture must resolve the earned companion.')
    const draft = createCharacterEditingDraft(character)
    const globalCharacter = useCharacterStore.getState().activeCharacter
    const originalCatalog = useGameDataStore.getState().gameData
    useGameDataStore.setState({ gameData })
    const { result, unmount } = renderHook(() => useCompanionMutations(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <CharacterEditingContext.Provider value={draft}>
          {children}
        </CharacterEditingContext.Provider>
      ),
    })
    try {
      const opening = result.current.begin(character, calculation)
      act(() => useGameDataStore.setState({ gameData: { ...gameData, creatures: [] } }))
      expect(() =>
        result.current.save(opening, {
          id: companion.id,
          draft: { kind: 'earned', details: { overrides: { armorClass: 18 } } },
        }),
      ).toThrow('companion’s source changed')
      act(() => {
        result.current.save(opening, {
          id: companion.id,
          draft: { kind: 'earned', details: {} },
          cover: { assignment: 'drake' },
        })
      })
      expect(draft.getState().activeCharacter?.companionCovers).toEqual({ [companion.id]: 'drake' })
      expect(draft.getState().activeCharacter?.companionDetails).toBeUndefined()
      expect(useCharacterStore.getState().activeCharacter).toBe(globalCharacter)
    } finally {
      unmount()
      useGameDataStore.setState({ gameData: originalCatalog })
    }
  },
)
