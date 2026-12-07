import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import {
  type AdditionalSpellChoiceDescriptor,
  type ParsedAdditionalSpellBlock,
  parseAdditionalSpellBlocks,
} from './additionalSpells'
import { getFixedFeatSpellRule } from './fixedFeatSpellRules'
import { asArray, asObject } from './parsers/shared'

const classicLists = {
  Bard: 'cha',
  Cleric: 'wis',
  Druid: 'wis',
  Sorcerer: 'cha',
  Warlock: 'cha',
  Wizard: 'int',
} as const
const revisedLists = ['Cleric', 'Druid', 'Wizard'] as const
const ritualThresholds = [1, 5, 9, 13, 17]
export const coreFeatCastingAbilities = ['int', 'wis', 'cha'] as const
type CastingAbility = (typeof coreFeatCastingAbilities)[number]
type SpellList = keyof typeof classicLists

type CoreFeatSpellKind =
  | 'classic-initiate'
  | 'revised-initiate'
  | 'spell-sniper'
  | 'classic-ritual'
  | 'revised-ritual'
  | 'inherited-list'
type NamedSpellFeat = Exclude<CoreFeatSpellKind, 'revised-ritual' | 'inherited-list'>
type SpellChoice = AdditionalSpellChoiceDescriptor & {
  filter: NonNullable<AdditionalSpellChoiceDescriptor['filter']>
}

export interface CoreFeatSpellList {
  name: SpellList
  label: string
  ability?: CastingAbility
  spellChoices: SpellChoice[]
}

export function formatCoreFeatSpellFilter({ filter }: SpellChoice) {
  return [
    `level=${filter.level}`,
    filter.classes.length ? `class=${filter.classes.join(';')}` : '',
    filter.ritual ? 'components & miscellaneous=ritual' : '',
    filter.spellAttack ? 'spell attack=m;r;o' : '',
  ]
    .filter(Boolean)
    .join('|')
}

export function hasAuthoredSpellAttack(spell: Spell5e) {
  return (
    Array.isArray(spell.spellAttack) &&
    spell.spellAttack.some((kind) => ['M', 'R', 'O'].includes(String(kind).toUpperCase()))
  )
}

export function getPreparedRitualPickCount(
  rule: Extract<CoreFeatSpellRule, { kind: 'revised-ritual' }>,
  characterLevel: number,
) {
  return rule.spellChoices.reduce(
    (count, choice) => count + (characterLevel >= choice.level ? choice.count : 0),
    0,
  )
}

type CoreFeatSpellRule =
  | { kind: NamedSpellFeat; lists: CoreFeatSpellList[] }
  | { kind: 'revised-ritual'; spellChoices: SpellChoice[] }
  | NonNullable<ReturnType<typeof getFixedFeatSpellRule>>
  | {
      kind: 'inherited-list'
      lists: CoreFeatSpellList[]
      parent: { name: string; source: string }
      abilities: string[]
      minimumLevel: number
    }

export function getCoreFeatSpellKind(feat: { name: string; source?: string }) {
  switch (`${normalizeOwnerIdentity(feat.name)}|${normalizeOwnerIdentity(feat.source)}`) {
    case 'magic initiate|phb':
      return 'classic-initiate'
    case 'magic initiate|xphb':
      return 'revised-initiate'
    case 'spell sniper|phb':
      return 'spell-sniper'
    case 'ritual caster|phb':
      return 'classic-ritual'
    case 'ritual caster|xphb':
      return 'revised-ritual'
    case 'magic connoisseur|au':
      return 'inherited-list'
  }
}

/** Validate retained choices even when the source data is unavailable. */
export function getInheritedFeatSpellStorageRule(feat: { name: string; source?: string }) {
  if (getCoreFeatSpellKind(feat) === 'inherited-list')
    return { parent: { name: 'Magic Initiate', source: 'XPHB' }, ranks: [1, 2] } as const
}

function hasCastingAbilityChoices(values: readonly unknown[]) {
  return (
    values.length === coreFeatCastingAbilities.length &&
    coreFeatCastingAbilities.every((ability) => values.includes(ability))
  )
}

function hasOnlySpellChoices(
  block: ParsedAdditionalSpellBlock,
): block is Omit<ParsedAdditionalSpellBlock, 'choices'> & { choices: SpellChoice[] } {
  return (
    !block.grants.length &&
    !block.expanded?.length &&
    block.choices.every((choice) => !!choice.filter && !choice.pool)
  )
}

function matchesChoice(
  choice: SpellChoice | undefined,
  source: SpellChoice['source'],
  spellLevel: number,
  count: number,
  facet?: 'ritual' | 'spellAttack',
) {
  return (
    !!choice &&
    choice.source === source &&
    choice.filter.level === spellLevel &&
    choice.count === count &&
    choice.filter.ritual === (facet === 'ritual' ? true : undefined) &&
    choice.filter.spellAttack === (facet === 'spellAttack' ? true : undefined) &&
    choice.usage === (source === 'innate' ? 'daily:1' : 'direct') &&
    choice.dailyUses === (source === 'innate' ? 1 : undefined)
  )
}

function readSpellList(
  kind: NamedSpellFeat,
  name: SpellList,
  block: ParsedAdditionalSpellBlock,
): CoreFeatSpellList | undefined {
  const label = `${name} Spells`
  const ability = kind === 'revised-initiate' ? undefined : classicLists[name]
  if (
    block.name !== label ||
    block.ability !== ability ||
    (kind === 'revised-initiate'
      ? !hasCastingAbilityChoices(block.abilityOptions ?? [])
      : block.abilityOptions !== undefined) ||
    !hasOnlySpellChoices(block) ||
    !block.choices.every(
      ({ level, filter }) =>
        level === 0 && filter.classes.length === 1 && filter.classes[0] === name,
    )
  )
    return
  const [first, second] = block.choices
  const matches =
    kind === 'spell-sniper'
      ? block.choices.length === 1 && matchesChoice(first, 'known', 0, 1, 'spellAttack')
      : kind === 'classic-ritual'
        ? block.choices.length === 1 && matchesChoice(first, 'innate', 1, 2, 'ritual')
        : block.choices.length === 2 &&
          matchesChoice(first, 'known', 0, 2) &&
          matchesChoice(second, 'innate', 1, 1)
  if (matches) return { name, label, ability, spellChoices: block.choices }
}

function readInheritedSpellLists(
  feat: Feat5e,
  published: readonly AdditionalSpellBlock[],
  blocks: readonly ParsedAdditionalSpellBlock[],
): Extract<CoreFeatSpellRule, { kind: 'inherited-list' }> | undefined {
  const storage = getInheritedFeatSpellStorageRule(feat)
  if (!storage) return
  const prerequisites = asArray(feat.prerequisite).map(asObject)
  const claim = prerequisites[0]
  const [reference] = asArray(claim?.feat)
  const asi = asArray(feat.ability).map(asObject)
  const increase = asObject(asi[0]?.choose)
  const abilities = asArray(increase.from)
  const parent = typeof reference === 'string' ? reference.split('|') : []
  const [name, source] = parent
  if (
    prerequisites.length !== 1 ||
    Object.keys(claim).length !== 2 ||
    typeof claim.level !== 'number' ||
    claim.level < 1 ||
    asArray(claim.feat).length !== 1 ||
    parent.length !== 2 ||
    getFeatSelectionKey({ name, source }) !== getFeatSelectionKey(storage.parent) ||
    asi.length !== 1 ||
    Object.keys(asi[0]).length !== 1 ||
    Object.keys(increase).length !== 1 ||
    !hasCastingAbilityChoices(abilities) ||
    blocks.length !== revisedLists.length ||
    published.some((block) => block.ability !== 'inherit')
  )
    return
  const lists = revisedLists.flatMap((name) => {
    const label = `${name} Spells`
    const matches = blocks.filter((block) => block.name === label)
    const block = matches.length === 1 ? matches[0] : undefined
    if (
      !block ||
      !hasOnlySpellChoices(block) ||
      block.choices.length !== storage.ranks.length ||
      !block.choices.every(
        (choice, index) =>
          choice.level === 0 &&
          choice.source === 'prepared' &&
          choice.usage === 'daily:1e' &&
          choice.dailyUses === 1 &&
          choice.count === 1 &&
          choice.filter.level === storage.ranks[index] &&
          choice.filter.classes.length === 1 &&
          choice.filter.classes[0] === name &&
          !choice.filter.ritual &&
          !choice.filter.spellAttack,
      )
    )
      return []
    return [{ name, label, spellChoices: block.choices }]
  })
  if (lists.length !== revisedLists.length) return
  const benefits = asArray(feat.entries)
    .map(asObject)
    .filter(({ type, name }) => type === 'entries' && name === 'Additional Spells')
  const lines = asArray(benefits[0]?.entries)
  if (
    benefits.length !== 1 ||
    lines.length !== 1 ||
    typeof lines[0] !== 'string' ||
    !lines[0].includes("same list you selected for the Magic Initiate feat's cantrips") ||
    !lines[0].includes("spellcasting ability chosen for your Magic Initiate feat's spells") ||
    !lines[0].includes('each spell once without a spell slot') ||
    !lines[0].includes('Long Rest|XPHB') ||
    !lines[0].includes('spell slots you have of the appropriate level')
  )
    return
  return {
    kind: 'inherited-list',
    lists,
    parent: { name, source },
    abilities: abilities as string[],
    minimumLevel: claim.level,
  }
}

/** Use only the currently offered exact printing and its audited spell declarations. */
export function getCoreFeatSpellRule(feat: Feat5e): CoreFeatSpellRule | undefined {
  const kind = getCoreFeatSpellKind(feat)
  if (feat.sourceIdentityConflict) return
  if (!kind) return getFixedFeatSpellRule(feat)
  let blocks: ParsedAdditionalSpellBlock[]
  const published = feat.additionalSpells as AdditionalSpellBlock[]
  try {
    blocks = parseAdditionalSpellBlocks(published, {
      ...(kind === 'spell-sniper' && { allowSpellAttack: true }),
      ...((kind === 'revised-ritual' || kind === 'classic-ritual') && { allowRitual: true }),
      ...(kind === 'inherited-list' && { allowInheritedAbility: true }),
    })
  } catch {
    return
  }
  if (kind === 'inherited-list') return readInheritedSpellLists(feat, published ?? [], blocks)
  if (kind === 'revised-ritual') {
    const [block] = blocks
    const abilities = asArray(feat.ability).map(asObject)
    const increase = asObject(abilities[0]?.choose)
    if (
      blocks.length === 1 &&
      block &&
      !block.name &&
      !block.ability &&
      !block.abilityOptions &&
      abilities.length === 1 &&
      Object.keys(abilities[0]).length === 1 &&
      Object.keys(increase).length === 1 &&
      hasCastingAbilityChoices(asArray(increase.from)) &&
      hasOnlySpellChoices(block) &&
      block.choices.length === ritualThresholds.length &&
      block.choices.every(
        (choice, index) =>
          choice.level === ritualThresholds[index] &&
          !choice.filter.classes.length &&
          matchesChoice(choice, 'prepared', 1, index === 0 ? 2 : 1, 'ritual'),
      )
    )
      return { kind, spellChoices: block.choices }
    return
  }

  const names =
    kind === 'revised-initiate' ? revisedLists : (Object.keys(classicLists) as SpellList[])
  if (blocks.length !== names.length) return
  const lists = names.flatMap((name) => {
    const block = blocks.find((entry) => entry.name === `${name} Spells`)
    const list = block && readSpellList(kind, name, block)
    return list ? [list] : []
  })
  if (lists.length === names.length) return { kind, lists }
}
