import { expect, test } from 'vitest'
import {
  readBackgroundAbilityPool,
  readClassEquipment,
  readFlatEquipment,
  readPrimaryAbility,
} from '@/lib/homebrew/formProjection'

test('flat equipment keeps incomplete item text and numeric edits representable without rewriting input', () => {
  const blocks = [{ _: ['Partial', { value: -1 }] }]
  expect(readFlatEquipment(blocks)).toEqual({ items: ['Partial'], money: -1 })
  expect(readClassEquipment({ defaultData: blocks })).toEqual({ items: ['Partial'], money: -1 })
  expect(blocks).toEqual([{ _: ['Partial', { value: -1 }] }])
  expect(readFlatEquipment(undefined)).toEqual({ items: [] })
  expect(readFlatEquipment([])).toEqual({ items: [] })
})

test.each([
  { boundary: 'quantity item', blocks: [{ _: [{ item: 'Rope|PHB', quantity: 2 }] }] },
  { boundary: 'multiple money records', blocks: [{ _: [{ value: 0 }, { value: 10 }] }] },
  { boundary: 'named equipment alternatives', blocks: [{ a: ['Rope|PHB'], b: ['Dagger|PHB'] }] },
  { boundary: 'separate blocks', blocks: [{ _: ['Rope|PHB'] }, { _: ['Dagger|PHB'] }] },
])('flat controls do not claim to represent $boundary', ({ blocks }) => {
  expect(readFlatEquipment(blocks)).toBeUndefined()
})

test('equipment metadata outside the form remains unrepresentable rather than being discarded', () => {
  expect(
    readClassEquipment({ defaultData: [{ _: ['Rope|PHB'] }], extra: 'retained' }),
  ).toBeUndefined()
  expect(readFlatEquipment([{ _: [{ value: 10, extra: 'retained' }] }])).toBeUndefined()
})

test.each([
  { boundary: 'AND within a group', value: [{ str: true, dex: true }] },
  { boundary: 'OR between groups', value: [{ str: true }, { dex: true }] },
])('single primary controls do not flatten $boundary', ({ value }) => {
  expect(readPrimaryAbility(value)).toBeUndefined()
})

test('new and singleton primary abilities remain editable', () => {
  expect(readPrimaryAbility(undefined)).toEqual({ ability: '' })
  expect(readPrimaryAbility([])).toEqual({ ability: '' })
  expect(readPrimaryAbility([{ int: true }])).toEqual({ ability: 'int' })
})

test('background pools share controls only when all their members agree', () => {
  const first = { choose: { weighted: { from: ['str', 'dex', 'con'], weights: [2, 1] } } }
  const reordered = { choose: { weighted: { from: ['con', 'str', 'dex'], weights: [1, 1, 1] } } }
  expect(readBackgroundAbilityPool([first, reordered])).toEqual(['str', 'dex', 'con'])
  expect(
    readBackgroundAbilityPool([
      first,
      { choose: { weighted: { from: ['int', 'wis', 'cha'], weights: [1, 1, 1] } } },
    ]),
  ).toBeUndefined()
})
