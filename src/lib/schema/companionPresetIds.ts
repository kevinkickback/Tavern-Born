export const COMPANION_PRESET_KINDS = [
  'bat',
  'cat',
  'commoner',
  'guard',
  'mastiff',
  'mule',
  'owl',
  'pony',
  'raven',
  'riding-horse',
  'scout',
  'warhorse',
  'weasel',
  'wolf',
] as const

export type CompanionPresetKind = (typeof COMPANION_PRESET_KINDS)[number]
export type CompanionPresetId = `${'2014' | '2024'}:${CompanionPresetKind}`

export function isCompanionPresetId(value: unknown): value is CompanionPresetId {
  if (typeof value !== 'string') return false
  const [edition, kind, ...rest] = value.split(':')
  return (
    (edition === '2014' || edition === '2024') &&
    rest.length === 0 &&
    COMPANION_PRESET_KINDS.some((known) => known === kind)
  )
}
