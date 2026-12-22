import type { PlaytestSnapshot } from './playtest'

export const MAX_HOMEBREW_PACK_MIB = 5
export const MAX_HOMEBREW_PACK_BYTES = MAX_HOMEBREW_PACK_MIB * 1024 * 1024
export const MAX_HOMEBREW_PACKS = 16
export const MAX_HOMEBREW_PACK_SOURCES = 40
export const HOMEBREW_SPELL_ORIGIN_PREFIX = 'homebrew:'
export const MAX_HOMEBREW_ENTITIES_PER_FAMILY = 200

export function isHomebrewDocumentWithinLimit(document: string) {
  // A UTF-16 code unit takes at most three UTF-8 bytes, so small documents need no allocation.
  return (
    document.length <= MAX_HOMEBREW_PACK_BYTES &&
    (document.length * 3 <= MAX_HOMEBREW_PACK_BYTES ||
      new TextEncoder().encode(document).byteLength <= MAX_HOMEBREW_PACK_BYTES)
  )
}

export interface HomebrewSelection {
  spell: number[]
  item: number[]
}

export interface HomebrewReference {
  id: string
  name: string
  source: string
  sourceName: string
  category: string
  context?: string
  edition: 'classic' | 'one'
  entries: unknown[]
}

export interface InstalledHomebrewPack {
  id: string
  filename: string
  document: string
  sources: { id: string; name: string; version: string }[]
  /** Original row indexes approved for character use when installing a mixed pack. */
  selection?: HomebrewSelection
}

export interface HomebrewLibrary {
  revision: string | null
  packs: InstalledHomebrewPack[]
  /** Shares the supplemental catalog transaction and revision with installed packs. */
  playtest?: PlaytestSnapshot
}
