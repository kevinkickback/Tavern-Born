import { normalizeSubclassRules } from '@/lib/5etools/classChoiceNormalization'
import {
  decodeClassFeatureReference,
  decodeSubclassFeatureReference,
  getClassFeatureIdentity,
  getSubclassFeatureIdentity,
  isExactSubclassFeatureReference,
} from '@/lib/5etools/classFeatureIdentity'
import { normalizeClassRules } from '@/lib/5etools/classRuleNormalization'
import { getSubclassIntroEntries } from '@/lib/5etools/subclassContent'
import { isRitualSpell } from '@/lib/calculations/spellUtils'
import type {
  Background5e,
  Class5e,
  ClassFeature,
  ClassFeatureReference,
  Feat5e,
  Item5e,
  Language5e,
  Race5e,
  Spell5e,
  Subclass5e,
  SubclassFeature,
  SubclassFeatureReference,
} from '@/types/5etools'
import { getSubclassReprintKey } from './reprints'
import { filterSpellRouteSources } from './spellRouteSources'
import { collectUnconditionalFeatureReferences } from './unconditionalFeatureReferences'

export interface RaceFilters {
  sources?: string[]
  suppressedKeys?: Set<string>
  allowedKeys?: ReadonlySet<string>
  sizes?: string[]
  hasAbilityScore?: string[]
  hasDarkvision?: boolean
}

export interface ClassFilters {
  sources?: string[]
  suppressedKeys?: Set<string>
  allowedSubclassKeys?: ReadonlySet<string>
  hasProficiency?: string[]
  spellcaster?: boolean
  hitDice?: number[]
}

export interface SpellFilters {
  sources?: string[]
  suppressedKeys?: Set<string>
  levels?: number[]
  schools?: string[]
  classes?: string[]
  concentration?: boolean
  ritual?: boolean
  components?: {
    verbal?: boolean
    somatic?: boolean
    material?: boolean
  }
}

export interface BackgroundFilters {
  sources?: string[]
  suppressedKeys?: Set<string>
  hasSkill?: string[]
  hasLanguage?: string[]
}

export interface FeatFilters {
  sources?: string[]
  suppressedKeys?: Set<string>
  allowedKeys?: ReadonlySet<string>
  categories?: string[]
  hasPrerequisite?: boolean
  grantsAbilityScore?: boolean
}

export interface ItemFilters {
  sources?: string[]
  suppressedKeys?: Set<string>
  types?: string[]
  rarities?: string[]
  weaponCategories?: string[]
  armorCategories?: string[]
}

export interface LanguageFilters {
  sources?: string[]
}

const isSuppressed = (
  name: string | undefined,
  source: string | undefined,
  suppressedKeys?: Set<string>,
) => {
  if (!name || !source || !suppressedKeys || suppressedKeys.size === 0) {
    return false
  }
  return suppressedKeys.has(`${name}|${source}`)
}

type SubclassFeatureInclusion = (
  name: string | undefined,
  source: string,
  target?: string,
  dependencyTarget?: string,
) => boolean

function buildFeatureSuppressionCheck(keys: ReadonlySet<string> | undefined) {
  const normalized = new Set(keys ? [...keys].map((key) => key.trim().toLowerCase()) : [])
  return (name: string | undefined, source: string, target?: string) =>
    normalized.has(`${name?.trim() ?? ''}|${source.trim()}`.toLowerCase()) ||
    (!!target && normalized.has(target))
}

const removedNestedSubclassFeature = Symbol('removedNestedSubclassFeature')

function classFeatureIdentity(
  feature: string | ClassFeature | ClassFeatureReference,
  fallbackSource: string,
): { name: string | undefined; source: string; target?: string } {
  const decoded = typeof feature === 'string' ? decodeClassFeatureReference(feature) : feature
  const identity = getClassFeatureIdentity(decoded)
  return {
    name: decoded.name,
    target: identity,
    source: identity
      ? identity.split('|').slice(-1)[0].toUpperCase()
      : typeof feature === 'string'
        ? ''
        : decoded.source?.trim() || fallbackSource,
  }
}

function subclassFeatureIdentity(
  feature: string | SubclassFeature | SubclassFeatureReference,
  fallbackSource: string,
): { name: string | undefined; source: string; target?: string; dependencyTarget?: string } {
  const record =
    typeof feature === 'string' ? undefined : (feature as unknown as Record<string, unknown>)
  const uid =
    typeof feature === 'string'
      ? feature
      : record?.type === 'refSubclassFeature'
        ? record.subclassFeature
        : record?.ref
  const attached = record?.feature as SubclassFeature | undefined
  const decoded =
    typeof uid === 'string' && uid.trim()
      ? decodeSubclassFeatureReference(uid)
      : typeof feature === 'string'
        ? decodeSubclassFeatureReference(feature)
        : record?.type === 'refSubclassFeature' && attached
          ? attached
          : feature
  const identity = getSubclassFeatureIdentity(decoded)
  const exact =
    !!identity &&
    record?.sourceIdentityConflict !== true &&
    record?.featureOptionSourceConflict !== true &&
    (!record ||
      (uid === undefined && record.type !== 'refSubclassFeature') ||
      (typeof uid === 'string' &&
        (uid.trim()
          ? isExactSubclassFeatureReference(record, uid)
          : record.type !== 'refSubclassFeature'))) &&
    (!attached ||
      (getSubclassFeatureIdentity(attached) === identity &&
        attached.featureOptionSourceConflict !== true &&
        attached.sourceIdentityConflict !== true))
  return {
    name: decoded.name,
    target: identity,
    ...(exact ? { dependencyTarget: identity } : {}),
    source: identity
      ? identity.split('|').slice(-1)[0].toUpperCase()
      : typeof feature === 'string'
        ? ''
        : decoded.source?.trim() || fallbackSource,
  }
}

function pruneNestedSubclassFeatureRecords(
  value: unknown,
  include: SubclassFeatureInclusion,
  fallbackSource: string,
  unconditional = true,
): unknown | typeof removedNestedSubclassFeature {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => {
      const filtered = pruneNestedSubclassFeatureRecords(
        entry,
        include,
        fallbackSource,
        unconditional,
      )
      return filtered === removedNestedSubclassFeature ? [] : [filtered]
    })
  }
  if (!value || typeof value !== 'object') return value

  const record = value as Record<string, unknown>
  let nestedSource = fallbackSource
  let dependencyPath = unconditional
  if (record.type === 'refSubclassFeature') {
    const identity = subclassFeatureIdentity(
      record as unknown as SubclassFeatureReference,
      fallbackSource,
    )
    nestedSource = identity.source
    if (
      !include(
        identity.name,
        nestedSource,
        identity.target,
        unconditional ? identity.dependencyTarget : undefined,
      )
    )
      return removedNestedSubclassFeature
    dependencyPath &&= !!identity.dependencyTarget
  }

  const filteredEntries = Object.entries(record).flatMap(([key, entry]) => {
    const filtered = pruneNestedSubclassFeatureRecords(
      entry,
      include,
      nestedSource,
      dependencyPath && record.type !== 'options',
    )
    return filtered === removedNestedSubclassFeature ? [] : [[key, filtered] as const]
  })
  return Object.fromEntries(filteredEntries)
}

function pruneNestedSubclassFeatures(
  feature: SubclassFeature,
  include: SubclassFeatureInclusion,
  fallbackSource: string,
  dependencyPath: boolean,
): SubclassFeature {
  if (feature.entries === undefined) return feature
  const entries = pruneNestedSubclassFeatureRecords(
    feature.entries,
    include,
    fallbackSource,
    dependencyPath,
  )
  return {
    ...feature,
    entries: entries === removedNestedSubclassFeature ? [] : (entries as unknown[]),
  }
}

function filterSubclassContent(
  subclass: Subclass5e,
  include: SubclassFeatureInclusion,
): Pick<Subclass5e, 'subclassFeatures' | 'subclassFeatureRefs' | 'levelFeatures'> {
  const directTargets = subclass.subclassFeatureRefs
    ? new Set(
        subclass.subclassFeatureRefs.flatMap((reference) => {
          const identity = subclassFeatureIdentity(reference, subclass.source)
          return reference.feature && identity.dependencyTarget ? [identity.dependencyTarget] : []
        }),
      )
    : undefined
  const directDependency = (target: string | undefined) =>
    !!target && (!directTargets || directTargets.has(target))
  // Keep one producer object when a reference and its level group mirror the same input.
  const prunedDirect = new WeakMap<SubclassFeature, SubclassFeature>()
  const prunedDependency = new WeakMap<SubclassFeature, SubclassFeature>()
  const prune = (feature: SubclassFeature, dependencyPath: boolean) => {
    const cache = dependencyPath ? prunedDependency : prunedDirect
    const existing = cache.get(feature)
    if (existing) return existing
    const filtered = pruneNestedSubclassFeatures(
      feature,
      include,
      subclassFeatureIdentity(feature, subclass.source).source,
      dependencyPath,
    )
    cache.set(feature, filtered)
    return filtered
  }
  const subclassFeatures = subclass.subclassFeatures?.flatMap((feature) => {
    const identity = subclassFeatureIdentity(feature, subclass.source)
    const dependencyTarget = directDependency(identity.dependencyTarget)
      ? identity.dependencyTarget
      : undefined
    if (!include(identity.name, identity.source, identity.target, dependencyTarget)) return []
    return [typeof feature === 'string' ? feature : prune(feature, !!dependencyTarget)]
  }) as typeof subclass.subclassFeatures
  const subclassFeatureRefs = subclass.subclassFeatureRefs?.flatMap((reference) => {
    const identity = subclassFeatureIdentity(reference, subclass.source)
    if (!include(identity.name, identity.source, identity.target, identity.dependencyTarget))
      return []
    return [
      reference.feature
        ? { ...reference, feature: prune(reference.feature, !!identity.dependencyTarget) }
        : reference,
    ]
  })
  const levelFeatures = subclass.levelFeatures
    ?.map((group) => ({
      ...group,
      features: group.features.flatMap((feature) => {
        const identity = subclassFeatureIdentity(feature, subclass.source)
        const dependencyTarget = directDependency(identity.dependencyTarget)
          ? identity.dependencyTarget
          : undefined
        return include(identity.name, identity.source, identity.target, dependencyTarget)
          ? [prune(feature, !!dependencyTarget)]
          : []
      }),
    }))
    .filter((group) => group.features.length > 0)
  return { subclassFeatures, subclassFeatureRefs, levelFeatures }
}

function directClassFeatureReferences(classData: Class5e): ClassFeatureReference[] {
  return (classData.classFeatures ?? []).flatMap((feature) => {
    if (typeof feature === 'string') return []
    const typedFeature = feature as ClassFeature
    const level = typedFeature.level
    return [
      {
        ref: `${typedFeature.name}|${typedFeature.className || classData.name}|${typedFeature.classSource || classData.source}|${level ?? ''}|${classFeatureIdentity(typedFeature, classData.source).source}`,
        name: typedFeature.name,
        source: classFeatureIdentity(typedFeature, classData.source).source,
        className: typedFeature.className || classData.name,
        classSource: typedFeature.classSource || classData.source,
        level,
        feature: typedFeature,
      },
    ]
  })
}

function directSubclassFeatureReferences(
  classData: Class5e,
  subclass: Subclass5e,
): SubclassFeatureReference[] {
  const features = new Map<string, { feature: SubclassFeature; level?: number }>()
  const add = (feature: SubclassFeature, fallbackLevel?: number) => {
    const level = feature.level ?? fallbackLevel
    const key = `${feature.name}|${feature.source}|${level ?? ''}`
    if (!features.has(key)) features.set(key, { feature, level })
  }
  for (const feature of subclass.subclassFeatures ?? []) {
    if (typeof feature === 'object') add(feature)
  }
  for (const group of subclass.levelFeatures ?? []) {
    for (const feature of group.features) add(feature, group.level)
  }
  return [...features.values()].map(({ feature, level }) => {
    const className = feature.className || subclass.className || classData.name
    const classSource = feature.classSource || subclass.classSource || classData.source
    const subclassShortName = feature.subclassShortName || subclass.shortName
    const subclassSource = feature.subclassSource || subclass.source
    return {
      ref: `${feature.name}|${className}|${classSource}|${subclassShortName}|${subclassSource}|${level ?? ''}|${subclassFeatureIdentity(feature, subclass.source).source}`,
      name: feature.name,
      source: subclassFeatureIdentity(feature, subclass.source).source,
      className,
      classSource,
      subclassShortName,
      subclassSource,
      level,
      feature,
    }
  })
}

function rebuildFilteredClassRules(classData: Class5e, originalClassData: Class5e): Class5e {
  const subclasses = classData.subclasses?.map((subclass) => {
    const originalSubclass = originalClassData.subclasses?.find(
      (candidate) => candidate.name === subclass.name && candidate.source === subclass.source,
    )
    const filteredDirectRefs = directSubclassFeatureReferences(classData, subclass)
    const originalDirectRefs = originalSubclass
      ? directSubclassFeatureReferences(originalClassData, originalSubclass)
      : []
    const directContentWasFiltered =
      (originalSubclass?.subclassFeatures?.length ?? 0) !==
        (subclass.subclassFeatures?.length ?? 0) ||
      (originalSubclass?.levelFeatures?.reduce(
        (total, group) => total + group.features.length,
        0,
      ) ?? 0) !==
        (subclass.levelFeatures?.reduce((total, group) => total + group.features.length, 0) ?? 0)
    const hasReferenceDeclarations = originalSubclass?.subclassFeatureRefs !== undefined
    const shouldRebuild =
      hasReferenceDeclarations || originalDirectRefs.length > 0 || directContentWasFiltered
    const featureRefs = hasReferenceDeclarations
      ? (subclass.subclassFeatureRefs ?? [])
      : filteredDirectRefs
    return {
      ...subclass,
      entries: hasReferenceDeclarations
        ? getSubclassIntroEntries(subclass, subclass.subclassFeatureRefs ?? [])
        : subclass.entries,
      normalizedRules: shouldRebuild
        ? normalizeSubclassRules(classData, subclass, featureRefs)
        : subclass.normalizedRules,
    }
  })
  const filteredDirectClassRefs = directClassFeatureReferences(classData)
  const originalDirectClassRefs = directClassFeatureReferences(originalClassData)
  const directClassContentWasFiltered =
    (originalClassData.classFeatures?.length ?? 0) !== (classData.classFeatures?.length ?? 0)
  const shouldRebuildClass =
    (originalClassData.classFeatureRefs?.length ?? 0) > 0 ||
    originalDirectClassRefs.length > 0 ||
    directClassContentWasFiltered
  const classFeatureRefs =
    (originalClassData.classFeatureRefs?.length ?? 0) > 0
      ? (classData.classFeatureRefs ?? [])
      : filteredDirectClassRefs
  return {
    ...classData,
    normalizedRules: shouldRebuildClass
      ? normalizeClassRules(classData, classFeatureRefs)
      : classData.normalizedRules,
    subclasses,
  }
}

const isExplicitlyAllowed = (
  name: string | undefined,
  source: string | undefined,
  allowedKeys?: ReadonlySet<string>,
): boolean => Boolean(name && source && allowedKeys?.has(`${name}|${source}`))

const getSubclassKey = (
  className: string,
  classSource: string,
  subclassName: string,
  subclassSource: string,
): string => `${className}|${classSource}|${subclassName}|${subclassSource}`

export class DataFilter {
  static filterClassFeatures(
    features: ClassFeature[],
    filters: Pick<ClassFilters, 'sources' | 'suppressedKeys'>,
  ): ClassFeature[] {
    const sources = new Set(filters.sources?.map((source) => source.toUpperCase()))
    const featureIsSuppressed = buildFeatureSuppressionCheck(filters.suppressedKeys)
    return features.filter((feature) => {
      const identity = classFeatureIdentity(feature, '')
      return (
        (sources.size === 0 || sources.has(identity.source.toUpperCase())) &&
        !featureIsSuppressed(identity.name, identity.source, identity.target)
      )
    })
  }

  static filterRaces(races: Race5e[], filters: RaceFilters): Race5e[] {
    let filtered = [...races]

    if (filters.sources && filters.sources.length > 0) {
      const sourcesUpper = new Set(filters.sources.map((s) => s.toUpperCase()))
      filtered = filtered.filter(
        (r) =>
          sourcesUpper.has(r.source.toUpperCase()) ||
          isExplicitlyAllowed(r.name, r.source, filters.allowedKeys),
      )
      filtered = filtered.map((r) => {
        if (!r.subraces || r.subraces.length === 0) return r
        const parentExplicitlyAllowed = isExplicitlyAllowed(r.name, r.source, filters.allowedKeys)
        const filteredSubraces = r.subraces.filter((sr) => {
          const subrace = sr as { name?: string; source?: string }
          const source = subrace.source ?? r.source
          return (
            sourcesUpper.has(source.toUpperCase()) ||
            parentExplicitlyAllowed ||
            isExplicitlyAllowed(subrace.name, source, filters.allowedKeys)
          )
        })
        return { ...r, subraces: filteredSubraces }
      })
    }

    if (filters.suppressedKeys && filters.suppressedKeys.size > 0) {
      filtered = filtered
        .filter((r) => !isSuppressed(r.name, r.source, filters.suppressedKeys))
        .map((r) => {
          if (!r.subraces || r.subraces.length === 0) return r
          const visibleSubraces = r.subraces.filter((sr) => {
            const subrace = sr as { name?: string; source?: string }
            return !isSuppressed(subrace.name, subrace.source ?? r.source, filters.suppressedKeys)
          })
          return { ...r, subraces: visibleSubraces }
        })
    }

    if (filters.sizes && filters.sizes.length > 0) {
      filtered = filtered.filter((r) => {
        if (!r.size) return false
        return r.size.some((s) => filters.sizes?.includes(s))
      })
    }

    if (filters.hasAbilityScore && filters.hasAbilityScore.length > 0) {
      filtered = filtered.filter((r) => {
        if (!r.ability) return false
        return r.ability.some((ab) => {
          return filters.hasAbilityScore?.some((ability) => ability in ab)
        })
      })
    }

    if (filters.hasDarkvision !== undefined) {
      filtered = filtered.filter((r) => {
        const hasDV = r.darkvision !== undefined && r.darkvision > 0
        return filters.hasDarkvision ? hasDV : !hasDV
      })
    }

    return filtered
  }

  static filterClasses(classes: Class5e[], filters: ClassFilters): Class5e[] {
    let filtered = [...classes]
    const originalClassesByKey = new Map(
      classes.map((classData) => [`${classData.name}|${classData.source}`, classData]),
    )

    if (filters.sources && filters.sources.length > 0) {
      const sourcesUpper = new Set(filters.sources.map((s) => s.trim().toUpperCase()))
      filtered = filtered.filter((c) => sourcesUpper.has(c.source.trim().toUpperCase()))
      filtered = filtered.map((cls) => ({
        ...cls,
        classFeatures: cls.classFeatures?.filter((feature) => {
          return sourcesUpper.has(classFeatureIdentity(feature, cls.source).source.toUpperCase())
        }) as typeof cls.classFeatures,
        classFeatureRefs: cls.classFeatureRefs?.filter((reference) =>
          sourcesUpper.has(
            classFeatureIdentity(
              reference.ref?.trim() || reference,
              cls.source,
            ).source.toUpperCase(),
          ),
        ),
        subclasses: cls.subclasses
          ?.filter((subclass) => {
            if (subclass.homebrewSubclassCopySources?.some((source) => !sourcesUpper.has(source)))
              return false
            const key = getSubclassKey(
              subclass.className || cls.name,
              subclass.classSource || cls.source,
              subclass.name,
              subclass.source,
            )
            return (
              sourcesUpper.has(subclass.source.toUpperCase()) ||
              Boolean(filters.allowedSubclassKeys?.has(key))
            )
          })
          .map((subclass) => {
            const key = getSubclassKey(
              subclass.className || cls.name,
              subclass.classSource || cls.source,
              subclass.name,
              subclass.source,
            )
            const isExplicitlyAllowed = Boolean(filters.allowedSubclassKeys?.has(key))
            // A retained supplement's declared automatic dependencies are not selectable PHB options.
            const parentKey = getSubclassKey(cls.name, cls.source, subclass.name, subclass.source)
            const uniqueParent =
              classes.filter(
                (c) =>
                  c.name.trim().toLowerCase() === cls.name.trim().toLowerCase() &&
                  c.source.trim().toLowerCase() === cls.source.trim().toLowerCase(),
              ).length === 1
            const uniqueOwner =
              (cls.subclasses ?? []).filter(
                (s) =>
                  getSubclassKey(
                    s.className,
                    s.classSource ?? '',
                    s.name,
                    s.source,
                  ).toLowerCase() === parentKey.toLowerCase(),
              ).length === 1
            const dependencyTargets =
              cls.source.trim().toUpperCase() === 'XPHB' &&
              subclass.className?.trim().toLowerCase() === cls.name.trim().toLowerCase() &&
              subclass.classSource?.trim().toUpperCase() === 'XPHB' &&
              !['PHB', 'XPHB'].includes(subclass.source.trim().toUpperCase()) &&
              sourcesUpper.has(subclass.source.trim().toUpperCase()) &&
              uniqueParent &&
              uniqueOwner &&
              cls.sourceIdentityConflict !== true &&
              subclass.sourceIdentityConflict !== true
                ? new Set(
                    collectUnconditionalFeatureReferences(
                      filterSubclassContent(
                        {
                          ...subclass,
                          subclassFeatureRefs:
                            subclass.subclassFeatureRefs ??
                            directSubclassFeatureReferences(cls, subclass),
                        },
                        (_name, _source, _target, dependencyTarget) => !!dependencyTarget,
                      ).subclassFeatureRefs ?? [],
                      'subclassFeature',
                    )
                      .filter(
                        (row) =>
                          row.kind === 'subclassFeature' &&
                          !!row.reference.feature &&
                          getSubclassFeatureIdentity(row.reference.feature) === row.target,
                      )
                      .map((row) => row.target),
                  )
                : new Set<string>()
            const isNestedSourceAllowed = (source: string, dependencyTarget?: string) =>
              sourcesUpper.has(source.toUpperCase()) ||
              (isExplicitlyAllowed && source.toUpperCase() === subclass.source.toUpperCase()) ||
              (source.toUpperCase() === 'PHB' &&
                !!dependencyTarget &&
                dependencyTargets.has(dependencyTarget))
            return {
              ...subclass,
              ...filterSubclassContent(subclass, (_name, source, _target, dependencyTarget) =>
                isNestedSourceAllowed(source, dependencyTarget),
              ),
            }
          }),
      }))
    }

    if (filters.suppressedKeys && filters.suppressedKeys.size > 0) {
      const featureIsSuppressed = buildFeatureSuppressionCheck(filters.suppressedKeys)
      filtered = filtered
        .filter((c) => !isSuppressed(c.name, c.source, filters.suppressedKeys))
        .map((cls) => ({
          ...cls,
          classFeatures: cls.classFeatures?.filter((feature) => {
            const identity = classFeatureIdentity(feature, cls.source)
            return !featureIsSuppressed(identity.name, identity.source, identity.target)
          }) as typeof cls.classFeatures,
          classFeatureRefs: cls.classFeatureRefs?.filter((reference) => {
            const identity = classFeatureIdentity(reference.ref?.trim() || reference, cls.source)
            return !featureIsSuppressed(identity.name, identity.source, identity.target)
          }),
          subclasses: cls.subclasses
            ?.filter(
              (subclass) =>
                !isSuppressed(subclass.name, subclass.source, filters.suppressedKeys) &&
                !filters.suppressedKeys?.has(
                  getSubclassReprintKey({
                    ...subclass,
                    className: subclass.className || cls.name,
                    classSource: subclass.classSource || cls.source,
                  }) ?? '',
                ),
            )
            .map((subclass) => {
              return {
                ...subclass,
                ...filterSubclassContent(
                  subclass,
                  (name, source, target) => !featureIsSuppressed(name, source, target),
                ),
              }
            }),
        }))
    }

    if (
      (filters.sources && filters.sources.length > 0) ||
      (filters.suppressedKeys && filters.suppressedKeys.size > 0)
    ) {
      filtered = filtered.map((classData) =>
        rebuildFilteredClassRules(
          classData,
          originalClassesByKey.get(`${classData.name}|${classData.source}`) ?? classData,
        ),
      )
    }

    if (filters.hasProficiency && filters.hasProficiency.length > 0) {
      filtered = filtered.filter((c) => {
        if (!c.proficiency) return false
        return filters.hasProficiency?.some((prof) => c.proficiency?.includes(prof))
      })
    }

    if (filters.spellcaster !== undefined) {
      filtered = filtered.filter((c) => {
        const isSpellcaster =
          typeof c.isSpellcaster === 'boolean'
            ? c.isSpellcaster
            : !!c.spellcastingAbility || !!c.casterProgression
        return filters.spellcaster ? isSpellcaster : !isSpellcaster
      })
    }

    if (filters.hitDice && filters.hitDice.length > 0) {
      filtered = filtered.filter((c) => {
        if (!c.hd) return false
        return filters.hitDice?.includes(c.hd.faces)
      })
    }

    return filtered
  }

  static filterSpells(spells: Spell5e[], filters: SpellFilters): Spell5e[] {
    let filtered = spells

    if (filters.sources && filters.sources.length > 0) {
      const sourcesUpper = new Set(filters.sources.map((s) => s.trim().toUpperCase()))
      filtered = filtered.filter((s) => sourcesUpper.has(s.source.trim().toUpperCase()))
    }

    filtered = filtered.map((spell) => filterSpellRouteSources(spell, filters.sources))

    if (filters.suppressedKeys && filters.suppressedKeys.size > 0) {
      const isSpellSuppressed = buildFeatureSuppressionCheck(filters.suppressedKeys)
      filtered = filtered.filter((s) => !isSpellSuppressed(s.name, s.source))
    }

    if (filters.levels && filters.levels.length > 0) {
      filtered = filtered.filter((s) => filters.levels?.includes(s.level))
    }

    if (filters.schools && filters.schools.length > 0) {
      filtered = filtered.filter((s) => filters.schools?.includes(s.school))
    }

    if (filters.classes && filters.classes.length > 0) {
      filtered = filtered.filter((s) => {
        if (!s.classes?.fromClassList) return false
        return s.classes.fromClassList.some((c) =>
          filters.classes?.some(
            (name) => name.trim().toLowerCase() === c.name.trim().toLowerCase(),
          ),
        )
      })
    }

    if (filters.concentration !== undefined) {
      filtered = filtered.filter((s) => {
        const hasConcentration = s.duration.some((d) => d.concentration === true)
        return filters.concentration ? hasConcentration : !hasConcentration
      })
    }

    if (filters.ritual !== undefined) {
      filtered = filtered.filter((s) => {
        const isRitual = isRitualSpell(s)
        return filters.ritual ? isRitual : !isRitual
      })
    }

    if (filters.components) {
      if (filters.components.verbal !== undefined) {
        filtered = filtered.filter((s) => {
          const hasVerbal = s.components?.v === true
          return filters.components?.verbal ? hasVerbal : !hasVerbal
        })
      }

      if (filters.components.somatic !== undefined) {
        filtered = filtered.filter((s) => {
          const hasSomatic = s.components?.s === true
          return filters.components?.somatic ? hasSomatic : !hasSomatic
        })
      }

      if (filters.components.material !== undefined) {
        filtered = filtered.filter((s) => {
          const hasMaterial = s.components?.m !== undefined
          return filters.components?.material ? hasMaterial : !hasMaterial
        })
      }
    }

    return filtered
  }

  static filterBackgrounds(
    backgrounds: Background5e[],
    filters: BackgroundFilters,
  ): Background5e[] {
    let filtered = [...backgrounds]

    if (filters.sources && filters.sources.length > 0) {
      const sourcesUpper = new Set(filters.sources.map((s) => s.toUpperCase()))
      filtered = filtered.filter((b) => sourcesUpper.has(b.source.toUpperCase()))
    }

    if (filters.suppressedKeys && filters.suppressedKeys.size > 0) {
      filtered = filtered.filter((b) => !isSuppressed(b.name, b.source, filters.suppressedKeys))
    }

    if (filters.hasSkill && filters.hasSkill.length > 0) {
      filtered = filtered.filter((b) => {
        if (!b.skillProficiencies) return false
        return b.skillProficiencies.some((sp) => {
          return filters.hasSkill?.some((skill) => skill in sp)
        })
      })
    }

    if (filters.hasLanguage && filters.hasLanguage.length > 0) {
      filtered = filtered.filter((b) => {
        if (!b.languageProficiencies) return false
        return b.languageProficiencies.some((lp) => {
          return filters.hasLanguage?.some((lang) => lang in lp)
        })
      })
    }

    return filtered
  }

  static filterFeats(feats: Feat5e[], filters: FeatFilters): Feat5e[] {
    let filtered = feats.filter(
      (feat) =>
        typeof feat?.name === 'string' &&
        typeof feat.source === 'string' &&
        feat.sourceIdentityConflict !== true,
    )

    if (filters.sources && filters.sources.length > 0) {
      const sourcesUpper = new Set(filters.sources.map((s) => s.toUpperCase()))
      filtered = filtered.filter(
        (f) =>
          sourcesUpper.has(f.source.toUpperCase()) ||
          isExplicitlyAllowed(f.name, f.source, filters.allowedKeys),
      )
    }

    if (filters.suppressedKeys && filters.suppressedKeys.size > 0) {
      filtered = filtered.filter((f) => !isSuppressed(f.name, f.source, filters.suppressedKeys))
    }

    if (filters.categories && filters.categories.length > 0) {
      filtered = filtered.filter((f) => {
        if (!f.category) return false
        return filters.categories?.includes(f.category)
      })
    }

    if (filters.hasPrerequisite !== undefined) {
      filtered = filtered.filter((f) => {
        const hasPrereq = !!f.prerequisite && f.prerequisite.length > 0
        return filters.hasPrerequisite ? hasPrereq : !hasPrereq
      })
    }

    if (filters.grantsAbilityScore !== undefined) {
      filtered = filtered.filter((f) => {
        const grantsASI = !!f.ability && f.ability.length > 0
        return filters.grantsAbilityScore ? grantsASI : !grantsASI
      })
    }

    return filtered
  }

  static filterItems(items: Item5e[], filters: ItemFilters): Item5e[] {
    let filtered = [...items]

    if (filters.sources && filters.sources.length > 0) {
      const sourcesUpper = new Set(filters.sources.map((s) => s.toUpperCase()))
      filtered = filtered.filter((i) => sourcesUpper.has(i.source.toUpperCase()))
    }

    if (filters.suppressedKeys && filters.suppressedKeys.size > 0) {
      filtered = filtered.filter((i) => !isSuppressed(i.name, i.source, filters.suppressedKeys))
    }

    if (filters.types && filters.types.length > 0) {
      filtered = filtered.filter((i) => filters.types?.includes(i.type))
    }

    if (filters.rarities && filters.rarities.length > 0) {
      filtered = filtered.filter((i) => {
        if (!i.rarity) return false
        return filters.rarities?.includes(i.rarity)
      })
    }

    if (filters.weaponCategories && filters.weaponCategories.length > 0) {
      filtered = filtered.filter((i) => {
        if (!i.weaponCategory) return false
        return filters.weaponCategories?.includes(i.weaponCategory)
      })
    }

    return filtered
  }

  static filterLanguages(languages: Language5e[], filters: LanguageFilters): Language5e[] {
    if (!filters.sources || filters.sources.length === 0) return languages
    const sourcesUpper = new Set(filters.sources.map((s) => s.toUpperCase()))
    return languages.filter((l) => sourcesUpper.has((l.source ?? '').toUpperCase()))
  }
}

export function sortByName<T extends { name: string }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => a.name.localeCompare(b.name))
}

export function extractUniqueSources(items: { source: string }[]): string[] {
  const sources = new Set<string>()
  items.forEach((item) => {
    sources.add(item.source)
  })
  return Array.from(sources).sort()
}

export function extractUniqueSizes(races: Race5e[]): string[] {
  const sizes = new Set<string>()
  races.forEach((race) => {
    if (race.size) {
      race.size.forEach((s) => {
        sizes.add(s)
      })
    }
  })
  return Array.from(sizes).sort()
}

export function extractUniqueSchools(spells: Spell5e[]): string[] {
  const schools = new Set<string>()
  spells.forEach((spell) => {
    schools.add(spell.school)
  })
  return Array.from(schools).sort()
}

export function extractUniqueSpellLevels(spells: Spell5e[]): number[] {
  const levels = new Set<number>()
  spells.forEach((spell) => {
    levels.add(spell.level)
  })
  return Array.from(levels).sort((a, b) => a - b)
}

export function extractUniqueClasses(spells: Spell5e[]): string[] {
  const classes = new Set<string>()
  spells.forEach((spell) => {
    if (spell.classes?.fromClassList) {
      spell.classes.fromClassList.forEach((c) => {
        classes.add(c.name)
      })
    }
  })
  return Array.from(classes).sort()
}

export function extractUniqueItemTypes(items: Item5e[]): string[] {
  const types = new Set<string>()
  items.forEach((item) => {
    types.add(item.type)
  })
  return Array.from(types).sort()
}

export function extractUniqueRarities(items: Item5e[]): string[] {
  const rarities = new Set<string>()
  items.forEach((item) => {
    if (item.rarity) rarities.add(item.rarity)
  })
  return Array.from(rarities).sort()
}

export function extractUniqueFeatCategories(feats: Feat5e[]): string[] {
  const categories = new Set<string>()
  feats.forEach((feat) => {
    if (typeof feat.category === 'string' && feat.category.length > 0) {
      categories.add(feat.category)
    }
  })
  return Array.from(categories).sort()
}
