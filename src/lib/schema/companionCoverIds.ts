import type { PortraitTransform } from '@/types/character'

export const COMPANION_PLACEHOLDER_COVER = 'placeholder'

/** Stable saved identifiers, ordered by creature family for the cover gallery. */
export const COMPANION_COVER_IDS = [
  COMPANION_PLACEHOLDER_COVER,
  'cat',
  'sphinx-of-wonder',

  'dog',
  'land',
  'hound-of-ill-omen',

  'drake',
  'pseudodragon',

  'air',
  'familiar',
  'raven',
  'bat',

  'horse',
  'bear',
  'boar',
  'rat',
  'weasel',

  'crab',
  'frog',
  'lizard',
  'snake',
  'spider',
  'slaad-tadpole',

  'sea',
  'octopus',
  'piranha',
  'seahorse',

  'human',
  'guard',

  'defender',
  'homunculus',
  'reanimated-companion',
  'dancing-item',

  'sprite',
  'wildfire-spirit',
  'imp',
  'quasit',
  'vestige-celestial',
  'vestige-fiend',
  'vestige-undead',
  'skeleton',
  'zombie',
  'specter',

  'trail',
] as const

export type CompanionCoverId = (typeof COMPANION_COVER_IDS)[number]
export const COMPANION_COVER_IMAGE_PREFIX = 'data:image/jpeg;base64,'
export const MAX_COMPANION_COVER_EDGE = 512
const MAX_COMPANION_COVER_LENGTH = 200 * 1024
export type CompanionCoverImage = `${typeof COMPANION_COVER_IMAGE_PREFIX}${string}`
export type CompanionCover = CompanionCoverId | CompanionCoverImage
export type CompanionCoverAssignment =
  | CompanionCover
  | { cover?: CompanionCover; transform: PortraitTransform }

export function isCompanionCoverImage(value: unknown): value is CompanionCoverImage {
  if (
    typeof value !== 'string' ||
    value.length > MAX_COMPANION_COVER_LENGTH ||
    !value.startsWith(COMPANION_COVER_IMAGE_PREFIX)
  ) {
    return false
  }
  const payload = value.slice(COMPANION_COVER_IMAGE_PREFIX.length)
  if (
    !payload.startsWith('/9j/') ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(payload)
  ) {
    return false
  }
  const tail = atob(payload.slice(-8))
  if (!tail.endsWith('\xff\xd9')) return false
  const header = Uint8Array.from(atob(payload.slice(0, 4096)), (byte) => byte.charCodeAt(0))
  const dimensions = readJpegDimensions(header, { requireScan: true })
  return (
    dimensions !== undefined &&
    dimensions.width <= MAX_COMPANION_COVER_EDGE &&
    dimensions.height <= MAX_COMPANION_COVER_EDGE
  )
}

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
  if (key.length === 3 && key[0] === 'profile') {
    return (
      isNonemptyString(key[1]) &&
      Array.isArray(key[2]) &&
      key[2].length === 4 &&
      key[2].every((part) => typeof part === 'string')
    )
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

export function isCompanionProfileKey(value: string) {
  return value.startsWith('["profile",') && isEarnedCompanionCoverKey(value)
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

import { readJpegDimensions } from '@/lib/jpegDimensions'
