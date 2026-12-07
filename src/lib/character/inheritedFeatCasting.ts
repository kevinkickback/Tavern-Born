import { getClassicSpellReprints } from '@/lib/5etools/classicSpellReprints'
import { findClassReference } from '@/lib/5etools/classReference'
import { getCurrentSelectedClass } from '@/lib/5etools/earnedClassFeatureSource'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import type { getInheritedFeatSpellRule } from '@/lib/5etools/inheritedFeatSpellRules'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { hasUniqueSpellRouteSource } from '@/lib/5etools/spellRouteSources'
import { getASILevelsFromClass } from '@/lib/calculations/gameRules'
import { checkAllPrerequisites } from '@/lib/calculations/prerequisiteRules'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'
import { resolveCurrentClassicBackgroundFeat } from './classicBackgroundFeatAuthority'
import { type FeatOptionTarget, getFeatSelectionKey } from './commands/featCommandIdentity'
import { getFeatClassSlot } from './featClassSlot'
import { getFeatPrerequisiteEvidence } from './featPrerequisiteEvidence'
import { getFeatSetupOwners } from './featSetupOwners'
import { createFeatSpellMatcher } from './featSpellChoices'

type InheritedSpellRule = NonNullable<ReturnType<typeof getInheritedFeatSpellRule>>

export function getInheritedSpellAbility(
  character: Character,
  feat: Feat5e,
  rule: InheritedSpellRule,
  target: FeatOptionTarget,
  feats: readonly Feat5e[],
  lookups?: EntityLookupSet,
) {
  if (!lookups) return
  const selectedKey = getFeatSelectionKey(target)
  const selected = [...character.feats, ...(character.specialFeats ?? [])].filter(
    (candidate) => getFeatSelectionKey(candidate) === selectedKey,
  )
  if (selected.length !== 1) return
  if (target.selectionKind === 'ordinary') {
    const slot = getFeatClassSlot(selected[0])
    const entry =
      slot &&
      findClassReference(
        { name: slot.className, source: slot.classSource },
        character.classProgression,
      )
    if (
      !slot ||
      !entry ||
      entry.levels < slot.classLevel ||
      !getASILevelsFromClass(
        getCurrentSelectedClass(character, entry, lookups.classChoiceFeatureCatalogs),
      ).includes(slot.classLevel)
    )
      return
  }
  const key = getFeatSelectionKey(rule.parent)
  const parents = feats.filter((candidate) => getFeatSelectionKey(candidate) === key)
  if (parents.length !== 1) return
  const evidence = getFeatPrerequisiteEvidence(
    character,
    lookups.classChoiceFeatureCatalogs,
    parents,
    {
      originLookups: lookups,
    },
  )
  if (!checkAllPrerequisites(feat, { progression: character.classProgression, ...evidence }).met)
    return
  const owners = getFeatSetupOwners(character, parents).filter(
    ({ target, options, provider }) =>
      target.fixedGrant &&
      getFeatSelectionKey(target) === key &&
      provider?.sourceType === 'background' &&
      options?.featVariant === rule.parent.variant &&
      !!resolveCurrentClassicBackgroundFeat(character, target.name, provider, parents, lookups),
  )
  if (owners.length !== 1) return
  return owners[0].options?.spellcastingAbility
}

function resolveInheritedSpell(reference: string, current?: Readonly<Record<string, Spell5e>>) {
  const spell = resolveSpellReference(reference, current ?? {})
  return spell && !spell.sourceIdentityConflict && hasUniqueSpellRouteSource(spell)
    ? spell
    : undefined
}

export function resolveAdeptSpell(
  rule: Extract<InheritedSpellRule, { kind: 'adept' }>,
  options: FeatOptionSelections | undefined,
  lookups?: EntityLookupSet,
) {
  if (options?.spells?.length !== 1) return
  const spell = resolveInheritedSpell(options.spells[0], lookups?.spellsByKey)
  return spell && createFeatSpellMatcher(rule.filter)(spell) ? spell : undefined
}

export function hasCompleteInheritedFeatOptions(
  rule: InheritedSpellRule,
  options?: FeatOptionSelections,
  lookups?: EntityLookupSet,
) {
  return rule.kind === 'adept'
    ? !!resolveAdeptSpell(rule, options, lookups)
    : !!options?.abilityScore && rule.scores.includes(options.abilityScore)
}

export function getEnvoySpells(
  character: Character,
  rule: Extract<InheritedSpellRule, { kind: 'envoy' }>,
  lookups: EntityLookupSet,
  rawSpellsByKey?: Readonly<Record<string, Spell5e>>,
) {
  const reprints =
    character.originSystem === '2024' ? getClassicSpellReprints(rawSpellsByKey) : undefined
  return rule.fixed.flatMap(({ reference, level, freeCastIgnoresMaterial }) => {
    const reprint = reprints?.byClassic.get(reference)
    const currentReference =
      reprints && !reprint?.classic.sourceIdentityConflict ? reprint?.revised : undefined
    const spell = resolveInheritedSpell(
      reprints ? (currentReference ?? '') : reference,
      lookups.spellsByKey,
    )
    return spell?.level === level ? [{ spell, freeCastIgnoresMaterial }] : []
  })
}
