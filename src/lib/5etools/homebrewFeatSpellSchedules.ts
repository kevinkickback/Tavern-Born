import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import {
  iterateProficiencyBlocks,
  toProficiencyBlocks,
} from '@/lib/provenance/applyProficiencyBlocks'
import type { Feat5e } from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import { type ParsedAdditionalSpellBlock, parseAdditionalSpellBlocks } from './additionalSpells'
import { formatCoreFeatSpellFilter } from './coreFeatSpellRules'
import { getMentalFeatAbilityIncrease } from './increasedAbilityFeatSpellRules'
import { splitInlineTagSegments } from './inlineTagSegments'
import { asArray, asObject, entryTextGroups } from './parsers/shared'

export interface ScheduledFeatSpellRule {
  kind: 'scheduled'
  prepared?: never
  abilities: string[]
  castingFromAbilityIncrease?: true
  schedule: ParsedAdditionalSpellBlock
}
const abilities: Record<string, string> = {
  str: 'Strength',
  dex: 'Dexterity',
  con: 'Constitution',
  int: 'Intelligence',
  wis: 'Wisdom',
  cha: 'Charisma',
}
type Term = {
  level: number
  source: 'known' | 'prepared' | 'innate'
  usage?: string
  dailyUses?: number | 'pb'
}

/** Native non-e limits share one allowance within the same access/gain group. */
export function getScheduledSpellResource(term: Term) {
  const usage = term.usage ?? ''
  if (!/^(daily|rest):(?:[1-9]\d*|pb)$/.test(usage)) return
  const [frequency, limit] = usage.split(':')
  const access = { known: 'Learned', prepared: 'Always prepared', innate: 'Cast only' }[term.source]
  return {
    key: JSON.stringify([term.source, term.level, term.usage]),
    maximum: limit === 'pb' ? ('pb' as const) : Number(limit),
    restType: frequency === 'rest' ? ('short' as const) : ('long' as const),
    label: `${access} · ${term.level ? `level ${term.level}` : 'when gained'} · ${limit === 'pb' ? 'PB' : limit}/${frequency === 'rest' ? 'short or long rest' : 'long rest'}`,
  }
}

export function sharesScheduledUses(term: Term, parsed: ParsedAdditionalSpellBlock) {
  const resource = getScheduledSpellResource(term)
  return (
    !!resource &&
    [...parsed.grants, ...parsed.choices]
      .filter((other) => getScheduledSpellResource(other)?.key === resource.key)
      .reduce((count, other) => count + ('count' in other ? other.count : 1), 0) > 1
  )
}

function supportedSchedule(block: AdditionalSpellBlock, parsed: ParsedAdditionalSpellBlock) {
  if (
    parsed.expanded?.length ||
    (!parsed.grants.length && !parsed.choices.length) ||
    parsed.grants.length > 24 ||
    parsed.choices.length > 8
  )
    return false
  for (const term of [...parsed.grants, ...parsed.choices]) {
    const usage = term.usage ?? 'direct'
    if (
      !['direct', 'will', 'ritual'].includes(usage) &&
      !/^(daily|rest):(?:[1-9]\d*e?|pbe?)$/.test(usage)
    )
      return false
    if (term.source === 'innate' && usage === 'direct') return false
  }
  if (parsed.choices.some((choice) => choice.count > 6 || (choice.pool && choice.pool.length > 32)))
    return false
  // The shared pool parser does not retain #rank; never silently lose that restriction.
  if (JSON.stringify(block).match(/"from"\s*:\s*\[[^\]]*#[1-9]/)) return false
  const fixed = parsed.grants.map(({ spellName }) => getSpellNameKey(spellName))
  return new Set(fixed).size === fixed.length
}

export function getScheduledSpellUse(term: Term, castLevel?: number, shared = false) {
  const usage = term.usage ?? 'direct'
  const access = term.source !== 'innate'
  const frequency = usage.split(':')[1]
  const count =
    frequency === 'pb' || frequency === 'pbe'
      ? 'a number of times equal to your proficiency bonus'
      : Number.parseInt(frequency, 10) === 1
        ? 'once'
        : `${Number.parseInt(frequency, 10)} times`
  const note =
    usage === 'direct'
      ? 'Cast using an appropriate spell slot; cantrips require no spell slot.'
      : usage === 'will'
        ? 'Cast at will without expending a spell slot.'
        : usage === 'ritual'
          ? 'Cast only as a ritual. Casting takes 10 minutes longer than normal.'
          : shared
            ? `Spend 1 use from the shared pool (${getScheduledSpellResource(term)?.label}) to cast without expending a spell slot. This pool has ${frequency === 'pb' ? 'uses equal to your proficiency bonus' : `${Number.parseInt(frequency, 10)} total uses`}. Regain all expended uses when you finish a ${usage.startsWith('rest:') ? 'short or long' : 'long'} rest.`
            : `Cast ${count} without expending a spell slot. Regain expended uses when you finish a ${usage.startsWith('rest:') ? 'short or long' : 'long'} rest.`
  return {
    allowsSpellSlots: access && usage !== 'ritual',
    ...(usage === 'ritual' && { ritualOnly: true as const, castingTime: 'Ritual only' }),
    ...(!access && { castOnly: true as const }),
    note: [
      note,
      castLevel ? `This grant casts the spell at level ${castLevel}.` : '',
      access && usage !== 'direct' && usage !== 'ritual'
        ? 'You can also cast it using an appropriate spell slot.'
        : '',
    ]
      .filter(Boolean)
      .join(' '),
  }
}

/** Source text is part of this contract: metadata alone does not authorize slots or acquisition. */
export function getScheduledFeatSpellParagraphs(block: AdditionalSpellBlock) {
  const [parsed] = parseAdditionalSpellBlocks([block], {
    includeGrantUsage: true,
    allowInheritedAbility: true,
    allowSchool: true,
    allowRitual: true,
    allowSpellAttack: true,
  })
  if (!supportedSchedule(block, parsed)) return
  const lines = [
    ...parsed.grants.map((grant) => ({
      term: grant,
      target: `the {@spell ${getSpellReferenceKey(grant.spellName)}} spell`,
      castLevel: grant.castLevel,
    })),
    ...parsed.choices.map((choice) => ({
      term: choice,
      target: choice.pool
        ? `${choice.count} spell${choice.count === 1 ? '' : 's'} of your choice from ${choice.pool.map((ref) => `{@spell ${getSpellReferenceKey(ref)}}`).join(', ')}`
        : `${choice.count} spell${choice.count === 1 ? '' : 's'} of your choice matching {@filter this spell filter|spells|${choice.filter ? formatCoreFeatSpellFilter({ ...choice, filter: choice.filter }) : ''}}`,
      castLevel: undefined,
    })),
  ].map(({ term, target, castLevel }) => {
    const access =
      term.source === 'prepared'
        ? `You always have ${target} prepared.`
        : term.source === 'known'
          ? `You learn ${target}.`
          : `This grant lets you cast ${target}; it does not teach or prepare it.`
    return `${term.level ? `At character level ${term.level}, ` : ''}${access} ${getScheduledSpellUse(term, castLevel, sharesScheduledUses(term, parsed)).note}`
  })
  lines.push(
    block.ability === 'inherit'
      ? 'The ability increased by this feat is your spellcasting ability for these spells.'
      : `${(parsed.ability ? [parsed.ability] : (parsed.abilityOptions ?? [])).map((key) => abilities[key]).join(', ')} is your spellcasting ability for these spells (choose when you gain this feat).`,
  )
  return lines
}
const prose = (value: unknown) =>
  typeof value === 'string'
    ? splitInlineTagSegments(value)
        .map(({ text, tag }) =>
          tag?.name === 'spell'
            ? `<${getSpellReferenceKey(tag.fields[0], tag.fields[1] || 'PHB')}>`
            : tag?.name === 'filter'
              ? JSON.stringify(tag.fields)
              : tag?.fields[2] || tag?.fields[0] || text,
        )
        .join('')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim()
    : ''

// Existing source grammar: a single always-prepared spell with an independent rest recovery.
// Native schedule and every casting clause must agree; no inference from the section heading.
function preparedRestParagraphs(block: AdditionalSpellBlock, parsed: ParsedAdditionalSpellBlock) {
  const [grant] = parsed.grants
  if (
    parsed.grants.length !== 1 ||
    parsed.choices.length ||
    grant.source !== 'prepared' ||
    grant.level > 1 ||
    !['rest:1', 'rest:1e'].includes(grant.usage ?? '') ||
    grant.castLevel ||
    block.ability === 'inherit'
  )
    return []
  const names = (parsed.ability ? [parsed.ability] : (parsed.abilityOptions ?? [])).map(
    (key) => abilities[key],
  )
  const ability =
    names.length > 1
      ? `${names.slice(0, -1).join(', ')}${names.length > 2 ? ',' : ''} or ${names[names.length - 1]}`
      : names[0]
  return ['gain', 'select'].map((verb) => [
    `You always have the {@spell ${getSpellReferenceKey(grant.spellName)}} spell prepared. You can cast it once without expending a spell slot, and you regain the ability to cast it in that way when you finish a short or long rest. You can also cast the spell using any spell slots you have of the appropriate level.`,
    `${ability} is your spellcasting ability for this spell (choose when you ${verb} this feat).`,
  ])
}

export function getScheduledFeatSpellRule(feat: Feat5e): ScheduledFeatSpellRule | undefined {
  // Fixed training projects independently; spell setup cannot store additional training choices.
  const training = [
    ['skills', feat.skillProficiencies],
    ['tools', feat.toolProficiencies],
    ['languages', feat.languageProficiencies],
    ['armor', feat.armorProficiencies],
    ['weapons', feat.weaponProficiencies],
  ] as const
  if (
    feat.expertise ||
    feat.optionalfeatureProgression ||
    feat.skillToolLanguageProficiencies ||
    feat.savingThrowProficiencies ||
    training.some(([domain, blocks]) =>
      [...iterateProficiencyBlocks(toProficiencyBlocks(asArray(blocks)), domain)].some(
        (entry) => entry.kind !== 'fixed',
      ),
    )
  )
    return
  try {
    const [block] = feat.additionalSpells as AdditionalSpellBlock[]
    const paragraphs = getScheduledFeatSpellParagraphs(block)
    if (!paragraphs) return
    const [parsed] = parseAdditionalSpellBlocks([block], {
      includeGrantUsage: true,
      allowInheritedAbility: true,
      allowSchool: true,
      allowRitual: true,
      allowSpellAttack: true,
    })
    const inherited = block.ability === 'inherit'
    const castingAbilities = inherited
      ? getMentalFeatAbilityIncrease(feat)
      : parsed.ability
        ? [parsed.ability]
        : parsed.abilityOptions
    if (!castingAbilities?.length || (!inherited && feat.ability?.some((row) => row.choose))) return
    const sections = asArray(feat.entries)
    const matching = sections.filter((entry) => {
      const row = asObject(entry)
      return (
        row.type === 'entries' &&
        [paragraphs, ...preparedRestParagraphs(block, parsed)].some(
          (expected) =>
            JSON.stringify(asArray(row.entries).map(prose)) === JSON.stringify(expected.map(prose)),
        )
      )
    })
    if (matching.length !== 1) return
    if (
      [...entryTextGroups(sections.filter((entry) => !matching.includes(entry)))]
        .flat()
        .some((text) =>
          /\b(?:spells?|cast|casting|slots?|rest|charges?|points?|concentration)\b/i.test(text),
        )
    )
      return
    return {
      kind: 'scheduled',
      abilities: castingAbilities,
      ...(inherited && { castingFromAbilityIncrease: true as const }),
      schedule: parsed,
    }
  } catch {
    return
  }
}
