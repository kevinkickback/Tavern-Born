import {
  type HomebrewLibrary,
  isHomebrewDocumentWithinLimit,
  MAX_HOMEBREW_ENTITIES_PER_FAMILY,
  MAX_HOMEBREW_PACK_SOURCES,
  MAX_HOMEBREW_PACKS,
} from '@/types/homebrew'

export const HOMEBREW_LIBRARY_KEY = 'tb:homebrew-library'

function validSelection(value: unknown) {
  if (!value || typeof value !== 'object' || !('spell' in value) || !('item' in value)) return false
  return [
    value.spell,
    value.item,
    ...(['feat', 'subclass', 'race', 'subrace', 'background', 'optionalfeature'] as const)
      .filter((key) => key in value)
      .map((key) => (value as Record<string, unknown>)[key]),
  ].every(
    (indices) =>
      Array.isArray(indices) &&
      indices.length <= MAX_HOMEBREW_ENTITIES_PER_FAMILY &&
      indices.every((index) => Number.isSafeInteger(index) && index >= 0) &&
      new Set(indices).size === indices.length,
  )
}

export function readHomebrewLibrary(value: unknown): HomebrewLibrary | null {
  if (value === undefined) return { revision: null, packs: [] }
  if (!value || typeof value !== 'object') return null
  const row = value as Partial<HomebrewLibrary> & { version?: unknown }
  if (
    row.version !== 1 ||
    typeof row.revision !== 'string' ||
    !row.revision ||
    !Array.isArray(row.packs) ||
    row.packs.length > MAX_HOMEBREW_PACKS
  )
    return null
  const packIds = new Set<string>()
  const sourceIds = new Set<string>()
  for (const pack of row.packs) {
    if (
      !pack ||
      typeof pack.id !== 'string' ||
      !pack.id ||
      packIds.has(pack.id) ||
      typeof pack.filename !== 'string' ||
      pack.filename.length > 255 ||
      typeof pack.document !== 'string' ||
      !isHomebrewDocumentWithinLimit(pack.document) ||
      !Array.isArray(pack.sources) ||
      !pack.sources.length ||
      pack.sources.length > MAX_HOMEBREW_PACK_SOURCES ||
      (pack.selection !== undefined && !validSelection(pack.selection))
    )
      return null
    packIds.add(pack.id)
    for (const source of pack.sources) {
      if (
        !source ||
        typeof source.id !== 'string' ||
        !source.id ||
        source.id.length > 128 ||
        typeof source.name !== 'string' ||
        !source.name ||
        source.name.length > 128 ||
        typeof source.version !== 'string' ||
        !source.version ||
        source.version.length > 128
      )
        return null
      const key = source.id.toUpperCase()
      if (sourceIds.has(key)) return null
      sourceIds.add(key)
    }
  }
  // Legacy Playtest uploads are superseded by the bundled catalog. Keep installed packs.
  return { revision: row.revision, packs: row.packs }
}
