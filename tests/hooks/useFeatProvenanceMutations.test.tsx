import { readFileSync } from 'node:fs'
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, test } from 'vitest'
import { useFeatProvenanceMutations } from '@/hooks/character/useFeatProvenanceMutations'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { replaceBonusFeatSelectionsCommand } from '@/lib/character/commands/featCommands'
import { applyFeatGrantBlocks } from '@/lib/provenance'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Feat5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeGameDataFixture, makeSpellFixture } from '../fixtures/gameDataFixtures'

const guidance = makeSpellFixture({ name: 'Guidance', source: 'XPHB', level: 0, school: 'D' })

describe('useFeatProvenanceMutations bonus feats', () => {
  beforeEach(() => {
    const data = makeGameDataFixture({
      feats: [
        ...(JSON.parse(readFileSync('tests/fixtures/skilledFeatSources.json', 'utf8')) as Feat5e[]),
        {
          name: 'Spell Training',
          source: 'XPHB',
          additionalSpells: [
            { name: 'Cleric Spells', known: { _: [{ choose: 'level=0|class=Cleric' }] } },
          ],
        },
      ],
      spells: [guidance],
    })
    data.lookups = buildGameDataLookups(data)
    useGameDataStore.setState({ gameData: data })
    const initial = makeCharacterFixture()
    const selected = replaceBonusFeatSelectionsCommand(initial, initial.provenance, [
      { name: 'Skilled', source: 'PHB' },
    ])
    const character = characterPersistenceSchema.parse({
      ...initial,
      ...selected.characterPatch,
      provenance: selected.provenanceUpdate,
    })
    useCharacterStore.setState({
      characters: [character],
      activeCharacterId: character.id,
      activeCharacter: character,
    })
  })

  test('persists options and retracts their grants when the bonus feat is removed', () => {
    const { result } = renderHook(() => useFeatProvenanceMutations())

    act(() => {
      result.current.editFeatWithOptions(
        { name: 'Skilled', source: 'PHB', selectionKind: 'bonus' },
        {},
        { skills: ['Arcana'] },
      )
    })

    let updated = useCharacterStore.getState().activeCharacter
    expect(updated?.specialFeats?.[0].options).toEqual({
      skills: ['Arcana'],
    })
    expect(updated?.proficiencies.skills).toEqual(['arcana'])
    expect(updated?.provenance?.proficiencies.skills.arcana).toHaveLength(1)

    act(() => {
      result.current.replaceBonusFeatSelections([{ name: 'Skilled', source: 'PHB' }])
    })

    updated = useCharacterStore.getState().activeCharacter
    expect(updated?.specialFeats?.[0].options).toEqual({
      skills: ['Arcana'],
    })

    act(() => {
      result.current.replaceBonusFeatSelections([])
    })

    updated = useCharacterStore.getState().activeCharacter
    expect(updated?.specialFeats).toEqual([])
    expect(updated?.proficiencies.skills).toEqual([])
    expect(updated?.proficiencies.expertise).toEqual([])
    expect(updated?.provenance?.proficiencies.skills.arcana).toBeUndefined()
  })

  test('persists fixed feat options without adding a normal or bonus feat', () => {
    const { result } = renderHook(() => useFeatProvenanceMutations())
    const initial = useCharacterStore.getState().activeCharacter!
    const target = { name: 'Spell Training', source: 'XPHB', grantVariant: 'cleric' }
    act(() =>
      result.current.editFeatWithOptions(target, {}, { spellcastingClass: 'Cleric Spells' }),
    )
    expect(useCharacterStore.getState().activeCharacter).toBe(initial)
    act(() => {
      useCharacterStore.setState({
        activeCharacter: {
          ...initial,
          provenance: applyFeatGrantBlocks(
            initial.provenance,
            [{ 'Spell Training; cleric|XPHB': true }],
            'background',
            initial.background,
            initial.backgroundSource,
          ),
        },
      })
    })
    act(() => {
      result.current.editFeatWithOptions(
        target,
        {},
        {
          spellcastingClass: 'Cleric Spells',
          spells: ['Guidance|XPHB'],
        },
        [guidance],
      )
    })

    const updated = useCharacterStore.getState().activeCharacter
    expect(updated?.feats).toEqual([])
    expect(updated?.specialFeats).toHaveLength(1)
    expect(updated?.fixedFeatOptions?.['spell training|xphb|cleric']).toEqual({
      spellcastingClass: 'Cleric Spells',
      spells: ['Guidance|XPHB'],
    })
    expect(updated?.provenance?.spells.guidance?.[0]).toMatchObject({
      sourceType: 'feat',
      sourceName: 'Spell Training; cleric',
    })
  })
})
