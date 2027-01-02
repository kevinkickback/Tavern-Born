import { expect, test } from 'vitest'
import { canonicalizeFeatureEntry, hasSourceCitationPage } from '@/lib/5etools/featureSourceAudit'
import { prepareHomebrewPack } from '@/lib/5etools/homebrewPack'
import { RaceDataSchema } from '@/lib/5etools/schemas'
import { formatSourcePage, isSourcePage } from '@/lib/5etools/sourceCitation'
import { makeClassFixture, makeGameDataFixture } from '../../fixtures/gameDataFixtures'
import { homebrewPackFixture } from '../../fixtures/homebrewPackFixture'

test('native citations distinguish page numbers from plain section/date/range text and reject unsupported shapes', () => {
  for (const value of [0, 12, 'Revised Spells', '2026-05-07', '83; 98; 107', '-1', '1.5', ' 12 '])
    expect(isSourcePage(value)).toBe(true)
  for (const value of [
    -1,
    1.5,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
    '',
    ' ',
    '12',
    'two\nlines',
    'x'.repeat(8193),
    {},
    true,
  ])
    expect(isSourcePage(value)).toBe(false)
  expect(formatSourcePage(12)).toBe('p. 12')
  expect(formatSourcePage('Revised Spells')).toBe('Revised Spells')
  expect(formatSourcePage({ page: 12 })).toBe('')
  expect(
    RaceDataSchema.parse({
      race: [{ name: 'Citation species', source: 'TEST', page: 'Appendix A' }],
    }).race[0].page,
  ).toBe('Appendix A')
})

test('Homebrew admits and preserves root and native entries citations while retaining strict mechanical rejection', () => {
  const spell = {
    ...homebrewPackFixture.spell[0],
    page: 'Revised Spells',
    entries: [{ type: 'entries', page: 'Appendix A', name: 'Light', entries: ['A light shines.'] }],
  }
  const document = { _meta: homebrewPackFixture._meta, spell: [spell] }
  const result = prepareHomebrewPack(
    JSON.stringify(document),
    makeGameDataFixture({ classes: [makeClassFixture({ source: 'XPHB' })] }),
    [],
    undefined,
    true,
  )
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error(JSON.stringify(result.issues))
  expect(result.counts.spells).toBe(1)
  expect(result.data.spells.find((row) => row.name === spell.name)).toMatchObject({
    page: 'Revised Spells',
    entries: spell.entries,
  })
  const invalid = prepareHomebrewPack(
    JSON.stringify({ ...document, spell: [{ ...spell, unknownMechanic: true }] }),
    makeGameDataFixture({ classes: [makeClassFixture({ source: 'XPHB' })] }),
    [],
    undefined,
    true,
  )
  expect(invalid.ok && invalid.counts.spells).toBe(0)
})

test('supported additive citations are metadata only at established entry positions, never mechanical objects', () => {
  const rules = { type: 'entries', name: 'Training', entries: ['You gain a skill.'] }
  expect(canonicalizeFeatureEntry({ ...rules, page: 'Appendix A' })).toEqual(rules)
  expect(canonicalizeFeatureEntry({ ...rules, page: { conditional: true } })).toEqual({
    ...rules,
    page: { conditional: true },
  })
  expect(hasSourceCitationPage(0)).toBe(false)
})
