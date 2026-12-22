import { parseRemoteDataSourceUrl } from '@/lib/5etools/urlUtils'
import {
  type HomebrewLibrary,
  isHomebrewDocumentWithinLimit,
  MAX_HOMEBREW_ENTITIES_PER_FAMILY,
  MAX_HOMEBREW_PACK_SOURCES,
  MAX_HOMEBREW_PACKS,
} from '@/types/homebrew'
import { MAX_PLAYTEST_DOCUMENT_BYTES, PLAYTEST_RELEASES } from '@/types/playtest'

export const HOMEBREW_LIBRARY_KEY = 'tb:homebrew-library'

function validSelection(value: unknown) {
  if (!value || typeof value !== 'object' || !('spell' in value) || !('item' in value)) return false
  return [value.spell, value.item].every(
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
  const playtest = row.playtest
  if (playtest !== undefined) {
    if (
      !playtest ||
      (playtest.remote !== undefined
        ? playtest.folder !== undefined ||
          !playtest.remote ||
          typeof playtest.remote.url !== 'string' ||
          playtest.remote.url.length > 2048 ||
          parseRemoteDataSourceUrl(playtest.remote.url, 'root').kind === 'invalid' ||
          (playtest.remote.revision !== undefined &&
            !/^[a-f\d]{40}$/i.test(playtest.remote.revision))
        : typeof playtest.folder !== 'string' ||
          !playtest.folder ||
          playtest.folder.length > 32768) ||
      (playtest.updatedAt !== undefined &&
        (typeof playtest.updatedAt !== 'string' ||
          !Number.isFinite(Date.parse(playtest.updatedAt)))) ||
      (playtest.fingerprint !== undefined && !/^[a-f0-9]{64}$/.test(playtest.fingerprint)) ||
      !playtest.documents ||
      Object.keys(playtest.documents).length !== PLAYTEST_RELEASES.length ||
      !PLAYTEST_RELEASES.every((id) => {
        const text = playtest.documents[id]
        return (
          typeof text === 'string' &&
          text.length <= MAX_PLAYTEST_DOCUMENT_BYTES &&
          new TextEncoder().encode(text).length <= MAX_PLAYTEST_DOCUMENT_BYTES
        )
      })
    )
      return null
  }
  return { revision: row.revision, packs: row.packs, ...(playtest && { playtest }) }
}
