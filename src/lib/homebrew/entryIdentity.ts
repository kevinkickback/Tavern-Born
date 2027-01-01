import { asObject } from '@/lib/5etools/parsers/shared'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { HomebrewEntryFamily } from '@/types/homebrew'

export function entryIdentity(family: HomebrewEntryFamily, value: unknown) {
  const row = asObject(value)
  return JSON.stringify(
    [
      family,
      row.name,
      row.source ?? asObject(row.inherits).source,
      row.className,
      row.classSource,
      row.shortName,
      row.raceName,
      row.raceSource,
    ].map((value) => normalizeOwnerIdentity(typeof value === 'string' ? value : undefined)),
  )
}
