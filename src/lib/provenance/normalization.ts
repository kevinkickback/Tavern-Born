/**
 * Strip 5etools {@tag text|source} references, keeping just the display text.
 * E.g. "{@item Thieves' Tools|PHB}" → "Thieves' Tools"
 */
export function stripItemTag(value: string): string {
  let out = value.replace(/\{@[a-zA-Z]+\s+([^}|]+)[^}]*\}/g, '$1').trim()
  if (out.includes('|')) {
    out = out.split('|')[0]?.trim() ?? out
  }
  return out.trim()
}

/** Normalize separate owner name/source fields without interpreting them as item tags or UIDs. */
export const normalizeOwnerIdentity = (value: string | undefined): string =>
  value?.trim().toLowerCase() ?? ''

/**
 * Normalize a proficiency/item name to a stable lowercase key.
 * Strips 5etools tags so that "{@item thieves' tools|PHB}" and "thieves' tools"
 * produce the same key — preventing duplicate ledger entries.
 * Non-string values return an empty string.
 */
export function normalizeKey(name: unknown): string {
  if (typeof name !== 'string') return ''
  return stripItemTag(name).toLowerCase().trim()
}

/** Armor labels and explicit core Shield tags shared by admission, authoring and evidence. */
export function normalizeArmorProficiencyCategory(value: string) {
  if (/[\p{Cc}]/u.test(value)) return undefined
  const name = value.trim().toLowerCase()
  if (/^\{@item shield\|(?:phb|xphb)(?:\|[^{}|]*)?\}$/u.test(name)) return 'shield'
  switch (name) {
    case 'light':
    case 'light armor':
      return 'light'
    case 'medium':
    case 'medium armor':
      return 'medium'
    case 'heavy':
    case 'heavy armor':
      return 'heavy'
    case 'shield':
    case 'shields':
      return 'shield'
  }
}

/**
 * Normalize generic tool-choice placeholders into canonical labels used by
 * choice records, so equivalent 5etools keys collapse to one option.
 */
export function normalizeGenericToolChoice(value: string): string | null {
  const key = normalizeKey(value)
  if (
    key.includes('musical instrument') ||
    key === 'anymusicalinstrument' ||
    key === 'instrumentmusical'
  ) {
    return 'musical instrument'
  }
  if (
    key.includes("artisan's tool") ||
    key.includes('artisans tool') ||
    key === 'anyartisanstool' ||
    key === 'anyartisantool'
  ) {
    return "artisan's tools"
  }
  if (key.includes('gaming set') || key === 'anygamingset' || key === 'setgaming') {
    return 'gaming set'
  }
  if (
    key === 'any' ||
    key === 'anytool' ||
    key === 'tool' ||
    key === 'toolproficiency' ||
    key === 'anytoolproficiency'
  ) {
    return 'tool'
  }
  return null
}

/** Convert a normalized key back to a display name. */
export function toDisplayName(key: string): string {
  return key
    .split(/[\s_-]/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}
