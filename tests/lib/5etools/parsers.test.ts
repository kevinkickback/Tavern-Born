import { describe, expect, test } from 'vitest'
import {
  buildSourcesList,
  parseClasses,
  parseClassFeatures,
  parseItemMasteries,
  parseItems,
  parseMagicVariants,
  parseOrganizations,
  parseRaces,
  parseSpells,
} from '@/lib/5etools/parsers'
import { extractProficiencyBlockNames } from '@/lib/5etools/proficiencyBlockNames'
import { getRaceTraits } from '@/lib/calculations/raceUtils'
import type { Class5e, Race5e } from '@/types/5etools'

describe('5etools/parsers', () => {
  test('parseRaces nests subraces by race name and source', () => {
    const races = parseRaces({
      race: [{ name: 'Elf', source: 'PHB' }],
      subrace: [{ name: 'High Elf', raceName: 'Elf', raceSource: 'PHB' }],
    }) as Array<{ subraces?: Array<{ name: string }> }>

    expect(races[0]?.subraces?.map((s) => s.name)).toEqual(['High Elf'])
  })

  test('uses structured race fields in place of repeated prose and preserves explicit features', () => {
    const speedFeature = {
      type: 'entries',
      name: 'Speed',
      entries: ['You leave no tracks on riverbanks.'],
      data: { isFeature: true },
    }
    const [race] = parseRaces({
      race: [
        {
          name: 'Test Race',
          source: 'PHB',
          size: ['M'],
          speed: 30,
          entries: [
            { type: 'entries', name: 'Age', entries: ['Age text.'] },
            { type: 'entries', name: 'Size', entries: ['Size text.'] },
            { type: 'entries', name: 'Speed', entries: ['Speed text.'] },
            speedFeature,
            { type: 'entries', name: 'Darkvision', entries: ['Darkvision text.'] },
          ],
        },
      ],
    }) as Race5e[]

    expect(race?.presentationEntries).toEqual([
      { type: 'entries', name: 'Age', entries: ['Age text.'] },
      speedFeature,
      { type: 'entries', name: 'Darkvision', entries: ['Darkvision text.'] },
    ])
    expect(getRaceTraits(race).map(({ name, entries }) => ({ name, entries }))).toEqual([
      { name: 'Speed', entries: ['You leave no tracks on riverbanks.'] },
      { name: 'Darkvision', entries: ['Darkvision text.'] },
    ])
  })

  test('parseRaces names unnamed base subraces as Default', () => {
    const races = parseRaces({
      race: [{ name: 'Human', source: 'PHB' }],
      subrace: [{ raceName: 'Human', raceSource: 'PHB', source: 'PHB' }],
    }) as Array<{ subraces?: Array<{ name: string }> }>

    expect(races[0]?.subraces?.map((s) => s.name)).toEqual(['Default'])
  })

  test.each([
    { declaredIntro: true, declaredFeatures: true },
    { declaredIntro: false, declaredFeatures: true },
    { declaredIntro: false, declaredFeatures: false },
  ])('parseClasses projects declared intro=$declaredIntro / features=$declaredFeatures', ({
    declaredIntro,
    declaredFeatures,
  }) => {
    const parsed = parseClasses({
      classFeature: [
        {
          name: 'Arcane Recovery',
          source: 'PHB',
          className: 'Wizard',
          classSource: 'PHB',
          level: 1,
          entries: ['feature text'],
        },
        {
          name: 'Arcane Tradition',
          source: 'PHB',
          className: 'Wizard',
          classSource: 'PHB',
          level: 2,
          entries: ['pick a subclass'],
        },
      ],
      class: [
        {
          name: 'Wizard',
          source: 'PHB',
          classFeatures: [
            'Arcane Recovery|Wizard||1',
            {
              classFeature: 'Arcane Tradition|Wizard||2',
              gainSubclassFeature: true,
            },
          ],
        },
      ],
      subclass: [
        {
          name: 'School of Abjuration',
          shortName: 'Abjuration',
          className: 'Wizard',
          classSource: 'PHB',
          source: 'PHB',
          subclassFeatures: [
            ...(declaredIntro ? ['School of Abjuration|Wizard||Abjuration||2'] : []),
            ...(declaredFeatures ? ['Arcane Ward|Wizard||Abjuration||2'] : []),
          ],
        },
      ],
      subclassFeature: [
        {
          name: 'School of Abjuration',
          subclassShortName: 'Abjuration',
          className: 'Wizard',
          classSource: 'PHB',
          level: 2,
          entries: ['intro text'],
        },
        {
          name: 'Arcane Ward',
          subclassShortName: 'Abjuration',
          className: 'Wizard',
          classSource: 'PHB',
          level: 2,
          entries: ['feature text'],
        },
      ],
    }) as Array<{
      subclasses?: Array<{
        shortName: string
        entries: unknown[]
        levelFeatures: Array<{ level: number; features: unknown[] }>
        subclassFeatureRefs?: Array<{
          name: string
          level?: number
          feature?: { entries?: unknown[] }
        }>
      }>
      classFeatureRefs?: Array<{
        name: string
        source?: string
        level?: number
        gainSubclassFeature?: boolean
        feature?: { entries?: unknown[] }
      }>
      isSpellcaster?: boolean
    }>

    const subclass = parsed[0]?.subclasses?.[0]
    expect(subclass?.shortName).toBe('Abjuration')
    expect(subclass?.entries).toEqual(declaredIntro ? ['intro text'] : [])
    expect(subclass?.levelFeatures?.some((l) => l.level === 2)).toBe(declaredFeatures)
    expect(subclass?.subclassFeatureRefs).toEqual(
      declaredFeatures
        ? expect.arrayContaining([
            expect.objectContaining({
              name: 'Arcane Ward',
              level: 2,
              feature: expect.objectContaining({ entries: ['feature text'] }),
            }),
          ])
        : [],
    )
    expect(parsed[0]?.classFeatureRefs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Arcane Recovery',
          source: 'PHB',
          level: 1,
          feature: expect.objectContaining({ entries: ['feature text'] }),
        }),
        expect.objectContaining({
          name: 'Arcane Tradition',
          source: 'PHB',
          level: 2,
          gainSubclassFeature: true,
        }),
      ]),
    )
    expect(parsed[0]?.isSpellcaster).toBe(false)
  })

  test('materializes copied subclasses for a revised parent class', () => {
    const parsed = parseClasses({
      class: [
        { name: 'Fighter', source: 'PHB' },
        { name: 'Fighter', source: 'XPHB' },
      ],
      subclass: [
        {
          name: 'Arcane Archer',
          shortName: 'Arcane Archer',
          source: 'XGE',
          className: 'Fighter',
          classSource: 'PHB',
          subclassFeatures: [
            'Arcane Archer|Fighter||Arcane Archer|XGE|3',
            'Magic Arrow|Fighter||Arcane Archer|XGE|7',
          ],
        },
        {
          name: 'Arcane Archer',
          shortName: 'Arcane Archer',
          source: 'XGE',
          className: 'Fighter',
          classSource: 'XPHB',
          _copy: {
            name: 'Arcane Archer',
            shortName: 'Arcane Archer',
            source: 'XGE',
            className: 'Fighter',
            classSource: 'PHB',
          },
        },
      ],
      subclassFeature: [
        {
          name: 'Arcane Archer',
          source: 'XGE',
          className: 'Fighter',
          classSource: 'PHB',
          subclassShortName: 'Arcane Archer',
          subclassSource: 'XGE',
          level: 3,
          entries: ['{@i Deploy Magical Effects Through Enchanted Ammunition}'],
        },
        {
          name: 'Magic Arrow',
          source: 'XGE',
          className: 'Fighter',
          classSource: 'PHB',
          subclassShortName: 'Arcane Archer',
          subclassSource: 'XGE',
          level: 7,
          entries: ['Magic Arrow details.'],
        },
      ],
    }) as Array<{
      source: string
      subclasses?: Array<{
        classSource?: string
        entries?: unknown[]
        subclassFeatureRefs?: Array<{ name: string; feature?: { entries?: unknown[] } }>
      }>
    }>

    const revisedFighter = parsed.find((classData) => classData.source === 'XPHB')
    const copiedSubclass = revisedFighter?.subclasses?.[0]

    expect(copiedSubclass?.classSource).toBe('XPHB')
    expect(copiedSubclass?.entries).toEqual([
      '{@i Deploy Magical Effects Through Enchanted Ammunition}',
    ])
    expect(copiedSubclass?.subclassFeatureRefs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Magic Arrow',
          feature: expect.objectContaining({ entries: ['Magic Arrow details.'] }),
        }),
      ]),
    )
  })

  test('parseItems combines item, itemGroup, and baseitem arrays', () => {
    const items = parseItems({
      item: [{ name: 'Rope' }],
      itemGroup: [{ name: 'Pack' }],
      baseitem: [{ name: 'Longsword' }],
    }) as Array<{ name: string }>

    expect(items.map((i) => i.name)).toEqual(['Rope', 'Pack', 'Longsword'])
  })

  test('parseMagicVariants preserves generic template metadata for reference', () => {
    const [variant] = parseMagicVariants([
      { name: '+1 Shield (*)', type: 'GV|XDMG', inherits: { source: 'XDMG', rarity: 'uncommon' } },
    ])
    expect(variant).toMatchObject({ name: '+1 Shield (*)', source: 'XDMG', rarity: 'uncommon' })
  })

  test('resolves structured magic-variant values in reference text', () => {
    const variants = parseMagicVariants([
      {
        name: '+1 Armor',
        type: 'GV|DMG',
        inherits: {
          source: 'DMG',
          bonusAc: '+1',
          entries: ['You have a {=bonusAc} bonus to AC.'],
        },
      },
      {
        name: '+2 Shield',
        type: 'GV|DMG',
        inherits: {
          source: 'DMG',
          bonusAc: '+2',
          entries: [{ type: 'entries', entries: ['Gain a {=bonusAc} bonus.'] }],
        },
      },
    ])

    expect(variants[0]?.entries).toEqual(['You have a +1 bonus to AC.'])
    expect(variants[1]?.entries).toEqual([{ type: 'entries', entries: ['Gain a +2 bonus.'] }])
  })

  test('uses finished variant reference text before inherited base-item templates', () => {
    const [variant] = parseMagicVariants([
      {
        name: 'Ammunition of Slaying',
        type: 'GV|DMG',
        entries: ['An arrow of slaying is a magic weapon.'],
        inherits: {
          source: 'DMG',
          entries: ['{=baseName/at} {=baseName/l} of slaying is a magic weapon.'],
        },
      },
    ])

    expect(variant?.entries).toEqual(['An arrow of slaying is a magic weapon.'])
  })

  test('marks unsupported magic-variant values without showing raw tokens', () => {
    const [variant] = parseMagicVariants([
      {
        name: 'Unresolved Variant',
        type: 'GV|TEST',
        inherits: { source: 'TEST', entries: ['Gain {=missing} to AC.'] },
      },
    ])
    expect(variant?.entries).toEqual(['Gain [value unavailable] to AC.'])
  })

  test('parseItemMasteries preserves data-driven mastery descriptions', () => {
    expect(
      parseItemMasteries({
        itemMastery: [{ name: 'Sap', source: 'XPHB', entries: ['Sap details'] }],
      }),
    ).toEqual([{ name: 'Sap', source: 'XPHB', entries: ['Sap details'] }])
  })

  test.each([
    { printing: 'EXT', requested: 'EXT', classSource: 'OLD', resolved: true },
    { printing: 'OTHER', requested: 'EXT', classSource: 'OLD', resolved: false },
    { printing: 'EXT', requested: '', classSource: 'OLD', resolved: true },
    { printing: 'OTHER', requested: '', classSource: 'OLD', resolved: false },
    { printing: 'EXT', requested: 'EXT', classSource: 'NEW', resolved: false },
  ])('subclass resolves its complete requested printing: $printing / $requested / $classSource', ({
    printing,
    requested,
    classSource,
    resolved,
  }) => {
    const parsed = parseClasses({
      class: [{ name: 'Test Class', source: 'NEW' }],
      subclass: [
        {
          name: 'Copied Path',
          shortName: 'Copied',
          source: 'EXT',
          className: 'Test Class',
          classSource: 'NEW',
          subclassFeatures: [`Copied|Test Class|OLD|Copied|EXT|6|${requested}`],
        },
      ],
      subclassFeature: [
        {
          name: 'Copied',
          source: printing,
          className: 'Test Class',
          classSource,
          subclassShortName: 'Copied',
          subclassSource: 'EXT',
          level: 6,
          entries: ['retained feature text'],
        },
      ],
    }) as Class5e[]

    expect(parsed[0]?.subclasses?.[0]?.subclassFeatureRefs?.[0]?.feature?.entries).toEqual(
      resolved ? ['retained feature text'] : undefined,
    )
    expect(parsed[0]?.subclasses?.[0]?.entries).toEqual(resolved ? ['retained feature text'] : [])
  })

  test.each([
    { classSources: ['OLD-A', 'OLD-B'] },
    { classSources: [null] },
  ])('rejects ambiguous or invalid copied-class sources: $classSources', ({ classSources }) => {
    const sharedFeature = {
      name: 'Retained Feature',
      source: 'EXT',
      className: 'Test Class',
      subclassShortName: 'Copied',
      subclassSource: 'EXT',
      level: 6,
    }
    const parsed = parseClasses({
      class: [{ name: 'Test Class', source: 'NEW' }],
      subclass: [
        {
          name: 'Copied Path',
          shortName: 'Copied',
          source: 'EXT',
          className: 'Test Class',
          classSource: 'NEW',
          subclassFeatures: ['Retained Feature|Test Class|NEW|Copied|EXT|6'],
        },
      ],
      subclassFeature: classSources.map((classSource) => ({
        ...sharedFeature,
        classSource,
        entries: ['candidate'],
      })),
    }) as Array<{
      subclasses?: Array<{
        subclassFeatureRefs?: Array<{ feature?: unknown }>
      }>
    }>

    expect(parsed[0]?.subclasses?.[0]?.subclassFeatureRefs?.[0]?.feature).toBeUndefined()
  })

  test('extractProficiencyBlockNames includes fixed keys, anyStandard, and choose count', () => {
    const names = extractProficiencyBlockNames([
      {
        common: true,
        choose: { count: 2 },
        anyStandard: 1,
      },
    ])

    expect(names).toContain('common')
    expect(names).toContain('choose 2')
    expect(names).toContain('any 1 standard')
  })

  test('buildSourcesList builds and sorts core sources with PHB before DMG', () => {
    const list = buildSourcesList(
      ['DMG', 'XPHB'],
      {
        book: [
          { id: 'DMG', name: 'Dungeon Master Guide', group: 'core' },
          { id: 'XPHB', name: 'Players Handbook', group: 'core' },
        ],
      },
      undefined,
      new Set(['XPHB']),
    )

    expect(list.map((s) => s.abbreviation)).toEqual(['XPHB', 'DMG'])
    expect(list[0]?.minimumRuleset).toBe('2024')
  })

  test('buildSourcesList matches mixed-case book and adventure IDs', () => {
    const sources = buildSourcesList(
      ['ROT', 'SLW', 'ToA', 'toa'],
      { book: [] },
      {
        adventure: [
          { id: 'RoT', source: 'RoT', name: 'The Rise of Tiamat', group: 'adventure' },
          { id: 'SLW', source: 'SLW', name: "Storm Lord's Wrath", group: 'adventure' },
          { id: 'ToA', source: 'ToA', name: 'Tomb of Annihilation', group: 'adventure' },
        ],
      },
    )

    expect(sources.map(({ abbreviation, name }) => [abbreviation, name])).toEqual([
      ['SLW', "Storm Lord's Wrath"],
      ['ROT', 'The Rise of Tiamat'],
      ['TOA', 'Tomb of Annihilation'],
    ])
  })

  test('buildSourcesList is deterministic for mixed dates and equal names', () => {
    const sources = ['U2', 'D1', 'U1', 'D2']
    const books = {
      book: [
        { id: 'U2', name: 'Shared Name', group: 'supplement' },
        { id: 'D1', name: 'Later Book', group: 'supplement', published: '2025-01-01' },
        { id: 'U1', name: 'Shared Name', group: 'supplement' },
        { id: 'D2', name: 'Earlier Book', group: 'supplement', published: '2023-01-01' },
      ],
    }

    const expected = ['D1', 'D2', 'U1', 'U2']
    expect(buildSourcesList(sources, books).map((source) => source.abbreviation)).toEqual(expected)
    expect(
      buildSourcesList([...sources].reverse(), books).map((source) => source.abbreviation),
    ).toEqual(expected)
  })

  test('parseSpells enriches classes and subclasses from generated lookup', () => {
    const spells = parseSpells(
      {
        spell: [{ name: 'Magic Missile', source: 'PHB', level: 1, school: 'E' }],
      },
      {
        sourceLookup: {
          phb: {
            'magic missile': {
              class: {
                PHB: {
                  Wizard: true,
                  Artificer: { definedInSource: 'TCE' },
                },
              },
              subclass: {
                PHB: {
                  Wizard: {
                    PHB: {
                      Evoker: { name: 'School of Evocation' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    ) as Array<{
      classes?: {
        fromClassList?: Array<{
          name: string
          source: string
          definedInSource?: string
        }>
        fromSubclass?: Array<{
          class: { name: string; source: string }
          subclass: { name: string; shortName: string; source: string }
        }>
      }
    }>

    expect(spells[0]?.classes?.fromClassList).toEqual(
      expect.arrayContaining([
        { name: 'Wizard', source: 'PHB' },
        { name: 'Artificer', source: 'PHB', definedInSource: 'TCE' },
      ]),
    )
    expect(spells[0]?.classes?.fromSubclass).toEqual(
      expect.arrayContaining([
        {
          class: { name: 'Wizard', source: 'PHB' },
          subclass: {
            name: 'School of Evocation',
            shortName: 'Evoker',
            source: 'PHB',
          },
        },
      ]),
    )
  })

  test('parseClassFeatures resolves refSubclassFeature entries with parsed feature data', () => {
    const data = {
      classFeature: [
        {
          name: 'Arcane Tradition',
          source: 'PHB',
          className: 'Wizard',
          classSource: 'PHB',
          level: 2,
          entries: [
            'You focus your arcane study.',
            {
              type: 'refSubclassFeature',
              subclassFeature: 'Arcane Ward|Wizard||Abjuration|PHB|2',
            },
          ],
        },
      ],
      subclassFeature: [
        {
          name: 'Arcane Ward',
          subclassShortName: 'Abjuration',
          className: 'Wizard',
          classSource: 'PHB',
          source: 'PHB',
          level: 2,
          entries: ['You can weave magic around yourself for protection.'],
        },
      ],
    }

    const missingPrinting = parseClassFeatures({
      ...data,
      subclassFeature: data.subclassFeature.map((feature) => ({ ...feature, source: 'TCE' })),
    }) as Array<{ entries: unknown[] }>
    expect(missingPrinting[0].entries[1]).toEqual(data.classFeature[0].entries[1])

    const features = parseClassFeatures(data) as Array<{
      name: string
      entries: unknown[]
    }>

    const arcTrad = features.find((f) => f.name === 'Arcane Tradition')
    expect(arcTrad).toBeTruthy()
    const ref = arcTrad?.entries.find(
      (e) => typeof e === 'object' && (e as { type?: string }).type === 'refSubclassFeature',
    ) as { feature?: { entries?: unknown[] } } | undefined
    expect(ref?.feature?.entries).toEqual(['You can weave magic around yourself for protection.'])
  })

  test('parseClassFeatures leaves entries unchanged when no subclassFeature records exist', () => {
    const data = {
      classFeature: [
        {
          name: 'Sneak Attack',
          source: 'PHB',
          className: 'Rogue',
          level: 1,
          entries: ['Once per turn, you can deal extra damage.'],
        },
      ],
    }
    const features = parseClassFeatures(data) as Array<{
      name: string
      entries: unknown[]
    }>
    expect(features[0]?.entries).toEqual(['Once per turn, you can deal extra damage.'])
  })

  test('parseOrganizations extracts faction descriptions from Faction Agent fluff', () => {
    const organizations = parseOrganizations({
      backgroundFluff: [
        {
          name: 'Faction Agent',
          source: 'SCAG',
          entries: [
            {
              type: 'entries',
              entries: [
                {
                  type: 'entries',
                  name: 'Factions of the Sword Coast',
                  entries: [
                    {
                      type: 'entries',
                      name: 'The Harpers',
                      entries: ['A secretive organization focused on knowledge and justice.'],
                    },
                    {
                      type: 'entries',
                      name: 'The Zhentarim',
                      entries: ['The Black Network seeks influence through covert operations.'],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    })

    expect(organizations).toEqual([
      {
        name: 'The Harpers',
        source: 'SCAG',
        description: 'A secretive organization focused on knowledge and justice.',
        imagePath: '/assets/images/factions/harpers-5e.webp',
      },
      {
        name: 'The Zhentarim',
        source: 'SCAG',
        description: 'The Black Network seeks influence through covert operations.',
        imagePath: '/assets/images/factions/zhentarim-5e-symbol.webp',
      },
    ])
  })

  test('parseRaces expands simple _versions into subraces', () => {
    const races = parseRaces({
      race: [
        {
          name: 'Elf',
          source: 'XPHB',
          entries: [
            { name: 'Darkvision', type: 'entries', entries: ['60 ft.'] },
            { name: 'Elven Lineage', type: 'entries', entries: ['Choose a lineage.'] },
          ],
          _versions: [
            {
              name: 'Elf; Drow Lineage',
              source: 'XPHB',
              darkvision: 120,
              additionalSpells: [{ known: { 1: ['dancing lights|xphb#c'] } }],
              _mod: {
                entries: {
                  mode: 'replaceArr',
                  replace: 'Elven Lineage',
                  items: { name: 'Elven Lineage (Drow)', type: 'entries', entries: ['Drow text'] },
                },
              },
            },
            {
              name: 'Elf; High Elf Lineage',
              source: 'XPHB',
              _mod: {
                entries: {
                  mode: 'replaceArr',
                  replace: 'Elven Lineage',
                  items: {
                    name: 'Elven Lineage (High Elf)',
                    type: 'entries',
                    entries: ['High Elf text'],
                  },
                },
              },
            },
          ],
        },
      ],
    }) as Array<{
      name: string
      subraces?: Array<{
        name: string
        source?: string
        darkvision?: number
        additionalSpells?: unknown[]
        _isVersion?: boolean
        entries?: unknown[]
      }>
    }>

    expect(races).toHaveLength(1)
    const elf = races[0]
    expect(elf.subraces).toHaveLength(2)
    expect(elf.subraces?.[0]?.name).toBe('Drow Lineage')
    expect(elf.subraces?.[0]?.darkvision).toBe(120)
    expect(elf.subraces?.[0]?.additionalSpells).toBeDefined()
    expect(elf.subraces?.[0]?._isVersion).toBe(true)
    expect(elf.subraces?.[1]?.name).toBe('High Elf Lineage')

    // Verify _mod was applied: Elven Lineage replaced with Drow-specific entry
    const drowEntries = elf.subraces?.[0]?.entries as Array<{ name?: string }>
    expect(drowEntries?.some((e) => e.name === 'Elven Lineage (Drow)')).toBe(true)
    expect(drowEntries?.some((e) => e.name === 'Elven Lineage')).toBe(false)
  })

  test('parseRaces expands template _versions with variable substitution', () => {
    const races = parseRaces({
      race: [
        {
          name: 'Dragonborn',
          source: 'XPHB',
          entries: [
            { name: 'Draconic Ancestry', type: 'entries', entries: ['Choose ancestry.'] },
            { name: 'Breath Weapon', type: 'entries', entries: ['You exhale {{damageType}}.'] },
          ],
          _versions: [
            {
              _abstract: {
                name: 'Dragonborn ({{color}})',
                source: 'XPHB',
                _mod: {
                  entries: [
                    { mode: 'removeArr', names: ['Draconic Ancestry'] },
                    {
                      mode: 'replaceArr',
                      replace: 'Breath Weapon',
                      items: {
                        name: 'Breath Weapon',
                        type: 'entries',
                        entries: ['You exhale {{damageType}} energy.'],
                      },
                    },
                  ],
                },
              },
              _implementations: [
                { _variables: { color: 'Black', damageType: 'Acid' }, resist: ['acid'] },
                { _variables: { color: 'Red', damageType: 'Fire' }, resist: ['fire'] },
              ],
            },
          ],
        },
      ],
    }) as Array<{
      subraces?: Array<{
        name: string
        resist?: string[]
        _isVersion?: boolean
        entries?: unknown[]
      }>
    }>

    const db = races[0]
    expect(db.subraces).toHaveLength(2)
    expect(db.subraces?.[0]?.name).toBe('Black')
    expect(db.subraces?.[0]?.resist).toEqual(['acid'])
    expect(db.subraces?.[0]?._isVersion).toBe(true)
    expect(db.subraces?.[1]?.name).toBe('Red')
    expect(db.subraces?.[1]?.resist).toEqual(['fire'])

    // Verify removeArr removed Draconic Ancestry
    const blackEntries = db.subraces?.[0]?.entries as Array<{ name?: string }>
    expect(blackEntries?.some((e) => e.name === 'Draconic Ancestry')).toBe(false)

    // Verify variable substitution in replacement text
    const breathWeapon = blackEntries?.find((e) => e.name === 'Breath Weapon') as {
      entries?: string[]
    }
    expect(breathWeapon?.entries?.[0]).toBe('You exhale Acid energy.')
  })

  test('parseRaces combines subrace entries with _versions', () => {
    const races = parseRaces({
      race: [{ name: 'Elf', source: 'PHB', entries: [] }],
      subrace: [{ name: 'High Elf', raceName: 'Elf', raceSource: 'PHB' }],
    }) as Array<{ subraces?: Array<{ name: string }> }>

    // Standard subraces still work
    expect(races[0]?.subraces?.map((s) => s.name)).toEqual(['High Elf'])
  })

  test('parseRaces handles race with no subraces and no _versions', () => {
    const races = parseRaces({
      race: [{ name: 'Human', source: 'PHB' }],
    }) as Array<{ subraces?: unknown[] }>

    expect(races[0]?.subraces).toBeUndefined()
  })
})
