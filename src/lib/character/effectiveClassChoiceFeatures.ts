import { BLESSED_STRIKES_ID } from '@/lib/5etools/blessedStrikesSource'
import { ELEMENTAL_FURY_ID } from '@/lib/5etools/elementalFurySource'
import type { InvocationCantripsByOwner } from '@/lib/5etools/warlockInvocationCantripSource'
import { checkAllPrerequisites } from '@/lib/calculations/prerequisiteRules'
import { buildEffectivePrerequisiteSnapshot } from '@/lib/calculations/prerequisiteSnapshot'
import { renderEntriesToText } from '@/lib/entryText'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import { addGrant } from '@/lib/provenance/ledger'
import { normalizeKey } from '@/lib/provenance/normalization'
import { makeSourceTag } from '@/lib/provenance/sourceLabels'
import type { AbilityScores, Character, SpellProfile } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getClassChoiceFeatureId, getFeatureOwnerKey } from './classChoiceIdentity'
import {
  type ClassChoicePrerequisiteContext,
  getCurrentClassChoiceSelections,
} from './currentClassChoiceSelections'
import { getFighterStylePair } from './fighterStyleChoices'
import { getProficiencyPrerequisiteEvidence } from './proficiencyPrerequisiteEvidence'

export type { ClassChoicePrerequisiteContext } from './currentClassChoiceSelections'

function buildEffectiveClassChoiceFeatureRoutes(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
  prerequisites?: ClassChoicePrerequisiteContext,
) {
  const {
    choiceIds,
    progressiveChoiceIds,
    masteredWeapons,
    masteredCompanionFamilies,
    selectedOptions,
    contributions,
  } = getCurrentClassChoiceSelections(character, catalogs, prerequisites)
  const featureIds = new Set<string>()
  const featureNamesByChoice = new Map<string, Set<string>>()
  // Grow only from independent providers and prior rounds. A pick cannot bootstrap itself or a cycle.
  const seed = character.features.filter((row) => !row.id.startsWith('class-choice:'))
  const accepted = new Set<number>()
  contributions.forEach((row, index) => {
    if (!row.guarded) accepted.add(index)
  })
  const baseSnapshot = contributions.some((row) => row.guarded)
    ? {
        ...buildEffectivePrerequisiteSnapshot({
          character: { ...character, features: seed },
          effectiveAbilityScores: prerequisites?.effectiveAbilityScores,
          effectiveSpellProfiles: prerequisites?.effectiveSpellProfiles ?? [],
        }),
        ...(contributions.some(
          (row) =>
            row.guarded &&
            row.prerequisite?.some((condition) => condition.proficiency !== undefined),
        )
          ? getProficiencyPrerequisiteEvidence(character, catalogs)
          : {}),
      }
    : undefined
  for (let round = 0; round <= contributions.length; round++) {
    if (!baseSnapshot) break
    const snapshot = {
      ...baseSnapshot,
      features: [...seed, ...[...accepted].map((index) => ({ name: contributions[index].name }))],
    }
    const additions = contributions.flatMap((row, index) =>
      !accepted.has(index) &&
      checkAllPrerequisites({ prerequisite: row.prerequisite }, snapshot, {
        className: row.className,
        classSource: row.classSource,
      }).met
        ? [index]
        : [],
    )
    if (!additions.length) break
    for (const index of additions) accepted.add(index)
  }
  for (const index of accepted) {
    const row = contributions[index]
    featureIds.add(row.id)
    const names = featureNamesByChoice.get(row.choiceId) ?? new Set<string>()
    names.add(row.name.trim().toLowerCase())
    featureNamesByChoice.set(row.choiceId, names)
  }
  return {
    featureIds,
    choiceIds,
    progressiveChoiceIds,
    masteredWeapons,
    masteredCompanionFamilies,
    featureNamesByChoice,
    contributions: [...accepted].map((index) => contributions[index]),
    selectedOptions: selectedOptions.filter(
      ({ selection, option, atWillInvocation, ambiguousInvocationPool }) =>
        (!!atWillInvocation && ambiguousInvocationPool) ||
        !['classFeature', 'subclassFeature', 'optionalFeature', 'psionic'].includes(
          option.entityType,
        ) ||
        featureIds.has(getClassChoiceFeatureId(selection, option)),
    ),
  }
}

const noCatalog = {}
const cache = new WeakMap<
  Character,
  WeakMap<
    object,
    {
      profiles?: readonly SpellProfile[]
      scores?: AbilityScores
      knownWarlockCantrips?: InvocationCantripsByOwner
      result: ReturnType<typeof buildEffectiveClassChoiceFeatureRoutes>
    }
  >
>()
export function getEffectiveClassChoiceFeatureRoutes(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
  prerequisites?: ClassChoicePrerequisiteContext,
) {
  let entries = cache.get(character)
  if (!entries) {
    entries = new WeakMap()
    cache.set(character, entries)
  }
  const key = catalogs ?? noCatalog
  const old = entries.get(key)
  if (
    old &&
    old.profiles === prerequisites?.effectiveSpellProfiles &&
    old.scores === prerequisites?.effectiveAbilityScores &&
    old.knownWarlockCantrips === prerequisites?.knownWarlockCantrips
  )
    return old.result
  const next = buildEffectiveClassChoiceFeatureRoutes(character, catalogs, prerequisites)
  entries.set(key, {
    profiles: prerequisites?.effectiveSpellProfiles,
    scores: prerequisites?.effectiveAbilityScores,
    knownWarlockCantrips: prerequisites?.knownWarlockCantrips,
    result: next,
  })
  return next
}

export function projectEffectiveClassChoiceFeatures(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
  prerequisites?: ClassChoicePrerequisiteContext,
): Character {
  const routes = getEffectiveClassChoiceFeatureRoutes(character, catalogs, prerequisites)
  const currentDescription = (row: (typeof routes.contributions)[number]) =>
    row.psionic ||
    row.choiceId === BLESSED_STRIKES_ID ||
    row.choiceId === ELEMENTAL_FURY_ID ||
    (row.guarded &&
      catalogs?.sourceCatalog?.some(
        (source) =>
          source.homebrewInternal &&
          source.abbreviation.toLowerCase() === row.feature.source.toLowerCase(),
      ))
  const features = character.features
    .filter((row) => !row.id.startsWith('class-choice:') || routes.featureIds.has(row.id))
    .map((row) => {
      const current = routes.contributions.find(
        (candidate) => currentDescription(candidate) && candidate.id === row.id,
      )
      if (!current) return row
      const description = renderEntriesToText(current.entries)
      return description !== row.description ? { ...row, description } : row
    })
  const existingIds = new Set(features.map((row) => row.id))
  for (const row of routes.contributions)
    if (!existingIds.has(row.id)) {
      features.push(
        currentDescription(row)
          ? { ...row.feature, description: renderEntriesToText(row.entries) }
          : row.feature,
      )
      existingIds.add(row.id)
    }
  const managed = new Set((character.classChoiceSelections ?? []).map((row) => row.choiceId))
  const suppressedStyleGrants = new Map<string, Set<string>>()
  const classFeatChoices = character.classFeatChoices?.flatMap((choice) => {
    if (!catalogs?.classes || !getFighterStylePair(choice.id)) return [choice]
    const owner = getFeatureOwnerKey(
      choice.className,
      choice.classSource,
      choice.subclassName,
      choice.subclassSource,
    )
    const allowed = routes.selectedOptions.filter(
      ({ selection }) =>
        selection.choiceId === choice.id &&
        getFeatureOwnerKey(
          selection.className,
          selection.classSource,
          selection.subclassName,
          selection.subclassSource,
        ) === owner,
    )
    const feats = choice.feats.filter((feat) => {
      const current = allowed.some(
        ({ option }) =>
          option.entityType === 'feat' &&
          feat.classLevel === option.slotLevel &&
          getFeatSelectionKey(option) === getFeatSelectionKey(feat),
      )
      if (!current) {
        const names = suppressedStyleGrants.get(choice.id) ?? new Set<string>()
        names.add(normalizeKey(feat.name))
        suppressedStyleGrants.set(choice.id, names)
      }
      return current
    })
    return feats.length === choice.feats.length
      ? [choice]
      : feats.length
        ? [{ ...choice, feats }]
        : []
  })
  let changed =
    features.length !== character.features.length ||
    features.some((row, index) => row !== character.features[index])
  const provenanceFeatures = Object.fromEntries(
    Object.entries(character.provenance.features).flatMap(([name, tags]) => {
      const kept = tags.filter(
        (tag) =>
          !(
            tag.sourceType === 'class' &&
            tag.grantVariant &&
            managed.has(tag.grantVariant) &&
            !routes.featureNamesByChoice.get(tag.grantVariant)?.has(name.trim().toLowerCase())
          ),
      )
      if (kept.length !== tags.length) changed = true
      return kept.length ? [[name, kept]] : []
    }),
  )
  const provenanceFeats = suppressedStyleGrants.size
    ? Object.fromEntries(
        Object.entries(character.provenance.feats).flatMap(([name, tags]) => {
          const kept = tags.filter(
            (tag) =>
              tag.sourceType !== 'class' ||
              !tag.grantVariant ||
              !suppressedStyleGrants.get(tag.grantVariant)?.has(name),
          )
          return kept.length ? [[name, kept]] : []
        }),
      )
    : character.provenance.feats
  changed ||= suppressedStyleGrants.size > 0
  const baseLedger = changed
    ? { ...character.provenance, features: provenanceFeatures, feats: provenanceFeats }
    : character.provenance
  let provenance = baseLedger
  for (const row of routes.contributions)
    provenance = addGrant(provenance, 'features', row.name, {
      ...makeSourceTag('class', row.className, 'choice', row.classSource),
      grantVariant: row.choiceId,
    })
  changed ||= provenance !== baseLedger
  return changed
    ? {
        ...character,
        features,
        classFeatChoices,
        provenance,
      }
    : character
}
