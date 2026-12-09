import { describe, expect, test } from 'vitest'
import { buildCreatureChoiceSummary, buildCreatureStatBlock } from '@/lib/5etools/creatureStatBlock'
import { getFeatureSourceDigest } from '@/lib/5etools/featureSourceAudit'
import {
  applyCompanionRuleOverrides,
  changeEarnedCompanionRule,
  editablePresetRules,
} from '@/lib/character/companionRules'
import type { Creature5e } from '@/types/5etools'

describe('buildCreatureStatBlock', () => {
  test('adapts classic 5etools creature fields into stat-block sections', () => {
    const model = buildCreatureStatBlock({
      name: 'Test Wolf',
      source: 'TEST',
      size: ['M'],
      type: { type: 'beast', tags: ['shapechanger'] },
      alignment: ['N'],
      ac: [{ ac: 13, from: ['natural armor'] }],
      hp: { average: 11, formula: '2d8 + 2' },
      speed: { walk: 40, fly: { number: 20, condition: 'while transformed' } },
      str: 12,
      dex: 15,
      con: 12,
      int: 3,
      wis: 12,
      cha: 6,
      save: { dex: '+4' },
      skill: { perception: '+3', stealth: '+4' },
      resist: [{ resist: ['bludgeoning', 'piercing'], note: 'from nonmagical attacks' }],
      senses: ['darkvision 60 ft.'],
      passive: 13,
      languages: [],
      cr: '1/4',
      trait: [{ name: 'Keen Hearing and Smell', entries: ['The wolf has advantage.'] }],
      action: [{ name: 'Bite', entries: ['{@atk mw} {@hit 4} to hit.'] }],
      environment: ['forest', 'grassland'],
    } as Creature5e)

    expect(model.subtitle).toBe('Medium beast (shapechanger), neutral')
    expect(model.core).toEqual([
      { label: 'Armor Class', value: '13 (natural armor)' },
      { label: 'Hit Points', value: '11 (2d8 + 2)' },
      { label: 'Speed', value: '40 ft., fly 20 ft. while transformed' },
    ])
    expect(model.abilities.find((ability) => ability.key === 'dex')).toMatchObject({
      score: 15,
      modifier: '+2',
    })
    expect(model.details).toContainEqual({ label: 'Saving Throws', value: 'Dex +4' })
    expect(model.details).toContainEqual({
      label: 'Damage Resistances',
      value: 'bludgeoning, piercing from nonmagical attacks',
    })
    expect(model.details).toContainEqual({
      label: 'Senses',
      value: 'darkvision 60 ft., passive Perception 13',
    })
    expect(model.details).toContainEqual({ label: 'Languages', value: '—' })
    expect(model.challenge).toBe('1/4')
    expect(model.sections.map((section) => section.title)).toEqual(['Traits', 'Actions'])
    expect(model.footer).toContainEqual({ label: 'Habitat', value: 'forest, grassland' })
  })

  test('normalizes 5etools spellcasting fields into renderable trait entries', () => {
    const model = buildCreatureStatBlock({
      name: 'Mage Beast',
      source: 'TEST',
      spellcasting: [
        {
          name: 'Innate Spellcasting',
          headerEntries: ['The beast uses Wisdom.'],
          will: ['{@spell detect magic}'],
          daily: { '1e': ['{@spell plane shift}'] },
          spells: {
            '0': { spells: ['{@spell light}'] },
            '1': { slots: 2, spells: ['{@spell cure wounds}'] },
          },
        },
      ],
    } as Creature5e)

    const traits = model.sections.find((section) => section.id === 'traits')
    expect(traits?.entries).toEqual([
      {
        type: 'item',
        name: 'Innate Spellcasting',
        entries: [
          'The beast uses Wisdom.',
          '{@b At will:} {@spell detect magic}',
          '{@b 1/day each:} {@spell plane shift}',
          '{@b Cantrips (at will):} {@spell light}',
          '{@b Level 1 (2 slots):} {@spell cure wounds}',
        ],
      },
    ])
  })

  test('builds compact companion facts without losing dynamic defenses or movement', () => {
    const summary = buildCreatureChoiceSummary({
      name: 'Beast of the Sky',
      source: 'TCE',
      size: ['S'],
      type: 'beast',
      ac: [{ special: '13 + PB (natural armor)' }],
      hp: { special: '4 + four times your ranger level' },
      speed: { walk: 10, fly: { number: 60, condition: '(while outdoors, in clear weather)' } },
      trait: [{ name: 'Flyby', entries: ["The beast doesn't provoke opportunity attacks."] }],
      action: [{ name: 'Shred', entries: ['Melee Weapon Attack.'] }],
    } as Creature5e)

    expect(summary).toMatchObject({
      subtitle: 'Small beast',
      armorClass: '13 + PB (natural armor)',
      hitPoints: '4 + four times your ranger level',
      speed: '10 ft., fly 60 ft. (while outdoors, in clear weather)',
      speedLines: ['10 ft.', 'fly 60 ft. (while outdoors, in clear weather)'],
      speedModes: ['walk', 'fly'],
      traits: [{ name: 'Flyby' }],
      actions: [{ name: 'Shred' }],
    })
  })

  test('edits structured spellcasting independently of an ordinary rule with the same name', () => {
    const creature: Creature5e = {
      name: 'Test Mage',
      source: 'TEST',
      bonus: [{ name: 'Spellcasting', entries: ['An ordinary bonus action.'] }],
      spellcasting: [
        {
          name: 'Spellcasting',
          displayAs: 'bonus',
          headerEntries: ['Uses Intelligence.'],
          will: [
            { entry: '{@spell light||Light}' },
            '{@spell guidance|XPHB|Guidance}',
            '{@spell shield|}',
            { entry: '{@spell sleep}', hidden: true },
          ],
          daily: { '1': ['{@spell mage armor}'] },
          hidden: ['daily'],
        },
      ],
    }
    const [structured, ordinary] = editablePresetRules(creature, 'bonusActions')
    expect(editablePresetRules(creature, 'traits')).toEqual([])
    const authoredEntries = [
      'Uses Intelligence.',
      '{@b At will:} {@spell light||Light}, {@spell guidance|XPHB|Guidance}, {@spell shield|}',
    ]
    expect(structured.entry.description).toBe(
      'Uses Intelligence.\n\n{@b At will:} {@spell light|PHB|Light}, {@spell guidance|XPHB|Guidance}, {@spell shield|PHB}',
    )
    expect(structured.original.sourceKey).toBe(
      `spell:${getFeatureSourceDigest(authoredEntries, false)}:0`,
    )
    const oldEdit = changeEarnedCompanionRule([], ordinary.original, null)
    const edits = changeEarnedCompanionRule(oldEdit, structured.original, {
      ...structured.entry,
      name: 'Arcane Training',
    })
    const renamed = applyCompanionRuleOverrides(creature, { bonusActions: { edits } })
    expect(renamed.spellcasting).toEqual([
      { ...(creature.spellcasting?.[0] as object), name: 'Arcane Training' },
    ])
    expect(buildCreatureStatBlock(renamed).sections).toEqual([
      {
        id: 'bonus-actions',
        title: 'Bonus Actions',
        intro: [],
        entries: [
          {
            type: 'item',
            name: 'Arcane Training',
            entries: authoredEntries,
          },
        ],
      },
    ])
    const changed = changeEarnedCompanionRule(edits, structured.original, {
      name: 'Arcane Training',
      description: 'Casts {@spell shield}.',
    })
    const updated = applyCompanionRuleOverrides(creature, { bonusActions: { edits: changed } })
    expect(buildCreatureStatBlock(updated).sections[0]?.entries).toEqual([
      { type: 'item', name: 'Arcane Training', entries: ['Casts {@spell shield}.'] },
    ])
    expect(editablePresetRules(creature, 'bonusActions')).toEqual([structured, ordinary])
  })

  test('retains generated spellcasting names when edits remove an earlier block', () => {
    const creature: Creature5e = {
      name: 'Test Mage',
      source: 'TEST',
      spellcasting: [
        { headerEntries: ['Casts {@spell light}.'] },
        { headerEntries: ['Casts {@spell guidance}.'] },
        { headerEntries: ['Casts {@spell mage armor}.'] },
      ],
    }
    const [first, second] = editablePresetRules(creature, 'traits')
    const removed = changeEarnedCompanionRule([], first.original, null)
    const edits = changeEarnedCompanionRule(removed, second.original, {
      ...second.entry,
      description: 'Casts {@spell shield}.',
    })
    const updated = applyCompanionRuleOverrides(creature, { traits: { edits } })

    expect(buildCreatureStatBlock(updated).sections[0]?.entries).toEqual([
      { type: 'item', name: 'Spellcasting 2', entries: ['Casts {@spell shield}.'] },
      { type: 'item', name: 'Spellcasting 3', entries: ['Casts {@spell mage armor}.'] },
    ])
  })
})
