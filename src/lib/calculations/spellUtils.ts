import { SP_SCHOOL_ABV_TO_FULL } from '@/lib/5etools/constants'
import { splitInlineTagSegments } from '@/lib/5etools/inlineTagSegments'
import { parseSpellReference } from '@/lib/calculations/spellIdentity'
import { capitalizeLabel } from '@/lib/displayLabels'
import type {
  CastingTime,
  Spell5e,
  SpellComponents,
  SpellDuration,
  SpellRange,
} from '@/types/5etools'
import { formatCopperValue } from './currency'

export const SPELL_SCHOOL_NAMES: Readonly<Record<string, string>> = SP_SCHOOL_ABV_TO_FULL

/** Returns whether a spell carries the canonical 5etools ritual flag. */
export function isRitualSpell(spell: Pick<Spell5e, 'meta'> | null | undefined): boolean {
  return spell?.meta?.ritual === true
}

/** Uses the parsed spell entity's canonical casing, with title case for unresolved references. */
export function formatSpellDisplayName(storedName: string, canonicalName?: string): string {
  const canonical = canonicalName?.trim()
  if (canonical) return canonical

  return parseSpellReference(storedName)
    .name.trim()
    .toLocaleLowerCase()
    .replace(/(^|[\s-])([a-z])/g, (_match, prefix: string, letter: string) => {
      return `${prefix}${letter.toLocaleUpperCase()}`
    })
}

export function getSchoolName(abbreviation: string | undefined): string {
  if (!abbreviation) return 'Unknown'
  return SPELL_SCHOOL_NAMES[abbreviation.toUpperCase()] ?? capitalizeLabel(abbreviation)
}

export function formatSpellSchool({ school, subschools }: Pick<Spell5e, 'school' | 'subschools'>) {
  const label = getSchoolName(school)
  const descriptors = Array.isArray(subschools)
    ? subschools.filter((value) => typeof value === 'string' && value.trim()).map(capitalizeLabel)
    : []
  return descriptors.length ? `${label} (${descriptors.join(', ')})` : label
}

const SP_TIME_SINGLETONS = new Set(['action', 'bonus', 'reaction', 'round'])

function formatSpellProse(text: string): string {
  if (!text.includes('{@')) return text
  return splitInlineTagSegments(text)
    .map((segment) =>
      segment.tag ? segment.tag.fields[2] || segment.tag.fields[0] || '' : segment.text,
    )
    .join('')
}

export function formatCastingTime(
  time: CastingTime[] | undefined,
  { showCondition = false }: { showCondition?: boolean } = {},
): string {
  if (!time || time.length === 0) return 'N/A'
  const t = time[0]
  const unitKey = t.unit.toLowerCase()
  const unitDisplay = unitKey === 'bonus' ? 'Bonus Action' : capitalizeLabel(unitKey)
  const trigger = showCondition && t.condition && formatSpellProse(t.condition)
  const condition = trigger ? `, ${trigger}` : ''
  if (t.number === 1 && SP_TIME_SINGLETONS.has(unitKey)) {
    return unitDisplay + condition
  }
  const rawUnit = unitKey === 'bonus' ? 'bonus action' : unitKey
  const plural = t.number > 1 ? 's' : ''
  return `${t.number} ${rawUnit}${plural}${condition}`
}

const RANGE_DIST_TYPE_TO_FULL: Record<string, string> = {
  self: 'Self',
  touch: 'Touch',
  sight: 'Sight',
  unlimited: 'Unlimited',
  plane: 'Unlimited on the same plane',
  special: 'Special',
}

const AREA_RANGE_TYPES = new Set([
  'line',
  'cube',
  'cone',
  'emanation',
  'radius',
  'sphere',
  'hemisphere',
  'cylinder',
])

function getSingularUnit(unit: string): string {
  switch (unit?.toLowerCase()) {
    case 'feet':
      return 'foot'
    case 'miles':
      return 'mile'
    case 'yards':
      return 'yard'
    default:
      return unit
  }
}

export function formatRange(
  range: SpellRange | undefined,
  { showAreaDistance = false }: { showAreaDistance?: boolean } = {},
): string {
  if (!range) return 'N/A'
  if (range.type === 'special') return 'Special'

  const distance = range.distance
  const showMeasuredArea = showAreaDistance && distance?.amount != null
  if (AREA_RANGE_TYPES.has(range.type) && !showMeasuredArea) return 'Self'

  if (range.type === 'point' || showMeasuredArea) {
    if (!distance) return 'N/A'
    const distFull = RANGE_DIST_TYPE_TO_FULL[distance.type?.toLowerCase()]
    if (distFull) return distFull
    if (distance.amount !== undefined) {
      const unit = distance.amount === 1 ? getSingularUnit(distance.type) : distance.type
      return `${distance.amount} ${unit}`
    }
    return distance.type ?? 'N/A'
  }

  const directFull = RANGE_DIST_TYPE_TO_FULL[range.type?.toLowerCase()]
  if (directFull) return directFull

  return range.type ?? 'N/A'
}

const DURATION_END_LABELS: Readonly<Record<string, string>> = Object.freeze({
  dispel: 'dispelled',
  trigger: 'triggered',
  discharge: 'discharged',
})

export function formatDuration(duration: SpellDuration[] | undefined): string {
  if (!duration || duration.length === 0) return 'N/A'
  const d = duration[0]
  if (d.type === 'instant') return 'Instantaneous'
  if (d.type === 'permanent') {
    const endings = Array.isArray(d.ends)
      ? d.ends.flatMap((end) => {
          const label = typeof end === 'string' ? DURATION_END_LABELS[end] : undefined
          return typeof label === 'string' ? [label] : []
        })
      : []
    return endings.length ? `Until ${endings.join(' or ')}` : 'Permanent'
  }
  if (d.type === 'special') return 'Special'
  if (d.type === 'timed' && d.duration) {
    const prefix = d.concentration ? 'Concentration, up to ' : d.duration.upTo ? 'Up to ' : ''
    const unit = d.duration.amount === 1 ? d.duration.type : `${d.duration.type}s`
    return `${prefix}${d.duration.amount} ${unit}`
  }
  if (d.type === 'until_dispelled') return 'Until dispelled'
  return d.type ?? 'N/A'
}

export function formatComponents(components: SpellComponents | undefined): string {
  if (!components) return 'N/A'
  const parts: string[] = []
  if (components.v) parts.push('V')
  if (components.s) parts.push('S')
  if (components.m) {
    const material = components.m
    const details =
      typeof material === 'string'
        ? [material]
        : [
            material.text,
            material.cost && `Cost: ${formatCopperValue(material.cost)}`,
            material.consume === 'optional'
              ? 'Optionally consumed'
              : material.consume === true && 'Consumed',
          ]
    const description = details
      .filter((detail): detail is string => Boolean(detail))
      .map(formatSpellProse)
      .join(', ')
    parts.push(description ? `M (${description})` : 'M')
  }
  return parts.length ? parts.join(', ') : 'N/A'
}

/** Returns the ordinal suffix for a number: 1 → "st", 2 → "nd", etc. */
export function ordinalSuffix(n: number): string {
  const abs = Math.abs(n)
  const v = abs % 100
  if (v >= 11 && v <= 13) return 'th'
  switch (abs % 10) {
    case 1:
      return 'st'
    case 2:
      return 'nd'
    case 3:
      return 'rd'
    default:
      return 'th'
  }
}

/** E.g. 1 → "1st", 2 → "2nd", 3 → "3rd", 11 → "11th" */
export function getOrdinalForm(n: number): string {
  return `${n}${ordinalSuffix(n)}`
}

/** E.g. 0 → "Cantrip", 1 → "1st-level", 2 → "2nd-level" */
export function formatSpellLevel(level: number): string {
  if (level === 0) return 'Cantrip'
  return `${level}${ordinalSuffix(level)}-level`
}

export function isSpellOnClassList(
  spell: {
    classes?: {
      fromClassList?: Array<{ name?: string; source?: string }>
    }
  },
  className?: string,
  classSource?: string,
): boolean {
  if (!className) return true

  const targetName = className.trim().toLowerCase()
  const targetSource = (classSource ?? '').trim().toLowerCase()
  const fromClassList = spell.classes?.fromClassList ?? []

  if (fromClassList.length === 0) {
    return false
  }

  return fromClassList.some((entry) => {
    const entryName = entry.name?.trim().toLowerCase()
    if (entryName !== targetName) return false

    const entrySource = entry.source?.trim().toLowerCase()
    if (!targetSource || !entrySource) return true

    return entrySource === targetSource
  })
}
