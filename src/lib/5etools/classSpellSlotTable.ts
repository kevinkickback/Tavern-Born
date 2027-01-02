type Row = Record<string, unknown>
const object = (value: unknown): Row =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : {}
const ordinals = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th']
const count = (value: unknown, maximum = 40): number | undefined => {
  const parsed =
    typeof value === 'string' && /^(?:0|[1-9]\d{0,2})$/.test(value) ? Number(value) : value
  return typeof parsed === 'number' &&
    Number.isSafeInteger(parsed) &&
    parsed >= 0 &&
    parsed <= maximum
    ? parsed
    : value === '—' || value === '-'
      ? 0
      : undefined
}

// Filter destinations are navigation hints; the owning class and feature establish authority.
function spellTableHeader(value: unknown) {
  const plain = typeof value === 'string' ? value.trim() : ''
  const hint = /^\{@filter ([^|{}]+)\|spells(?:[|}]|$)/.exec(plain)
  const filter = /^\{@filter ([^|{}]+)\|spells((?:\|[^{}]*)?)\}$/.exec(plain)
  const clauses = filter?.[2].split('|').slice(1) ?? []
  const fields = clauses.map((clause) => clause.split('='))
  return {
    caption: (hint?.[1] ?? plain).trim().toLowerCase(),
    tagged: !!hint,
    fields: new Map(fields.map(([key, value]) => [key, value])),
    valid:
      !hint ||
      (!!filter &&
        fields.every(
          ([key, value, extra]) =>
            ['level', 'class', 'subclass', 'source'].includes(key) && value?.trim() && !extra,
        ) &&
        new Set(fields.map(([key]) => key)).size === fields.length),
  }
}

function ordinaryRankHeader(value: unknown) {
  const header = spellTableHeader(value)
  const ordinal = /^(\d+(?:st|nd|rd|th))\b/.exec(header.caption)?.[1]
  const index = ordinals.indexOf(ordinal ?? '')
  return !ordinal
    ? undefined
    : {
        rank: index + 1,
        tagged: header.tagged,
        valid:
          index >= 0 &&
          header.caption === ordinal &&
          header.valid &&
          (!header.tagged || header.fields.get('level') === String(index + 1)),
      }
}

/** Preserve table annotations and align column styles when casting columns are consumed. */
export function retainClassTableColumns(group: Row, keep: readonly number[]): Row | undefined {
  if (!keep.length) return undefined
  const { rowsSpellProgression: _slots, ...metadata } = group
  const labels = group.colLabels as unknown[]
  const styles = group.colStyles
  return {
    ...metadata,
    colLabels: keep.map((index) => labels[index]),
    rows: (group.rows as unknown[][]).map((row) => keep.map((index) => row[index])),
    ...(Array.isArray(styles) && { colStyles: keep.map((index) => styles[index] ?? '') }),
  }
}

/** Only an absent structured count may use one unambiguous native display column. */
export function readNativeClassSpellCountTable(value: unknown, kind: 'known' | 'cantrips') {
  const owner = object(value)
  const caption = kind === 'known' ? 'spells known' : 'cantrips known'
  const candidates = (Array.isArray(owner.classTableGroups) ? owner.classTableGroups : [])
    .map(object)
    .flatMap((group) =>
      (Array.isArray(group.colLabels) ? group.colLabels : []).flatMap((label, column) =>
        spellTableHeader(label).caption === caption ? [{ group, column, label }] : [],
      ),
    )
  if (!candidates.length) return undefined
  const invalid = { issue: `Use one complete 20-level ${caption} column with literal counts.` }
  if (candidates.length !== 1) return invalid
  const [{ group, column, label }] = candidates
  const header = spellTableHeader(label)
  const labels = group.colLabels as unknown[]
  if (
    !header.valid ||
    (header.tagged &&
      (kind === 'cantrips' ? header.fields.get('level') !== '0' : header.fields.has('level'))) ||
    'rowsSpellProgression' in group ||
    labels.length > 12 ||
    !Array.isArray(group.rows) ||
    group.rows.length !== 20 ||
    group.rows.some((row) => !Array.isArray(row) || row.length !== labels.length)
  )
    return invalid
  const values = group.rows.map((row) => count(row[column], kind === 'known' ? 200 : 40))
  return values.some((value) => value === undefined)
    ? invalid
    : { values: values as number[], group, column }
}
const rank = (value: unknown): number | undefined => {
  if (typeof value === 'string') {
    const ordinal = ordinals.indexOf(value)
    if (ordinal >= 0 && ordinal < 5) return ordinal + 1
    const tagged =
      /^\{@filter (1st|2nd|3rd|4th|5th)\|spells\|level=([1-5])((?:\|(?:class|subclass|source)=[^|{}]+)*)\}$/.exec(
        value,
      )
    if (tagged) {
      const filters = tagged[3].split('|').filter(Boolean)
      const keys = filters.map((filter) => filter.slice(0, filter.indexOf('=')))
      if (
        new Set(keys).size !== keys.length ||
        filters.some((filter) => !filter.slice(filter.indexOf('=') + 1).trim())
      )
        return undefined
      return ordinals.indexOf(tagged[1]) + 1 === Number(tagged[2]) ? Number(tagged[2]) : undefined
    }
  }
  const parsed = count(value)
  return parsed !== undefined && parsed <= 5 ? parsed : undefined
}

/** The owning group and noncasting remainder travel with the parsed slots for atomic conversion. */
export function readNativeClassSpellSlotTable(
  value: unknown,
  projection: 'native' | 'established' = 'native',
): { kind: 'ordinary' | 'pact'; rows: number[][]; group: Row; remainder?: Row } | undefined {
  const owner = object(value)
  if (!Array.isArray(owner.classTableGroups)) return undefined
  const groups = owner.classTableGroups.map(object)
  const explicit = groups.filter((group) => 'rowsSpellProgression' in group)
  const pact = owner.casterProgression === 'pact'
  const header = (label: unknown) => (typeof label === 'string' ? label.trim().toLowerCase() : '')
  const slotsHeader = (label: unknown) => header(label) === 'spell slots'
  const rankHeader = (label: unknown) => ['slot level', 'spell slot level'].includes(header(label))
  const candidates = pact
    ? groups.filter(
        (group) =>
          'rowsSpellProgression' in group ||
          (Array.isArray(group.colLabels) &&
            group.colLabels.some((label) => slotsHeader(label) || rankHeader(label))),
      )
    : explicit.length
      ? explicit
      : groups.filter(
          (group) =>
            header(group.title) === 'spell slots per spell level' ||
            (projection === 'native' &&
              !header(group.title) &&
              Array.isArray(group.colLabels) &&
              group.colLabels.some((label) => ordinaryRankHeader(label)?.tagged)),
        )
  if (candidates.length !== 1) return undefined
  const group = candidates[0]
  const labels = group.colLabels
  if (!Array.isArray(labels) || !labels.length) return undefined
  if (pact) {
    const slotColumns = labels.flatMap((label, index) => (slotsHeader(label) ? [index] : []))
    const rankColumns = labels.flatMap((label, index) => (rankHeader(label) ? [index] : []))
    let display: number[][] | undefined
    let remainder: Row | undefined
    if (slotColumns.length || rankColumns.length) {
      if (
        slotColumns.length !== 1 ||
        rankColumns.length !== 1 ||
        !Array.isArray(group.rows) ||
        !group.rows.length ||
        group.rows.length > 20
      )
        return undefined
      display = []
      for (const row of group.rows) {
        if (!Array.isArray(row) || row.length !== labels.length) return undefined
        const slots = count(row[slotColumns[0]])
        const level = rank(row[rankColumns[0]])
        if (slots === undefined || level === undefined || (slots > 0 && level === 0))
          return undefined
        display.push(Array.from({ length: 9 }, (_, index) => (index + 1 === level ? slots : 0)))
      }
      const keep = labels.flatMap((_, index) =>
        slotColumns.includes(index) || rankColumns.includes(index) ? [] : [index],
      )
      remainder = retainClassTableColumns(group, keep)
    }
    let rows = display
    if (explicit.length) {
      if (
        !Array.isArray(group.rowsSpellProgression) ||
        !group.rowsSpellProgression.length ||
        group.rowsSpellProgression.length > 20
      )
        return undefined
      rows = []
      for (const row of group.rowsSpellProgression) {
        if (
          !Array.isArray(row) ||
          !row.length ||
          row.length > 9 ||
          (!display && row.length !== labels.length) ||
          !row.every((cell) => typeof cell === 'number' && count(cell) !== undefined) ||
          row.filter(Boolean).length > 1 ||
          row.some((cell, index) => cell > 0 && index >= 5)
        )
          return undefined
        rows.push([...row, ...Array.from({ length: 9 - row.length }, () => 0)])
      }
      if (display && JSON.stringify(display) !== JSON.stringify(rows)) return undefined
    }
    return rows ? { kind: 'pact', rows, group, ...(remainder && { remainder }) } : undefined
  }
  if (explicit.length) {
    const rows = group.rowsSpellProgression
    if (
      labels.length > 9 ||
      !Array.isArray(rows) ||
      rows.length !== 20 ||
      !rows.every(
        (row) =>
          Array.isArray(row) &&
          row.length === labels.length &&
          row.every((cell) => typeof cell === 'number' && count(cell) !== undefined),
      )
    )
      return undefined
    return { kind: 'ordinary', rows: rows as number[][], group }
  }
  // Existing finite certificates pin this projection. Native declarations are normalized to
  // explicit rowsSpellProgression before the normal parser and certificate consumer reach it.
  if (
    projection === 'established' &&
    !labels.every((label, index) => {
      if (label === ordinals[index]) return true
      if (typeof label !== 'string') return false
      const match =
        /^\{@filter ([^|{}]+)\|spells\|level=([1-9])\|(?:class|subclass)=[^|{}]+\}$/.exec(label)
      return !!match && match[1] === ordinals[index] && Number(match[2]) === index + 1
    })
  )
    return undefined
  const columns = labels.flatMap((label, column) => {
    const rank = ordinaryRankHeader(label)
    return rank ? [{ ...rank, column }] : []
  })
  if (
    !columns.length ||
    labels.length > 12 ||
    columns.some((column, index) => !column.valid || column.rank !== index + 1) ||
    (!header(group.title) && columns.some((column) => !column.tagged)) ||
    !Array.isArray(group.rows) ||
    group.rows.length !== 20
  )
    return undefined
  const rows: number[][] = []
  for (const row of group.rows) {
    if (!Array.isArray(row) || row.length !== labels.length) return undefined
    if (projection === 'established' && row.some((cell) => typeof cell !== 'number'))
      return undefined
    const slots = columns.map(({ column }) => count(row[column]))
    if (slots.some((value) => value === undefined)) return undefined
    rows.push(slots as number[])
  }
  const remainder = retainClassTableColumns(
    group,
    labels.flatMap((_, index) => (columns.some(({ column }) => column === index) ? [] : [index])),
  )
  return { kind: 'ordinary', rows, group, ...(remainder && { remainder }) }
}

/** Preserve the established parsed projection used by finite official casting certificates. */
export function getParsedClassSpellSlotProgression(value: unknown): number[][] | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const groups = (value as Row).classTableGroups
  if (!Array.isArray(groups)) return undefined
  for (const group of groups) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) continue
    if ('rowsSpellProgression' in group) {
      const rows = (group as Row).rowsSpellProgression
      if (Array.isArray(rows)) return rows.filter(Array.isArray) as number[][]
    }
  }
  if (groups.some((group) => 'rowsSpellProgression' in object(group))) return undefined
  const table = readNativeClassSpellSlotTable(value, 'established')
  return table?.kind === 'ordinary' ? table.rows : undefined
}
