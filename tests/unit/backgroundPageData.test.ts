import { describe, expect, test } from 'vitest'
import { parseBackgrounds } from '@/lib/5etools/parsers/basic'
import type { BackgroundAbilityData } from '@/lib/calculations/abilityScores'
import {
  applyBackgroundGrants,
  emptyProvenance,
  getPendingBackgroundAbilityRows,
} from '@/lib/provenance'
import { getBackgroundProficiencyDetails } from '@/pages/build/background/model/data'
import type { Background5e } from '@/types/5etools'

describe('getPendingBackgroundAbilityRows', () => {
  const options =
    'Choose 2 abilities from STR, DEX, CON (+2 and +1, one bonus per ability) or Choose 3 abilities from STR, DEX, CON (+1 each)'
  const abilityData: BackgroundAbilityData = {
    blocks: [
      {
        from: ['strength', 'dexterity', 'constitution'],
        weights: [2, 1],
      },
      {
        from: ['strength', 'dexterity', 'constitution'],
        weights: [1, 1, 1],
      },
    ],
  }

  test('builds a pending source row from parsed patterns until the assignment is complete', () => {
    expect(getPendingBackgroundAbilityRows(abilityData, 0, [])).toEqual([
      {
        itemName: options,
        category: 'Ability Bonuses',
        attribution: 'background',
        sourceTypes: ['background'],
        isPending: true,
      },
    ])
    expect(getPendingBackgroundAbilityRows(abilityData, 0, ['strength', ''])).toMatchObject([
      { itemName: 'Choose 1 more ability from DEX, CON (+1)', isPending: true },
    ])
    expect(getPendingBackgroundAbilityRows(abilityData, 0, ['strength', 'dexterity'])).toEqual([])
  })
})

test('summarizes a single tool pick across two authored categories with no item list', () => {
  const [background] = parseBackgrounds([
    {
      name: 'Far Traveler',
      source: 'SCAG',
      toolProficiencies: [{ choose: { from: ['musical instrument', 'gaming set'], count: 1 } }],
    },
  ]) as Background5e[]
  const rules = applyBackgroundGrants(background, emptyProvenance())
  const details = getBackgroundProficiencyDetails(background, rules).tools
  expect(details.badges.map(({ label }) => label)).toEqual([
    'Choose 1 musical instrument or gaming set',
  ])
  expect(details.choices).toEqual([])
})

test('keeps separate tool offers that have identical wording', () => {
  const background = {
    name: 'House Agent',
    source: 'ERLW',
    toolProficiencies: [{ anyMusicalInstrument: true }, { anyMusicalInstrument: true }],
  }
  const rules = applyBackgroundGrants(background, emptyProvenance())
  const { badges } = getBackgroundProficiencyDetails(background, rules).tools
  expect(badges.map(({ label }) => label)).toEqual([
    'Choose 1 musical instrument',
    'Choose 1 musical instrument',
  ])
  expect(new Set(badges.map(({ id }) => id)).size).toBe(2)
})
