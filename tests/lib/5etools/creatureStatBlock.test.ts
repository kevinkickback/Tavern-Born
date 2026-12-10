import { describe, expect, test } from 'vitest'
import { buildCreatureChoiceSummary, buildCreatureStatBlock } from '@/lib/5etools/creatureStatBlock'
import { getFeatureSourceDigest } from '@/lib/5etools/featureSourceAudit'
import { getCompanionPreset } from '@/lib/character/companionPresets'
import {
  applyCompanionRuleOverrides,
  changeEarnedCompanionRule,
  companionRuleTemplates,
  editablePresetRules,
  splitCompanionRuleName,
} from '@/lib/character/companionRules'
import type { Creature5e } from '@/types/5etools'

describe('companion rule templates', () => {
  test.each([
    '2014',
    '2024',
  ] as const)('offers six source-free templates per section in %s', (edition) => {
    for (const section of ['actions', 'traits', 'bonusActions', 'reactions'] as const) {
      const templates = companionRuleTemplates(edition, section)
      expect(templates).toHaveLength(6)
      expect(new Set(templates.map(({ key }) => key)).size).toBe(6)
      for (const { label, entry } of templates) {
        expect(label).toBe(entry.name)
        expect(entry.description).not.toBe('')
      }
    }
  })

  test('includes only unique inherited names in the matching section and retains their prose', () => {
    const wolf = getCompanionPreset('2014:wolf').creature
    const traits = companionRuleTemplates('2014', 'traits', wolf)
    expect(
      traits.filter(({ entry }) => entry.name === 'Pack Tactics').map(({ label }) => label),
    ).toEqual(['Pack Tactics'])
    expect(traits).toContainEqual(
      expect.objectContaining({
        label: 'Keen Hearing and Smell · Wolf',
        entry: expect.objectContaining({
          description: expect.stringMatching(/Wisdom.*Perception/),
        }),
      }),
    )

    const creature: Creature5e = {
      name: 'Sentinel',
      source: 'TEST',
      bonus: [{ name: 'Quick Step', entries: ['The sentinel moves 10 feet.'] }],
      reaction: [
        { name: 'parry', entries: ['The sentinel adds 4 to its armor class.'] },
        { name: 'Warning Snap', entries: ['The sentinel snaps at the attacker.'] },
      ],
    }
    expect(
      companionRuleTemplates('2024', 'bonusActions', creature).map(({ label }) => label),
    ).toContain('Quick Step · Sentinel')
    const reactions = companionRuleTemplates('2024', 'reactions', creature)
    expect(reactions.map(({ label }) => label)).not.toContain('parry · Sentinel')
    expect(reactions).toContainEqual(
      expect.objectContaining({
        label: 'Warning Snap · Sentinel',
        entry: { name: 'Warning Snap', description: 'The sentinel snaps at the attacker.' },
      }),
    )
  })
})

test('keeps formatted heading words and separates recharge without merging source variants', () => {
  const original = '{@b {@i Arcane Ward}} (When hit; {@recharge})'
  expect(splitCompanionRuleName(original)).toEqual({
    label: 'Arcane Ward (When hit)',
    suffix: ' {@recharge}',
  })
  expect(splitCompanionRuleName('{@spell shield|PHB|Ward}')).toEqual({
    label: 'Ward',
    suffix: '',
  })
  const names = ['Arcane Ward {@recharge 4}', 'Arcane Ward {@recharge 5}']
  const creature: Creature5e = {
    name: 'Sentinel',
    source: 'TEST',
    reaction: names.map((name) => ({ name, entries: ['The sentinel blocks the attack.'] })),
  }
  const variants = companionRuleTemplates('2024', 'reactions', creature).filter(
    ({ label }) => label === 'Arcane Ward · Sentinel',
  )
  expect(variants.map(({ entry }) => entry.name)).toEqual(names)
  expect(new Set(variants.map(({ key }) => key)).size).toBe(2)
})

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
    expect(structured.entry.description).toBe(authoredEntries.join('\n\n'))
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
    const replacement = {
      name: 'Arcane Training',
      description: 'Casts {@spell shield|PHB}.',
    }
    const changed = changeEarnedCompanionRule(edits, structured.original, replacement)
    expect(editablePresetRules(creature, 'bonusActions', changed)[0]?.entry).toEqual(replacement)
    const updated = applyCompanionRuleOverrides(creature, { bonusActions: { edits: changed } })
    expect(buildCreatureStatBlock(updated).sections[0]?.entries).toEqual([
      { type: 'item', name: replacement.name, entries: [replacement.description] },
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
