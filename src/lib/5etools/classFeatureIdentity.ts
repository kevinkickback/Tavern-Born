import type { ClassFeatureReference, SubclassFeatureReference } from '@/types/5etools'

interface ClassFeatureIdentityInput {
  name?: unknown
  className?: unknown
  classSource?: unknown
  level?: unknown
  source?: unknown
}

interface SubclassFeatureIdentityInput extends ClassFeatureIdentityInput {
  subclassShortName?: unknown
  subclassSource?: unknown
}

/** Actual selected owner identity is distinct from a referenced feature's encoded target. */
export function getSubclassOwnerIdentity(
  value: Record<string, unknown>,
): [string, string, string, string] | undefined {
  const parts = ['className', 'classSource', 'name', 'source'].map((field) => value[field])
  return parts.every((part) => typeof part === 'string' && part.trim())
    ? (parts.map((part) => (part as string).trim().toLowerCase()) as [
        string,
        string,
        string,
        string,
      ])
    : undefined
}

export function normalizeFeatureSource(value: unknown, fallback: string): string | undefined {
  if (value === undefined) return fallback
  return typeof value === 'string' ? value.trim().toLowerCase() || fallback : undefined
}

/** DataUtil.class UID defaults from pinned 5etools e5d0520; display text is not identity. */
export function decodeClassFeatureReference(uid: string): ClassFeatureReference {
  const [name = '', className = '', classSourcePart, levelPart, sourcePart] = uid
    .split('|')
    .map((part) => part.trim())
  const classSource = classSourcePart || 'PHB'
  const level = Number(levelPart)
  return {
    ref: uid,
    name,
    className,
    classSource,
    source: sourcePart || classSource,
    ...(Number.isInteger(level) && level > 0 ? { level } : {}),
  }
}

function normalizeClassFeatureIdentity(feature: ClassFeatureIdentityInput) {
  const name = typeof feature.name === 'string' ? feature.name.trim().toLowerCase() : ''
  const className =
    typeof feature.className === 'string' ? feature.className.trim().toLowerCase() : ''
  const classSource = normalizeFeatureSource(feature.classSource, 'phb')
  const source = classSource ? normalizeFeatureSource(feature.source, classSource) : undefined
  if (
    !name ||
    !className ||
    !classSource ||
    !source ||
    typeof feature.level !== 'number' ||
    !Number.isInteger(feature.level) ||
    feature.level <= 0
  )
    return undefined
  return { name, className, classSource, level: feature.level, source }
}

/** A class-feature target must agree with every encoded identity field. */
export function getClassFeatureIdentity(feature: ClassFeatureIdentityInput): string | undefined {
  const identity = normalizeClassFeatureIdentity(feature)
  return identity
    ? [
        'class-feature',
        identity.name,
        identity.className,
        identity.classSource,
        identity.level,
        identity.source,
      ].join('|')
    : undefined
}

/** Encoded identity is authoritative; only rows without a UID use materialized levels. */
export function getClassFeatureReferenceLevel(
  ref: Pick<ClassFeatureReference, 'ref' | 'level' | 'feature'>,
): number | undefined {
  if (typeof ref.ref === 'string' && ref.ref.trim()) {
    const decoded = decodeClassFeatureReference(ref.ref)
    return getClassFeatureIdentity(decoded) ? decoded.level : undefined
  }
  if (ref.ref !== undefined && typeof ref.ref !== 'string') return undefined
  const level = ref.level !== undefined ? ref.level : ref.feature?.level
  return typeof level === 'number' && Number.isInteger(level) && level > 0 ? level : undefined
}

/** Subclass UIDs have their own field order and PHB defaults in DataUtil.class. */
export function decodeSubclassFeatureReference(uid: string): SubclassFeatureReference {
  const [
    name = '',
    className = '',
    classSource,
    subclassShortName = '',
    subclassSource,
    level,
    source,
  ] = uid.split('|').map((part) => part.trim())
  const gainLevel = Number(level)
  return {
    ref: uid,
    name,
    className,
    classSource: classSource || 'PHB',
    subclassShortName,
    subclassSource: subclassSource || 'PHB',
    source: source || subclassSource || 'PHB',
    ...(Number.isInteger(gainLevel) && gainLevel > 0 ? { level: gainLevel } : {}),
  }
}

export function getSubclassFeatureIdentity(
  feature: SubclassFeatureIdentityInput,
): string | undefined {
  const subclassShortName =
    typeof feature.subclassShortName === 'string'
      ? feature.subclassShortName.trim().toLowerCase()
      : ''
  const subclassSource = normalizeFeatureSource(feature.subclassSource, 'phb')
  const source = normalizeFeatureSource(feature.source, subclassSource ?? 'phb')
  if (!subclassSource || !source) return undefined
  const identity = normalizeClassFeatureIdentity({
    ...feature,
    source,
  })
  return identity && subclassShortName && subclassSource
    ? [
        'subclass-feature',
        identity.name,
        identity.className,
        identity.classSource,
        subclassShortName,
        subclassSource,
        identity.level,
        identity.source,
      ].join('|')
    : undefined
}

/** Explicit reference fields must agree with the requested UID independently. */
export function isExactSubclassFeatureReference(
  value: Record<string, unknown>,
  uid: string,
): boolean {
  const decoded = decodeSubclassFeatureReference(uid)
  if (!getSubclassFeatureIdentity(decoded)) return false
  const fields = [
    'name',
    'source',
    'className',
    'classSource',
    'subclassShortName',
    'subclassSource',
    'level',
  ] as const
  return fields.every(
    (field) =>
      value[field] === undefined ||
      (typeof decoded[field] === 'number'
        ? value[field] === decoded[field]
        : typeof value[field] === 'string' &&
          value[field].trim().toLowerCase() === String(decoded[field]).trim().toLowerCase()),
  )
}

/** Never repair a malformed encoded subclass level with materialized metadata. */
export function getSubclassFeatureReferenceLevel(
  ref: Pick<SubclassFeatureReference, 'ref' | 'level' | 'feature'>,
): number | undefined {
  if (typeof ref.ref === 'string' && ref.ref.trim()) {
    const decoded = decodeSubclassFeatureReference(ref.ref)
    return getSubclassFeatureIdentity(decoded) ? decoded.level : undefined
  }
  if (ref.ref !== undefined && typeof ref.ref !== 'string') return undefined
  const level = ref.level !== undefined ? ref.level : ref.feature?.level
  return typeof level === 'number' && Number.isInteger(level) && level > 0 ? level : undefined
}

export function getDeclaredSubclassSelectionLevel(
  refs: readonly ClassFeatureReference[] | undefined,
): number | undefined {
  const levels = (refs ?? [])
    .filter((ref) => ref.gainSubclassFeature === true)
    .map(getClassFeatureReferenceLevel)
  const first = Math.min(...levels.map((level) => level ?? 0))
  return Number.isFinite(first) &&
    first > 0 &&
    levels.filter((level) => level === first).length === 1
    ? first
    : undefined
}
