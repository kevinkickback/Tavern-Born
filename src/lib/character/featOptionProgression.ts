import { getClassFeatureIdentity } from '@/lib/5etools/classFeatureIdentity'
import { getCoreFeatSpellKind } from '@/lib/5etools/coreFeatSpellRules'
import { getCurrentDirectClassFeature } from '@/lib/5etools/directClassFeatureSource'
import { getCurrentSelectedClass } from '@/lib/5etools/earnedClassFeatureSource'
import { getFeatOptionalFeatureStorageRule } from '@/lib/5etools/featOptionalFeatureRules'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { isRevisedMagicInitiate } from '@/lib/provenance/featSelectionIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Character, HitPointGain } from '@/types/character'
import type {
  FeatOptionReplacement,
  FeatOptionSelections,
  FeatSpellReplacement,
} from '@/types/feat'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { classLevelGainKey, getClassLevelTimeline } from './classLevelGainHistory'
import { getFeatSetupOwners } from './featSetupOwners'
import { isPlainSpellReference } from './managedClassSpellIdentity'

export type FeatOptionClassGain = Pick<HitPointGain, 'className' | 'classSource' | 'classLevel'>

export function getFeatOptionReplacementFor<T extends FeatOptionReplacement>(
  reference: string,
  applied: readonly T[],
) {
  const key = getSpellReferenceKey(reference)
  return [...applied].reverse().find(({ to }) => getSpellReferenceKey(to) === key)
}

export function isAbilityScoreImprovementGain(
  character: Character,
  gain: FeatOptionClassGain,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const entry = character.classProgression.find(
    ({ name, source }) => name === gain.className && source === gain.classSource,
  )
  const cls = entry && getCurrentSelectedClass(character, entry, catalogs)
  if (!cls || !catalogs) return false
  const refs = cls.classFeatureRefs?.filter(
    ({ feature }) =>
      feature?.level === gain.classLevel &&
      normalizeOwnerIdentity(feature.name) === 'ability score improvement',
  )
  const target = refs?.length === 1 && refs[0].feature && getClassFeatureIdentity(refs[0].feature)
  return !!target && !!getCurrentDirectClassFeature(cls, catalogs, target)
}

export function getFeatOptionAcquisitionDeadlines(character: Character) {
  const deadlines = new Map<string, number>()
  if (!character.hitPointGains?.length) return deadlines
  const gains = new Map(character.hitPointGains.map((gain) => [classLevelGainKey(gain), gain]))
  for (const { target, options } of getFeatSetupOwners(character, [])) {
    const { className, classSource, classLevel } = target
    if (!className || !classSource || classLevel === undefined) continue
    const replacements =
      character.originSystem === '2024' && isRevisedMagicInitiate(target)
        ? options?.magicInitiateReplacements
        : getCoreFeatSpellKind(target) === 'inherited-list'
          ? options?.featSpellReplacements
          : getFeatOptionalFeatureStorageRule(target)?.exchange
            ? options?.optionalFeatureReplacements
            : undefined
    const key = classLevelGainKey({ className, classSource, classLevel })
    for (const row of replacements ?? []) {
      const gain = gains.get(classLevelGainKey(row))
      if (gain)
        deadlines.set(key, Math.min(deadlines.get(key) ?? Infinity, gain.characterLevel - 1))
    }
  }
  return deadlines
}

export function getFeatOptionEarnedGains(character: Character) {
  const timeline =
    character.hitPointGains?.length &&
    getClassLevelTimeline(character, getFeatOptionAcquisitionDeadlines(character))
  return new Map(
    timeline
      ? timeline.flatMap(({ gain }) => (gain ? [[classLevelGainKey(gain), gain] as const] : []))
      : [],
  )
}

export function getClassProgressionAtFeatOptionGain(
  character: Character,
  gain: HitPointGain,
  timeline: NonNullable<ReturnType<typeof getClassLevelTimeline>>,
) {
  const past = timeline.slice(0, gain.characterLevel)
  return character.classProgression.flatMap((entry) => {
    const levels = past.reduce(
      (total, step) =>
        total + Number(step.className === entry.name && step.classSource === entry.source),
      0,
    )
    return levels ? [{ ...entry, levels }] : []
  })
}

function replaceOwnedOption(selections: string[], from: string, to: string) {
  const slot = selections.findIndex(
    (reference) => getSpellReferenceKey(reference) === getSpellReferenceKey(from),
  )
  if (
    slot < 0 ||
    selections.some((reference) => getSpellNameKey(reference) === getSpellNameKey(to))
  )
    return false
  selections[slot] = to
  return true
}

export function hasValidFeatOptionProgression(
  original: readonly string[] | undefined,
  stored: readonly FeatOptionReplacement[],
  earned: ReadonlyMap<string, HitPointGain>,
) {
  const selections = [...(original ?? [])]
  return stored
    .map((row) => ({ row, gain: earned.get(classLevelGainKey(row)) }))
    .sort((left, right) => (left.gain?.characterLevel ?? 0) - (right.gain?.characterLevel ?? 0))
    .every(({ row: { from, to }, gain }) => !!gain && replaceOwnedOption(selections, from, to))
}

function retainReplacements<T extends FeatOptionReplacement>(
  selections: readonly string[] | undefined,
  stored: T[] | undefined,
  earned: ReadonlyMap<string, number>,
) {
  if (!stored?.length) return stored
  const current = [...(selections ?? [])]
  const retained = stored
    .filter((row) => earned.has(classLevelGainKey(row)))
    .sort(
      (left, right) =>
        (earned.get(classLevelGainKey(left)) ?? 0) - (earned.get(classLevelGainKey(right)) ?? 0),
    )
    .filter(({ from, to }) => replaceOwnedOption(current, from, to))
  return retained.length === stored.length ? stored : retained
}

export function retainFeatOptionReplacements(
  options: FeatOptionSelections | undefined,
  earned: ReadonlyMap<string, number>,
) {
  if (!options) return options
  const { magicInitiateReplacements, optionalFeatureReplacements, featSpellReplacements, ...base } =
    options
  const spells = retainReplacements(options.spells, magicInitiateReplacements, earned)
  const ranked = retainReplacements(options.spells, featSpellReplacements, earned)
  const features = retainReplacements(options.optionalFeatures, optionalFeatureReplacements, earned)
  return spells === magicInitiateReplacements &&
    features === optionalFeatureReplacements &&
    ranked === featSpellReplacements
    ? options
    : {
        ...base,
        ...(spells?.length && { magicInitiateReplacements: spells }),
        ...(features?.length && { optionalFeatureReplacements: features }),
        ...(ranked?.length && { featSpellReplacements: ranked }),
      }
}

export function replayFeatOptionReplacements<T extends FeatOptionReplacement>(
  character: Character,
  original: readonly string[],
  stored: readonly T[] | undefined,
  matchesAll: (selections: readonly string[]) => boolean,
  canApply: (replacement: T, gain: HitPointGain) => boolean,
) {
  const selections = [...original]
  const complete = matchesAll(selections)
  let available = complete ? [...selections] : []
  const applied: T[] = []
  if (!stored?.length) return { available, selections, current: complete, applied }
  const earned = getFeatOptionEarnedGains(character)
  const replacements = [...stored].sort(
    (left, right) =>
      (earned.get(classLevelGainKey(left))?.characterLevel ?? 0) -
      (earned.get(classLevelGainKey(right))?.characterLevel ?? 0),
  )
  const appliedGains = new Set<string>()
  for (const replacement of replacements) {
    const key = classLevelGainKey(replacement)
    const gain = earned.get(key)
    const { from, to } = replacement
    if (
      !gain ||
      appliedGains.has(key) ||
      !isPlainSpellReference(from) ||
      !isPlainSpellReference(to) ||
      !canApply(replacement, gain)
    )
      continue
    if (!replaceOwnedOption(selections, from, to)) continue
    appliedGains.add(key)
    applied.push(replacement)
    if (matchesAll(selections)) available = [...selections]
  }
  return {
    available,
    selections,
    current: appliedGains.size === replacements.length && matchesAll(selections),
    applied,
  }
}

/** If a printing is withdrawn, use the latest earlier set that still has all three routes. */
export function replayMagicInitiateSpells(
  character: Character,
  options: FeatOptionSelections,
  currentRank: (reference: string) => number | null | undefined,
) {
  return replayRankedFeatSpells(
    character,
    options.spells,
    options.magicInitiateReplacements,
    [0, 0, 1],
    currentRank,
  )
}

export function replayRankedFeatSpells(
  character: Character,
  references: readonly string[] | undefined,
  replacements: readonly FeatSpellReplacement[] | undefined,
  ranks: readonly number[],
  currentRank: (reference: string) => number | null | undefined,
) {
  return replayFeatOptionReplacements(
    character,
    references ?? [],
    replacements,
    (selections) => {
      const remaining = [...ranks]
      return (
        selections.length === remaining.length &&
        selections.every((reference) => {
          const rank = currentRank(reference)
          const index = typeof rank === 'number' ? remaining.indexOf(rank) : -1
          if (index === -1) return false
          remaining.splice(index, 1)
          return true
        })
      )
    },
    ({ from, to, spellLevel }) =>
      [from, to].every((reference) => {
        const rank = currentRank(reference)
        return ranks.includes(spellLevel) && (rank === undefined || rank === spellLevel)
      }),
  )
}

export function hasSameMagicInitiateFoundation(
  before: FeatOptionSelections,
  after: FeatOptionSelections,
) {
  return (
    normalizeOwnerIdentity(before.spellcastingClass) ===
      normalizeOwnerIdentity(after.spellcastingClass) &&
    hasSameFeatOptionReferences(before.spells, after.spells)
  )
}

export function hasSameInheritedSpellFoundation(
  before: FeatOptionSelections,
  after: FeatOptionSelections,
) {
  return (
    before.spellListOwner === after.spellListOwner && hasSameMagicInitiateFoundation(before, after)
  )
}

export function hasSameFeatOptionReferences(
  before: string[] | undefined,
  after: string[] | undefined,
) {
  const keys = (values: string[] | undefined) =>
    (values ?? []).map((reference) => getSpellReferenceKey(reference)).sort()
  return JSON.stringify(keys(before)) === JSON.stringify(keys(after))
}
