import { describe, expect, test } from 'vitest'
import { buildSpellLookup } from '@/lib/5etools/lookups'
import type { FeatOptionStep } from '@/lib/5etools/parsers/featOptions'
import { assignSavedFeatSpells } from '@/lib/character/featSpellChoices'
import type { Spell5e } from '@/types/5etools'
import { makeSpellFixture } from '../fixtures/gameDataFixtures'

const spark = makeSpellFixture({
  name: 'Spark',
  source: 'TEST',
  level: 0,
  school: 'E',
  entries: [],
  classes: { fromClassList: [{ name: 'Wizard', source: 'PHB' }] },
})
const ray = { ...spark, name: 'Ray', level: 1, school: 'A' }
const wave = { ...spark, name: 'Wave', level: 2 }
const bard = {
  ...spark,
  name: 'Song',
  classes: { fromClassList: [{ name: 'Bard', source: 'PHB' }] },
}
const step = (chooseFilter: string, count = 1): FeatOptionStep => ({
  kind: 'spells',
  label: 'Choose',
  count,
  chooseFilter,
})
type AssignmentCase = [
  name: string,
  steps: FeatOptionStep[],
  saved: string[],
  selections: Record<number, string[]>,
  unassigned?: string[],
  spells?: Spell5e[],
]

describe('assignSavedFeatSpells', () => {
  test.each<AssignmentCase>([
    [
      'assigns exact metadata once and preserves saved literals despite array order',
      [step('level=0'), step('level=1')],
      ['{@spell Ray|TEST|Saved ray}', ' spark | test '],
      { 0: [' spark | test '], 1: ['{@spell Ray|TEST|Saved ray}'] },
    ],
    [
      'moves a flexible selection to another slot when a constrained selection needs its slot',
      [step('level=0;1'), step('level=0')],
      ['Spark|TEST', 'Ray|TEST'],
      { 0: ['Ray|TEST'], 1: ['Spark|TEST'] },
    ],
    [
      'keeps identical eligible steps stable and respects their separate capacities',
      [step('level=0;1'), step('level=0;1')],
      ['Spark|TEST', 'Ray|TEST'],
      { 0: ['Spark|TEST'], 1: ['Ray|TEST'] },
    ],
    [
      'reassigns through multiple occupied steps to preserve a complete valid set',
      [step('level=0;1'), step('level=0;2'), step('level=0')],
      ['Spark|TEST', 'Ray|TEST', 'Wave|TEST'],
      { 0: ['Ray|TEST'], 1: ['Wave|TEST'], 2: ['Spark|TEST'] },
      [],
      [spark, ray, wave],
    ],
    [
      'deduplicates normalized exact references without rewriting the first literal',
      [step('level=0'), step('level=1')],
      [' spark | test ', 'Spark|TEST', 'Ray|TEST', 'Ray|test'],
      { 0: [' spark | test '], 1: ['Ray|TEST'] },
    ],
    [
      'does not borrow a competing printing to infer a missing reference step',
      [step('level=0'), step('level=1')],
      ['Spark|OTHER', 'Ray|TEST'],
      { 1: ['Ray|TEST'] },
      ['Spark|OTHER'],
    ],
    [
      'uses class and school membership as well as level',
      [step('class=Bard|level=0'), step('class=Wizard|school=E|level=0')],
      ['Spark|TEST', 'Song|TEST', 'Ray|TEST'],
      { 0: ['Song|TEST'], 1: ['Spark|TEST'] },
      ['Ray|TEST'],
      [spark, ray, bard],
    ],
    [
      'exposes excess and unmatched selections instead of losing them or exceeding quotas',
      [step('level=0'), step('level=0')],
      ['Spark|TEST', 'Ray|TEST', 'Gone|TEST'],
      { 0: ['Spark|TEST'] },
      ['Ray|TEST', 'Gone|TEST'],
    ],
    [
      'retains an unavailable or refreshed selection when there is only one possible step',
      [step('level=0', 2)],
      ['Ray|TEST', 'Gone|TEST'],
      { 0: ['Ray|TEST', 'Gone|TEST'] },
    ],
    [
      'does not let recovery exceed even a single step quota',
      [step('level=0')],
      ['Gone|TEST', 'Spark|TEST'],
      { 0: ['Spark|TEST'] },
      ['Gone|TEST'],
    ],
    [
      'keeps references recoverable when no spell steps remain',
      [],
      ['Spark|TEST'],
      {},
      ['Spark|TEST'],
    ],
  ])('%s', (_name, steps, saved, selections, unassigned = [], spells = [spark, ray]) => {
    expect(assignSavedFeatSpells(steps, saved, buildSpellLookup(spells))).toEqual({
      selections,
      unassigned,
    })
  })
})
