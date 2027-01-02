import type { NormalizedChoiceOptionReference } from '@/types/classRules'

type Row = Record<string, unknown>
type EntryPath = readonly (string | number)[]

/** Native optfeature UID defaults: pinned 5etools e5d0520 TagOptfeature uses PHB. */
export function readOptionalFeatureReference(
  uid: unknown,
): NormalizedChoiceOptionReference | undefined {
  if (typeof uid !== 'string' || uid.length > 1024) return undefined
  const parts = uid.split('|')
  if (parts.length > 2) return undefined
  const name = parts[0].trim()
  const source = parts[1]?.trim() || 'PHB'
  if (!name || [name, source].some((part) => part.length > 128 || /[{}#\p{Cc}]/u.test(part)))
    return undefined
  return { entityType: 'optionalFeature', name, source }
}

/** Preserve entry paths so editor changes touch only the selected structured block. */
export function getClassFeatureOptionBlocks(entries: unknown) {
  const blocks: { block: Row; path: EntryPath }[] = []
  const visit = (value: unknown, path: EntryPath) => {
    if (Array.isArray(value)) {
      value.forEach((entry, index) => {
        visit(entry, [...path, index])
      })
    } else if (value && typeof value === 'object') {
      const row = value as Row
      if (row.type === 'options') blocks.push({ block: row, path })
      if (Array.isArray(row.entries)) visit(row.entries, [...path, 'entries'])
      if (Array.isArray(row.items)) visit(row.items, [...path, 'items'])
    }
  }
  visit(entries, [])
  return blocks
}

export function replaceClassFeatureOptionBlock(
  entries: unknown,
  path: EntryPath,
  replacement: Row | undefined,
): unknown {
  if (!path.length) return replacement
  const [key, ...rest] = path
  if (Array.isArray(entries) && typeof key === 'number')
    return entries.flatMap((entry, index) => {
      if (index !== key) return [entry]
      const next = replaceClassFeatureOptionBlock(entry, rest, replacement)
      return next === undefined ? [] : [next]
    })
  if (entries && typeof entries === 'object' && (key === 'entries' || key === 'items')) {
    const row = entries as Row
    const next = replaceClassFeatureOptionBlock(row[key], rest, replacement)
    if (
      replacement === undefined &&
      Array.isArray(next) &&
      next.length === 0 &&
      ['entries', 'section', 'inset', 'insetReadaloud', 'list'].includes(String(row.type))
    )
      return undefined
    return { ...row, [key]: next }
  }
  return entries
}

export function rebaseClassFeatureOptionReferences(
  entries: unknown,
  rewriteUid: (uid: string) => string,
) {
  return getClassFeatureOptionBlocks(entries).reduce((current, { block, path }) => {
    if (!Array.isArray(block.entries)) return current
    return replaceClassFeatureOptionBlock(current, path, {
      ...block,
      entries: block.entries.map((entry) => {
        if (!entry || typeof entry !== 'object') return entry
        const row = entry as Row
        return row.type === 'refOptionalfeature' && typeof row.optionalfeature === 'string'
          ? { ...row, optionalfeature: rewriteUid(row.optionalfeature) }
          : entry
      }),
    })
  }, entries)
}
