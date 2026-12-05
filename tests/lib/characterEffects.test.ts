import { describe, expect, test } from 'vitest'
import { buildFeatLookup, buildRaceLookup } from '@/lib/5etools/lookups'
import { createCharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import {
  deriveStructuredFeatEffects,
  deriveStructuredItemEffects,
  getCharacterEffectResolutionContext,
  getCharacterEffects,
} from '@/lib/calculations/characterEffects'
import { resolveGrantedTrait, resolveNumericEffect } from '@/lib/calculations/effects'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  removeFeatChoiceCommand,
  replaceBonusFeatSelectionsCommand,
  resolveFeatChoiceCommand,
} from '@/lib/character/commands/featCommands'
import { buildInitialCharacter } from '@/lib/character/commands/originSelectionCommand'
import { applyFeatGrantBlocks } from '@/lib/provenance/applyFeatAndOptionalFeatureGrants'
import type { Feat5e, Race5e } from '@/types/5etools'
import { makeCharacterFixture } from '../fixtures/characterFixtures'

describe('character effect projection', () => {
  test('projects structured race fields without interpreting rules text', () => {
    const race = {
      name: 'Test Ancestry',
      source: 'TEST',
      darkvision: 45,
      resist: ['test damage'],
      immune: ['other damage'],
      conditionImmune: ['test condition'],
      entries: ['Unstructured prose is not an effect source.'],
    } as Race5e

    const character = buildInitialCharacter(
      { initial: { name: 'Structured ancestry' }, race },
      new Map(),
      () => [],
    )
    const effects = createCharacterCalculationContext(character, {
      racesByKey: buildRaceLookup([race]),
    }).effects.sourceDeclarations

    expect(effects.map((effect) => effect.target)).toEqual([
      { kind: 'sense', sense: 'darkvision' },
      { kind: 'damage-resistance', damageType: 'test damage' },
      { kind: 'damage-immunity', damageType: 'other damage' },
      { kind: 'condition-immunity', condition: 'test condition' },
    ])
    expect(effects.every((effect) => effect.source.name === race.name)).toBe(true)
  })

  test('combines stat settings with manual declarations and activation state', () => {
    const character = makeCharacterFixture({
      hitPoints: { current: 0, temporary: 0 },
      armorClassAdjustments: [
        {
          id: 'settings-adjustment',
          label: 'Settings adjustment',
          amount: 1,
          sourceType: 'other',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      manualEffects: [
        {
          id: 'manual-adjustment',
          label: 'Manual adjustment',
          target: { kind: 'initiative' },
          operation: { kind: 'add', value: 2 },
          source: { kind: 'manual', name: 'User adjustment' },
        },
      ],
      suppressedEffectIds: ['manual-adjustment'],
      effectFlags: { enabled: true },
      equipment: [
        { id: 'item', name: 'Test Item', type: 'G', quantity: 1, equipped: true, attuned: true },
      ],
    })

    expect(getCharacterEffects(character).map((effect) => effect.id)).toEqual([
      'settings:armor-class:settings-adjustment',
      'manual-adjustment',
    ])
    expect(getCharacterEffectResolutionContext(character)).toEqual({
      equipment: { item: { equipped: true, attuned: true } },
      flags: { enabled: true },
      suppressedEffectIds: ['manual-adjustment'],
    })
  })

  test('projects only unconditional structured feat grants with source-qualified resolution', () => {
    const feat = {
      name: 'Test Durable Gift',
      source: 'TEST',
      resist: ['test damage', { choose: { from: ['other damage'] } }],
      immune: ['other damage'],
      conditionImmune: ['test condition'],
      entries: ['Choice prose remains available for manual review.'],
    } as Feat5e
    const effects = deriveStructuredFeatEffects([feat, feat])

    expect(effects.map((effect) => effect.target)).toEqual([
      { kind: 'damage-resistance', damageType: 'test damage' },
      { kind: 'damage-immunity', damageType: 'other damage' },
      { kind: 'condition-immunity', condition: 'test condition' },
    ])
    expect(effects.every((effect) => effect.source.kind === 'feat')).toBe(true)
  })

  test('classic Alert initiative follows one or more valid elected owners and current rules', () => {
    const target = { name: 'Alert', source: 'PHB' }
    const alert: Feat5e = {
      ...target,
      entries: [{ type: 'list', items: ['You gain a +5 bonus to initiative.'] }],
    }
    const variant: Race5e = { name: 'Variant', source: 'PHB', feats: [{ any: 1 }] }
    const human: Race5e = { name: 'Human', source: 'PHB', subraces: [variant] }
    const initial = buildInitialCharacter(
      { initial: { originSystem: '2014' }, race: human, subrace: variant },
      new Map(),
      () => [],
    )
    const choiceId = initial.provenance.choices.find(({ domain }) => domain === 'feats')!.id
    const chosen = applyCharacterCommandResult(
      initial,
      resolveFeatChoiceCommand(initial, initial.provenance, choiceId, target),
    )
    const both = applyCharacterCommandResult(
      chosen,
      replaceBonusFeatSelectionsCommand(chosen, chosen.provenance, [target]),
    )
    const current = { racesByKey: buildRaceLookup([human]), featsByKey: buildFeatLookup([alert]) }
    const initiative = (character: typeof initial, lookup = current) =>
      createCharacterCalculationContext(character, lookup, current).initiativeModifier
    const base = initiative(initial)
    expect(initiative(chosen)).toBe(base + 5)
    expect(initiative(both)).toBe(base + 5)
    const origin = chosen.provenance.choices.find(({ id }) => id === choiceId)!
    const ambiguous = {
      ...chosen,
      provenance: {
        ...chosen.provenance,
        choices: [
          ...chosen.provenance.choices,
          { ...origin, selected: ['Skilled'], selectedRefs: [{ name: 'Skilled', source: 'PHB' }] },
        ],
      },
    }
    expect(initiative(ambiguous)).toBe(base)
    expect(initiative(chosen, { ...current, racesByKey: {} })).toBe(base)
    expect(
      initiative(chosen, {
        ...current,
        featsByKey: buildFeatLookup([{ ...alert, source: 'XPHB' }]),
      }),
    ).toBe(base)
    expect(
      initiative(chosen, {
        ...current,
        featsByKey: buildFeatLookup([{ ...alert, entries: {} as Feat5e['entries'] }]),
      }),
    ).toBe(base)
    expect(initiative(chosen)).toBe(base + 5)

    const removed = applyCharacterCommandResult(
      both,
      removeFeatChoiceCommand(both, both.provenance, choiceId, alert.name, alert.source),
    )
    expect(initiative(removed)).toBe(base + 5)
    const cleared = applyCharacterCommandResult(
      removed,
      replaceBonusFeatSelectionsCommand(removed, removed.provenance, []),
    )
    expect(initiative(cleared)).toBe(base)

    const unconfirmed = applyFeatGrantBlocks(
      initial.provenance,
      [{ 'alert|phb': true }, { 'skilled|phb': true }, { 'tough|phb': true }],
      'background',
      'Ruined',
      'BMT',
    )
    expect(unconfirmed.feats.alert).toBeDefined()
    expect(initiative({ ...initial, provenance: unconfirmed })).toBe(base)
  })

  test('projects structured item fields and gates every declaration by equipment state', () => {
    const itemData = {
      name: 'Test Implement',
      source: 'TEST',
      type: 'G',
      reqAttune: true,
      bonusAc: '+1',
      bonusSavingThrow: '+2',
      bonusAbilityCheck: '+1',
      bonusSpellAttack: '+3',
      bonusSpellSaveDc: '+2',
      modifySpeed: {
        static: { swim: 20 },
        multiply: { walk: 2, fly: 2 },
        bonus: { '*': 5 },
        equal: { fly: 'walk' },
      },
      resist: ['test damage'],
      entries: ['Rules prose is preserved but not interpreted.'],
    }
    const equipment = [
      {
        id: 'test-item',
        name: itemData.name,
        source: itemData.source,
        type: itemData.type,
        quantity: 1,
        equipped: true,
        attuned: false,
      },
    ]
    const effects = deriveStructuredItemEffects(equipment, new Map([['test', itemData]]))
    const inactiveContext = { equipment: { 'test-item': { equipped: true, attuned: false } } }
    const activeContext = { equipment: { 'test-item': { equipped: true, attuned: true } } }

    expect(effects.length).toBeGreaterThan(0)
    expect(
      effects.every((effect) => {
        const requirement = effect.requirements?.[0]
        return requirement?.kind === 'equipment' && requirement.itemId === 'test-item'
      }),
    ).toBe(true)
    expect(resolveNumericEffect(10, { kind: 'armor-class' }, effects, inactiveContext).value).toBe(
      10,
    )
    expect(resolveNumericEffect(10, { kind: 'armor-class' }, effects, activeContext).value).toBe(11)
    expect(
      resolveNumericEffect(
        0,
        { kind: 'saving-throw-modifier', ability: 'wisdom' },
        effects,
        activeContext,
      ).value,
    ).toBe(2)
    expect(
      resolveNumericEffect(
        0,
        { kind: 'ability-check-modifier', ability: 'wisdom' },
        effects,
        activeContext,
      ).value,
    ).toBe(1)
    expect(
      resolveNumericEffect(30, { kind: 'speed', mode: 'walk' }, effects, activeContext).value,
    ).toBe(70)
    expect(
      resolveNumericEffect(0, { kind: 'speed', mode: 'swim' }, effects, activeContext).value,
    ).toBe(20)
    expect(
      resolveNumericEffect(0, { kind: 'speed', mode: 'fly' }, effects, activeContext).value,
    ).toBe(5)
    expect(
      resolveGrantedTrait(
        { kind: 'damage-resistance', damageType: 'test damage' },
        effects,
        activeContext,
      ).granted,
    ).toBe(true)
  })
})
