import { getFeatSkillChoiceBlocks } from '@/lib/5etools/featExpertiseRules'
import { getFeatToolChoiceRule } from '@/lib/5etools/featProficiencyRules'
import { getDeclaredFeatOptionGroups } from '@/lib/5etools/homebrewChoiceRules'
import { deriveFeatOptionSteps } from '@/lib/5etools/parsers/featOptions'
import { checkAllPrerequisites } from '@/lib/calculations/prerequisiteRules'
import { buildEffectivePrerequisiteSnapshot } from '@/lib/calculations/prerequisiteSnapshot'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import { normalizeKey } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import type { AbilityScores, Character, FeatOptionSelections } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getFeatPrerequisiteEvidence } from './featPrerequisiteEvidence'
import { isHomebrewFeatEnabled } from './homebrewFeatAbility'
import { getHomebrewSpellSetup } from './homebrewSpellSelections'
import {
  getFeatOptionalFeatureOptions,
  resolveFeatOptionalFeatureSelections,
} from './optionalFeatureChoices'
import { buildToolSubtypeOptionsByKind } from './toolProficiencyChoices'

/** Per-domain current pools; incomplete unrelated setup never removes a valid foundation. */
export function getCurrentHomebrewFeatProficiencyPicks(
  feat: Feat5e,
  options: FeatOptionSelections | undefined,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  return deriveFeatOptionSteps(feat).flatMap((step) => {
    if (step.kind !== 'proficiency' || step.domain === 'weapons') return []
    const selected = options?.[step.domain] ?? []
    let pool: readonly string[] = []
    if (step.domain === 'skills') pool = step.optionPool ?? ALL_SKILLS
    if (step.domain === 'languages') pool = catalogs?.languages?.map((row) => row.name) ?? []
    if (step.domain === 'tools') {
      const rule = getFeatToolChoiceRule(feat)
      if (rule)
        pool = buildToolSubtypeOptionsByKind({
          items: [...(catalogs?.allConcreteTools ?? [])].filter(
            (row) => !row.sourceIdentityConflict,
          ),
        })[rule.kind].filter(
          (name) =>
            !rule.names ||
            rule.names.some((allowed) => normalizeKey(allowed) === normalizeKey(name)),
        )
    }
    const allowed = new Set(pool.map(normalizeKey))
    return selected.length === step.count &&
      new Set(selected.map(normalizeKey)).size === selected.length &&
      selected.every((name) => allowed.has(normalizeKey(name)))
      ? selected.map((name) => ({ domain: step.domain as 'skills' | 'tools' | 'languages', name }))
      : []
  })
}

/** Shape/count authority shared by confirmation and current-data grant projection. */
export function areHomebrewFeatSelectionsValid(feat: Feat5e, selections: FeatOptionSelections) {
  const spellSetup = getHomebrewSpellSetup(feat, selections)
  const spellRule = spellSetup?.declaration.rule
  if (selections.homebrewSpellSelections && !spellSetup) return false
  if (spellRule && spellSetup) {
    selections = spellSetup.options
    const abilityKey =
      spellRule.kind === 'increased-ability' || spellRule.castingFromAbilityIncrease
        ? 'abilityScore'
        : 'spellcastingAbility'
    const keys = new Set([
      abilityKey,
      'deriveAbilityFromHomebrew',
      'deriveGrantsFromHomebrew',
      ...(['increased-ability', 'scheduled'].includes(spellRule.kind) ? ['spells'] : []),
    ])
    return (
      Object.keys(selections).every((key) => keys.has(key)) &&
      spellRule.abilities.includes(selections[abilityKey] ?? '') &&
      (spellRule.kind !== 'increased-ability' || selections.spells?.length === 1)
    )
  }
  const steps = deriveFeatOptionSteps(feat)
  const keys = new Set<string>(
    steps.map((step) =>
      step.kind === 'proficiency'
        ? step.domain
        : step.kind === 'expertise'
          ? 'expertiseSkill'
          : step.kind,
    ),
  )
  if (
    Object.keys(selections).some(
      (key) =>
        key !== 'deriveAbilityFromHomebrew' && key !== 'deriveGrantsFromHomebrew' && !keys.has(key),
    )
  )
    return false
  return steps.every((step) => {
    if (step.kind === 'proficiency') {
      const values = selections[step.domain] ?? []
      if (
        values.length !== step.count ||
        new Set(values.map(normalizeKey)).size !== values.length ||
        values.some((value) => !value.trim() || value.length > 160)
      )
        return false
      if (step.domain === 'skills') {
        const pool = getFeatSkillChoiceBlocks(feat).flatMap((block) =>
          block.pool.length ? block.pool : ALL_SKILLS,
        )
        return values.every((value) => pool.includes(normalizeKey(value)))
      }
      return true
    }
    if (step.kind === 'abilityScore') return step.from.includes(selections.abilityScore ?? '')
    if (step.kind === 'expertise')
      return ALL_SKILLS.includes(normalizeKey(selections.expertiseSkill))
    if (step.kind === 'optionalFeatures') return selections.optionalFeatures?.length === step.count
    return false
  })
}

export function getDeclaredFeatOptionPool(
  character: Character,
  feat: Feat5e,
  catalogs?: ClassChoiceFeatureCatalogs,
  effectiveAbilityScores?: AbilityScores,
) {
  const [rule] = getDeclaredFeatOptionGroups(feat)
  if (!rule || !isHomebrewFeatEnabled(character, feat.source, catalogs?.sourceCatalog)) return []
  const snapshot = {
    ...buildEffectivePrerequisiteSnapshot({
      character,
      effectiveAbilityScores,
    }),
    ...getFeatPrerequisiteEvidence(character, catalogs, catalogs?.featExpertiseFeats ?? [feat]),
  }
  return getFeatOptionalFeatureOptions(
    character,
    rule.types[0],
    catalogs,
    (row) => checkAllPrerequisites(row, snapshot).met,
  )
}

export function getDeclaredFeatOptionSetup(
  character: Character,
  feat: Feat5e,
  options?: FeatOptionSelections,
  catalogs?: ClassChoiceFeatureCatalogs,
  effectiveAbilityScores?: AbilityScores,
) {
  const [rule] = getDeclaredFeatOptionGroups(feat)
  if (!rule) return
  return resolveFeatOptionalFeatureSelections(
    options?.optionalFeatures,
    rule.count,
    getDeclaredFeatOptionPool(character, feat, catalogs, effectiveAbilityScores),
  )
}
