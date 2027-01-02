export const MAX_HOMEBREW_PACK_MIB = 5
export const MAX_HOMEBREW_PACK_BYTES = MAX_HOMEBREW_PACK_MIB * 1024 * 1024
export const MAX_HOMEBREW_PACKS = 16
export const MAX_HOMEBREW_PACK_SOURCES = 40
export const HOMEBREW_SPELL_ORIGIN_PREFIX = 'homebrew:'
// Every array element needs at least one JSON byte and a separator, bounded by the input document.
export const MAX_HOMEBREW_DOCUMENT_ROWS = Math.ceil(MAX_HOMEBREW_PACK_BYTES / 2)
// Expansion budgets are independent of how many direct entries a user imports.
export const MAX_HOMEBREW_GENERATED_ITEMS = 200
export const MAX_HOMEBREW_COPY_FEATURES = 200
export const MAX_HOMEBREW_OWNED_FEATURE_ROWS = 6400
export const MAX_HOMEBREW_SPELL_CLASSES = 32
export const homebrewItemRechargeLabels = {
  dawn: 'At dawn',
  dusk: 'At dusk',
  midnight: 'At midnight',
  restShort: 'After a short rest',
  restLong: 'After a long rest',
  round: 'Each round',
  week: 'Each week',
  month: 'Each month',
  decade: 'Each decade',
  special: 'Special',
} as const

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
  magicvariant?: number[]
  feat?: number[]
  class?: number[]
  subclass?: number[]
  race?: number[]
  subrace?: number[]
  background?: number[]
  optionalfeature?: number[]
  monster?: number[]
  psionic?: number[]
}

export const MAX_HOMEBREW_CLASS_FEATURES = 64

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
  /** Missing in older libraries, where every saved pack was installed. */
  installed?: false
  displayName?: string
  document: string
  /** Original imported bytes, discarded when an owned entry is deleted. */
  originalDocument?: string
  originalFilename?: string
  sources: { id: string; name: string; version: string }[]
  /** Derived recovery receipt, never a fallback for live content. */
  unavailable?: {
    entries: {
      family: HomebrewEntryFamily
      name: string
      source: string
      receipt: HomebrewRecoveryReceipt
      names?: string[]
    }[]
  }
  /** Original row indexes approved for character use when installing a mixed pack. */
  selection?: HomebrewSelection
}

export function homebrewPackName(pack: InstalledHomebrewPack) {
  return pack.displayName ?? (pack.sources.map(({ name }) => name).join(', ') || pack.filename)
}

export interface HomebrewLibrary {
  schemaVersion?: 4 | 5 | 6 | 7
  revision: string | null
  /** Legacy spell-only review stamp, read for migration. */
  spellValidation?: { version: 1; basis: string }
  /** Ordered importer support review; repeated after base/provider changes. */
  supportValidation?: {
    version: 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15
    basis: string
  }
  /** Runtime-only marker to durably retain the upgraded collection on its next accepted write. */
  pendingCollectionMigration?: true
  /** Runtime-only marker to durably discard legacy deleted-entry recovery copies. */
  pendingDeletionCleanup?: true
  /** Frozen pre-bundle approvals; never extended when new entries are authored. */
  legacySourceBundles?: Record<string, string>
  /** Missing-content metadata only: no restorable rows, features or documents. */
  retiredEntries?: NonNullable<InstalledHomebrewPack['unavailable']>['entries']
  /** Classification only: deleted snapshots never provide mechanical benefits. */
  retiredSources?: { id: string; name: string; version: string; edition?: 'classic' | 'one' }[]
  /** Derived importer/catalog adapter. Version 3 persists origins and entries instead. */
  packs: InstalledHomebrewPack[]
  origins?: InstalledHomebrewPack[]
  entries?: HomebrewLibraryEntry[]
  bundles?: HomebrewBundle[]
  deletedEntries?: HomebrewLibraryEntry[]
}

export type HomebrewEntryFamily = keyof HomebrewSelection

interface HomebrewRecoveryReceipt {
  digest: string
  sources: { id: string; version: string }[]
}

export interface HomebrewLibraryEntry {
  id: string
  originId: string
  family: HomebrewEntryFamily
  /** Preserve unsupported rows without interpreting them as playable content. */
  row: unknown
  approved: boolean
  features?: unknown[]
  generatedNames?: string[]
  recovery?: HomebrewRecoveryReceipt
}

export interface HomebrewBundle {
  id: string
  name: string
  description: string
  entryIds: string[]
  /** Imported reference material stays associated with its provenance, not playable membership. */
  referenceOriginIds: string[]
  archived?: true
}
