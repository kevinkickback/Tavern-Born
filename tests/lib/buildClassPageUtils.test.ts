import { describe, expect, test } from 'vitest'
import { buildFeatModalFeats } from '@/lib/calculations/featChoices'
import { getCharacterClassEntries } from '@/lib/characterUtils'
import {
  buildLevelsToShow,
  countTotalAsiAcrossClasses,
  filterClassSpells,
  getAsiFeatSlots,
} from '@/pages/build/class/model/pageUtils'
import type { Class5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeClassFixture } from '../fixtures/gameDataFixtures'

function makeLookup(classes: Class5e[]): {
  byKey: Record<string, Class5e | undefined>
} {
  const byKey: Record<string, Class5e | undefined> = {}
  for (const cls of classes) {
    byKey[`${cls.name}|${cls.source ?? ''}`] = cls
  }
  return { byKey }
}

describe('buildClassPageUtils', () => {
  test('getCharacterClassEntries uses classProgression when present', () => {
    const character = makeCharacterFixture({
      classProgression: [
        { name: 'Fighter', source: 'PHB', levels: 3 },
        { name: 'Wizard', source: 'PHB', levels: 2 },
      ],
    })

    expect(getCharacterClassEntries(character)).toEqual(character.classProgression)
  })

  test('countTotalAsiAcrossClasses sums ASI levels across multiclass progression', () => {
    const character = makeCharacterFixture({
      classProgression: [
        { name: 'Fighter', source: 'PHB', levels: 6 },
        { name: 'Wizard', source: 'PHB', levels: 4 },
      ],
    })

    const fighter = makeClassFixture({
      name: 'Fighter',
      source: 'PHB',
      classFeatureRefs: [
        {
          ref: '',
          name: 'Ability Score Improvement',
          className: 'Fighter',
          level: 4,
        },
        {
          ref: '',
          name: 'Ability Score Improvement',
          className: 'Fighter',
          level: 6,
        },
        {
          ref: '',
          name: 'Ability Score Improvement',
          className: 'Fighter',
          level: 8,
        },
      ],
    })
    const wizard = makeClassFixture({
      name: 'Wizard',
      source: 'PHB',
      classFeatureRefs: [
        {
          ref: '',
          name: 'Ability Score Improvement',
          className: 'Wizard',
          level: 4,
        },
      ],
    })

    const { byKey } = makeLookup([fighter, wizard])

    expect(
      countTotalAsiAcrossClasses({
        classProgression: getCharacterClassEntries(character),
        character,
        classLookup: byKey,
      }),
    ).toBe(3)
  })

  test('lists earned ASI feat slots with their exact class and availability', () => {
    const character = makeCharacterFixture({
      classProgression: [{ name: 'Fighter', source: 'PHB', levels: 8 }],
      asiChoices: [
        {
          id: 'asi-fighter-4',
          className: 'Fighter',
          classSource: 'PHB',
          level: 4,
          abilityChanges: { strength: 2 },
        },
      ],
    }) as Character

    const fighter = makeClassFixture({
      name: 'Fighter',
      source: 'PHB',
      classFeatureRefs: [
        {
          ref: '',
          name: 'Ability Score Improvement',
          className: 'Fighter',
          level: 4,
        },
        {
          ref: '',
          name: 'Ability Score Improvement',
          className: 'Fighter',
          level: 6,
        },
        {
          ref: '',
          name: 'Ability Score Improvement',
          className: 'Fighter',
          level: 8,
        },
      ],
    })
    expect(getAsiFeatSlots(character, getCharacterClassEntries(character), [fighter])).toEqual([
      { className: 'Fighter', classSource: 'PHB', classLevel: 4, available: false },
      { className: 'Fighter', classSource: 'PHB', classLevel: 6, available: true },
      { className: 'Fighter', classSource: 'PHB', classLevel: 8, available: true },
    ])
  })

  test('buildLevelsToShow merges feature, asi, subclass, spell, and progression trigger levels', () => {
    const levels = buildLevelsToShow({
      featureLevels: [1, 3, 9],
      asiLevels: [4, 8, 12],
      subclassLevel: 3,
      viewingClassLevel: 8,
      spellChoicesByLevel: new Map([
        [1, { cantrips: 2 }],
        [5, { spells: 2 }],
      ]),
      classChoiceLevels: [2, 8, 10],
    })

    expect(levels).toEqual([1, 2, 3, 4, 5, 8])
  })

  test('buildFeatModalFeats keeps available feats and appends selected missing feats', () => {
    const merged = buildFeatModalFeats({
      availableFeats: [
        { name: 'Alert', source: 'PHB', entries: [] },
        { name: 'Lucky', source: 'PHB', entries: [] },
      ],
      selectedFeats: [
        { name: 'Alert', source: 'PHB' },
        { name: 'Custom Feat', source: 'HOMEBREW' },
      ],
      createFallback: (selected) => ({
        name: selected.name,
        source: selected.source,
        entries: [],
      }),
    })

    expect(merged.map((feat) => `${feat.name}|${feat.source}`)).toEqual([
      'Alert|PHB',
      'Lucky|PHB',
      'Custom Feat|HOMEBREW',
    ])
  })

  test('feat picker fallback matching retains complete fields and recognizes case refresh', () => {
    const first = { name: 'Training|HB', source: 'One', entries: [] }
    const second = { name: 'Training', source: 'HB|One', entries: [] }
    const merged = buildFeatModalFeats({
      availableFeats: [second],
      selectedFeats: [{ ...second, name: ' training ', source: ' hb|one ' }, first],
      createFallback: (selected) => ({ ...selected, entries: [] }),
    })
    expect(merged).toEqual([second, first])
  })

  test('filterClassSpells keeps only matching class spells', () => {
    const spells = [
      {
        name: 'Magic Missile',
        classes: { fromClassList: [{ name: 'Wizard' }] },
      },
      {
        name: 'Cure Wounds',
        classes: { fromClassList: [{ name: 'Cleric' }] },
      },
      {
        name: 'Universal Spell',
        classes: { fromClassList: [] },
      },
    ]

    expect(filterClassSpells(spells, 'Wizard').map((spell) => spell.name)).toEqual([
      'Magic Missile',
    ])
  })
})
