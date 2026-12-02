import { describe, expect, test } from 'vitest'
import { emptyProvenance, getFeatRows, makeSourceTag } from '@/lib/provenance'
import { getSourcesRowsBySectionId } from '@/lib/provenance/sectionRows'
import type { SourceRow } from '@/lib/provenance/types'

function row(
  itemName: string,
  sourceTypes: SourceRow['sourceTypes'],
  isPending = false,
): SourceRow {
  return {
    itemName,
    category: 'test',
    attribution: 'test',
    sourceTypes,
    isPending,
  }
}

describe('provenanceSectionRows', () => {
  test('attributes the exact ordinary ASI feat while preserving a bonus copy and another printing', () => {
    const ledger = emptyProvenance()
    ledger.feats.skilled = [
      {
        ...makeSourceTag('manual', 'Skilled', 'choice', 'PHB'),
        grantVariant: 'selection:ordinary',
      },
      {
        ...makeSourceTag('manual', 'Skilled', 'choice', 'XPHB'),
        grantVariant: 'selection:ordinary',
      },
      { ...makeSourceTag('manual', 'Skilled', 'choice', 'PHB'), grantVariant: 'selection:bonus' },
      { ...makeSourceTag('background', 'Sage', 'fixed', 'XPHB'), grantSource: 'XPHB' },
    ]
    const classFact = {
      id: 'fighter-4-skilled',
      name: 'Skilled',
      source: 'PHB',
      description: '',
      className: 'Fighter',
      classSource: 'PHB',
      classLevel: 4,
    }
    expect(
      getFeatRows(
        ledger,
        [classFact],
        [
          { name: 'Fighter', source: 'PHB', levels: 4 },
          { name: 'Fighter', source: 'XPHB', levels: 4 },
        ],
      ),
    ).toEqual([
      expect.objectContaining({
        itemName: 'Skilled',
        itemSource: 'PHB',
        attribution: 'Fighter (PHB) · Level 4',
        sourceTypes: ['class'],
      }),
      expect.objectContaining({ itemName: 'Skilled', itemSource: 'XPHB', attribution: 'Manual' }),
      expect.objectContaining({ itemName: 'Skilled', itemSource: 'PHB', attribution: 'Bonus' }),
      expect.objectContaining({
        itemName: 'Skilled',
        itemSource: 'XPHB',
        attribution: 'Sage · XPHB',
      }),
    ])
  })

  test('merges identical displayed choice attributions and names fixed spell variants', () => {
    const ledger = emptyProvenance()
    ledger.feats.alert = ['first', 'second'].map((grantVariant) => ({
      ...makeSourceTag('class', 'Test Class', 'choice', 'TEST'),
      grantVariant,
    }))
    ledger.feats['magic initiate'] = ['cleric', 'wizard'].map((grantVariant) => ({
      ...makeSourceTag('background', 'Sage', 'fixed', 'XPHB'),
      grantSource: 'XPHB',
      grantVariant,
    }))
    expect(getFeatRows(ledger).map(({ attribution }) => attribution)).toEqual([
      'Test Class · TEST',
      'Sage · XPHB · Cleric',
      'Sage · XPHB · Wizard',
    ])
    ledger.feats.edge = ['Edge | One', 'Edge | Two'].map((name) => ({
      ...makeSourceTag('manual', name, 'choice', 'PHB'),
      grantVariant: 'selection:ordinary',
    }))
    expect(
      getFeatRows(ledger)
        .slice(-2)
        .map(({ itemName }) => itemName),
    ).toEqual(['Edge | One', 'Edge | Two'])
  })

  test('build-proficiencies excludes manual rows and keeps pending choice rows', () => {
    const result = getSourcesRowsBySectionId({
      sectionId: 'build-proficiencies',
      proficiencyRows: {
        skills: [row('Arcana', ['class'])],
        savingThrows: [],
        armor: [],
        weapons: [],
        tools: [row("Smith's Tools", ['manual'])],
        languages: [row('Elvish', ['race'])],
        pendingChoices: [row('Pick one skill', ['class'], true)],
      },
      abilityBonusRows: [],
      featRows: [],
      featureRows: [],
      spellRows: [],
      equipmentRows: [],
    })

    expect(result.map((r) => r.itemName)).toEqual(['Arcana', 'Elvish', 'Pick one skill'])
  })

  test('build-class excludes class/subclass rows and keeps other source rows', () => {
    const result = getSourcesRowsBySectionId({
      sectionId: 'build-class',
      proficiencyRows: {
        skills: [row('Arcana', ['class'])],
        savingThrows: [],
        armor: [row('Light Armor', ['manual'])],
        weapons: [],
        tools: [],
        languages: [],
        pendingChoices: [],
      },
      abilityBonusRows: [],
      featRows: [],
      featureRows: [row('Rage', ['class'])],
      spellRows: [row('Magic Missile', ['subclass'])],
      equipmentRows: [],
    })

    expect(result.map((r) => r.itemName)).toEqual(['Light Armor'])
  })

  test('keeps the unblocked attribution from a mixed-source row', () => {
    const result = getSourcesRowsBySectionId({
      sectionId: 'build-class',
      proficiencyRows: {
        skills: [row('Perception', ['class', 'background'])],
        savingThrows: [],
        armor: [],
        weapons: [],
        tools: [],
        languages: [],
        pendingChoices: [],
      },
      abilityBonusRows: [],
      featRows: [],
      featureRows: [],
      spellRows: [],
      equipmentRows: [],
    })

    expect(result).toEqual([
      expect.objectContaining({
        itemName: 'Perception',
        attribution: 'background',
        sourceTypes: ['background'],
      }),
    ])
  })
})
