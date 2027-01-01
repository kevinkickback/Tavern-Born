import {
  decodeSubclassFeatureReference,
  getClassFeatureReferenceLevel,
  getDeclaredSubclassSelectionLevel,
  getSubclassFeatureIdentity,
} from '@/lib/5etools/classFeatureIdentity'
import { asObject } from '@/lib/5etools/parsers/shared'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Class5e, GameData } from '@/types/5etools'

type Row = Record<string, unknown>
type Document = Record<string, unknown>
const equal = (left: unknown, right: unknown) =>
  typeof left === 'string' &&
  typeof right === 'string' &&
  left.trim().toLowerCase() === right.trim().toLowerCase()
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

export const subclassFeatureLimits = 32

export function subclassLevels(parent: Class5e | undefined) {
  return [
    ...new Set(
      (parent?.classFeatureRefs ?? []).flatMap((reference) => {
        const level = getClassFeatureReferenceLevel(reference)
        return reference.gainSubclassFeature && level && level <= 20 ? [level] : []
      }),
    ),
  ].sort((a, b) => a - b)
}

export function subclassParents(data: GameData | undefined, edition: '2014' | '2024') {
  if (!data) return []
  return data.classes.filter((parent) => {
    const book = data.sources.find(({ abbreviation }) => equal(abbreviation, parent.source))
    return (
      !parent.sourceIdentityConflict &&
      getSourceCompatibility(book ?? parent.source, edition).compatible &&
      !!getDeclaredSubclassSelectionLevel(parent.classFeatureRefs) &&
      data.classes.filter((row) => equal(row.name, parent.name) && equal(row.source, parent.source))
        .length === 1
    )
  })
}

export function resolveSubclassDraftParent(classes: readonly Class5e[] | undefined, row: Row) {
  const matching = classes?.filter(
    ({ name, source }) => equal(name, row.className) && equal(source, row.classSource),
  )
  return matching?.length === 1 && !matching[0].sourceIdentityConflict ? matching[0] : undefined
}

function subclassFeatureUid(feature: Row) {
  return [
    feature.name,
    feature.className,
    feature.classSource,
    feature.subclassShortName,
    feature.subclassSource,
    feature.level,
    feature.source,
  ].join('|')
}

export function directSubclassDraftFeatures(document: Document, subclass: Row) {
  if (!Array.isArray(subclass.subclassFeatures)) return undefined
  const rows = list(document.subclassFeature)
  const seen = new Set<string>()
  const matches = []
  for (const ref of subclass.subclassFeatures) {
    if (typeof ref !== 'string' || ref.split('|').length > 7) return undefined
    const target = decodeSubclassFeatureReference(ref)
    const key = getSubclassFeatureIdentity(target)
    if (
      !key ||
      seen.has(key) ||
      !equal(target.className, subclass.className) ||
      !equal(target.classSource, subclass.classSource) ||
      !equal(target.subclassShortName, subclass.shortName) ||
      !equal(target.subclassSource, subclass.source) ||
      !equal(target.source, subclass.source)
    )
      return undefined
    seen.add(key)
    const found = rows.flatMap((value, index) => {
      const row = asObject(value)
      return getSubclassFeatureIdentity(row) === key ? [{ row, index, ref }] : []
    })
    if (found.length !== 1) return undefined
    matches.push(found[0])
  }
  return matches
}

/** Replaces the owned record and its exact reference in the same portable document. */
export function editSubclassFeatureDocument(
  document: Document,
  owner: Row,
  selected: number | undefined,
  change: Row | null,
) {
  const features = directSubclassDraftFeatures(document, owner)
  if (
    !features ||
    (document.subclassFeature !== undefined && !Array.isArray(document.subclassFeature))
  )
    return undefined
  const rows = list(document.subclassFeature)
  const previous = selected === undefined ? undefined : features[selected]
  if (selected !== undefined && !previous) return undefined
  if (!change && !previous) return undefined
  if (!previous && features.length >= subclassFeatureLimits) return undefined
  const refs = features.map(({ ref }) => ref)
  if (!change && previous) {
    return {
      featureRows: rows.filter((_, index) => index !== previous.index),
      references: refs.filter((_, index) => index !== selected),
    }
  }
  const next = {
    ...previous?.row,
    ...change,
    className: owner.className,
    classSource: owner.classSource,
    subclassShortName: owner.shortName,
    subclassSource: owner.source,
    source: owner.source,
  }
  const identity = getSubclassFeatureIdentity(next)
  if (
    !identity ||
    rows.some(
      (value, index) =>
        index !== previous?.index && getSubclassFeatureIdentity(asObject(value)) === identity,
    )
  )
    return undefined
  const ref =
    previous && getSubclassFeatureIdentity(previous.row) === identity
      ? previous.ref
      : subclassFeatureUid(next)
  return {
    featureRows: previous
      ? rows.map((value, index) => (index === previous.index ? next : value))
      : [...rows, next],
    references: previous
      ? refs.map((value, index) => (index === selected ? ref : value))
      : [...refs, ref],
  }
}

export function removeSubclassDraftFeatures(document: Document, owner: Row) {
  const indices = new Set(directSubclassDraftFeatures(document, owner)?.map(({ index }) => index))
  return list(document.subclassFeature).filter((_, index) => !indices.has(index))
}

export function rebaseSubclassDraftSources(
  document: Document,
  previousSource: string,
  source: string,
) {
  const features = [...list(document.subclassFeature)]
  const subclasses = list(document.subclass).map((value) => {
    const row = asObject(value)
    if (!equal(row.source, previousSource)) return value
    const owned = directSubclassDraftFeatures(document, row)
    if (!owned) return value
    const classSource =
      equal(row.classSource, previousSource) &&
      list(document.class).some((entry) => {
        const parent = asObject(entry)
        return equal(parent.name, row.className) && equal(parent.source, previousSource)
      })
        ? source
        : row.classSource
    const subclassFeatures = owned.map(({ row, index }) => {
      const feature = { ...row, source, subclassSource: source, classSource }
      features[index] = feature
      return subclassFeatureUid(feature)
    })
    return { ...row, source, classSource, subclassFeatures }
  })
  return { subclasses, features }
}

export function renameSubclassDraftParent(document: Document, previous: Row, name: unknown) {
  const features = [...list(document.subclassFeature)]
  const subclasses = list(document.subclass).map((value) => {
    const row = asObject(value)
    if (!equal(row.className, previous.name) || !equal(row.classSource, previous.source))
      return value
    const owned = directSubclassDraftFeatures(document, row)
    if (!owned) return value
    const subclassFeatures = owned.map(({ row, index }) => {
      const feature = { ...row, className: name }
      features[index] = feature
      return subclassFeatureUid(feature)
    })
    return { ...row, className: name, subclassFeatures }
  })
  return { subclass: subclasses, subclassFeature: features }
}
