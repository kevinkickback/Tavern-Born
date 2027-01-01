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
