export const MAX_HOMEBREW_PACK_BYTES = 1024 * 1024
export const MAX_HOMEBREW_PACKS = 16
export const HOMEBREW_SPELL_ORIGIN_PREFIX = 'homebrew:'
export const MAX_HOMEBREW_ENTITIES_PER_FAMILY = 200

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
}
