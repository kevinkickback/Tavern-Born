import { describe, expect, test } from 'vitest'
import { applyBackgroundGrants, applyRaceGrants, emptyProvenance } from '@/lib/provenance'
import {
  applyFeatGrantBlocks,
  parseFeatGrantBlocks,
} from '@/lib/provenance/applyFeatAndOptionalFeatureGrants'

const humanFeatGrants = [
  {
    source: 'PHB',
    blocks: [{ any: 1 }],
    optionPool: [],
    direct: 'creates a chooseAny choice placeholder from a race (Variant Human)',
    integrated: 'Variant Human (PHB) gets a feat choice placeholder',
  },
  {
    source: 'XPHB',
    blocks: [{ anyFromCategory: { category: ['O'], count: 1 } }],
    optionPool: ['category:O'],
    direct: 'creates a chooseFromCategory choice placeholder (2024 Human origin feat)',
    integrated: '2024 Human (XPHB) gets origin feat category choice',
  },
]

describe('parseFeatGrantBlocks', () => {
  test('returns empty array for undefined/empty input', () => {
    expect(parseFeatGrantBlocks(undefined)).toEqual([])
    expect(parseFeatGrantBlocks([])).toEqual([])
  })

  test.each<
    [string, Parameters<typeof parseFeatGrantBlocks>[0], ReturnType<typeof parseFeatGrantBlocks>]
  >([
    [
      'parses fixed feat grant: { "feat name|source": true }',
      [{ 'magic initiate; cleric|xphb': true }],
      [{ type: 'fixed', name: 'magic initiate', source: 'xphb', variant: 'cleric' }],
    ],
    [
      'parses fixed feat grant without source',
      [{ alert: true }],
      [{ type: 'fixed', name: 'alert', source: '' }],
    ],
    ['parses { "any": N } blocks', [{ any: 1 }], [{ type: 'chooseAny', count: 1 }]],
    [
      'parses anyFromCategory blocks (2024 origin feat)',
      [{ anyFromCategory: { category: ['O'], count: 1 } }],
      [{ type: 'chooseFromCategory', categories: ['O'], count: 1 }],
    ],
    [
      'defaults count to 1 when missing from anyFromCategory',
      [{ anyFromCategory: { category: ['O'] } }],
      [{ type: 'chooseFromCategory', categories: ['O'], count: 1 }],
    ],
    ['ignores non-object entries', [null, 'invalid', 42], []],
  ])('%s', (_name, input, expected) => {
    expect(parseFeatGrantBlocks(input)).toEqual(expected)
  })
})

describe('applyFeatGrantBlocks', () => {
  test('grants a fixed feat to the ledger from a background', () => {
    const ledger = applyFeatGrantBlocks(
      emptyProvenance(),
      [{ 'magic initiate; cleric|xphb': true }],
      'background',
      'Acolyte',
      'XPHB',
    )

    expect(ledger.feats['magic initiate']).toBeDefined()
    expect(ledger.feats['magic initiate'][0]).toMatchObject({
      sourceType: 'background',
      sourceName: 'Acolyte',
      grantType: 'fixed',
      sourceRef: 'XPHB',
      grantSource: 'xphb',
      grantVariant: 'cleric',
    })
  })

  test.each(humanFeatGrants.map((row) => [row.direct, row] as const))('%s', (_name, {
    source,
    blocks,
    optionPool,
  }) => {
    const ledger = applyFeatGrantBlocks(
      emptyProvenance(),
      structuredClone(blocks),
      'race',
      'Human',
      source,
    )
    const choices = ledger.choices.filter((choice) => choice.domain === 'feats')
    expect(choices).toHaveLength(1)
    expect(choices[0]).toMatchObject({
      domain: 'feats',
      chooseCount: 1,
      optionPool,
      status: 'pending',
      sourceTag: { sourceType: 'race', sourceName: 'Human', grantType: 'placeholder' },
    })
  })

  test('returns ledger unchanged for undefined/empty blocks', () => {
    const original = emptyProvenance()
    expect(applyFeatGrantBlocks(original, undefined, 'race', 'Elf')).toBe(original)
    expect(applyFeatGrantBlocks(original, [], 'race', 'Elf')).toBe(original)
  })
})

describe('applyRaceGrants feat integration', () => {
  test.each(humanFeatGrants.map((row) => [row.integrated, row] as const))('%s', (_name, {
    source,
    blocks,
    optionPool,
  }) => {
    const ledger = applyRaceGrants(
      { name: 'Human', source, feats: structuredClone(blocks) },
      undefined,
      emptyProvenance(),
    )
    const choices = ledger.choices.filter((choice) => choice.domain === 'feats')
    expect(choices).toHaveLength(1)
    expect(choices[0]).toMatchObject({
      chooseCount: 1,
      optionPool,
      sourceTag: { sourceType: 'race', sourceName: 'Human' },
    })
  })

  test('race without feats produces no feat grants', () => {
    const ledger = applyRaceGrants({ name: 'Elf', source: 'PHB' }, undefined, emptyProvenance())
    expect(Object.keys(ledger.feats)).toHaveLength(0)
    expect(ledger.choices.filter((c) => c.domain === 'feats')).toHaveLength(0)
  })
})

describe('applyBackgroundGrants feat integration', () => {
  test('2024 Acolyte (XPHB) grants Magic Initiate; Cleric', () => {
    const ledger = applyBackgroundGrants(
      {
        name: 'Acolyte',
        source: 'XPHB',
        feats: [{ 'magic initiate; cleric|xphb': true }],
      },
      emptyProvenance(),
    )

    expect(ledger.feats['magic initiate']).toBeDefined()
    expect(ledger.feats['magic initiate'][0]).toMatchObject({
      sourceType: 'background',
      sourceName: 'Acolyte',
      grantType: 'fixed',
      grantVariant: 'cleric',
    })
  })

  test('background without feats produces no feat grants', () => {
    const ledger = applyBackgroundGrants({ name: 'Acolyte', source: 'PHB' }, emptyProvenance())
    expect(Object.keys(ledger.feats)).toHaveLength(0)
  })
})
