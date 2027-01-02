/** Bounded native display entries. These values never authorize a resource, choice or spell slot. */
export type NativeDisplayValue =
  | { type: 'bonus' | 'bonusSpeed'; value: number }
  | { type: 'dice'; toRoll: Array<{ number: number; faces: number }>; rollable?: boolean }

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
const integer = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value)

/** 5etools Renderer._renderBonus/_renderBonusSpeed/legacyDiceToString, pinned at 0f39b699. */
export function formatNativeDisplayValue(value: unknown): string | undefined {
  const entry = record(value)
  if (!entry) return undefined
  if (entry.type === 'bonus' || entry.type === 'bonusSpeed') {
    if (Object.keys(entry).some((key) => !['type', 'value'].includes(key)) || !integer(entry.value))
      return undefined
    if (entry.type === 'bonusSpeed' && entry.value === 0) return '—'
    const signed = `${entry.value < 0 ? '' : '+'}${entry.value}`
    return entry.type === 'bonusSpeed' ? `${signed} ft.` : signed
  }
  if (
    entry.type !== 'dice' ||
    Object.keys(entry).some((key) => !['type', 'toRoll', 'rollable'].includes(key)) ||
    (entry.rollable !== undefined && typeof entry.rollable !== 'boolean') ||
    !Array.isArray(entry.toRoll) ||
    !entry.toRoll.length ||
    entry.toRoll.length > 12
  )
    return undefined
  const dice = entry.toRoll.map((value) => {
    const part = record(value)
    if (
      !part ||
      Object.keys(part).some((key) => !['number', 'faces'].includes(key)) ||
      !integer(part.number) ||
      part.number < 1 ||
      !integer(part.faces) ||
      part.faces < 1
    )
      return undefined
    return `${part.number}d${part.faces}`
  })
  return dice.every((value) => value !== undefined) ? dice.join('+') : undefined
}
