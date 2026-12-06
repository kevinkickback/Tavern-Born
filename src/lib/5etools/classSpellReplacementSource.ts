import { getSpellNameKey } from '@/lib/calculations/spellIdentity'

type ReplacementDomain = 'class-known' | 'class-cantrip' | 'class-arcanum'

function entryText(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(entryText)
  if (!value || typeof value !== 'object') return []
  const row = value as Record<string, unknown>
  return [row.entry, row.entries, row.items].flatMap(entryText)
}

/** Read the timing and outgoing spell family from a verified 5etools feature's own text. */
export function getDeclaredSpellReplacement(
  entries: unknown,
  domain: ReplacementDomain,
  timing: 'level-up' | 'asi',
  gain: number,
  outgoing: string,
) {
  const sentences = entryText(entries).flatMap((line) => line.split(/(?<=[.!?])\s+/u))
  const levelUp =
    /^(?:additionally,\s*)?(?:whenever|when) you gain a (?:level in this class|[^,.]{1,60} level),/i
  const asi =
    /^(?:whenever|when) you reach a level in this class that grants the Ability Score Improvement feature,/i
  if (timing === 'asi' && !sentences.some((line) => asi.test(line))) return false
  return sentences.some((line) => {
    // The ASI source may introduce a list of alternatives or place the cantrip rule on the same line.
    if (timing === 'level-up' && !levelUp.test(line)) return false
    if (
      timing === 'asi' &&
      !asi.test(line) &&
      !/^(?:replace one\b|if (?:you are|you're) \d+)/i.test(line)
    )
      return false
    const clause =
      /(?:\byou can (?:choose one[^.!?]*?\band )?|^|,\s*)replace (?:it|one\b)\s*([^.!?]*?)\bwith another\s+([^.!?]+)/i.exec(
        line,
      )
    if (!clause) return false
    const [, original, replacement] = clause
    const minimum = /\b(\d+)(?:st|nd|rd|th) level or higher\b/i.exec(line)
    if (minimum && gain < Number(minimum[1])) return false
    const exception = /\bexcept \{@spell ([^}]+)\}/i.exec(original)
    if (exception && getSpellNameKey(exception[1]) === getSpellNameKey(outgoing)) return false
    if (domain === 'class-arcanum')
      return /\barcanum\b/i.test(original) && /\bspell of the same level\b/i.test(replacement)
    if (domain === 'class-cantrip')
      return /\bcantrips?\b/i.test(original) && /\bcantrip\b/i.test(replacement)
    return /\bspell\b/i.test(replacement) && !/\b(?:arcanum|cantrips?)\b/i.test(original)
  })
}
