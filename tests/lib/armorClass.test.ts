import { describe, expect, test } from 'vitest'
import {
  calculateArmorClassAdjustmentTotal,
  computeArmorClass,
  computeEffectiveCharacterArmorClass,
  getArmorCategory,
  getArmorClassBaseBreakdown,
  isArmorOrShield,
  resolveArmorType,
} from '@/lib/calculations/armorClass'
import type { Equipment } from '@/types/character'

function makeItem(overrides: Partial<Equipment>): Equipment {
  return {
    id: 'eq-1',
    name: 'Item',
    type: 'G',
    quantity: 1,
    equipped: false,
    ...overrides,
  }
}

describe('armorClass', () => {
  test.each([
    { armor: 'light', ac: 11, dex: 14, expected: 13 },
    { armor: 'light', ac: 11, dex: 10, expected: 11 },
    { armor: 'light', ac: 11, dex: 18, expected: 15 },
    { armor: 'medium', ac: 13, dex: 14, expected: 15 },
    { armor: 'medium', ac: 13, dex: 16, expected: 15 },
    { armor: 'heavy', ac: 18, dex: 18, expected: 18 },
    { armor: 'none', ac: 0, dex: 15, expected: 12 },
  ] as const)('effective $armor armor AC at DEX $dex is $expected', ({
    armor,
    ac,
    dex,
    expected,
  }) => {
    const equipment = armor === 'none' ? [] : [makeItem({ armorType: armor, ac, equipped: true })]
    expect(computeEffectiveCharacterArmorClass({ equipment }, { dexterity: dex })).toBe(expected)
  })

  test('getArmorCategory prefers explicit armorType over item type code', () => {
    expect(getArmorCategory(makeItem({ type: 'HA', armorType: 'light' }))).toBe('light')
    expect(getArmorCategory(makeItem({ type: 'MA' }))).toBe('medium')
    expect(getArmorCategory(makeItem({ type: 'unknown' }))).toBe('none')
  })

  test('isArmorOrShield returns false for non-armor items', () => {
    expect(isArmorOrShield(makeItem({ type: 'G' }))).toBe(false)
    expect(isArmorOrShield(makeItem({ type: 'S' }))).toBe(true)
  })

  test('computeArmorClass uses the unarmored default and shield bonus', () => {
    const equipment = [
      makeItem({ type: 'S', equipped: true }),
      makeItem({ type: 'G', equipped: true }),
    ]

    expect(computeArmorClass(equipment, 3)).toBe(15)
  })

  test('computeArmorClass applies medium armor dex cap', () => {
    const equipment = [
      makeItem({ type: 'MA', ac: 14, equipped: true }),
      makeItem({ type: 'S', equipped: true }),
    ]

    expect(computeArmorClass(equipment, 4)).toBe(18)
  })

  test('computeArmorClass ignores dex for heavy armor and uses shield ac override', () => {
    const equipment = [
      makeItem({ type: 'HA', ac: 18, equipped: true }),
      makeItem({ type: 'S', ac: 3, equipped: true }),
    ]

    expect(computeArmorClass(equipment, 5)).toBe(21)
  })

  test('exposes each equipped source used by the base calculation', () => {
    const equipment = [
      makeItem({ id: 'armor', name: 'Test Armor', type: 'MA', ac: 14, equipped: true }),
      makeItem({ id: 'shield', name: 'Test Shield', type: 'S', equipped: true }),
    ]

    expect(getArmorClassBaseBreakdown(equipment, 4)).toEqual({
      total: 18,
      components: [
        {
          id: 'equipment:armor',
          label: 'Test Armor',
          detail: 'Equipped medium armor',
          value: 14,
        },
        {
          id: 'dexterity',
          label: 'Dexterity modifier',
          detail: 'Applied with the armor limit',
          value: 2,
        },
        {
          id: 'equipment:shield',
          label: 'Test Shield',
          detail: 'Equipped shield',
          value: 2,
        },
      ],
    })
  })

  test('resolveArmorType maps 5etools item type codes', () => {
    expect(resolveArmorType('LA')).toBe('light')
    expect(resolveArmorType('MA')).toBe('medium')
    expect(resolveArmorType('HA')).toBe('heavy')
    expect(resolveArmorType('S')).toBe('shield')
    expect(resolveArmorType('X')).toBe('none')
  })

  test('resolveArmorType handles compound XPHB type codes with source suffix', () => {
    expect(resolveArmorType('HA|XPHB')).toBe('heavy')
    expect(resolveArmorType('S|XPHB')).toBe('shield')
    expect(resolveArmorType('LA|XPHB')).toBe('light')
    expect(resolveArmorType('MA|XPHB')).toBe('medium')
  })

  test('getArmorCategory handles compound XPHB type codes on stored Equipment', () => {
    expect(getArmorCategory(makeItem({ type: 'HA|XPHB' }))).toBe('heavy')
    expect(getArmorCategory(makeItem({ type: 'S|XPHB' }))).toBe('shield')
  })

  test('computeEffectiveCharacterArmorClass prefers override when present', () => {
    const effective = computeEffectiveCharacterArmorClass(
      {
        armorClassOverride: 19,
        abilityScores: { dexterity: 18 },
        equipment: [makeItem({ type: 'LA', ac: 11, equipped: true })],
      },
      { dexterity: 18 },
    )

    expect(effective).toBe(19)
  })

  test('computeEffectiveCharacterArmorClass derives from equipment when no override exists', () => {
    const effective = computeEffectiveCharacterArmorClass(
      {
        abilityScores: { dexterity: 14 },
        equipment: [
          makeItem({ type: 'LA', ac: 11, equipped: true }),
          makeItem({ type: 'S', equipped: true }),
        ],
      },
      { dexterity: 14 },
    )

    expect(effective).toBe(15)
  })

  test('computeEffectiveCharacterArmorClass includes lasting adjustments', () => {
    const effective = computeEffectiveCharacterArmorClass(
      {
        abilityScores: { dexterity: 14 },
        equipment: [],
        armorClassAdjustments: [
          {
            id: 'ring',
            label: 'Ring of protection',
            amount: 1,
            sourceType: 'item',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
          {
            id: 'curse',
            label: 'Curse',
            amount: -2,
            sourceType: 'other',
            createdAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
      { dexterity: 14 },
    )

    expect(calculateArmorClassAdjustmentTotal([])).toBe(0)
    expect(effective).toBe(11)
  })

  test('applies active typed effects and exposes equipment-gated behavior', () => {
    const effect = {
      id: 'item-effect',
      label: 'Test item effect',
      target: { kind: 'armor-class' as const },
      operation: { kind: 'add' as const, value: 2 },
      source: { kind: 'item' as const, name: 'Test Item', entityId: 'item' },
      requirements: [
        { kind: 'equipment' as const, itemId: 'item', state: 'equipped-and-attuned' as const },
      ],
    }
    const base = {
      speed: 0,
      abilityScores: { dexterity: 10 },
      equipment: [
        { id: 'item', name: 'Test Item', type: 'G', quantity: 1, equipped: true, attuned: true },
      ],
      manualEffects: [effect],
    }

    expect(computeEffectiveCharacterArmorClass(base, base.abilityScores)).toBe(12)
    expect(
      computeEffectiveCharacterArmorClass(
        { ...base, equipment: [{ ...base.equipment[0], attuned: false }] },
        base.abilityScores,
      ),
    ).toBe(10)
  })
})
