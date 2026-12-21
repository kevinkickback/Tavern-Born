import { type HomebrewLibrary, MAX_HOMEBREW_PACK_BYTES, MAX_HOMEBREW_PACKS } from '@/types/homebrew'

export const HOMEBREW_LIBRARY_KEY = 'tb:homebrew-library'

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
      pack.document.length > MAX_HOMEBREW_PACK_BYTES ||
      !Array.isArray(pack.sources) ||
      !pack.sources.length ||
      pack.sources.length > 16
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
  return { revision: row.revision, packs: row.packs }
}
