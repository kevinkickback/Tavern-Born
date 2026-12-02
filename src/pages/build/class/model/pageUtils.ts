import {
  getProgressiveChoiceGainCount,
  getRequiredChoiceSelectionCount,
} from '@/lib/5etools/classChoiceNormalization'
import {
  getSubclassFeatureGroups,
  getSubclassSelectionInfo,
  resolveSubclassFeatureRefs,
} from '@/lib/5etools/classData'
import {
  decodeClassFeatureReference,
  decodeSubclassFeatureReference,
  getClassFeatureIdentity,
  getClassFeatureReferenceLevel,
  getSubclassFeatureIdentity,
  getSubclassFeatureReferenceLevel,
  isExactSubclassFeatureReference,
} from '@/lib/5etools/classFeatureIdentity'
import { findClassReference } from '@/lib/5etools/classReference'
import { getCurrentDirectClassFeature } from '@/lib/5etools/directClassFeatureSource'
import { getEntityLookupKey } from '@/lib/5etools/lookups'
import { getDirectSubclassFeatureReference } from '@/lib/5etools/nativeSubclassFeatureSource'
import { matchesNativeSubclassGain } from '@/lib/5etools/nativeSubclassGain'
import { getPsaKnowledgeIntroDependency } from '@/lib/5etools/psaKnowledgeFeatures'
import { getASILevelsFromClass } from '@/lib/calculations/gameRules'
import { isSpellOnClassList } from '@/lib/calculations/spellProfiles'
import { getClassChoiceOptionKey } from '@/lib/character/classChoiceIdentity'
import {
  type ClassChoiceFeatureCatalogs,
  getEarnedFixedClassChoiceOptions,
} from '@/lib/character/classChoiceOptions'
import { EPIC_BOON_LEVEL, type EpicBoonSlot } from '@/lib/character/epicBoonSlots'
import type { FeatClassSlot } from '@/lib/character/featClassSlot'
import { optionalClassOwner } from '@/lib/character/optionalClassFeatureIdentity'
import type {
  ClassFeatureDisplay,
  SelectedFeatureState,
} from '@/pages/build/class/components/DetailsPanel'
import type { Class5e, Subclass5e } from '@/types/5etools'
import type { Character, CharacterClassEntry } from '@/types/character'
import type { NormalizedCharacterChoice } from '@/types/classRules'
import { isClassAsiFeatForSlot } from './asi'

/** Store the selected owner and printing, rather than a catalog-content snapshot. */
export interface SubclassDetailsSelection {
  kind: 'subclass'
  name: string
  source: string
  className: string
  classSource: string
}

export type ClassDetailsSelection = SelectedFeatureState | SubclassDetailsSelection

export function createSubclassDetailsSelection(
  classData: Class5e,
  subclass: Subclass5e,
): SubclassDetailsSelection {
  return {
    kind: 'subclass',
    name: subclass.name,
    source: subclass.source,
    className: classData.name,
    classSource: classData.source,
  }
}

export function resolveSubclassDetailsSelection(
  selection: ClassDetailsSelection | null,
  classData: Class5e | undefined,
): SelectedFeatureState | null {
  if (!selection || !('kind' in selection)) return selection
  if (
    classData &&
    !findClassReference({ name: selection.className, source: selection.classSource }, [classData])
  )
    return null
  const key = getEntityLookupKey(selection.name, selection.source)
  const subclass = classData?.subclasses?.find(
    (value) => getEntityLookupKey(value.name, value.source) === key,
  )
  const introTarget = subclass?.introFeatureRef
    ? getSubclassFeatureIdentity(decodeSubclassFeatureReference(subclass.introFeatureRef))
    : undefined
  const dependency = subclass && getPsaKnowledgeIntroDependency(subclass, introTarget)
  const entries =
    dependency && subclass && introTarget
      ? getDirectSubclassFeatureReference(subclass, introTarget)?.feature?.entries
      : subclass?.entries
  return {
    name: subclass?.name ?? selection.name,
    source: subclass?.source ?? selection.source,
    entries: resolveSubclassFeatureRefs(entries ?? [], subclass?.shortName, undefined, dependency),
    levelFeatures: getSubclassFeatureGroups(subclass),
  }
}

const normalized = (value: string | undefined) => value?.trim().toLowerCase()

/** Resolve the selected owner's declarations, which may point to another printing. */
export function getDisplayedClassFeatures(cls: Class5e, catalogs: ClassChoiceFeatureCatalogs) {
  if (cls.sourceIdentityConflict) return []
  const refs = cls.classFeatureRefs
  if (!refs) {
    if (cls.classFeatures !== undefined) return []
    return catalogs.classFeatures.filter((feature) =>
      findClassReference({ name: feature.className, source: feature.classSource }, [cls]),
    )
  }
  return refs.flatMap((ref) => {
    const target = getClassFeatureIdentity(ref)
    if (!target || catalogs.ambiguousClassFeatureTargets?.has(target)) return []
    const feature = getCurrentDirectClassFeature(cls, catalogs, target, undefined, {
      includeDisplayOnly: true,
    })
    return feature ? [feature] : []
  })
}

/** Slots displayed at this level, including gains that keep using a shared editor. */
export function getClassChoiceGainCount(choice: NormalizedCharacterChoice, level: number) {
  const independentGain = getProgressiveChoiceGainCount(choice, level)
  if (independentGain !== undefined) return independentGain
  if (level <= choice.level) return undefined
  const { optionFilter: filter, source } = choice
  const shared =
    filter?.entityType === 'item'
      ? source.kind === 'class-table' && filter.requiresMastery
      : filter?.entityType === 'optionalFeature' &&
        source.kind === 'optional-feature-progression' &&
        filter.featureTypes?.join() === 'EI'
  if (!shared) return undefined
  const gain =
    getRequiredChoiceSelectionCount(choice, level) -
    getRequiredChoiceSelectionCount(choice, level - 1)
  return gain > 0 ? gain : undefined
}

export function isProgressiveChoiceFeature(
  feature: ClassFeatureDisplay,
  choice: NormalizedCharacterChoice,
) {
  const origin = feature.origin
  if (
    origin?.kind !== 'declared' ||
    JSON.stringify(origin.owner) !== JSON.stringify(optionalClassOwner(choice.owner))
  )
    return false
  const label = normalized(choice.label)
  const name = normalized(feature.name)
  return (
    name === label ||
    name === `additional ${label}` ||
    name === normalized(choice.owner.featureName)
  )
}

export function isDeclaredProgressiveChoiceAnchor(
  feature: ClassFeatureDisplay,
  cls: Class5e | undefined,
  subclass: Subclass5e | undefined,
) {
  const origin = feature.origin
  if (
    origin?.kind !== 'declared' ||
    ('sourceIdentityConflict' in feature && feature.sourceIdentityConflict)
  )
    return false
  if (origin.owner[0] === 'subclass') {
    return (
      subclass?.subclassFeatureRefs?.filter(
        (ref) =>
          !ref.sourceIdentityConflict &&
          isExactSubclassFeatureReference({ ...ref }, ref.ref) &&
          getSubclassFeatureIdentity(decodeSubclassFeatureReference(ref.ref)) === origin.target,
      ).length === 1
    )
  }
  return (
    cls?.classFeatureRefs?.filter(
      (ref) =>
        !ref.feature?.sourceIdentityConflict &&
        getClassFeatureIdentity(ref) === origin.target &&
        getClassFeatureIdentity(decodeClassFeatureReference(ref.ref)) === origin.target,
    ).length === 1
  )
}

function isGenericSubclassGain(entries: readonly unknown[] = []) {
  const [heading, text = heading] = entries
  return (
    (entries.length === 1 ||
      (entries.length === 2 &&
        typeof heading === 'string' &&
        /^\{@i \d+\w+-level [\w ]+ feature\}$/i.test(heading.trim()))) &&
    typeof text === 'string' &&
    /^(?:At \d+\w{2} level, )?[Yy]ou gain (?:a|one|another) feature (?:from|granted (?:to you )?by) your (?:[A-Z]\w* )*(?:[A-Z]\w*|subclass|feature|choice)\.$/.test(
      text.trim(),
    )
  )
}

/** Show the selected subclass's active, exact rules at their earned levels. */
export function projectClassLevelFeatures(
  featuresByLevel: Map<number, ClassFeatureDisplay[]>,
  cls: Class5e | undefined,
  subclass: Subclass5e | undefined,
  sourceSubclass: Subclass5e | undefined,
  choices: readonly NormalizedCharacterChoice[],
  classLevel: number,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  if (
    !cls ||
    !subclass ||
    !sourceSubclass ||
    cls.sourceIdentityConflict ||
    subclass.sourceIdentityConflict ||
    sourceSubclass.sourceIdentityConflict ||
    !findClassReference({ name: subclass.className, source: subclass.classSource }, [cls]) ||
    !findClassReference({ name: sourceSubclass.className, source: sourceSubclass.classSource }, [
      cls,
    ]) ||
    !findClassReference(subclass, [sourceSubclass])
  )
    return featuresByLevel

  const result = new Map(featuresByLevel)
  const { subclassLevel } = getSubclassSelectionInfo(cls)
  for (const { level, features } of getSubclassFeatureGroups(subclass)) {
    if (level > classLevel) continue
    const refs =
      sourceSubclass.subclassFeatureRefs?.filter(
        (ref) => getSubclassFeatureReferenceLevel(ref) === level,
      ) ?? []
    const targets = refs.flatMap((ref) => {
      const decoded = decodeSubclassFeatureReference(ref.ref)
      const target = getSubclassFeatureIdentity(decoded)
      return target &&
        getDirectSubclassFeatureReference(sourceSubclass, target) &&
        getDirectSubclassFeatureReference(subclass, target)
        ? [target]
        : []
    })
    const exact = features.filter((feature) => {
      const target = getSubclassFeatureIdentity(feature)
      return (
        !!target &&
        targets.filter((ref) => ref === target).length === 1 &&
        features.filter((row) => getSubclassFeatureIdentity(row) === target).length === 1 &&
        !feature.sourceIdentityConflict &&
        !!feature.entries?.length
      )
    })
    if (!exact.length) continue
    const laterGain = level > (subclassLevel ?? Infinity)
    const intro = subclass.introFeatureRef
      ? getSubclassFeatureIdentity(decodeSubclassFeatureReference(subclass.introFeatureRef))
      : undefined
    const displayed = laterGain
      ? exact
      : exact.filter(
          (feature) =>
            (level === subclassLevel && intro && getSubclassFeatureIdentity(feature) !== intro) ||
            choices.some(
              (choice) =>
                level > choice.level &&
                getProgressiveChoiceGainCount(choice, level) &&
                isProgressiveChoiceFeature(feature, choice),
            ),
        )
    const current = result.get(level) ?? []
    const gainMarkers = cls.classFeatureRefs?.filter(
      (ref) => ref.gainSubclassFeature === true && getClassFeatureReferenceLevel(ref) === level,
    )
    const gainMarker =
      gainMarkers?.length === 1 ? getClassFeatureIdentity(gainMarkers[0]) : undefined
    const hasGainMarker =
      gainMarker &&
      (catalogs
        ? getCurrentDirectClassFeature(cls, catalogs, gainMarker, undefined, {
            includeDisplayOnly: true,
          })
        : matchesNativeSubclassGain(cls, gainMarker, level, 'at-level'))
    const classFeatures = current.map<ClassFeatureDisplay>((feature) => {
      if (
        !hasGainMarker ||
        feature.origin?.kind !== 'declared' ||
        feature.origin.target !== gainMarker
      )
        return feature
      const generic = isGenericSubclassGain(feature.entries)
      return {
        ...feature,
        redundantSubclassGain:
          laterGain && generic && refs.length === exact.length ? true : undefined,
        entries: [
          ...(generic ? [] : (feature.entries ?? [])),
          ...exact.map(({ name, entries }) => ({ type: 'entries', name, entries })),
        ],
      }
    })
    result.set(level, [...classFeatures, ...displayed])
  }
  if (catalogs)
    for (const choice of choices) {
      for (const { level, option, name, source, entries } of getEarnedFixedClassChoiceOptions(
        choice,
        catalogs,
        classLevel,
      )) {
        result.set(level, [
          ...(result.get(level) ?? []),
          {
            name,
            source,
            entries,
            origin: {
              kind: 'choice',
              fixed: true,
              owner: optionalClassOwner(choice.owner),
              choiceId: choice.id,
              earnedLevel: level,
              optionKey: getClassChoiceOptionKey(option),
            },
          },
        ])
      }
    }
  return result
}

interface CountAsiAndFeatSlotsParams {
  classProgression: CharacterClassEntry[]
  character: Character | null
  classLookup: Record<string, Class5e | undefined>
}

interface BuildLevelsToShowParams {
  featureLevels: Iterable<number>
  asiLevels: number[]
  subclassLevel: number | undefined
  viewingClassLevel: number
  spellChoicesByLevel: Map<number, unknown>
  classChoiceLevels?: number[]
}

function resolveClassForEntry(
  entry: Pick<CharacterClassEntry, 'name' | 'source'>,
  classLookup: Record<string, Class5e | undefined>,
): Class5e | undefined {
  return findClassReference(entry, Object.values(classLookup))
}

export function countTotalAsiAcrossClasses({
  classProgression,
  character,
  classLookup,
}: CountAsiAndFeatSlotsParams): number {
  if (!character) return 0

  let count = 0
  for (const entry of classProgression) {
    const cls = resolveClassForEntry(entry, classLookup)
    const levels = getASILevelsFromClass(cls)
    count += levels.filter((level) => level <= (entry.levels ?? 0)).length
  }
  return count
}

export function getAsiFeatSlots(
  character: Character | null,
  classProgression: CharacterClassEntry[],
  classes: readonly Class5e[],
  epicBoonSlots?: readonly EpicBoonSlot[],
): Array<FeatClassSlot & { available: boolean }> {
  if (!character) return []
  return classProgression.flatMap((entry) => {
    const cls = findClassReference(entry, classes)
    if (!entry.source || !cls || cls.sourceIdentityConflict) return []
    const classSource = entry.source
    const hasEpicBoon = epicBoonSlots?.some(({ owner }) => findClassReference(entry, [owner]))
    const usedLevels = new Set<number>()
    for (const feat of character.feats) {
      if (feat.classLevel && isClassAsiFeatForSlot(feat, entry.name, classSource))
        usedLevels.add(feat.classLevel)
    }
    for (const choice of character.asiChoices ?? []) {
      if (findClassReference(entry, [{ name: choice.className, source: choice.classSource }]))
        usedLevels.add(choice.level)
    }
    return getASILevelsFromClass(cls).flatMap((classLevel) =>
      classLevel <= entry.levels && !(hasEpicBoon && classLevel === EPIC_BOON_LEVEL)
        ? [
            {
              className: entry.name,
              classSource,
              classLevel,
              available: !usedLevels.has(classLevel),
            },
          ]
        : [],
    )
  })
}

export function buildLevelsToShow({
  featureLevels,
  asiLevels,
  subclassLevel,
  viewingClassLevel,
  spellChoicesByLevel,
  classChoiceLevels = [],
}: BuildLevelsToShowParams): number[] {
  const levels = new Set<number>()

  for (const level of featureLevels) {
    if (level > 0 && level <= viewingClassLevel) levels.add(level)
  }

  asiLevels
    .filter((level) => level <= viewingClassLevel)
    .forEach((level) => {
      levels.add(level)
    })

  if (subclassLevel !== undefined && subclassLevel <= viewingClassLevel) {
    levels.add(subclassLevel)
  }

  spellChoicesByLevel.forEach((_, level) => {
    if (level <= viewingClassLevel) {
      levels.add(level)
    }
  })

  classChoiceLevels
    .filter((level) => level > 0 && level <= viewingClassLevel)
    .forEach((level) => {
      levels.add(level)
    })

  return Array.from(levels).sort((a, b) => a - b)
}

export function filterClassSpells<
  T extends {
    classes?: { fromClassList?: Array<{ name?: string; source?: string }> }
  },
>(spells: T[], viewingClass?: string, viewingClassSource?: string): T[] {
  if (!viewingClass) return spells

  return spells.filter((spell) => isSpellOnClassList(spell, viewingClass, viewingClassSource))
}
