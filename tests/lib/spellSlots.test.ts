import { describe, expect, test, vi } from 'vitest'
import {
  getParsedClassSpellSlotProgression,
  readNativeClassSpellSlotTable,
} from '@/lib/5etools/classSpellSlotTable'
import {
  casterProgressionToFull,
  getCasterLevelContribution,
  getEffectiveCasterProgression,
  getEffectiveSpellcastingAbility,
  getMaxSpellLevelForClassLevel,
  getSpellSlotsFromClassData,
  getStandardSpellSlotProvider,
  getStandardSpellSlotsFromClassData,
  mergeSpellSlots,
  validateParsedSpellSlotProgressions,
} from '@/lib/calculations/spellSlots'
import { makeClassFixture } from '../fixtures/gameDataFixtures'

describe('spellSlots', () => {
  test('standard provider selection preserves Wizard priority, source, fallback order and input', () => {
    const cleric = makeClassFixture({
      name: 'Cleric',
      source: 'PHB',
      classTableGroups: [{ rowsSpellProgression: [[2]] }],
    })
    const druid = { ...cleric, name: 'Druid' }
    const wizard = { ...cleric, name: ' WIZARD ' }
    const revisedWizard = { ...wizard, source: 'XPHB' }
    const classes = [druid, cleric, revisedWizard, wizard]
    const before = JSON.stringify(classes)
    expect(getStandardSpellSlotProvider(classes, 1, '2014')?.classData).toBe(wizard)
    expect(getStandardSpellSlotProvider(classes, 1, '2024')?.classData).toBe(revisedWizard)
    expect(getStandardSpellSlotProvider([druid, cleric], 1, '2014')?.classData).toBe(druid)
    const missing = { ...wizard, classTableGroups: [] }
    expect(getStandardSpellSlotProvider([missing, cleric], 1, '2014')?.classData).toBe(cleric)
    expect(getStandardSpellSlotProvider([revisedWizard], 1, '2014')).toBeNull()
    expect(JSON.stringify(classes)).toBe(before)
  })

  test('reads native slot columns without bypassing explicit or derived slot authority', () => {
    const group = {
      title: 'Spell Slots per Spell Level',
      colLabels: ['{@filter 1st|spells|level=1|class=Harbor Mage}', '2nd'],
      rows: Array.from({ length: 20 }, () => [3, 2]),
    }
    const cls = makeClassFixture({ casterProgression: 'full', classTableGroups: [group] })
    const before = JSON.stringify(cls)
    expect(readNativeClassSpellSlotTable(cls)?.rows).toEqual(group.rows)
    expect(
      getSpellSlotsFromClassData({ ...cls, classTableGroups: [null, 7, 'metadata', group] }, 3),
    ).toEqual({ 1: { max: 3, used: 0 }, 2: { max: 2, used: 0 } })
    expect(getParsedClassSpellSlotProgression(cls)).toEqual(group.rows)
    expect(getSpellSlotsFromClassData(cls, 3)).toEqual({
      1: { max: 3, used: 0 },
      2: { max: 2, used: 0 },
    })
    const mixed = {
      colLabels: [
        'Cantrips Known',
        '{@filter 1st|spells|level=1|class=Harbor Mage}',
        '{@filter 2nd|spells|level=2|class=Harbor Mage}',
        'Study',
      ],
      colStyles: ['cantrips', 'rank-one', 'rank-two', 'study'],
      rows: Array.from({ length: 20 }, (_, index) => [2, '3', index ? '2' : '—', 'Read']),
    }
    expect(readNativeClassSpellSlotTable({ classTableGroups: [mixed] })).toMatchObject({
      rows: [[3, 0], ...Array.from({ length: 19 }, () => [3, 2])],
      remainder: {
        colLabels: ['Cantrips Known', 'Study'],
        colStyles: ['cantrips', 'study'],
        rows: Array.from({ length: 20 }, () => [2, 'Read']),
      },
    })
    for (const groups of [
      [group, group],
      [{ ...group, title: 'Spell points' }],
      [{ ...group, colLabels: ['2nd', '1st'] }],
      [{ ...group, rows: [[3, 2]] }],
      [{ ...group, rows: Array.from({ length: 20 }, () => [3, '2+1']) }],
      [{ ...group, rows: Array.from({ length: 20 }, () => [-1, 2]) }],
      [{ rowsSpellProgression: undefined }, group],
      [{ rowsSpellProgression: [] }, group],
      [mixed, { ...mixed, rows: [] }],
      [
        {
          ...mixed,
          colLabels: [
            'Cantrips Known',
            '{@filter 1st|spells|level=1}',
            '{@filter 2nd|spells|level=1}',
            'Study',
          ],
        },
      ],
      [
        {
          ...mixed,
          colLabels: [
            'Cantrips Known',
            '{@filter 1st|spells|level=1}',
            '{@filter 2nd|spells|level=2',
            'Study',
          ],
        },
      ],
      [{ ...group, title: undefined }],
      [{ colLabels: ['1st'], rowsSpellProgression: Array.from({ length: 20 }, () => ['2']) }],
    ])
      expect(readNativeClassSpellSlotTable({ classTableGroups: groups })).toBeUndefined()
    expect(
      getSpellSlotsFromClassData(
        { ...cls, classTableGroups: [{ rowsSpellProgression: [] }, group] },
        1,
      ),
    ).toBeNull()
    expect(
      getSpellSlotsFromClassData(
        { ...cls, spellSlotProgression: [[1]], classTableGroups: [group] },
        1,
      ),
    ).toEqual({ 1: { max: 1, used: 0 } })
    expect(JSON.stringify(cls)).toBe(before)
  })

  test('an available empty table is authoritative and retains the selected provider', () => {
    const wizard = makeClassFixture({
      name: 'Wizard',
      classTableGroups: [{ rowsSpellProgression: [[]] }],
    })
    const cleric = makeClassFixture({
      name: 'Cleric',
      classTableGroups: [{ rowsSpellProgression: [[2]] }],
    })
    const selected = getStandardSpellSlotProvider([cleric, wizard], 1, '2014')
    expect(selected?.classData).toBe(wizard)
    expect(selected?.slots).toEqual({})
    expect(getStandardSpellSlotsFromClassData([cleric, wizard], 1, '2014')).toEqual({})
  })

  test.each([
    false,
    true,
  ])('standard tables retain exact ruleset rows after spelling refresh %s', (refreshed) => {
    const phbRows = Array.from({ length: 20 }, () => [2])
    const xphbRows = Array.from({ length: 20 }, () => [2])
    phbRows[16] = [4, 3, 3, 3, 3, 1, 1, 1, 1]
    xphbRows[16] = [4, 3, 3, 3, 2, 1, 1, 1, 1]
    const classes = [
      makeClassFixture({
        name: refreshed ? ' WIZARD ' : 'Wizard',
        source: refreshed ? ' phb ' : 'PHB',
        classTableGroups: [{ rowsSpellProgression: phbRows }],
      }),
      makeClassFixture({
        name: refreshed ? ' WIZARD ' : 'Wizard',
        source: refreshed ? ' xphb ' : 'XPHB',
        classTableGroups: [{ rowsSpellProgression: xphbRows }],
      }),
    ]

    expect(getStandardSpellSlotsFromClassData(classes, 17, '2014')?.[5]?.max).toBe(3)
    expect(getStandardSpellSlotsFromClassData(classes, 17, '2024')?.[5]?.max).toBe(2)
    expect(getStandardSpellSlotsFromClassData([], 17, '2024')).toBeNull()
  })

  test('validateParsedSpellSlotProgressions uses source-qualified diagnostics', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    validateParsedSpellSlotProgressions([
      makeClassFixture({ source: 'PHB', classTableGroups: [] }),
      makeClassFixture({
        name: 'Warlock',
        source: 'XPHB',
        casterProgression: 'pact',
        classTableGroups: [],
      }),
    ])

    expect(warn).toHaveBeenCalledWith(
      '[spellSlots] Missing parsed 2014 full-caster progression at level 20 (PHB).',
    )
    expect(warn).toHaveBeenCalledWith(
      '[spellSlots] Missing parsed pact progression for Warlock|XPHB.',
    )
    warn.mockRestore()
  })

  test('getCasterLevelContribution applies progression math consistently', () => {
    expect(getCasterLevelContribution('full', 5)).toBe(5)
    expect(getCasterLevelContribution('1/2', 5)).toBe(2)
    expect(getCasterLevelContribution('1/3', 9)).toBe(3)
    expect(getCasterLevelContribution('artificer', 5)).toBe(3)
    expect(getCasterLevelContribution('pact', 5)).toBe(0)
    expect(getCasterLevelContribution('none', 10)).toBe(0)
  })

  test('effective subclass spellcasting helpers honor subclass values on non-caster classes', () => {
    const fighter = makeClassFixture({
      name: 'Fighter',
      casterProgression: 'none',
    })
    const eldritchKnight = {
      name: 'Eldritch Knight',
      shortName: 'Eldritch Knight',
      source: 'PHB',
      className: 'Fighter',
      spellcastingAbility: 'int',
      casterProgression: '1/3',
    }

    expect(getEffectiveCasterProgression(fighter, eldritchKnight)).toBe('1/3')
    expect(getEffectiveSpellcastingAbility(fighter, eldritchKnight)).toBe('int')
  })

  test('getSpellSlotsFromClassData reads rowsSpellProgression', () => {
    const wizard = makeClassFixture({
      classTableGroups: [
        {
          rowsSpellProgression: [[2], [3], [4, 2]],
        },
      ],
    })

    expect(getSpellSlotsFromClassData(wizard, 3)).toEqual({
      1: { max: 4, used: 0 },
      2: { max: 2, used: 0 },
    })
  })

  test('getSpellSlotsFromClassData parses pact slot rows from class tables', () => {
    const warlock = makeClassFixture({
      name: 'Warlock',
      casterProgression: 'pact',
      classTableGroups: [
        {
          colLabels: ['Cantrips Known', 'Spells Known', 'Spell Slots', 'Slot Level'],
          rows: [
            [2, 2, 1, 1],
            [2, 3, 2, 1],
            [2, 4, 2, 2],
          ],
        },
      ],
    })

    expect(getSpellSlotsFromClassData(warlock, 3)).toEqual({
      2: { max: 2, used: 0, isPactMagic: true },
    })
    const group = warlock.classTableGroups![0] as { colLabels: string[]; rows: number[][] }
    expect(getParsedClassSpellSlotProgression(warlock)).toBeUndefined()
    const native = {
      ...group,
      rows: group.rows.map((row) => [row[0], row[1], String(row[2]), row[3] === 2 ? '2nd' : '1st']),
    }
    expect(getSpellSlotsFromClassData({ ...warlock, classTableGroups: [native] }, 3)).toEqual({
      2: { max: 2, used: 0, isPactMagic: true },
    })
    const zero = { ...native, rows: [[0, 0, 0, '—'], ...native.rows.slice(1)] }
    expect(getSpellSlotsFromClassData({ ...warlock, classTableGroups: [zero] }, 1)).toEqual({})
    for (const groups of [
      [native, native],
      [native, { colLabels: ['1st'], rowsSpellProgression: [[1], [1], [1]] }],
      [{ ...native, colLabels: ['Cantrips Known', 'Spells Known', 'Other Slots', 'Slot Level'] }],
      [{ ...native, colLabels: ['Cantrips Known', 'Spells Known', 'Spell Slots', 'Other Level'] }],
      [{ ...native, rows: [[2, 2, -1, '1st'], ...native.rows.slice(1)] }],
      [{ ...native, rows: [[2, 2, 41, '1st'], ...native.rows.slice(1)] }],
      [{ ...native, rows: [[2, 2, 2, '6th'], ...native.rows.slice(1)] }],
      [
        {
          ...native,
          rows: [[2, 2, 2, '{@filter 2nd|spells|level=1|class=Warlock}'], ...native.rows.slice(1)],
        },
      ],
      [
        {
          ...native,
          rows: [[2, 2, 2, '{@filter 1st|spells|level=1|level=5}'], ...native.rows.slice(1)],
        },
      ],
      [{ ...native, rowsSpellProgression: undefined }],
      [{ ...native, rowsSpellProgression: [] }],
      [{ ...native, rowsSpellProgression: [[3], [2], [0, 2]] }],
    ])
      expect(getSpellSlotsFromClassData({ ...warlock, classTableGroups: groups }, 1)).toBeNull()
  })

  test('getSpellSlotsFromClassData returns null without progression table', () => {
    const fighter = makeClassFixture({
      name: 'Fighter',
      classTableGroups: [],
    })

    expect(getSpellSlotsFromClassData(fighter, 1)).toBeNull()
  })

  test('getMaxSpellLevelForClassLevel prefers parsed tables and does not invent pact slots', () => {
    const wizard = makeClassFixture({
      classTableGroups: [
        {
          rowsSpellProgression: [[2], [3], [4, 2]],
        },
      ],
    })

    expect(getMaxSpellLevelForClassLevel(wizard, 3)).toBe(2)
    expect(
      getMaxSpellLevelForClassLevel(
        makeClassFixture({
          name: 'Warlock',
          casterProgression: 'pact',
          classTableGroups: [],
        }),
        5,
      ),
    ).toBe(0)
  })

  test('getMaxSpellLevelForClassLevel uses parsed pact slot level when available', () => {
    const warlock = makeClassFixture({
      name: 'Warlock',
      casterProgression: 'pact',
      classTableGroups: [
        {
          colLabels: ['Cantrips Known', 'Spells Known', 'Spell Slots', 'Slot Level'],
          rows: [
            [2, 2, 1, 1],
            [2, 3, 2, 1],
            [2, 4, 2, 2],
            [3, 5, 2, 2],
            [3, 6, 2, 3],
          ],
        },
      ],
    })

    expect(getMaxSpellLevelForClassLevel(warlock, 5)).toBe(3)
  })

  test('mergeSpellSlots preserves and clamps used counts', () => {
    const calculated = {
      1: { max: 4, used: 0 },
      2: { max: 2, used: 0 },
      10: { max: 1, used: 0 },
    }

    const merged = mergeSpellSlots(calculated, {
      1: 3,
      2: 5,
      3: 1,
      10: 2,
    })

    expect(merged).toEqual({
      1: { max: 4, used: 3 },
      2: { max: 2, used: 2 },
      10: { max: 1, used: 1 },
    })
  })
})

describe('casterProgressionToFull', () => {
  test('maps canonical caster progression keys to display names', () => {
    expect(casterProgressionToFull('full')).toBe('Full')
    expect(casterProgressionToFull('1/2')).toBe('Half')
    expect(casterProgressionToFull('1/3')).toBe('One-Third')
    expect(casterProgressionToFull('pact')).toBe('Pact Magic')
    expect(casterProgressionToFull('artificer')).toBe('Half')
    expect(casterProgressionToFull('none')).toBe('None')
  })

  test('passes unknown keys through unchanged', () => {
    expect(casterProgressionToFull('unknown')).toBe('unknown')
  })
})
