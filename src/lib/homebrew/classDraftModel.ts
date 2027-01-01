import {
  decodeClassFeatureReference,
  getClassFeatureIdentity,
} from '@/lib/5etools/classFeatureIdentity'
import { asObject } from '@/lib/5etools/parsers/shared'

type Row = Record<string, unknown>

function featureUid(row: Row) {
  return [row.name, row.className, row.classSource, row.level, row.source].join('|')
}

export function classDraftFeatures(document: Row, owner: Row) {
  const records = Array.isArray(document.classFeature) ? document.classFeature : []
  const references = Array.isArray(owner.classFeatures) ? owner.classFeatures : []
  return references.flatMap((reference) => {
    const descriptor = asObject(reference)
    const uid = typeof reference === 'string' ? reference : descriptor.classFeature
    if (typeof uid !== 'string') return []
    const identity = getClassFeatureIdentity(decodeClassFeatureReference(uid))
    const matches = records.flatMap((record, index) => {
      const row = asObject(record)
      return featureUid(row) === uid || (identity && getClassFeatureIdentity(row) === identity)
        ? [{ index, row, gainSubclassFeature: descriptor.gainSubclassFeature === true }]
        : []
    })
    return matches.length === 1 ? matches : []
  })
}

/** Structural controls may only rewrite a complete, exactly owned reference projection. */
export function canRewriteClassDraftFeatures(document: Row, owner: Row) {
  if (owner.classFeatures !== undefined && !Array.isArray(owner.classFeatures)) return false
  if (document.classFeature !== undefined && !Array.isArray(document.classFeature)) return false
  const references = Array.isArray(owner.classFeatures) ? owner.classFeatures : []
  const current = classDraftFeatures(document, owner)
  if (
    references.length !== current.length ||
    new Set(current.map(({ index }) => index)).size !== current.length
  )
    return false
  return current.every(({ row }, index) => {
    if (Object.keys(row).includes('gainSubclassFeature')) return false
    const reference = references[index]
    const descriptor = asObject(reference)
    const uid = typeof reference === 'string' ? reference : descriptor.classFeature
    if (
      typeof uid !== 'string' ||
      uid.split('|').length > 5 ||
      (typeof reference !== 'string' &&
        (descriptor.gainSubclassFeature !== true ||
          Object.keys(descriptor).some(
            (key) => key !== 'classFeature' && key !== 'gainSubclassFeature',
          )))
    )
      return false
    const identity = getClassFeatureIdentity(row)
    return (
      !!identity &&
      typeof owner.name === 'string' &&
      !!owner.name.trim() &&
      typeof owner.source === 'string' &&
      !!owner.source.trim() &&
      identity ===
        getClassFeatureIdentity({
          ...row,
          className: owner.name,
          classSource: owner.source,
          source: owner.source,
        })
    )
  })
}

export function replaceClassDraftFeatures(
  document: Row,
  previous: Row,
  owner: Row,
  features?: Row[],
) {
  const current = classDraftFeatures(document, previous)
  const removed = new Set(current.map(({ index }) => index))
  const other = Array.isArray(document.classFeature)
    ? document.classFeature.filter((_, index) => !removed.has(index))
    : []
  const sameOwner = owner.name === previous.name && owner.source === previous.source
  const supplied =
    features ??
    current.map(({ row, gainSubclassFeature }): Row => ({ ...row, gainSubclassFeature }))
  const owned = supplied.map(
    (row): Row =>
      sameOwner && getClassFeatureIdentity(row)
        ? row
        : { ...row, className: owner.name, classSource: owner.source, source: owner.source },
  )
  return {
    classFeatures: owned.map((row) =>
      row.gainSubclassFeature
        ? { classFeature: featureUid(row), gainSubclassFeature: true }
        : featureUid(row),
    ),
    featureRows: [...other, ...owned.map(({ gainSubclassFeature: _marker, ...row }) => row)],
  }
}
