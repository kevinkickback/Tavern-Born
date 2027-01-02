import { describe, expect, test } from 'vitest'
import { mergeClassToolProficiencies } from '@/lib/character/commands/classProficiencies'
import { applyClassGrants, applyClassSpellGrant, emptyProvenance } from '@/lib/provenance'
import { readFlatClassToolChoice, readFlatClassTools } from '@/lib/provenance/classTools'

const fighter = () => ({
  name: 'Fighter',
  source: 'PHB',
  proficiency: ['str', 'con'],
  startingProficiencies: {
    armor: ['light', 'medium', 'heavy', 'shields'],
    weapons: ['simple', 'martial'],
  },
  multiclassing: {
    proficienciesGained: {
      armor: ['light', 'medium', 'shields'],
      weapons: ['simple', 'martial'],
    },
  },
})

describe('provenance/applyClassGrants', () => {
  test('applies multiclass proficienciesGained when isMulticlassGrant is true', () => {
    const ledger = applyClassGrants(fighter(), undefined, emptyProvenance(), {
      isMulticlassGrant: true,
    })

    expect(ledger.proficiencies.armor.light?.length ?? 0).toBeGreaterThan(0)
    expect(ledger.proficiencies.armor.medium?.length ?? 0).toBeGreaterThan(0)
    expect(ledger.proficiencies.armor.shields?.length ?? 0).toBeGreaterThan(0)
    expect(ledger.proficiencies.armor.heavy).toBeUndefined()
    expect(ledger.proficiencies.weapons.simple?.length ?? 0).toBeGreaterThan(0)
    expect(ledger.proficiencies.weapons.martial?.length ?? 0).toBeGreaterThan(0)
    expect(ledger.proficiencies.savingThrows.str).toBeUndefined()
    expect(ledger.proficiencies.savingThrows.con).toBeUndefined()
  })

  test('applies starting proficiencies and saving throws for non-multiclass grants', () => {
    const ledger = applyClassGrants(fighter(), undefined, emptyProvenance())

    expect(ledger.proficiencies.armor.heavy?.length ?? 0).toBeGreaterThan(0)
    expect(ledger.proficiencies.savingThrows.str?.length ?? 0).toBeGreaterThan(0)
    expect(ledger.proficiencies.savingThrows.con?.length ?? 0).toBeGreaterThan(0)
  })

  test('does not grant class starting equipment for multiclass grants', () => {
    const ledger = applyClassGrants(
      {
        name: 'Fighter',
        source: 'PHB',
        multiclassing: {
          proficienciesGained: {
            armor: ['light'],
          },
        },
        startingEquipment: {
          defaultData: [
            {
              A: [{ item: '{@item chain mail|phb}' }],
            },
          ],
        },
      },
      undefined,
      emptyProvenance(),
      { isMulticlassGrant: true },
    )

    expect(Object.keys(ledger.equipment)).toHaveLength(0)
  })

  test('applies structured tool proficiency blocks and skill choices', () => {
    const ledger = applyClassGrants(
      {
        name: 'Bard',
        source: 'PHB',
        startingProficiencies: {
          toolProficiencies: [
            {
              anyMusicalInstrument: 3,
            },
          ],
          skills: {
            survival: true,
            choose: {
              from: ['arcana', 'history', 'performance'],
              count: 2,
            },
          },
        },
      },
      undefined,
      emptyProvenance(),
    )

    const musicChoice = ledger.choices.find((choice) => choice.domain === 'tools')
    expect(musicChoice).toBeTruthy()
    expect(musicChoice?.chooseCount).toBe(3)
    const flatTraining = {
      tools: [
        'None',
        "Smith's tools",
        'three {@item musical instrument|PHB|musical instruments} of your choice',
      ],
    }
    const flat = applyClassGrants(
      { name: 'Bard', source: 'PHB', startingProficiencies: flatTraining },
      undefined,
      emptyProvenance(),
    )
    expect(flat.choices).toMatchObject([
      { domain: 'tools', chooseCount: 3, optionPool: ['musical instrument'] },
    ])
    expect(Object.keys(flat.proficiencies.tools)).toEqual(["smith's tools"])
    expect(mergeClassToolProficiencies([], flatTraining)).toEqual(["Smith's tools"])
    const emptyStructured = { ...flatTraining, toolProficiencies: [] }
    expect(
      applyClassGrants(
        { name: 'Bard', startingProficiencies: emptyStructured },
        undefined,
        emptyProvenance(),
      ).choices,
    ).toEqual([])
    expect(mergeClassToolProficiencies([], emptyStructured)).toEqual([])
    const independent = applyClassGrants(
      {
        name: 'Bard',
        startingProficiencies: { tools: ['one musical instrument', 'one gaming set'] },
      },
      undefined,
      emptyProvenance(),
    )
    expect(independent.choices.map((choice) => choice.optionPool)).toEqual([
      ['musical instrument'],
      ['gaming set'],
    ])

    const union = applyClassGrants(
      {
        name: 'Guide',
        startingProficiencies: {
          tools: [
            'your choice of one artisan’s tools, gaming set, or thieves’ tools',
            'One of your choice',
          ],
        },
      },
      undefined,
      emptyProvenance(),
    )
    expect(
      union.choices.map(({ chooseCount, optionPool }) => ({ chooseCount, optionPool })),
    ).toEqual([
      { chooseCount: 1, optionPool: ["artisan's tools", 'gaming set', "thieves' tools"] },
      { chooseCount: 1, optionPool: ['tool'] },
    ])
    expect(
      readFlatClassToolChoice(
        'any one type of artisan’s tools or any one musical instrument of your choice',
      ),
    ).toEqual({ from: ["artisan's tools", 'musical instrument'], count: 1 })
    expect(readFlatClassToolChoice("one thieves' tools or one musical instrument")).toEqual({
      from: ["thieves' tools", 'musical instrument'],
      count: 1,
    })
    for (const text of [
      'two musical instruments or gaming sets of your choice',
      'one {@item any|PHB}',
      'one {@item anyArtisansTool|PHB}',
      'one {@item musical instrument|Other} or one gaming set',
      'one {@item musical instrument} or one gaming set',
      'one {@item thieves’ tools|PHB} or one musical instrument',
      'one musical instrument or one musical instrument',
      'one musical instrument or one artisan’s tools, in which you gain expertise',
    ]) {
      expect(readFlatClassToolChoice(text)).toBeUndefined()
      expect(readFlatClassTools([text]).choices).toEqual([])
    }
    expect(
      applyClassGrants(
        {
          name: 'Guide',
          startingProficiencies: {
            tools: ['one musical instrument or one gaming set'],
            toolProficiencies: [],
          },
        },
        undefined,
        emptyProvenance(),
      ).choices,
    ).toEqual([])
    const skillsChoice = ledger.choices.find((choice) => choice.domain === 'skills')
    expect(skillsChoice).toBeTruthy()
    expect(skillsChoice?.chooseCount).toBe(2)
    expect(skillsChoice?.optionPool).toEqual(expect.arrayContaining(['arcana', 'history']))
    expect(ledger.proficiencies.skills.survival).toMatchObject([
      { sourceType: 'class', sourceName: 'Bard', sourceRef: 'PHB', grantType: 'fixed' },
    ])
    const implicit = applyClassGrants(
      {
        name: 'Scholar',
        source: 'SETTING',
        startingProficiencies: {
          skills: [{ arcana: true, choose: { from: ['history', 'religion'] } }],
        },
      },
      undefined,
      emptyProvenance(),
    )
    expect(implicit.choices).toMatchObject([
      { domain: 'skills', chooseCount: 1, optionPool: ['history', 'religion'] },
    ])
    expect(Object.keys(implicit.proficiencies.skills)).toEqual(['arcana'])
    const multiclass = applyClassGrants(
      {
        name: 'Scholar',
        source: 'SETTING',
        startingProficiencies: { skills: [{ arcana: true }] },
        multiclassing: { proficienciesGained: { skills: [{ medicine: true }] } },
      },
      undefined,
      emptyProvenance(),
      { isMulticlassGrant: true },
    )
    expect(Object.keys(multiclass.proficiencies.skills)).toEqual(['medicine'])
    expect(multiclass.choices).toEqual([])
  })

  test('applyClassSpellGrant replaces existing class spell attribution for same class/source', () => {
    let ledger = emptyProvenance()

    ledger = applyClassSpellGrant(ledger, 'Wizard', 'PHB', 'Fireball', 'choice', {
      spellGrantedAtLevel: 5,
      spellAttributionMode: 'inferred-lowest-eligible',
    })

    ledger = applyClassSpellGrant(ledger, 'Wizard', 'PHB', 'Fireball', 'choice', {
      spellGrantedAtLevel: 3,
      spellAttributionMode: 'exact',
    })

    const tags = ledger.spells.fireball ?? []
    expect(tags).toHaveLength(1)
    expect(tags[0]).toMatchObject({
      sourceType: 'class',
      sourceName: 'Wizard',
      sourceRef: 'PHB',
      spellGrantedAtLevel: 3,
      spellAttributionMode: 'exact',
    })
  })

  test('applyClassSpellGrant keeps spell attribution from different sources', () => {
    let ledger = emptyProvenance()

    ledger = applyClassSpellGrant(ledger, 'Wizard', 'PHB', 'Shield', 'choice', {
      spellGrantedAtLevel: 1,
      spellAttributionMode: 'exact',
    })

    ledger = applyClassSpellGrant(ledger, 'Sorcerer', 'PHB', 'Shield', 'choice', {
      spellGrantedAtLevel: 1,
      spellAttributionMode: 'exact',
    })

    const tags = ledger.spells.shield ?? []
    expect(tags).toHaveLength(2)
    expect(tags.map((tag) => `${tag.sourceName}|${tag.sourceRef ?? ''}`)).toEqual(
      expect.arrayContaining(['Wizard|PHB', 'Sorcerer|PHB']),
    )
  })
})
