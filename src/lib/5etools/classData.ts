import {
  decodeSubclassFeatureReference,
  getClassFeatureReferenceLevel,
  getSubclassFeatureIdentity,
  isExactSubclassFeatureReference,
} from '@/lib/5etools/classFeatureIdentity'
import { normalizeClassRules } from '@/lib/5etools/classRuleNormalization'
import { getParsedClassSpellSlotProgression } from '@/lib/5etools/classSpellSlotTable'
import {
  FEAT_CATEGORY_LABEL_FALLBACKS,
  NON_STANDARD_FEAT_SELECTION_CATEGORIES,
  OPTIONAL_FEATURE_TYPE_LABEL_FALLBACKS,
} from '@/lib/5etools/rulesetMetadata'
import { getMaxSpellLevelForClassLevel } from '@/lib/calculations/spellSlots'
import type {
  Class5e,
  ClassFeature,
  OptFeatureProg,
  OptionalFeatureLike,
  Subclass5e,
  SubclassFeature,
} from '@/types/5etools'
import type { CharacterClassEntry } from '@/types/character'

import type { ClassResourceDef } from '@/types/classRules'
import { findClassReference } from './classReference'
import { getPsaKnowledgeIntroDependency } from './psaKnowledgeFeatures'

/** Readable overview only; feature/grant declarations and externally supplied lore stay separate. */
export function getClassNarrativeEntries(row: {
  entries?: unknown
  fluffEntries?: unknown
  fluff?: unknown
}) {
  const fluff =
    row.fluff && typeof row.fluff === 'object' && !Array.isArray(row.fluff)
      ? (row.fluff as { entries?: unknown })
      : undefined
  return [row.fluffEntries, fluff?.entries, row.entries].flatMap((entries) =>
    Array.isArray(entries) ? entries : [],
  )
}

export type { OptFeatureProg, OptionalFeatureLike }

/**
 * Canonical map of 5etools optional feature type abbreviations to their full display names.
 * Mirrors `Parser.OPT_FEATURE_TYPE_TO_FULL` from the 5etools source.
 *
 * FALLBACK: 5etools does not expose this map as a structured JSON file; it is
 * defined only in the 5etools JS source. Remove and replace with a parsed
 * source if one becomes available.
 */
const OPT_FEATURE_TYPE_TO_FULL = OPTIONAL_FEATURE_TYPE_LABEL_FALLBACKS

/** Convert a 5etools optional feature type abbreviation to its full display name. */
export function optFeatureTypeToFull(type: string): string {
  if (import.meta.env.DEV && !(type in OPT_FEATURE_TYPE_TO_FULL)) {
    console.warn(`[classData] optFeatureTypeToFull: unknown optional feature type code "${type}"`)
  }
  return OPT_FEATURE_TYPE_TO_FULL[type] ?? type
}

/**
 * Canonical map of 5etools feat category abbreviations to their full display names.
 * Mirrors `Parser.FEAT_CATEGORY_TO_FULL` from the 5etools source.
 *
 * FALLBACK: 5etools does not expose this map as a structured JSON file; it is
 * defined only in the 5etools JS source. Remove and replace with a parsed
 * source if one becomes available.
 */
const FEAT_CATEGORY_TO_FULL = FEAT_CATEGORY_LABEL_FALLBACKS

/** Convert a 5etools feat category abbreviation to its full display name. */
export function featCategoryToFull(category: string): string {
  if (import.meta.env.DEV && !(category in FEAT_CATEGORY_TO_FULL)) {
    console.warn(`[classData] featCategoryToFull: unknown feat category code "${category}"`)
  }
  return FEAT_CATEGORY_TO_FULL[category] ?? category
}

/** Returns true when a feat can appear in the generic ASI-driven feat picker. */
export function isNormallySelectableFeatCategory(category?: string): boolean {
  if (!category) return true
  return !NON_STANDARD_FEAT_SELECTION_CATEGORIES.has(category)
}

/** Returns true when a feat can appear in the generic ASI-driven feat picker. */
export function isNormallySelectableFeat(
  feat: Pick<Class5e | { category?: string }, 'category'>,
): boolean {
  const category = typeof feat.category === 'string' ? feat.category : undefined
  return isNormallySelectableFeatCategory(category)
}

export interface SpellGainAtLevel {
  cantrips: number
  spells: number
  maxSpellLevel: number
  /** True when known-caster swap is available (level 2+ with spellsKnownProgression). */
  canSwap: boolean
}

export function getClassSpellGainAtLevel(
  classData: Class5e | undefined,
  level: number,
  standardProgressionClasses: Iterable<Class5e> = [],
): SpellGainAtLevel {
  if (!classData?.spellcastingAbility) {
    return { cantrips: 0, spells: 0, maxSpellLevel: 0, canSwap: false }
  }

  const cantripProg = Array.isArray(classData.cantripProgression)
    ? (classData.cantripProgression as number[])
    : undefined
  const spellsFixed = Array.isArray(classData.spellsKnownProgressionFixed)
    ? (classData.spellsKnownProgressionFixed as number[])
    : undefined
  const spellsKnown = Array.isArray(classData.spellsKnownProgression)
    ? (classData.spellsKnownProgression as number[])
    : undefined
  const preparedProg = Array.isArray(classData.preparedSpellsProgression)
    ? (classData.preparedSpellsProgression as number[])
    : undefined

  const idx = level - 1
  const prevIdx = level - 2
  const cantripsNow = cantripProg ? (cantripProg[idx] ?? 0) : 0
  const cantripsPrev = cantripProg && level > 1 ? (cantripProg[prevIdx] ?? 0) : 0
  const newCantrips = Math.max(0, cantripsNow - cantripsPrev)

  let newSpells = 0
  if (spellsFixed) {
    newSpells = spellsFixed[idx] ?? 0
  } else if (spellsKnown) {
    const spellsNow = spellsKnown[idx] ?? 0
    const spellsPrev = level > 1 ? (spellsKnown[prevIdx] ?? 0) : 0
    newSpells = Math.max(0, spellsNow - spellsPrev)
  } else if (preparedProg) {
    const spellsNow = preparedProg[idx] ?? 0
    const spellsPrev = level > 1 ? (preparedProg[prevIdx] ?? 0) : 0
    newSpells = Math.max(0, spellsNow - spellsPrev)
  }

  return {
    cantrips: newCantrips,
    spells: newSpells,
    maxSpellLevel: getMaxSpellLevelForClassLevel(classData, level, standardProgressionClasses),
    canSwap:
      level >= 2 &&
      (Array.isArray(classData.spellsKnownProgression) ||
        classData.preparedSpellsChange === 'level'),
  }
}

function groupFeaturesByLevel<T extends { level?: number }>(features: T[]): Map<number, T[]> {
  const map = new Map<number, T[]>()
  for (const feature of features) {
    const level = feature.level ?? 0
    if (!map.has(level)) map.set(level, [])
    map.get(level)?.push(feature)
  }
  return map
}

export const getSubclassSelectionKey = ({ name, source }: Pick<Subclass5e, 'name' | 'source'>) =>
  JSON.stringify([name, source])

export function getSubclassSelectionInfo(classData: Class5e | undefined): {
  subclassLevel: number | undefined
  subclassFeatureName: string | null
} {
  const ref = (classData?.classFeatureRefs ?? []).find(
    (featureRef) => featureRef.gainSubclassFeature === true,
  )

  return {
    subclassLevel: ref ? getClassFeatureReferenceLevel(ref) : 3,
    subclassFeatureName: ref?.feature?.name ?? ref?.name ?? null,
  }
}

// ── Class Resource Definitions ─────────────────────────────────────────────

/** 'cha-mod' → max = character's Charisma modifier (min 1), computed at render time. */
/**
 * Derives limited-use class resource definitions from 5etools class data.
 * Parsed from known resource columns in classTableGroups where possible; source-qualified adapters
 * fill resources that the upstream records expose only through prose.
 * Returns only resources with max > 0 at the given level.
 */
export function getClassResourceDefs(
  classData: Class5e | undefined,
  level: number,
): ClassResourceDef[] {
  if (!classData) return []
  const normalized =
    classData.normalizedRules ?? normalizeClassRules(classData, classData.classFeatureRefs ?? [])
  const maximumLevel = Math.max(
    1,
    ...normalized.resources.map((resource) => resource.maxPerLevel.length),
  )
  const idx = Math.max(1, Math.min(maximumLevel, level)) - 1
  return normalized.resources.filter((resource) => (resource.maxPerLevel[idx] ?? 0) > 0)
}

export function getClassHasRitualCasting(classData: Class5e | undefined): boolean {
  if (!classData) return false
  return (
    classData.normalizedRules ?? normalizeClassRules(classData, classData.classFeatureRefs ?? [])
  ).ritualCasting
}

export function getSelectedSubclassData(
  classData: Class5e | undefined,
  entry: Pick<CharacterClassEntry, 'subclass' | 'subclassSource'>,
): Subclass5e | undefined {
  if (!classData || !entry.subclass) return undefined
  const reference = { name: entry.subclass, source: entry.subclassSource }
  const matches = (classData.subclasses ?? []).filter((subclass) =>
    entry.subclassSource
      ? findClassReference(reference, [subclass])
      : subclass.name === entry.subclass && !subclass.source,
  )
  return matches.length === 1 && !matches[0].sourceIdentityConflict ? matches[0] : undefined
}

export function resolveClassProgressionRules(
  entry: Pick<CharacterClassEntry, 'name' | 'source' | 'subclass' | 'subclassSource'>,
  classes: readonly Class5e[],
) {
  const matches = classes.filter((cls) => findClassReference(entry, [cls]))
  const current = matches.length === 1 ? matches[0] : undefined
  if (!current || current.sourceIdentityConflict) return undefined
  if (entry.subclass && entry.subclassSource && !getSelectedSubclassData(current, entry))
    return undefined
  return current
}

/** Overlay subclass-owned spellcasting fields on the base class data. */
export function getEffectiveSpellcastingClassData(
  classData: Class5e | undefined,
  subclassData: Subclass5e | undefined,
): Class5e | undefined {
  if (!classData || !subclassData) return classData
  return {
    ...classData,
    spellcastingAbility: subclassData.spellcastingAbility ?? classData.spellcastingAbility,
    casterProgression: subclassData.casterProgression ?? classData.casterProgression,
    isSpellcaster: subclassData.isSpellcaster ?? classData.isSpellcaster,
    spellSlotProgression:
      subclassData.spellSlotProgression ??
      getParsedClassSpellSlotProgression({ classTableGroups: subclassData.subclassTableGroups }) ??
      classData.spellSlotProgression,
    cantripProgression: subclassData.cantripProgression ?? classData.cantripProgression,
    spellsKnownProgression: subclassData.spellsKnownProgression ?? classData.spellsKnownProgression,
    spellsKnownProgressionFixed:
      subclassData.spellsKnownProgressionFixed ?? classData.spellsKnownProgressionFixed,
    preparedSpells: subclassData.preparedSpells ?? classData.preparedSpells,
    preparedSpellsProgression:
      subclassData.preparedSpellsProgression ?? classData.preparedSpellsProgression,
    preparedSpellsChange: subclassData.preparedSpellsChange ?? classData.preparedSpellsChange,
  }
}

export function getSubclassFeatureGroups(
  subclass: Subclass5e | undefined,
): Array<{ level: number; features: SubclassFeature[] }> {
  const groups = subclass?.levelFeatures ?? []
  const displayedFeatureKeys = new Set(
    groups.flatMap((group) =>
      group.features.flatMap((feature) => {
        const key = getSubclassFeatureIdentity(feature)
        return key ? [key] : []
      }),
    ),
  )
  return groups
    .map((group) => ({
      ...group,
      features: group.features.map((feature) => ({
        ...feature,
        entries: resolveSubclassFeatureRefs(
          feature.entries ?? [],
          feature.subclassShortName ?? subclass?.shortName,
          displayedFeatureKeys,
          subclass && getPsaKnowledgeIntroDependency(subclass, getSubclassFeatureIdentity(feature)),
        ),
      })),
    }))
    .sort((a, b) => a.level - b.level)
}

export function getClassFeatureGroups(features: ClassFeature[]): Map<number, ClassFeature[]> {
  return groupFeaturesByLevel(features)
}

/** Returns the featureType array for an optional feature, normalizing string→array. */
export function getFeatureTypes(feature: OptionalFeatureLike): string[] {
  return Array.isArray(feature.featureType) ? feature.featureType : [feature.featureType ?? '']
}

/** Total optional features of this type allowed at the given class level. */
export function getOptFeatureTotal(prog: OptFeatureProg['progression'], level: number): number {
  if (level <= 0) return 0
  if (Array.isArray(prog)) return prog[level - 1] ?? 0
  let total = 0
  for (const [k, v] of Object.entries(prog)) {
    if (Number(k) <= level) total = Math.max(total, Number(v))
  }
  return total
}

/**
 * Expand refSubclassFeature entries for a specific selected subclass shortName.
 *
 * - Refs matching the given shortName are replaced with their resolved `.feature` entries.
 * - Refs for other subclasses are removed.
 * - Non-ref entries pass through unchanged; objects with nested `entries` are recursed.
 * - If `subclassShortName` is undefined or empty, all refs are filtered out.
 * - Targets already displayed as level features are omitted from nested expansion.
 */
export function resolveSubclassFeatureRefs(
  entries: unknown[],
  subclassShortName: string | undefined,
  displayedFeatureKeys?: ReadonlySet<string>,
  introDependency?: string,
): unknown[] {
  const selectedShortName = subclassShortName?.trim().toLowerCase()
  return entries.flatMap((e) => {
    if (typeof e !== 'object' || e === null) return [e]
    const obj = e as Record<string, unknown>
    if (obj.type !== 'refSubclassFeature') {
      if (Array.isArray(obj.entries)) {
        return [
          {
            ...obj,
            entries: resolveSubclassFeatureRefs(
              obj.entries,
              selectedShortName,
              displayedFeatureKeys,
              introDependency,
            ),
          },
        ]
      }
      return [e]
    }
    // Extract this ref's subclass shortName (segment 3 of the pipe-delimited string)
    const refStr = typeof obj.subclassFeature === 'string' ? obj.subclassFeature : ''
    const reference = decodeSubclassFeatureReference(refStr)
    const refShortName = reference.subclassShortName.trim().toLowerCase()
    const key = getSubclassFeatureIdentity(reference)
    const feature = obj.feature as SubclassFeature | undefined
    const exactIntro =
      !!introDependency &&
      key === introDependency &&
      isExactSubclassFeatureReference(obj, refStr) &&
      !!feature &&
      getSubclassFeatureIdentity(feature) === key &&
      !feature.sourceIdentityConflict &&
      !feature.featureOptionSourceConflict &&
      !feature.isClassFeatureVariant
    // Filter out if no subclass selected or ref is for a different subclass
    if (!selectedShortName || (refShortName && refShortName !== selectedShortName && !exactIntro)) {
      return []
    }
    if (key && displayedFeatureKeys?.has(key)) return []
    // Expand resolved feature entries
    if (feature?.entries && Array.isArray(feature.entries)) {
      return resolveSubclassFeatureRefs(
        feature.entries,
        exactIntro ? refShortName : selectedShortName,
        displayedFeatureKeys,
      )
    }
    // No resolved feature — return feature name as a string stub
    const featureName = refStr.split('|')[0] ?? ''
    return featureName ? [featureName] : []
  })
}
