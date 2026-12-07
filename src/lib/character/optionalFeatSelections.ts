import { findClassReference } from '@/lib/5etools/classReference'
import { permitsClassRuleSource } from '@/lib/5etools/earnedClassFeatureSource'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { Feat5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import type { FeatOptionSelections, OptionalFeatureReplacement } from '@/types/feat'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { hasCurrentFeatCastingOwner } from './featCastingOwner'
import {
  type FeatOptionClassGain,
  isAbilityScoreImprovementGain,
  replayFeatOptionReplacements,
} from './featOptionProgression'
import { getFeatSetupOwners } from './featSetupOwners'

import {
  type getFeatOptionalFeatureOptions,
  resolveFeatOptionalFeatureSelections,
} from './optionalFeatureChoices'

type OptionalFeaturePool = ReturnType<typeof getFeatOptionalFeatureOptions>

export function resolveFeatOptionalFeatureProgression(
  character: Character,
  options: FeatOptionSelections | undefined,
  count: number,
  pool: OptionalFeaturePool,
  canReplace: (
    gain: import('@/types/character').HitPointGain,
    replacement: OptionalFeatureReplacement,
  ) => boolean,
) {
  if (!options) return
  const resolve = (selections: readonly string[]) =>
    resolveFeatOptionalFeatureSelections(selections, count, pool)
  const replay = replayFeatOptionReplacements(
    character,
    options.optionalFeatures ?? [],
    options.optionalFeatureReplacements,
    (selections) => !!resolve(selections)?.complete,
    (replacement, gain) =>
      canReplace(gain, replacement) &&
      pool.some(
        ({ reference }) => getSpellReferenceKey(reference) === getSpellReferenceKey(replacement.to),
      ),
  )
  const result = resolve(replay.selections)
  const followUps = new Map(
    options.optionalFeatureFollowUps?.map((row) => [getSpellReferenceKey(row.parent), row]),
  )
  for (const { from, to, followUp } of replay.applied) {
    followUps.delete(getSpellReferenceKey(from))
    if (followUp) followUps.set(getSpellReferenceKey(to), followUp)
  }
  return (
    result && { ...result, current: replay.current, followUps, appliedReplacements: replay.applied }
  )
}

export function getCurrentOptionalFeatureFeatOwners(
  character: Character,
  matches: (feat: Feat5e) => boolean,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const feats = catalogs?.featExpertiseFeats?.filter(matches) ?? []
  if (feats.length !== 1 || !permitsClassRuleSource(character, feats[0].source)) return []
  const [feat] = feats
  return getFeatSetupOwners(character, feats)
    .filter((owner) =>
      hasCurrentFeatCastingOwner(character, owner, {
        ...catalogs?.featOriginLookups,
        classChoiceFeatureCatalogs: catalogs,
      }),
    )
    .map((owner) => ({ feat, owner }))
}

function characterAtPendingGain(character: Character, gain: FeatOptionClassGain) {
  const address = { name: gain.className, source: gain.classSource }
  const existing = findClassReference(address, character.classProgression)
  if ((existing?.levels ?? 0) + 1 !== gain.classLevel) return
  return {
    ...character,
    classProgression: existing
      ? character.classProgression.map((entry) =>
          entry === existing ? { ...entry, levels: gain.classLevel } : entry,
        )
      : [...character.classProgression, { ...address, levels: 1 }],
  }
}

export function getOptionalFeatureReplacementChoices(
  character: Character,
  getFeatOwners: () => ReadonlyArray<{
    feat: Feat5e
    owner: ReturnType<typeof getFeatSetupOwners>[number]
    setup?: ReturnType<typeof resolveFeatOptionalFeatureProgression>
    rule: { exchangeAtAsi?: boolean; exchangeAtAnyGain?: boolean }
  }>,
  getPool: (
    character: Character,
    feat: Feat5e,
    catalogs?: ClassChoiceFeatureCatalogs,
  ) => OptionalFeaturePool,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  gain?: FeatOptionClassGain,
  excludeOwnedOptions = false,
) {
  if (!gain) return []
  const advanced = characterAtPendingGain(character, gain)
  if (!advanced) return []
  const asi = isAbilityScoreImprovementGain(character, gain, catalogs)
  const owners = getFeatOwners()
  const ownedNames = excludeOwnedOptions
    ? new Set(
        owners.flatMap(({ setup }) => setup?.picks.map(({ name }) => getSpellNameKey(name)) ?? []),
      )
    : undefined
  return owners.flatMap(({ feat, owner, setup, rule }) => {
    if (
      (!rule.exchangeAtAnyGain && !(rule.exchangeAtAsi && asi)) ||
      !owner.options ||
      !setup?.complete ||
      !setup.current
    )
      return []
    const eligibilityCharacter = rule.exchangeAtAnyGain ? advanced : character
    const chosenNames = new Set(setup.picks.map(({ name }) => getSpellNameKey(name)))
    const incoming = getPool(eligibilityCharacter, feat, catalogs)
      .filter(
        ({ name }) =>
          !chosenNames.has(getSpellNameKey(name)) && !ownedNames?.has(getSpellNameKey(name)),
      )
      .map(({ reference }) => reference)
    return incoming.length
      ? [
          {
            target: owner.target,
            options: owner.options,
            focusKey: owner.focusKey,
            label: owner.label,
            outgoing: setup.picks.map(({ reference }) => reference),
            incoming,
            eligibilityCharacter,
          },
        ]
      : []
  })
}
