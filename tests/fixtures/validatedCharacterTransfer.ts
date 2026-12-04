import { decodeCharacterImport } from '@/lib/character/characterTransfer'
import type { Character } from '@/types/character'

/** Inspect and validate file contents in tests that exercise export without writing a library. */
export function prepareCharacterImport(
  text: string,
  filename: string,
  validate: (value: unknown) => string | null,
) {
  const decoded = decodeCharacterImport(text, filename)
  const failures: Array<{
    label: string
    reason: string
    kind: 'parse' | 'format' | 'validation'
  }> = [...decoded.failures]
  const characters: Array<{ label: string; character: Character }> = []
  for (const { label, character } of decoded.characters) {
    const reason = validate(character)
    if (reason) failures.push({ label, reason, kind: 'validation' })
    else characters.push({ label, character: character as Character })
  }
  return { ...decoded, characters, failures }
}
