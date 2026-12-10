import { NATIVE_DRACONIC_SUBCLASSES } from '@/lib/5etools/draconicSubclassFeatureSource'
import { getEarnedSubclassFeatureSource } from '@/lib/5etools/ownedSubclassFeature'
import { readMaterialFreeSpellUses } from '@/lib/5etools/spellTokens'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { CompanionSpellSetup } from '@/lib/schema/customCompanionSchema'
import type { Spell5e } from '@/types/5etools'
import type { CharacterClassEntry } from '@/types/character'
import type { ClassFixedSpellStatus } from './optionalClassFixedSpells'

const phantasmal = 'subclass-feature|phantasmal creatures|wizard|xphb|illusionist|xphb|6|xphb'
const improvedIllusions = 'subclass-feature|improved illusions|wizard|xphb|illusionist|xphb|3|xphb'
const thrall = 'subclass-feature|create thrall|warlock|xphb|great old one|xphb|14|xphb'
const shadow = 'subclass-feature|beasts of ill omen|sorcerer|xphb|shadow|rhw|6|rhw'
const fey = [
  'subclass-feature|fey reinforcements|ranger|phb|fey wanderer|tce|11|tce',
  'subclass-feature|fey reinforcements|ranger|xphb|fey wanderer|xphb|11|xphb',
]

export interface SummonCastingBenefit {
  name: string
  entries: unknown[]
  free?: boolean
  spectral?: boolean
  withoutConcentration?: boolean
  temporaryHp?: number
  improvedIllusions?: boolean
}

export function getSummonCastingBenefit(
  spell: Spell5e,
  entry: CharacterClassEntry,
  calculation: CharacterCalculationContext,
  fixed?: ClassFixedSpellStatus,
): SummonCastingBenefit | undefined {
  const key = getSpellReferenceKey(spell.name, spell.source)
  const features = () =>
    getEarnedSubclassFeatureSource(
      calculation.character,
      entry,
      calculation.lookups.primary.classChoiceFeatureCatalogs,
    )?.features
  if (
    fixed?.castingNote &&
    fey.includes(fixed.target) &&
    (key === 'summon fey|xphb' || key === 'summon fey|tce')
  ) {
    return {
      name: fixed.featureName,
      entries: [fixed.castingNote],
      free: true,
      withoutConcentration: true,
    }
  }
  if (key === 'summon beast|xphb' && fixed?.target === shadow && fixed.castOnly) {
    const rule = features()?.find(({ target }) => target === shadow)?.feature
    if (rule?.entries)
      return { name: rule.name, entries: rule.entries, free: true, withoutConcentration: true }
  }
  if (key === 'summon dragon|xphb') {
    const rule = features()?.find(
      ({ target }) => target === NATIVE_DRACONIC_SUBCLASSES.xphb.companion,
    )?.feature
    const casts = readMaterialFreeSpellUses(rule?.entries ?? [])
    if (rule?.entries && casts && getSpellReferenceKey(casts.reference) === key)
      return { name: rule.name, entries: rule.entries, free: true, withoutConcentration: true }
  }
  if (key === 'summon beast|xphb' || key === 'summon fey|xphb') {
    const current = features()
    const rule = current?.find(({ target }) => target === phantasmal)?.feature
    const text = rule?.entries?.[0]
    if (
      rule?.entries &&
      typeof text === 'string' &&
      text.includes(`{@spell ${spell.name}|XPHB}`) &&
      text.includes('casting it without a slot halves the creature')
    ) {
      return {
        name: rule.name,
        entries: rule.entries,
        free: true,
        spectral: true,
        improvedIllusions: current?.some(({ target }) => target === improvedIllusions),
      }
    }
  }
  if (key === 'summon aberration|xphb') {
    const rule = features()?.find(({ target }) => target === thrall)?.feature
    const text = rule?.entries?.[0]
    if (
      rule?.entries &&
      typeof text === 'string' &&
      text.includes('{@spell Summon Aberration|XPHB}') &&
      text.includes('equal to your Warlock level plus your Charisma modifier')
    ) {
      return {
        name: rule.name,
        entries: rule.entries,
        withoutConcentration: true,
        temporaryHp: Math.max(0, entry.levels + calculation.abilityScores.modifiers.charisma),
      }
    }
  }
}

export function getSummonCastingAssumptions(
  spell: Spell5e,
  setup: CompanionSpellSetup,
  benefit: SummonCastingBenefit | undefined,
  featureCastNote: string | undefined,
) {
  const spectral = !!benefit?.spectral && (setup.summonVariant || setup.castMode === 'feature')
  const shortened = !!benefit?.withoutConcentration && setup.summonVariant
  const halfHp = spectral && setup.castMode === 'feature'
  const mode =
    setup.castMode === 'feature'
      ? 'without a spell slot'
      : setup.castMode === 'pact'
        ? 'with a Pact Magic slot'
        : 'with a Spellcasting slot'
  const duration = spell.duration?.[0]
  const units =
    typeof duration?.duration?.amount === 'number' &&
    `${duration.duration.amount} ${duration.duration.type}${duration.duration.amount === 1 ? '' : 's'}`
  const timing = shortened
    ? '1 minute, no concentration'
    : units && `${duration.concentration ? 'concentration, up to ' : ''}${units}`
  const distance = spell.range?.distance
  return {
    spectral,
    halfHp,
    temporaryHp: shortened ? benefit?.temporaryHp : undefined,
    rules: [
      {
        name: 'Casting assumptions',
        entries: [
          `Level ${setup.level} ${mode}${timing ? ` · ${timing}` : ''}.`,
          ...(featureCastNote ? [featureCastNote] : []),
          ...(spectral ? ['Illusion spell. The creature appears spectral.'] : []),
          ...(halfHp
            ? ['Slot-free Illusion cast. The creature has half its normal hit points.']
            : []),
          ...(spectral &&
          benefit?.improvedIllusions &&
          distance?.type === 'feet' &&
          distance.amount !== undefined &&
          distance.amount >= 10
            ? [`Improved Illusions: Range ${distance.amount + 60} feet. No Verbal component.`]
            : []),
        ],
      },
      ...(benefit ? [{ name: benefit.name, entries: benefit.entries }] : []),
    ],
  }
}
