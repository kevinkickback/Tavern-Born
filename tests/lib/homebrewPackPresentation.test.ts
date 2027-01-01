import { expect, test } from 'vitest'
import { getPackContentFamilies } from '@/lib/homebrewPackPresentation'

test('counts exact managed families, excluding linked features and incomplete rows', () => {
  const row = { name: 'Example' }
  const content = getPackContentFamilies({
    item: [row],
    magicvariant: [row, row],
    classFeature: [row],
    spell: 'incomplete',
    feat: [null, [], 'text'],
    monster: [row],
    psionic: [row],
  })
  expect(content.map(({ family, count }) => ({ family, count }))).toEqual([
    { family: 'item', count: 1 },
    { family: 'magicvariant', count: 2 },
    { family: 'monster', count: 1 },
    { family: 'psionic', count: 1 },
  ])
})
