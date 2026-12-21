export const MAX_HOMEBREW_PACK_BYTES = 1024 * 1024
export const MAX_HOMEBREW_PACKS = 16
export const HOMEBREW_SPELL_ORIGIN_PREFIX = 'homebrew:'

export interface InstalledHomebrewPack {
  id: string
  filename: string
  document: string
  sources: { id: string; name: string; version: string }[]
}

export interface HomebrewLibrary {
  revision: string | null
  packs: InstalledHomebrewPack[]
}
