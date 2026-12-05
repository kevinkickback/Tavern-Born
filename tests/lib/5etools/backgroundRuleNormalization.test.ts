import { describe, expect, test } from 'vitest'
import { normalizeBackgroundOriginRules } from '@/lib/5etools/backgroundRuleNormalization'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { normalizeBackgroundForOriginSystem } from '@/lib/calculations/originSystem'
import type { Background5e, Feat5e } from '@/types/5etools'
import { makeGameDataFixture } from '../../fixtures/gameDataFixtures'

describe('background origin rule normalization', () => {
  test('preserves parsed rules and records source-qualified identity', () => {
    const ability = [{ strength: 2 }]
    const feats = [{ skilled: true }]
    expect(
      normalizeBackgroundOriginRules({ name: 'Soldier', source: 'XPHB', ability, feats }),
    ).toEqual({
      ability,
      feats,
      sourceKey: 'Soldier|XPHB',
    })
  })

  test('marks the versioned ingestion fallback when structured data is absent', () => {
    const normalized = normalizeBackgroundOriginRules({ name: 'Custom', source: 'PHB' })
    expect(normalized.sourceKey).toBe('Custom|PHB')
    expect(normalized.fallbackSource).toBeTruthy()
    expect(normalized.ability).toHaveLength(2)
    expect(normalized.feats).toHaveLength(1)
  })

  test('requires an authored one-of clause and follows exact declared reprints even when renamed', () => {
    const feature = {
      type: 'entries',
      name: 'Feature: An Unfamiliar Benefit',
      data: { isFeature: true },
      entries: [
        'You gain the {@feat Quick Mind||quick thinking} or {@feat Open Eye|PHB} feat (your choice).',
      ],
    }
    const background: Background5e = {
      name: 'Unfamiliar Background',
      source: 'BMT',
      feats: [{ 'open eye|phb': true }, { 'quick mind|phb': true }],
      entries: [feature],
    }
    const quickMind = { name: 'Quick Mind', source: 'PHB', reprintedAs: ['Swift Mind|XPHB'] }
    const swiftMind = { name: 'Swift Mind', source: 'XPHB' }
    const openEye = { name: 'Open Eye', source: 'PHB' }
    const sameName = { ...openEye, source: 'XPHB' }
    const revised = (feats: Feat5e[]) =>
      normalizeBackgroundForOriginSystem(
        filterCharacterGameData(makeGameDataFixture({ backgrounds: [background], feats }), {
          originSystem: '2024',
          allowedSources: ['BMT'],
        }).backgrounds[0],
        '2024',
      )?.feats
    expect(revised([quickMind, swiftMind, openEye, sameName])).toEqual([
      {
        oneFromExactFeats: [swiftMind, openEye],
      },
    ])
    expect(
      revised([quickMind, swiftMind, { ...openEye, reprintedAs: ['Swift Mind|XPHB'] }]),
    ).toEqual([{ oneFromExactFeats: [swiftMind] }])
    expect(
      revised([{ ...quickMind, reprintedAs: ['Swift Mind|XPHB', 'Missing Mind|XPHB'] }, swiftMind]),
    ).toEqual([{ oneFromExactFeats: [{ name: 'Quick Mind', source: 'PHB' }, openEye] }])
    expect(
      normalizeBackgroundForOriginSystem(
        { ...background, entries: [{ ...feature, data: {} }] },
        '2014',
      )?.feats,
    ).toBeUndefined()
    const additive = { ...feature, entries: [feature.entries[0].replace(' or ', ' and ')] }
    expect(
      normalizeBackgroundForOriginSystem({ ...background, entries: [additive] }, '2014')?.feats,
    ).toBeUndefined()
  })
})
