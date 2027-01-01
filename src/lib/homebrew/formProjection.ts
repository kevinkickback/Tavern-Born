import { ABILITY_ABBREV_ORDER } from '@/lib/calculations/abilityNames'

const abilities = new Set<string>(ABILITY_ABBREV_ORDER)
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** These readers classify form representation, not semantic admission during typing. */
export function readFlatEquipment(value: unknown): { items: string[]; money?: number } | undefined {
  if (value === undefined || (Array.isArray(value) && !value.length)) return { items: [] }
  if (!Array.isArray(value) || value.length !== 1 || !record(value[0])) return undefined
  const block = value[0]
  if (!Object.keys(block).length) return { items: [] }
  if (Object.keys(block).length !== 1 || !Array.isArray(block._)) return undefined
  const items: string[] = []
  let money: number | undefined
  for (const entry of block._) {
    if (typeof entry === 'string') items.push(entry)
    else if (
      record(entry) &&
      Object.keys(entry).length === 1 &&
      typeof entry.value === 'number' &&
      money === undefined
    )
      money = entry.value
    else return undefined
  }
  return { items, money }
}

export function readClassEquipment(value: unknown) {
  if (value === undefined) return readFlatEquipment(undefined)
  if (!record(value)) return undefined
  const keys = Object.keys(value)
  if (!keys.length) return readFlatEquipment(undefined)
  if (keys.length !== 1 || keys[0] !== 'defaultData') return undefined
  return readFlatEquipment(value.defaultData)
}

export function readPrimaryAbility(value: unknown): { ability: string } | undefined {
  if (value === undefined || (Array.isArray(value) && !value.length)) return { ability: '' }
  if (!Array.isArray(value) || value.length !== 1 || !record(value[0])) return undefined
  const keys = Object.keys(value[0])
  if (!keys.length) return { ability: '' }
  return keys.length === 1 && abilities.has(keys[0]) && value[0][keys[0]] === true
    ? { ability: keys[0] }
    : undefined
}

export function readSpeciesAbility(
  value: unknown,
): { first: Record<string, unknown>; rest: unknown[] } | undefined {
  if (value === undefined || (Array.isArray(value) && !value.length)) return { first: {}, rest: [] }
  if (!Array.isArray(value) || !record(value[0])) return undefined
  const first = value[0]
  if (
    ABILITY_ABBREV_ORDER.some((key) => first[key] !== undefined && typeof first[key] !== 'number')
  )
    return undefined
  return { first, rest: value.slice(1) }
}

export function readBackgroundAbilityPool(value: unknown): string[] | undefined {
  if (value === undefined || (Array.isArray(value) && !value.length)) return []
  if (!Array.isArray(value)) return undefined
  let first: string[] | undefined
  for (const entry of value) {
    if (!record(entry) || !record(entry.choose) || !record(entry.choose.weighted)) return undefined
    const pool = entry.choose.weighted.from
    if (
      !Array.isArray(pool) ||
      !pool.every((key): key is string => typeof key === 'string' && abilities.has(key))
    )
      return undefined
    if (
      first &&
      (pool.length !== first.length ||
        !pool.every((key) => first?.includes(key)) ||
        !first.every((key) => pool.includes(key)))
    )
      return undefined
    first ??= pool
  }
  return first
}
