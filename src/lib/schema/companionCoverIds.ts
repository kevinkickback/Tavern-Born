/** Stable identifiers for built-in companion art in saved characters. */
export const COMPANION_COVER_IDS = [
  'horse',
  'familiar',
  'dog',
  'human',
  'land',
  'air',
  'sea',
  'drake',
  'defender',
  'trail',
] as const

export type CompanionCoverId = (typeof COMPANION_COVER_IDS)[number]

/** Recognize the saved roster tuples without relying on the companion's current eligibility. */
export function isEarnedCompanionCoverKey(value: string): boolean {
  if (!value.startsWith('["')) return false

  let key: unknown
  try {
    key = JSON.parse(value)
  } catch {
    return false
  }
  if (!Array.isArray(key) || JSON.stringify(key) !== value) return false
  if (key.length === 4) {
    return key[0] === 'grant' && key.slice(1).every(isNonemptyString)
  }
  const [choiceId, owner, option] = key
  return (
    key.length === 3 &&
    isNonemptyString(choiceId) &&
    Array.isArray(owner) &&
    owner.length === 4 &&
    owner.every((part) => typeof part === 'string') &&
    isNonemptyString(option)
  )
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}
