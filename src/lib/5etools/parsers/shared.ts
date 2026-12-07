export type ParsedObject = Record<string, unknown>

export function asObject(data: unknown): ParsedObject {
  return typeof data === 'object' && data !== null ? (data as ParsedObject) : {}
}

export function asArray(data: unknown): unknown[] {
  return Array.isArray(data) ? data : []
}

/** Keep adjacent text in its authored benefit instead of flattening separate benefits together. */
export function* entryTextGroups(value: unknown): Generator<string[]> {
  if (typeof value === 'string') yield [value]
  else if (Array.isArray(value)) {
    const paragraphs = value.filter((child): child is string => typeof child === 'string')
    if (paragraphs.length) yield paragraphs
    for (const child of value) {
      if (typeof child !== 'string') yield* entryTextGroups(child)
    }
  } else {
    const { entries, entry, items } = asObject(value)
    if (entries !== undefined) yield* entryTextGroups(entries)
    if (entry !== undefined) yield* entryTextGroups(entry)
    if (items !== undefined) yield* entryTextGroups(items)
  }
}

export { normalizeKey } from '@/lib/provenance/normalization'
