import { MAX_CHARACTER_SIZE } from '@/lib/calculations/gameRules'
import { safeFilenameBase } from '@/lib/storage/fileDownload'
import type { Character } from '@/types/character'
import { MAX_CHARACTER_NAME_LENGTH } from '@/types/characterSchema'
import type { HomebrewLibrary, InstalledHomebrewPack } from '@/types/homebrew'
import { collectHomebrewDependencies, readHomebrewDependencies } from './homebrewTransfer'

export const MAX_LIBRARY_BACKUP_SIZE = 250 * 1024 * 1024
export const LIBRARY_BACKUP_EXTENSION = '.tbclib'

const LIBRARY_BACKUP_KIND = 'tavern-born-library'
const LIBRARY_BACKUP_VERSION = 1

export interface PreparedCharacterDownload {
  filename: string
  text: string
}

export interface PreparedLibraryRecoveryDownload {
  filename: string
  blob: Blob
}

export interface DecodedCharacterImport {
  characters: Array<{
    label: string
    character: unknown
    originalName: string
    originalId?: string
    homebrew?: ReturnType<typeof readHomebrewDependencies>
  }>
  failures: Array<{ label: string; reason: string; kind: 'parse' | 'format' }>
  isLibraryBackup: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function prepareCharacterDownload(
  character: Character,
  packs: readonly InstalledHomebrewPack[] = [],
  retiredEntries: HomebrewLibrary['retiredEntries'] = [],
): PreparedCharacterDownload {
  const homebrew = collectHomebrewDependencies([character], packs, retiredEntries)
  const payload = homebrew
    ? { ...libraryBackupMetadata(new Date().toISOString()), characters: [character], homebrew }
    : character
  const text = JSON.stringify(payload, null, 2)
  const compact = new Blob([text]).size > MAX_CHARACTER_SIZE ? JSON.stringify(payload) : text
  if (homebrew && new Blob([compact]).size > MAX_CHARACTER_SIZE)
    throw new RangeError(
      'This character and its homebrew references exceed the character file limit.',
    )
  return { filename: `${safeFilenameBase(character.name)}.tbc`, text: compact }
}
export function prepareUnsupportedCharacterDownload(
  characters: readonly unknown[],
): PreparedCharacterDownload | PreparedLibraryRecoveryDownload {
  if (characters.length === 0) throw new RangeError('No original characters to back up.')
  if (characters.length > 1) return prepareLibraryRecoveryDownload(characters)

  const [character] = characters
  const name = isRecord(character) && typeof character.name === 'string' ? character.name : ''
  return {
    filename: `${safeFilenameBase(name)}-legacy-backup.tbc`,
    text: serializeRecoveryOriginal(character, 2),
  }
}

function serializeRecoveryOriginal(character: unknown, spacing?: number): string {
  const text = JSON.stringify(character, null, spacing)
  if (text === undefined) throw new TypeError('An original character could not be saved as JSON.')
  return text
}

function libraryBackupMetadata(exportedAt: string) {
  return { kind: LIBRARY_BACKUP_KIND, version: LIBRARY_BACKUP_VERSION, exportedAt }
}

function prepareLibraryRecoveryDownload(
  characters: readonly unknown[],
): PreparedLibraryRecoveryDownload {
  const exportedAt = new Date().toISOString()
  const metadata = JSON.stringify(libraryBackupMetadata(exportedAt))
  const parts: BlobPart[] = [metadata.slice(0, -1), ',"characters":[']

  // Recovery can exceed the import limit. Keep each original separate in memory
  // so the complete backup never has to fit in a single JavaScript string.
  for (const [index, character] of characters.entries()) {
    if (index > 0) parts.push(',')
    parts.push(new Blob([serializeRecoveryOriginal(character)]))
  }
  parts.push(']}')
  return {
    filename: `tavern-born-legacy-backup-${exportedAt.slice(0, 10)}${LIBRARY_BACKUP_EXTENSION}`,
    blob: new Blob(parts, { type: 'application/json' }),
  }
}

export function prepareLibraryDownload(
  characters: readonly Character[],
  exportedAt = new Date().toISOString(),
  packs: readonly InstalledHomebrewPack[] = [],
  retiredEntries: HomebrewLibrary['retiredEntries'] = [],
): PreparedCharacterDownload {
  if (characters.length === 0) throw new RangeError('Select at least one character to export.')
  const homebrew = collectHomebrewDependencies(characters, packs, retiredEntries)
  const text = JSON.stringify(
    { ...libraryBackupMetadata(exportedAt), characters, homebrew },
    null,
    2,
  )
  if (new Blob([text]).size > MAX_LIBRARY_BACKUP_SIZE) {
    throw new RangeError('Library backup exceeds the 250MB safety limit. Export fewer characters.')
  }
  return {
    filename: `tavern-born-library-${exportedAt.slice(0, 10)}${LIBRARY_BACKUP_EXTENSION}`,
    text,
  }
}

/** Decode the file envelope. The library admits individual characters at import. */
export function decodeCharacterImport(text: string, filename: string): DecodedCharacterImport {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return {
      characters: [],
      failures: [
        {
          label: filename,
          reason: `Could not parse JSON: ${error instanceof Error ? error.message : 'Unknown error'}`,
          kind: 'parse',
        },
      ],
      isLibraryBackup: false,
    }
  }

  const backup = isRecord(parsed) && parsed.kind === LIBRARY_BACKUP_KIND ? parsed : null
  const isLibraryBackup =
    backup !== null &&
    !(
      filename.toLowerCase().endsWith('.tbc') &&
      Array.isArray(backup.homebrew) &&
      Array.isArray(backup.characters) &&
      backup.characters.length === 1
    )
  if (backup && (backup.version !== LIBRARY_BACKUP_VERSION || !Array.isArray(backup.characters))) {
    return {
      characters: [],
      failures: [
        {
          label: filename,
          reason: 'Unsupported or invalid library backup format.',
          kind: 'format',
        },
      ],
      isLibraryBackup: true,
    }
  }

  const values = backup ? (backup.characters as unknown[]) : [parsed]
  if (values.length === 0) {
    return {
      characters: [],
      failures: [
        { label: filename, reason: 'The library backup contains no characters.', kind: 'format' },
      ],
      isLibraryBackup: true,
    }
  }

  const manifest = Array.isArray(backup?.homebrew) ? backup.homebrew : []
  const characters = values.map((character, index) => {
    const record = isRecord(character) ? character : undefined
    const originalName = typeof record?.name === 'string' ? record.name : ''
    const label = isLibraryBackup
      ? `${filename} · ${originalName.trim() || `Character ${index + 1}`}`
      : filename
    return {
      label,
      character,
      originalName,
      originalId: typeof record?.id === 'string' ? record.id : undefined,
      ...(manifest.length === values.length && {
        homebrew: readHomebrewDependencies(manifest[index]),
      }),
    }
  })
  return { characters, failures: [], isLibraryBackup }
}

/** Keep the imported character's name unless it would collide in the destination library. */
export function getImportedCharacterName(
  sourceName: string,
  existingNames: readonly string[],
): string {
  const normalized = new Set(existingNames.map((name) => name.trim().toLocaleLowerCase()))
  if (!normalized.has(sourceName.trim().toLocaleLowerCase())) return sourceName
  const baseName = sourceName.trim() || 'Unnamed Character'
  let sequence = 1
  while (true) {
    const suffix = sequence === 1 ? ' (Imported)' : ` (Imported ${sequence})`
    const candidate = `${baseName.slice(0, MAX_CHARACTER_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`
    if (!normalized.has(candidate.toLocaleLowerCase())) return candidate
    sequence += 1
  }
}

function cloneCharacter(character: Character): Character {
  return structuredClone(character)
}

export function getDuplicateCharacterName(
  sourceName: string,
  existingNames: readonly string[],
): string {
  const baseName = sourceName.trim() || 'Unnamed Character'
  const suffix = 'Copy'
  const candidate = `${baseName} (${suffix})`
  const normalizedNames = new Set(existingNames.map((name) => name.trim().toLocaleLowerCase()))
  if (!normalizedNames.has(candidate.toLocaleLowerCase())) return candidate
  let sequence = 2
  while (normalizedNames.has(`${baseName} (${suffix} ${sequence})`.toLocaleLowerCase())) {
    sequence += 1
  }
  return `${baseName} (${suffix} ${sequence})`
}

/** Creates an independent copy with fresh identity and timestamps. */
export function duplicateCharacter(
  character: Character,
  options: { id?: string; name?: string; now?: string } = {},
): Character {
  const now = options.now ?? new Date().toISOString()
  const { history: _history, ...record } = character
  const copy = cloneCharacter(record)
  return {
    ...copy,
    id: options.id ?? crypto.randomUUID(),
    name: options.name ?? `${character.name || 'Unnamed Character'} (Copy)`,
    createdAt: now,
    lastModified: now,
  }
}
