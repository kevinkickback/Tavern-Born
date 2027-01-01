import { MAX_CHARACTER_SIZE, MAX_PORTRAIT_SIZE } from '@/lib/calculations/gameRules'
import {
  CURRENT_CHARACTER_SCHEMA_VERSION,
  NEWER_CHARACTER_SCHEMA_VERSION_MESSAGE,
  UNSUPPORTED_CHARACTER_SCHEMA_VERSION_MESSAGE,
  V1_0_CHARACTER_SCHEMA_VERSION,
} from '@/lib/schema/characterSchemaVersion'
import type { Character } from '@/types/character'
import { readSavedCharacter } from '@/types/characterSchema'

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Check if a character object exceeds the maximum allowed serialized size.
 * This prevents memory and storage issues from extremely large characters.
 */
export function validateCharacterSize(character: Character): string | null {
  try {
    // Estimate the serialized JSON size in bytes
    const serialized = JSON.stringify(character)
    const sizeInBytes = new Blob([serialized]).size

    if (sizeInBytes > MAX_CHARACTER_SIZE) {
      const sizeMB = (sizeInBytes / (1024 * 1024)).toFixed(2)
      const maxMB = (MAX_CHARACTER_SIZE / (1024 * 1024)).toFixed(0)
      return `Character size (${sizeMB}MB) exceeds maximum allowed (${maxMB}MB). Please reduce portrait size or remove unnecessary items/spells.`
    }

    // Also check portrait size specifically if present
    if (character.portrait) {
      const portraitSize = new Blob([character.portrait]).size
      if (portraitSize > MAX_PORTRAIT_SIZE) {
        const portraitMB = (portraitSize / (1024 * 1024)).toFixed(2)
        const maxPortraitMB = (MAX_PORTRAIT_SIZE / (1024 * 1024)).toFixed(0)
        return `Portrait size (${portraitMB}MB) exceeds maximum allowed (${maxPortraitMB}MB).`
      }
    }
  } catch (err) {
    console.error('Failed to validate character size:', err)
    // Size check failure shouldn't block character loading, but log it
  }

  return null
}

export function parseCharacterData(character: unknown): {
  data: Character | null
  error: string | null
} {
  if (
    isRecord(character) &&
    typeof character.id === 'string' &&
    typeof character.name === 'string' &&
    character.schemaVersion !== CURRENT_CHARACTER_SCHEMA_VERSION &&
    character.schemaVersion !== 19 &&
    character.schemaVersion !== 18 &&
    character.schemaVersion !== V1_0_CHARACTER_SCHEMA_VERSION
  ) {
    const newer =
      typeof character.schemaVersion === 'number' &&
      character.schemaVersion > CURRENT_CHARACTER_SCHEMA_VERSION
    return {
      data: null,
      error: newer
        ? NEWER_CHARACTER_SCHEMA_VERSION_MESSAGE
        : UNSUPPORTED_CHARACTER_SCHEMA_VERSION_MESSAGE,
    }
  }

  const result = readSavedCharacter(character)
  if (!result.success) {
    return {
      data: null,
      error: result.error.issues.map((e) => `${e.path.join('.')}: ${e.message}`).join('; '),
    }
  }

  const parsedCharacter = result.data as Character

  const sizeError = validateCharacterSize(parsedCharacter)
  if (sizeError) {
    return {
      data: null,
      error: sizeError,
    }
  }

  return {
    data: parsedCharacter,
    error: null,
  }
}
