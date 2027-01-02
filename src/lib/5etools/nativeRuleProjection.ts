/** App-rule projection only. Original documents remain the source for editing and export. */
export type NativeRuleFamily = 'spell' | 'monster' | 'item' | 'species' | 'rules'

const spellIndex = new Set([
  'damageResist',
  'damageImmune',
  'damageVulnerable',
  'conditionInflict',
  'conditionImmune',
  'areaTags',
  'miscTags',
  'affectsCreatureType',
  'abilityCheck',
])
const monsterIndex = new Set([
  'traitTags',
  'damageTags',
  'miscTags',
  'senseTags',
  'languageTags',
  'conditionInflict',
  'savingThrowForced',
])
const external = new Set([
  'hasFluff',
  'hasFluffImages',
  'hasToken',
  'token',
  'tokenUrl',
  'tokenHref',
  'tokenCredit',
  'soundClip',
  'images',
  'image',
  'portrait',
  'portraitHref',
])
const imageKeys = new Set([
  'name',
  'type',
  'source',
  'page',
  'id',
  'href',
  'hrefThumbnail',
  'title',
  'credit',
  'altText',
  'imageType',
  'grid',
  'mapRegions',
  'labelMapRegions',
  'mapParent',
  'mapName',
  'width',
  'height',
  'maxWidth',
  'maxHeight',
  'maxWidthUnits',
  'maxHeightUnits',
  'style',
  'expectsLightBackground',
  'expectsDarkBackground',
])
const galleryKeys = new Set(['name', 'type', 'source', 'page', 'id', 'images'])
const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
const vtt = (key: string) => /^foundry(?:[A-Z]|$)/.test(key)

// Pinned entry.json image/gallery shapes; unknown or text-bearing children are not discarded.
function media(value: unknown): boolean {
  const row = object(value)
  if (!row) return false
  if (row.type === 'image') return Object.keys(row).every((key) => imageKeys.has(key) || vtt(key))
  return (
    row.type === 'gallery' &&
    Object.keys(row).every((key) => galleryKeys.has(key) || vtt(key)) &&
    Array.isArray(row.images) &&
    row.images.every((image) => object(image)?.type === 'image' && media(image))
  )
}

function list(value: unknown, maximum: number, depth: number): unknown {
  if (!Array.isArray(value) || value.length > maximum || depth > 12) return value
  return value.filter((entry) => !media(entry)).map((entry) => node(entry, depth + 1))
}

function tableRows(value: unknown, depth: number): unknown {
  if (!Array.isArray(value) || value.length > 32 || depth > 12) return value
  return value.map((row) =>
    !Array.isArray(row) || row.length > 12
      ? row
      : row.map((cell) => (media(cell) ? '' : node(cell, depth + 1))),
  )
}

function node(value: unknown, depth: number): unknown {
  const input = object(value)
  if (!input || depth > 12) return value
  const row = Object.fromEntries(Object.entries(input).filter(([key]) => !vtt(key)))
  // Known visual hints only. Preserve unknown styles, ordered rules and every text child.
  if (['entries', 'section'].includes(String(row.type)) && row.style === 'text-center')
    delete row.style
  if (row.type === 'list' && ['list-hang', 'list-no-bullets'].includes(String(row.style)))
    delete row.style
  if (row.type === 'table' && typeof row.isStriped === 'boolean') delete row.isStriped
  if (row.type === 'item' && row.nameDot === false) delete row.nameDot
  switch (row.type) {
    case 'entries':
    case 'section':
    case 'inset':
    case 'insetReadaloud':
      if ('entries' in row) row.entries = list(row.entries, 32, depth)
      break
    case 'list':
      if ('items' in row) row.items = list(row.items, 32, depth)
      break
    case 'item':
      if ('entries' in row) row.entries = list(row.entries, 32, depth)
      break
    case 'table':
      if ('rows' in row) row.rows = tableRows(row.rows, depth)
      if ('footnotes' in row) row.footnotes = list(row.footnotes, 16, depth)
      break
    case 'cell':
      if ('entry' in row) row.entry = media(row.entry) ? '' : node(row.entry, depth + 1)
      break
  }
  return row
}

/** Known metadata is omitted by context; every unknown rule field remains for strict validation. */
export function projectNativeRuleRow(family: NativeRuleFamily, value: unknown, depth = 0): unknown {
  const input = object(value)
  if (!input || depth > 12) return value
  const ignored = family === 'spell' ? spellIndex : family === 'monster' ? monsterIndex : undefined
  const row = Object.fromEntries(
    Object.entries(input).filter(
      ([key]) =>
        !external.has(key) &&
        !vtt(key) &&
        !ignored?.has(key) &&
        !(family === 'item' && key === 'attachedSpells'),
    ),
  )
  for (const [key, maximum] of [
    ['entries', 32],
    ['entriesHigherLevel', 4],
    ['additionalEntries', 32],
    ['fluffEntries', 32],
  ] as const) {
    if (!(key in row)) continue
    const projected = list(row[key], maximum, depth + 1)
    // Items do not require prose. Do not invent text for families which do require it.
    if (
      family === 'item' &&
      key === 'entries' &&
      Array.isArray(row[key]) &&
      row[key].length > 0 &&
      Array.isArray(projected) &&
      projected.length === 0
    )
      delete row[key]
    else row[key] = projected
  }
  if (family === 'species' && 'sizeEntry' in row) {
    if (media(row.sizeEntry)) delete row.sizeEntry
    else row.sizeEntry = node(row.sizeEntry, depth + 1)
  }
  const fluff = object(row.fluff)
  if (fluff) {
    const text = Object.fromEntries(
      Object.entries(fluff).filter(([key]) => key !== 'images' && !vtt(key)),
    )
    if ('entries' in text) {
      const projected = list(text.entries, 32, depth + 1)
      if (
        Array.isArray(text.entries) &&
        text.entries.length > 0 &&
        Array.isArray(projected) &&
        projected.length === 0
      )
        delete text.entries
      else text.entries = projected
    }
    if (Object.keys(text).length) row.fluff = text
    else delete row.fluff
  }
  if (family === 'monster')
    for (const key of ['trait', 'action', 'bonus', 'reaction']) {
      const rules = row[key]
      if (Array.isArray(rules) && rules.length <= 32)
        row[key] = rules.map((rule) => projectNativeRuleRow('rules', rule, depth + 1))
    }
  for (const key of ['classTableGroups', 'subclassTableGroups']) {
    const groups = row[key]
    if (Array.isArray(groups) && groups.length <= 12)
      row[key] = groups.map((value) => {
        const group = object(projectNativeRuleRow('rules', value, depth + 1))
        return group && 'rows' in group
          ? { ...group, rows: tableRows(group.rows, depth + 1) }
          : (group ?? value)
      })
  }
  if ('inherits' in row) row.inherits = projectNativeRuleRow('rules', row.inherits, depth + 1)
  return row
}
