import { normalizeAbilityName } from '@/lib/calculations/abilityScores'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import {
  type AdditionalSpellChoiceDescriptor,
  type ParsedAdditionalSpellBlock,
  parseAdditionalSpellBlocks,
  parseAdditionalSpellFilter,
} from './additionalSpells'
import { getFixedFeatSpellRule } from './fixedFeatSpellRules'
import { getIncreasedAbilityFeatSpellRule } from './increasedAbilityFeatSpellRules'
import { splitInlineTagSegments } from './inlineTagSegments'
import { asArray, asObject, entryTextGroups } from './parsers/shared'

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
  | 'fixed-list'
type NamedSpellFeat = Exclude<CoreFeatSpellKind, 'revised-ritual' | 'inherited-list' | 'fixed-list'>
type SpellChoice = AdditionalSpellChoiceDescriptor & {
  filter: NonNullable<AdditionalSpellChoiceDescriptor['filter']>
}

type AlignmentFeatSpellRule = {
  kind: 'alignment-list'
  abilities: readonly CastingAbility[]
  lists: CoreFeatSpellList[]
  fixedReference: string
}
const alignmentListNames = ['good', 'neutral', 'evil']
const alignmentSpellRules = new WeakMap<Feat5e, AlignmentFeatSpellRule | null>()
const revisedAlignmentSpellRule = Symbol('revised alignment feat spell rule')
type AlignmentSpellFeat = Feat5e & { [revisedAlignmentSpellRule]?: AlignmentFeatSpellRule }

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
    filter.schools?.length ? `school=${filter.schools.join(';')}` : '',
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
  | NonNullable<ReturnType<typeof getIncreasedAbilityFeatSpellRule>>
  | AlignmentFeatSpellRule
  | { kind: 'fixed-list'; lists: [CoreFeatSpellList]; ability: string }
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
    case 'aberrant dragonmark|efa':
      return 'fixed-list'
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

function alignmentSpellTables(feat: Feat5e) {
  return asArray(feat.entries)
    .map(asObject)
    .filter(
      ({ type, colLabels }) =>
        type === 'table' && normalizeAlignmentLabel(asArray(colLabels)[0]) === 'alignment',
    )
}

function normalizeAlignmentLabel(value: unknown) {
  return typeof value === 'string' ? normalizeOwnerIdentity(value) : ''
}

export function isAlignmentSpellListLabel(value: unknown) {
  return alignmentListNames.includes(normalizeAlignmentLabel(value))
}

export function hasAlignmentFeatSpellLists(feat: Feat5e) {
  const blocks = asArray(feat.additionalSpells).map(asObject)
  return (
    alignmentSpellTables(feat).length > 0 ||
    (blocks.length > 1 && blocks.every(({ name }) => isAlignmentSpellListLabel(name)))
  )
}

function readAlignmentSpellRule(feat: Feat5e): AlignmentFeatSpellRule | undefined {
  const tables = alignmentSpellTables(feat)
  const [table] = tables
  if (
    tables.length !== 1 ||
    asArray(table.colLabels).map(normalizeAlignmentLabel).join('|') !== 'alignment|1st-level spell'
  )
    return
  const rows = asArray(table.rows).map(asArray)
  const blocks = parseAdditionalSpellBlocks(feat.additionalSpells as AdditionalSpellBlock[], {
    includeGrantUsage: true,
  })
  if (rows.length !== alignmentListNames.length || blocks.length !== rows.length) return

  const paragraphs = asArray(feat.entries).filter(
    (entry): entry is string => typeof entry === 'string',
  )
  const learned = paragraphs.find((entry) =>
    entry.startsWith('You learn one cantrip of your choice from the '),
  )
  const limited = paragraphs.find((entry) =>
    entry.startsWith('You can cast the chosen 1st-level spell and the '),
  )
  if (
    !learned?.includes('and one 1st-level spell based on the alignment of your character') ||
    !limited?.includes(
      'and you must finish a long rest before you can cast either of these spells in this way again. You can also cast these spells using spell slots you have of the appropriate level.',
    ) ||
    !paragraphs.includes(
      "Your spellcasting ability for this feat's spells is Intelligence, Wisdom, or Charisma (choose when you select this feat).",
    )
  )
    return

  const spellKeys = (text: string) =>
    splitInlineTagSegments(text).flatMap(({ tag }) =>
      tag?.name === 'spell' ? [getSpellReferenceKey(tag.fields[0], tag.fields[1] || 'PHB')] : [],
    )
  const [fixedReference, ...otherFixed] = spellKeys(learned)
  if (!fixedReference || otherFixed.length || spellKeys(limited).join('|') !== fixedReference)
    return

  const filterTag = (entry: unknown) => {
    if (typeof entry !== 'string') return
    const tags = splitInlineTagSegments(entry).flatMap(({ tag }) =>
      tag?.name === 'filter' && tag.fields[1] === 'spells' && tag.fields.length === 4
        ? [tag.fields.slice(2).join('|')]
        : [],
    )
    if (tags.length === 1) return parseAdditionalSpellFilter(tags[0])
  }
  const sameFilter = (declared: SpellChoice['filter'], authored?: SpellChoice['filter']) =>
    authored?.level === declared.level &&
    declared.classes.length === 1 &&
    normalizeOwnerIdentity(declared.classes[0]) ===
      authored.classes.map(normalizeOwnerIdentity).join()

  const cantripFilter = filterTag(learned)
  const lists = alignmentListNames.flatMap((alignment) => {
    const matchingRows = rows.filter(([label]) => normalizeAlignmentLabel(label) === alignment)
    const matchingBlocks = blocks.filter(({ name }) => normalizeOwnerIdentity(name) === alignment)
    const [[label, cell] = []] = matchingRows
    const [block] = matchingBlocks
    if (
      matchingRows.length !== 1 ||
      matchingBlocks.length !== 1 ||
      typeof label !== 'string' ||
      !hasCastingAbilityChoices(block.abilityOptions ?? []) ||
      block.ability ||
      block.expanded?.length ||
      block.grants.length !== 1 ||
      block.choices.length !== 2
    )
      return []
    const [grant] = block.grants
    const choices = block.choices.filter(
      (choice): choice is SpellChoice => !!choice.filter && !choice.pool,
    )
    const cantrip = choices.find(({ source }) => source === 'known')
    const spell = choices.find(({ source }) => source === 'innate')
    if (
      grant.source !== 'innate' ||
      grant.level !== 0 ||
      grant.isCantrip ||
      grant.castLevel !== undefined ||
      grant.usage !== 'daily:1e' ||
      getSpellReferenceKey(grant.spellName) !== fixedReference ||
      !cantrip ||
      !spell ||
      !matchesChoice(cantrip, 'known', 0, 1) ||
      cantrip.level !== 0 ||
      !sameFilter(cantrip.filter, cantripFilter) ||
      spell.level !== 0 ||
      spell.filter.level !== 1 ||
      spell.count !== 1 ||
      spell.usage !== 'daily:1e' ||
      !sameFilter(spell.filter, filterTag(cell))
    )
      return []
    const name = (Object.keys(classicLists) as SpellList[]).find(
      (className) =>
        normalizeOwnerIdentity(className) === normalizeOwnerIdentity(spell.filter.classes[0]),
    )
    return name ? [{ name, label, spellChoices: [cantrip, spell] }] : []
  })
  if (lists.length === rows.length)
    return { kind: 'alignment-list', lists, fixedReference, abilities: coreFeatCastingAbilities }
}

function getAlignmentFeatSpellRule(feat: Feat5e) {
  if (feat.sourceIdentityConflict) return undefined
  const projected = (feat as AlignmentSpellFeat)[revisedAlignmentSpellRule]
  if (projected) return projected
  const cached = alignmentSpellRules.get(feat)
  if (cached !== undefined) return cached ?? undefined
  let rule: AlignmentFeatSpellRule | undefined
  if (hasAlignmentFeatSpellLists(feat)) {
    try {
      rule = readAlignmentSpellRule(feat)
    } catch {
      // The alignment table and each named spell block must agree.
    }
  }
  alignmentSpellRules.set(feat, rule ?? null)
  return rule
}

export function projectAlignmentFeatSpellReprint(
  feat: Feat5e,
  revised: (reference: string) => string,
) {
  const rule = getAlignmentFeatSpellRule(feat)
  if (!rule) return feat
  const fixedReference = revised(rule.fixedReference)
  return fixedReference === rule.fixedReference
    ? feat
    : { ...feat, [revisedAlignmentSpellRule]: { ...rule, fixedReference } }
}

export function getDeclaredCoreFeatSpellRule(feat: Feat5e) {
  return (
    getFixedFeatSpellRule(feat) ??
    getAlignmentFeatSpellRule(feat) ??
    getIncreasedAbilityFeatSpellRule(feat)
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
  facet?: 'ritual' | 'spellAttack' | 'shortRest',
) {
  return (
    !!choice &&
    choice.source === source &&
    choice.filter.level === spellLevel &&
    choice.count === count &&
    choice.filter.ritual === (facet === 'ritual' ? true : undefined) &&
    choice.filter.spellAttack === (facet === 'spellAttack' ? true : undefined) &&
    choice.usage ===
      (facet === 'shortRest' ? 'rest:1' : source === 'innate' ? 'daily:1' : 'direct') &&
    choice.dailyUses === (source === 'innate' ? 1 : undefined)
  )
}

function readFixedRestSpellList(
  feat: Feat5e,
  blocks: readonly ParsedAdditionalSpellBlock[],
): Extract<CoreFeatSpellRule, { kind: 'fixed-list' }> | undefined {
  const [block] = blocks
  if (
    blocks.length !== 1 ||
    !block.ability ||
    block.name ||
    feat.ability ||
    !hasOnlySpellChoices(block) ||
    block.choices.length !== 2
  )
    return
  const [cantrip, prepared] = block.choices
  if (
    !matchesChoice(cantrip, 'known', 0, 1) ||
    !matchesChoice(prepared, 'prepared', 1, 1, 'shortRest') ||
    block.choices.some(({ level }) => level !== 0)
  )
    return
  const name = (Object.keys(classicLists) as SpellList[]).find((list) =>
    block.choices.every(({ filter: { classes } }) => classes.length === 1 && classes[0] === list),
  )
  const ability = normalizeAbilityName(block.ability)
  if (!name || !ability) return
  const expected = [
    `You know one cantrip of your choice from the ${name} spell list.`,
    'Also, choose a level 1 spell from that spell list.',
    'You always have that spell prepared.',
    'You can cast it once without a spell slot, and you regain the ability to cast it in that way when you finish a Short Rest or Long Rest.',
    'You can also cast this spell using any spell slots you have.',
    `${ability} is your spellcasting ability for this spell.`,
  ]
    .join(' ')
    .toLowerCase()
  const matchingBenefits = [...entryTextGroups(feat.entries)].filter((paragraphs) => {
    const segments = paragraphs.flatMap(splitInlineTagSegments)
    const filters = segments.flatMap(({ tag }) => (tag?.name === 'filter' ? [tag] : []))
    if (
      filters.length !== 1 ||
      filters[0].fields[1] !== 'spells' ||
      filters[0].fields.slice(2).join('|') !== `level=0|class=${name}`
    )
      return false
    const text = paragraphs
      .map((paragraph) =>
        splitInlineTagSegments(paragraph)
          .map(({ tag, text }) => tag?.fields[0] ?? text)
          .join(''),
      )
      .join(' ')
      .toLowerCase()
    return text === expected
  })
  return matchingBenefits.length === 1
    ? {
        kind: 'fixed-list',
        ability: block.ability,
        lists: [{ name, label: name, spellChoices: block.choices }],
      }
    : undefined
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
  if (!kind) return getDeclaredCoreFeatSpellRule(feat)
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
  if (kind === 'fixed-list') return readFixedRestSpellList(feat, blocks)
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
