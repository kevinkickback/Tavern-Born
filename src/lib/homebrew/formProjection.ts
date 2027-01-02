import { ABILITY_ABBREV_ORDER } from '@/lib/calculations/abilityNames'

const abilities = new Set<string>(ABILITY_ABBREV_ORDER)
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export const isFormRecord = record

/** Preserve raw members when the control edits by index or appends without filtering. */
export function readFormArray(value: unknown): unknown[] | undefined {
  return value === undefined ? [] : Array.isArray(value) ? value : undefined
}

export function readStringList(value: unknown): string[] | undefined {
  const values = readFormArray(value)
  return values?.every((entry) => typeof entry === 'string') ? (values as string[]) : undefined
}

/** A first-record control may retain an opaque tail, but cannot invent its first record. */
export function readFirstRecord(value: unknown): Record<string, unknown> | undefined {
  const values = readFormArray(value)
  return !values ? undefined : !values.length ? {} : record(values[0]) ? values[0] : undefined
}

export function readSingleRecord(value: unknown) {
  const values = readFormArray(value)
  return values && values.length <= 1 ? readFirstRecord(value) : undefined
}

const optionalNumber = (value: unknown) => value === undefined || typeof value === 'number'

export function readFeatBonus(value: unknown) {
  const row = readSingleRecord(value)
  if (
    !row ||
    Object.keys(row).some((key) => !abilities.has(key) && key !== 'max' && key !== 'choose')
  )
    return undefined
  if (!optionalNumber(row.max) || ABILITY_ABBREV_ORDER.some((key) => !optionalNumber(row[key])))
    return undefined
  if (row.choose !== undefined) {
    const choice = row.choose
    if (
      !record(choice) ||
      Object.keys(choice).some((key) => !['from', 'amount', 'count'].includes(key)) ||
      ABILITY_ABBREV_ORDER.some((key) => row[key] !== undefined) ||
      readStringList(choice.from) === undefined ||
      !optionalNumber(choice.amount) ||
      (choice.count !== undefined && choice.count !== 1)
    )
      return undefined
  }
  return row
}

export function readSavingThrows(value: unknown) {
  const values = readStringList(value)
  if (!values || values.length > 6 || values.some((name) => name !== '' && !abilities.has(name)))
    return undefined
  const selected = values.filter(Boolean)
  return new Set(selected).size === selected.length ? selected : undefined
}

export function readBackgroundFeat(value: unknown) {
  const row = readSingleRecord(value)
  if (!row) return undefined
  const keys = Object.keys(row)
  if (!keys.length) return row
  if (keys.length !== 1) return undefined
  const key = keys[0]
  if (key !== 'anyFromCategory')
    return row[key] === true &&
      key.split('|').length === 2 &&
      key.split('|').every((part) => part.trim())
      ? row
      : undefined
  const choice = row.anyFromCategory
  return record(choice) &&
    Object.keys(choice).every((key) => key === 'category' || key === 'count') &&
    Array.isArray(choice.category) &&
    choice.category.length === 1 &&
    choice.category[0] === 'O' &&
    (choice.count === undefined || choice.count === 1)
    ? row
    : undefined
}

export function readSubclassSchedule(value: unknown) {
  const block = readSingleRecord(value)
  if (!block || Object.keys(block).some((key) => !['prepared', 'known', 'expanded'].includes(key)))
    return undefined
  for (const schedule of Object.values(block)) {
    if (schedule === undefined) continue
    if (!record(schedule)) return undefined
    for (const entries of Object.values(schedule)) {
      const tokens = readStringList(entries)
      if (!tokens || new Set(tokens).size !== tokens.length) return undefined
    }
  }
  return block
}

/** Only the exact generated at-will structure belongs to the invocation spell control. */
export function readInvocationSpell(value: unknown): { reference: string } | undefined {
  const block = readSingleRecord(value)
  if (!block || Object.keys(block).some((key) => key !== 'innate')) return undefined
  if (block.innate === undefined) return { reference: '' }
  if (!record(block.innate) || Object.keys(block.innate).some((key) => key !== '_'))
    return undefined
  const tokens = readStringList(block.innate._)
  return tokens && tokens.length <= 1 ? { reference: tokens[0] ?? '' } : undefined
}

export function readVariantPrintings(
  value: unknown,
): { name: string; source: string }[] | undefined {
  const values = readFormArray(value)
  if (!values) return undefined
  const printings: { name: string; source: string }[] = []
  const seen = new Set<string>()
  for (const row of values) {
    if (
      !record(row) ||
      Object.keys(row).some((key) => key !== 'name' && key !== 'source') ||
      typeof row.name !== 'string' ||
      typeof row.source !== 'string'
    )
      return undefined
    const key = JSON.stringify([row.name.trim().toLowerCase(), row.source.trim().toLowerCase()])
    if (seen.has(key)) return undefined
    seen.add(key)
    printings.push({ name: row.name, source: row.source })
  }
  return printings
}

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
