import { getSubclassFeatureIdentity } from '@/lib/5etools/classFeatureIdentity'
import { findClassReference } from '@/lib/5etools/classReference'
import {
  getCurrentSelectedClass,
  permitsClassRuleSource,
} from '@/lib/5etools/earnedClassFeatureSource'
import { getFeatureSourceDigest } from '@/lib/5etools/featureSourceAudit'
import {
  getDirectSubclassFeatureReference,
  isInheritedClassicSubclass,
} from '@/lib/5etools/nativeSubclassFeatureSource'
import {
  getCurrentNativeSubclassGain,
  matchesNativeSubclassGain,
} from '@/lib/5etools/nativeSubclassGain'
import {
  decodeOptionalDeclaration,
  exactOptionalDeclarationReference,
  optionalDeclarationObject as record,
} from '@/lib/5etools/optionalClassDeclarationStructure'
import {
  getCurrentSubclassMenuReference,
  getEarnedSubclassFeatureSource,
} from '@/lib/5etools/ownedSubclassFeature'
import {
  getPsaKnowledgeIntroDependency,
  isPsaKnowledgeDependency,
} from '@/lib/5etools/psaKnowledgeFeatures'
import { XPHB_LEGACY_SUBCLASS_KEYS } from '@/lib/5etools/rulesetMetadata'
import { getFeatureActionGroupId } from '@/lib/calculations/featureActionGroups'
import type { ClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import { getFeatureOwnerKey } from '@/lib/character/classChoiceIdentity'
import { renderEntriesToText } from '@/lib/entryText'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import type { Class5e, SubclassFeature } from '@/types/5etools'
import type { Character, CharacterClassEntry } from '@/types/character'

/** A configured subclass may retain its classic feature UID on a revised owner. */
export function getDeclaredSubclassStaticFeatures(
  cls: Class5e,
  entry: CharacterClassEntry,
  catalogs: ClassChoiceFeatureCatalogs,
  gain: { expandNestedRules?: true; expandUncountedFixedGroups?: true } & (
    | { level: number; intro: string; later: string }
    | { sourceDeclaredGains: true; inheritedCharacter?: Character }
  ),
) {
  const first = 'level' in gain ? gain.level : getCurrentNativeSubclassGain(cls)?.level
  if (
    !entry.subclass ||
    !entry.subclassSource ||
    !Number.isInteger(entry.levels) ||
    first === undefined ||
    entry.levels < first ||
    entry.levels > 20 ||
    !findClassReference(entry, [cls])
  )
    return []
  const source = norm(cls.source)
  const className = norm(cls.name)
  const classTarget = (name: string, level: number) =>
    `class-feature|${name}|${className}|${source}|${level}|${source}`
  const matches = cls.subclasses?.filter((row) =>
    findClassReference({ name: entry.subclass, source: entry.subclassSource }, [row]),
  )
  const subclass = matches?.[0]
  if (
    matches?.length !== 1 ||
    !subclass ||
    typeof subclass.shortName !== 'string' ||
    subclass.installedHomebrew ||
    subclass.sourceIdentityConflict ||
    !findClassReference(cls, [{ name: subclass.className, source: subclass.classSource }])
  )
    return []
  const ownerKey = getFeatureOwnerKey(cls.name, cls.source, subclass.name, subclass.source)
  const current = catalogs.subclassTargets
    ? catalogs.subclassTargets.candidatesByOwner.get(ownerKey)
    : catalogs.subclassFeatureCandidates
  const verified = (feature: SubclassFeature | undefined, target: string) => {
    if (!feature || !Array.isArray(feature.entries) || !feature.entries.length) return undefined
    const digest = getFeatureSourceDigest(feature.entries)
    const candidates =
      current?.get(target) ??
      (catalogs.subclassTargets || current
        ? []
        : catalogs.subclassFeatures.filter((row) => getSubclassFeatureIdentity(row) === target))
    const valid = (row: SubclassFeature) =>
      !row.sourceIdentityConflict &&
      !row.featureOptionSourceConflict &&
      !row.isClassFeatureVariant &&
      getSubclassFeatureIdentity(row) === target &&
      !!digest &&
      Array.isArray(row.entries) &&
      getFeatureSourceDigest(row.entries) === digest
    return valid(feature) && candidates.length && candidates.every(valid) ? feature : undefined
  }
  const matchesOwner = (ref: string, dependency?: string) => {
    const declaration = decodeOptionalDeclaration(ref, 'subclassFeature')
    const row = declaration?.decoded
    return row &&
      'subclassShortName' in row &&
      norm(row.className) === className &&
      (norm(row.classSource) === source ||
        (source === 'xphb' && norm(row.classSource) === 'phb')) &&
      ((norm(row.subclassShortName) === norm(subclass.shortName) &&
        norm(row.subclassSource) === norm(subclass.source)) ||
        isPsaKnowledgeDependency(subclass, declaration.target) ||
        declaration.target === dependency)
      ? declaration
      : undefined
  }
  const hasLaterGain = (level: number) =>
    'later' in gain
      ? matchesNativeSubclassGain(cls, classTarget(gain.later, level), level, 'at-level')
      : !!getCurrentNativeSubclassGain(cls, level)
  const refs = (subclass.subclassFeatureRefs ?? []).flatMap(({ ref }) => {
    const declaration = matchesOwner(ref)
    const level = declaration?.decoded.level
    if (!declaration || !level || level > entry.levels) return []
    const attached = getDirectSubclassFeatureReference(subclass, declaration.target)?.feature
    if (!attached || attached.sourceIdentityConflict || attached.isClassFeatureVariant) return []
    const intro = ref === subclass.introFeatureRef && level === first
    return [{ declaration, attached, intro, level }]
  })
  const directFeatures = new Map(
    refs.flatMap(({ declaration, attached, intro, level }) => {
      if (intro || !hasLaterGain(level)) return []
      const feature = verified(attached, declaration.target)
      return feature ? [[declaration.target, feature] as const] : []
    }),
  )
  const withNestedRules = (feature: SubclassFeature, parentDependency?: string) => {
    if (!gain.expandNestedRules || !feature.entries) return feature
    const dependency =
      parentDependency && getSubclassFeatureIdentity(feature) === parentDependency
        ? 'subclass-feature|blessings of knowledge|cleric|phb|knowledge|phb|1|phb'
        : undefined
    // Only certified automatic groups may expand all their uncounted references.
    const entries = feature.entries.flatMap((entry) => {
      const group = record(entry)
      return gain.expandUncountedFixedGroups &&
        group.type === 'options' &&
        Object.keys(group).every((key) => key === 'type' || key === 'entries') &&
        Array.isArray(group.entries) &&
        group.entries.every((child) => record(child).type === 'refSubclassFeature')
        ? group.entries
        : [entry]
    })
    const siblings = entries.map(record)
    return {
      ...feature,
      entries: entries.flatMap((entry, index) => {
        const row = siblings[index]
        const uid = row.subclassFeature
        if (row.type !== 'refSubclassFeature' || typeof uid !== 'string') return [entry]
        const child = matchesOwner(uid, dependency)
        if (
          !child ||
          child.decoded.level !== feature.level ||
          siblings.filter(
            (sibling) =>
              typeof sibling.subclassFeature === 'string' &&
              matchesOwner(sibling.subclassFeature, dependency)?.target === child.target,
          ).length !== 1 ||
          !exactOptionalDeclarationReference(row, uid, 'subclassFeature') ||
          Object.keys(row).some(
            (key) => key !== 'type' && key !== 'subclassFeature' && key !== 'feature',
          )
        )
          return [entry]
        const exact = verified(row.feature as SubclassFeature | undefined, child.target)
        if (!exact) return [entry]
        return directFeatures.has(child.target)
          ? []
          : [{ type: 'entries', name: exact.name, entries: exact.entries }]
      }),
    }
  }
  const inherited = 'inheritedCharacter' in gain && gain.inheritedCharacter
  if (inherited) {
    const intro = subclass.introFeatureRef && matchesOwner(subclass.introFeatureRef)
    if (
      !catalogs.subclassTargets ||
      getCurrentSelectedClass(inherited, entry, catalogs) !== cls ||
      !isInheritedClassicSubclass(subclass) ||
      (!permitsClassRuleSource(inherited, subclass.source) &&
        !XPHB_LEGACY_SUBCLASS_KEYS.has(
          `${cls.name}|${cls.source}|${subclass.name}|${subclass.source}`,
        )) ||
      !intro ||
      intro.decoded.level !== first ||
      ![norm(subclass.name), norm(subclass.shortName)].includes(norm(intro.decoded.name)) ||
      !verified(getDirectSubclassFeatureReference(subclass, intro.target)?.feature, intro.target)
    )
      return []
  }
  if ('level' in gain && !matchesNativeSubclassGain(cls, classTarget(gain.intro, first), first))
    return []
  return refs.flatMap(({ declaration, attached, intro }) => {
    if (intro) {
      if (!Array.isArray(attached.entries)) return []
      const entries = attached.entries.map(record)
      const dependency = getPsaKnowledgeIntroDependency(subclass, declaration.target)
      const nested = entries.flatMap((row) => {
        const uid = row.subclassFeature
        if (typeof uid !== 'string') return []
        const nested = matchesOwner(uid, dependency)
        if (!nested?.decoded.level || nested.decoded.level > first) return []
        return [{ target: nested.target, uid, row }]
      })
      const features = nested.flatMap(({ target, uid, row }) => {
        if (
          directFeatures.has(target) ||
          nested.filter((entry) => entry.target === target).length !== 1 ||
          row.type !== 'refSubclassFeature' ||
          !exactOptionalDeclarationReference(row, uid, 'subclassFeature') ||
          Object.keys(row).some(
            (key) => key !== 'type' && key !== 'subclassFeature' && key !== 'feature',
          )
        )
          return []
        const exact = verified(row.feature as SubclassFeature | undefined, target)
        return exact ? [withNestedRules(exact, dependency)] : []
      })
      if ('sourceDeclaredGains' in gain && verified(attached, declaration.target)) {
        for (const row of entries) {
          if (
            row.type !== 'entries' ||
            typeof row.name !== 'string' ||
            !row.name.trim() ||
            !Array.isArray(row.entries) ||
            !row.entries.length ||
            entries.filter((other) => other.name === row.name).length !== 1 ||
            features.some((feature) => feature.name === row.name)
          )
            continue
          features.push({ ...attached, name: row.name, entries: row.entries })
        }
      }
      return features
    }
    const feature = directFeatures.get(declaration.target)
    return feature ? [withNestedRules(feature)] : []
  })
}

/** Leave unselected menus and unresolved references to their dedicated projections. */
function fixedRuleEntries(entries: readonly unknown[]): unknown[] {
  return entries.flatMap((entry) => {
    const row = record(entry)
    if (
      (row.type === 'options' && 'count' in row) ||
      (typeof row.type === 'string' && row.type.startsWith('ref'))
    )
      return []
    if (Array.isArray(row.entries)) {
      const entries = fixedRuleEntries(row.entries)
      return entries.length ? [{ ...row, entries }] : []
    }
    return Array.isArray(row.items) ? [{ ...row, items: fixedRuleEntries(row.items) }] : [entry]
  })
}

const fixedGroupIntroduction =
  /(?:\bYou gain the following benefits\.|^You gain new mastery over [a-z ]+, granting you new ways to use [a-z ]+:|^You can use [a-z ]+ in the following ways:)$/

/** Print verified earned rules for a subclass without a specialized sheet projection. */
export function getSourceDeclaredSubclassSheetFeatures(
  character: Character,
  entry: CharacterClassEntry,
  catalogs: ClassChoiceFeatureCatalogs,
  owner: 'native' | 'homebrew' = 'native',
) {
  const current = getEarnedSubclassFeatureSource(character, entry, catalogs)
  if (!current || !!current.subclass.installedHomebrew !== (owner === 'homebrew')) return []
  const earned = current.features.filter(
    ({ refs }) =>
      owner === 'homebrew' || refs.length !== 1 || refs[0] !== current.subclass.introFeatureRef,
  )
  const printed = new Set(earned.map(({ target }) => target))
  const declaredEntries = (
    feature: SubclassFeature,
    source: readonly unknown[],
    printedTargets: Set<string>,
  ): unknown[] =>
    source.flatMap((value, index) => {
      const row = record(value)
      if (row.type === 'options') return []
      const group = record(source[index + 1])
      const introduction = typeof value === 'string' && fixedGroupIntroduction.exec(value)
      if (
        !introduction ||
        group.type !== 'options' ||
        group.style !== 'list-hang-notitle' ||
        Object.keys(group).some((key) => !['type', 'style', 'entries'].includes(key))
      )
        return Array.isArray(row.entries)
          ? [{ ...row, entries: declaredEntries(feature, row.entries, printedTargets) }]
          : [value]
      const prefix = introduction.input.slice(0, introduction.index).trimEnd()
      const withoutGroup = /[.!?]$/.test(prefix) ? [prefix] : []
      if (!Array.isArray(group.entries) || !group.entries.length) return withoutGroup
      const children = new Map<string, SubclassFeature>()
      for (const reference of group.entries) {
        const child = getCurrentSubclassMenuReference(reference, current.scoped)
        if (!child || children.has(child.target)) return withoutGroup
        const leaf = child.feature
        if (
          !leaf.level ||
          leaf.level > entry.levels ||
          norm(leaf.className) !== norm(feature.className) ||
          norm(leaf.subclassShortName) !== norm(feature.subclassShortName) ||
          ![leaf.classSource, leaf.subclassSource, leaf.source].every((source) =>
            permitsClassRuleSource(character, source, catalogs.sourceCatalog),
          )
        )
          return withoutGroup
        children.set(child.target, leaf)
      }
      const pending = new Set(printedTargets)
      const projected = []
      for (const [target, leaf] of children) {
        if (pending.has(target)) {
          if (!renderEntriesToText(fixedRuleEntries(leaf.entries ?? []))) return withoutGroup
          continue
        }
        pending.add(target)
        const entries = fixedRuleEntries(declaredEntries(leaf, leaf.entries ?? [], pending))
        if (!renderEntriesToText(entries)) return withoutGroup
        projected.push({ type: 'entries', name: leaf.name, entries })
      }
      for (const target of pending) printedTargets.add(target)
      return projected.length ? [value, ...projected] : withoutGroup
    })
  const entries = new Map(
    earned.map(({ target, feature }) => [
      target,
      fixedRuleEntries(declaredEntries(feature, feature.entries ?? [], printed)),
    ]),
  )
  const nested = new Set<string>()
  for (const { feature, target, refs } of earned) {
    const parentRef = refs[refs.length - 2]
    const parent = parentRef && decodeOptionalDeclaration(parentRef, 'subclassFeature')
    const parentEntries = parent && entries.get(parent.target)
    const childEntries = entries.get(target)
    if (!parentEntries || !childEntries?.length) continue
    parentEntries.push({ type: 'entries', name: feature.name, entries: childEntries })
    nested.add(target)
  }
  return earned.flatMap(({ target, feature }) =>
    nested.has(target)
      ? []
      : [
          {
            feature: { ...feature, entries: entries.get(target) },
            actionId: getFeatureActionGroupId(current.key, target, feature.entries ?? []),
          },
        ],
  )
}

/** Resolve fixed rules from an exact, source-declared classic subclass on a revised class. */
export function getInheritedSubclassStaticFeatures(
  character: Character,
  cls: Class5e,
  entry: CharacterClassEntry,
  catalogs: ClassChoiceFeatureCatalogs,
) {
  if (norm(cls.source) !== 'xphb') return []
  const first = getCurrentNativeSubclassGain(cls)?.level
  if (first === undefined) return []
  return getDeclaredSubclassStaticFeatures(cls, entry, catalogs, {
    sourceDeclaredGains: true,
    expandNestedRules: true,
    inheritedCharacter: character,
  })
    .filter(
      (feature) =>
        norm(feature.source) === norm(entry.subclassSource) ||
        permitsClassRuleSource(character, feature.source, catalogs.sourceCatalog),
    )
    .map((feature) => ({
      ...feature,
      level: Math.max(first, feature.level ?? first),
      entries: fixedRuleEntries(feature.entries ?? []),
    }))
}
