import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { isRevisedMagicInitiate } from '@/lib/provenance/featSelectionIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Character } from '@/types/character'
import type { FeatOptionSelections } from '@/types/feat'
import { classLevelGainKey, getClassLevelTimeline } from './classLevelGainHistory'
import { getFeatSetupOwners } from './featSetupOwners'
import { isPlainSpellReference } from './managedClassSpellIdentity'

export function getMagicInitiateAcquisitionDeadlines(character: Character) {
  const deadlines = new Map<string, number>()
  if (character.originSystem !== '2024' || !character.hitPointGains?.length) return deadlines
  const gains = new Map(character.hitPointGains.map((gain) => [classLevelGainKey(gain), gain]))
  for (const { target, options } of getFeatSetupOwners(character, [])) {
    const { className, classSource, classLevel } = target
    if (!isRevisedMagicInitiate(target) || !className || !classSource || classLevel === undefined)
      continue
    const key = classLevelGainKey({ className, classSource, classLevel })
    for (const row of options?.magicInitiateReplacements ?? []) {
      const gain = gains.get(classLevelGainKey(row))
      if (gain)
        deadlines.set(key, Math.min(deadlines.get(key) ?? Infinity, gain.characterLevel - 1))
    }
  }
  return deadlines
}

export function getMagicInitiateEarnedGains(character: Character) {
  const timeline =
    character.hitPointGains?.length &&
    getClassLevelTimeline(character, getMagicInitiateAcquisitionDeadlines(character))
  return new Map(
    timeline
      ? timeline.flatMap(({ gain }) => (gain ? [[classLevelGainKey(gain), gain] as const] : []))
      : [],
  )
}

export function retainMagicInitiateReplacements(
  options: FeatOptionSelections | undefined,
  earned: ReadonlyMap<string, number>,
) {
  if (!options?.magicInitiateReplacements?.length) return options
  const { magicInitiateReplacements: stored, ...base } = options
  const current = new Set(
    (options.spells ?? []).map((reference) => getSpellReferenceKey(reference)),
  )
  const retained = stored
    .filter((row) => earned.has(classLevelGainKey(row)))
    .sort(
      (left, right) =>
        (earned.get(classLevelGainKey(left)) ?? 0) - (earned.get(classLevelGainKey(right)) ?? 0),
    )
    .filter(({ from, to }) => {
      const fromKey = getSpellReferenceKey(from)
      const toKey = getSpellReferenceKey(to)
      if (!current.has(fromKey) || current.has(toKey)) return false
      current.delete(fromKey)
      current.add(toKey)
      return true
    })
  if (retained.length === stored.length) return options
  return retained.length ? { ...base, magicInitiateReplacements: retained } : base
}

/** If a printing is withdrawn, use the latest earlier set that still has all three routes. */
export function replayMagicInitiateSpells(
  character: Character,
  options: FeatOptionSelections,
  currentRank: (reference: string) => number | null | undefined,
) {
  const selections = [...(options.spells ?? [])]
  const matchesAll = () => {
    const ranks = selections.map(currentRank)
    return (
      ranks.length === 3 && ranks.filter((rank) => rank === 0).length === 2 && ranks.includes(1)
    )
  }
  let available = matchesAll() ? [...selections] : []
  if (!options.magicInitiateReplacements?.length)
    return { available, current: available.length === 3 }
  const earned = getMagicInitiateEarnedGains(character)
  const replacements = [...options.magicInitiateReplacements].sort(
    (left, right) =>
      (earned.get(classLevelGainKey(left))?.characterLevel ?? 0) -
      (earned.get(classLevelGainKey(right))?.characterLevel ?? 0),
  )
  const appliedGains = new Set<string>()
  for (const replacement of replacements) {
    const key = classLevelGainKey(replacement)
    if (!earned.has(key) || appliedGains.has(key)) continue
    const { from, to, spellLevel } = replacement
    if (!isPlainSpellReference(from) || !isPlainSpellReference(to)) continue
    const fromRank = currentRank(from)
    const toRank = currentRank(to)
    if (
      (fromRank !== undefined && fromRank !== spellLevel) ||
      (toRank !== undefined && toRank !== spellLevel)
    )
      continue
    const slot = selections.findIndex(
      (reference) => getSpellReferenceKey(reference) === getSpellReferenceKey(from),
    )
    if (
      slot < 0 ||
      selections.some((reference) => getSpellNameKey(reference) === getSpellNameKey(to))
    )
      continue
    selections[slot] = to
    appliedGains.add(key)
    if (matchesAll()) available = [...selections]
  }
  return { available, current: appliedGains.size === replacements.length && matchesAll() }
}

export function hasSameMagicInitiateFoundation(
  before: FeatOptionSelections,
  after: FeatOptionSelections,
) {
  const keys = (value: FeatOptionSelections) =>
    (value.spells ?? []).map((reference) => getSpellReferenceKey(reference)).sort()
  return (
    normalizeOwnerIdentity(before.spellcastingClass) ===
      normalizeOwnerIdentity(after.spellcastingClass) &&
    JSON.stringify(keys(before)) === JSON.stringify(keys(after))
  )
}
