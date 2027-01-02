import { expect, test } from 'vitest'
import {
  readBackgroundAbilityPool,
  readBackgroundFeat,
  readClassEquipment,
  readFeatBonus,
  readFirstRecord,
  readFlatEquipment,
  readFormArray,
  readInvocationSpell,
  readPrimaryAbility,
  readSavingThrows,
  readSingleRecord,
  readStringList,
  readSubclassSchedule,
  readVariantPrintings,
} from '@/lib/homebrew/formProjection'

test('collection readers distinguish complete flat projections from retained opaque members', () => {
  const raw = ['fire', { resist: ['cold'], note: 'retained' }]
  expect(readFormArray(raw)).toBe(raw)
  expect(readStringList(raw)).toBeUndefined()
  expect(readStringList(['fire', 'unfinished spelling'])).toEqual(['fire', 'unfinished spelling'])
  expect(readStringList(undefined)).toEqual([])
  expect(readStringList('opaque')).toBeUndefined()
  expect(readFormArray({ retained: true })).toBeUndefined()
  const first = { retained: true }
  expect(readFirstRecord([first, 'opaque tail'])).toBe(first)
  expect(readFirstRecord(['opaque first', first])).toBeUndefined()
  expect(readSingleRecord([first, {}])).toBeUndefined()
  expect(readSingleRecord([])).toEqual({})
})

test('singleton feat and origin controls retain invalid numeric intermediates without accepting hidden alternatives', () => {
  expect(readFeatBonus(undefined)).toEqual({})
  expect(readFeatBonus([{}])).toEqual({})
  expect(readFeatBonus([{ str: -1, max: 0 }])).toEqual({ str: -1, max: 0 })
  expect(readFeatBonus([{ choose: { from: [], amount: 0, count: 1 } }])).toBeDefined()
  expect(readFeatBonus([{ str: 1 }, { dex: 1 }])).toBeUndefined()
  expect(readFeatBonus([{ str: 1, choose: { from: ['dex'] } }])).toBeUndefined()
  expect(readFeatBonus([{ choose: { from: ['str'], retained: true } }])).toBeUndefined()
  expect(readBackgroundFeat([{ anyFromCategory: { category: ['O'], count: 1 } }])).toBeDefined()
  expect(readBackgroundFeat([{ 'Unavailable|OtherHB': true }])).toBeDefined()
  expect(readBackgroundFeat([{ 'Alert|PHB': true }, { 'Other|PHB': true }])).toBeUndefined()
  expect(readBackgroundFeat([{ anyFromCategory: { category: ['O'], count: 2 } }])).toBeUndefined()
  const savingThrowsDraft = ['', 'wis']
  expect(readSavingThrows(savingThrowsDraft)).toEqual(['wis'])
  expect(savingThrowsDraft).toEqual(['', 'wis'])
  expect(readSavingThrows([])).toEqual([])
  expect(readSavingThrows(['str', 'dex', 'con', 'int', 'wis', 'cha'])).toEqual([
    'str',
    'dex',
    'con',
    'int',
    'wis',
    'cha',
  ])
  expect(readSavingThrows(['str', 'str'])).toBeUndefined()
  expect(readSavingThrows(['str', 'dex', 'con', 'int', 'wis', 'cha', ''])).toBeUndefined()
})

test('spell schedule readers require the entire owned collection rather than a first-block match', () => {
  const schedule = { prepared: { 3: ['Alarm|PHB'] }, known: { 4: ['Unfinished|'] } }
  expect(readSubclassSchedule([schedule])).toBe(schedule)
  expect(readSubclassSchedule([])).toEqual({})
  expect(readSubclassSchedule([schedule, { known: { 4: ['Shield|PHB'] } }])).toBeUndefined()
  expect(readSubclassSchedule([{ prepared: { 3: ['Alarm|PHB', 'Alarm|PHB'] } }])).toBeUndefined()
  expect(
    readSubclassSchedule([{ prepared: { 3: ['Alarm|PHB', { retained: true }] } }]),
  ).toBeUndefined()
  expect(readInvocationSpell([{ innate: { _: ['Alarm|PHB'] } }])).toEqual({
    reference: 'Alarm|PHB',
  })
  expect(readInvocationSpell(undefined)).toEqual({ reference: '' })
  expect(
    readInvocationSpell([{ innate: { _: ['Alarm|PHB'] } }, { innate: { _: ['Shield|PHB'] } }]),
  ).toBeUndefined()
  expect(
    readInvocationSpell([{ innate: { _: ['Alarm|PHB'], daily: { 1: ['Shield|PHB'] } } }]),
  ).toBeUndefined()
})

test('variant base controls cannot reconstruct filters or metadata as bare printings', () => {
  const exact = [{ name: 'Rope', source: 'PHB' }]
  expect(readVariantPrintings(exact)).toEqual(exact)
  expect(readVariantPrintings([])).toEqual([])
  expect(readVariantPrintings([...exact, { weapon: true }])).toBeUndefined()
  expect(readVariantPrintings([{ ...exact[0], retained: true }])).toBeUndefined()
  expect(readVariantPrintings([...exact, { name: ' rope ', source: ' phb ' }])).toBeUndefined()
})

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
