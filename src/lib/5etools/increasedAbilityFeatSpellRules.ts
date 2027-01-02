import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import type { Feat5e } from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import {
  type AdditionalSpellChoiceDescriptor,
  parseAdditionalSpellBlocks,
  parseAdditionalSpellFilter,
} from './additionalSpells'
import { splitInlineTagSegments } from './inlineTagSegments'
import { asArray, asObject, entryTextGroups } from './parsers/shared'
import { SPELL_SCHOOL_LABEL_FALLBACKS } from './rulesetMetadata'

type SchoolSpellChoice = AdditionalSpellChoiceDescriptor & {
  filter: NonNullable<AdditionalSpellChoiceDescriptor['filter']> & { schools: string[] }
}
type IncreasedAbilityFeatSpellRule = {
  kind: 'increased-ability'
  abilities: string[]
  spellChoice: SchoolSpellChoice
  fixedReference: string
  prepared: boolean
}

const mentalAbilities = ['int', 'wis', 'cha']
const linkedAbility = "the spells' spellcasting ability is the ability increased by this feat"
const reprintedSpell = Symbol('revised linked ability feat spell')
type ProjectedFeat = Feat5e & { [reprintedSpell]?: IncreasedAbilityFeatSpellRule }
const rules = new WeakMap<Feat5e, IncreasedAbilityFeatSpellRule | null>()
const legacySpellSetups = new Set([
  'fey touched|tce',
  'shadow touched|tce',
  'fey-touched|xphb',
  'shadow-touched|xphb',
])

/** Existing saves have no rule discriminator once the exact source has been removed. */
export function hasLegacyIncreasedAbilitySpellSetup(feat: { name: string; source?: string }) {
  return legacySpellSetups.has(getFeatSelectionKey(feat))
}

function hasSchoolChoice(choice: AdditionalSpellChoiceDescriptor): choice is SchoolSpellChoice {
  return !!choice.filter?.schools?.length && !choice.pool
}

function readSpellBenefit(feat: Feat5e, fixedReference: string, schools: string[]) {
  const schoolNames = schools.map((school) => SPELL_SCHOOL_LABEL_FALLBACKS[school].toLowerCase())
  const agreesWithSchools = (text: string) =>
    text.split(' or ').sort().join('|') === schoolNames.slice().sort().join('|')
  const expectedSchoolFilter = schools.slice().sort().join('|')
  const matching = []
  for (const paragraphs of entryTextGroups(feat.entries)) {
    const segments = paragraphs.map(splitInlineTagSegments)
    const text = segments
      .map((paragraph) =>
        paragraph
          .map(({ text, tag }) =>
            tag?.name === 'spell'
              ? '<spell>'
              : tag?.name === 'filter'
                ? '<filter>'
                : (tag?.fields[0] ?? text),
          )
          .join(''),
      )
      .join(' ')
      .toLowerCase()
    if (!text.includes(linkedAbility)) continue
    const spells = segments
      .flat()
      .flatMap(({ tag }) =>
        tag?.name === 'spell' ? [getSpellReferenceKey(tag.fields[0], tag.fields[1] || 'PHB')] : [],
      )
    if (spells.length !== 1 || spells[0] !== fixedReference) return
    const filters = segments
      .flat()
      .flatMap(({ tag }) => (tag?.name === 'filter' ? [tag.fields] : []))
    if (
      filters.some((fields) => {
        if (fields[1] !== 'spells') return true
        const filter = parseAdditionalSpellFilter(fields.slice(2).join('|'), { allowSchool: true })
        return (
          filter.level !== 1 ||
          filter.classes.length > 0 ||
          filter.schools?.slice().sort().join('|') !== expectedSchoolFilter
        )
      })
    )
      return

    const sentences = text
      .split('.')
      .map((sentence) => sentence.trim())
      .filter(Boolean)
    const [first, second, free, recharge, slot, ability] = sentences
    if (
      sentences.length !== 6 ||
      free !== 'you can cast each of these spells without expending a spell slot' ||
      !/^once you cast either (?:of these spells|spell) in this way, you can't cast that spell in this way again until you finish a long rest$/.test(
        recharge,
      ) ||
      slot !==
        'you can also cast these spells using spell slots you have of the appropriate level' ||
      ability !== linkedAbility
    )
      return
    const learnedSchools = /^the <filter> must be from the (.+) school of magic$/.exec(second)
    const preparedSchools = /^level 1 spell from the (.+)$/i.exec(filters[0]?.[0] ?? '')
    const learned =
      first === 'you learn the <spell> spell and one <filter> of your choice' &&
      filters.length === 2 &&
      !!learnedSchools &&
      agreesWithSchools(learnedSchools[1])
    const prepared =
      first === 'choose one <filter> school of magic' &&
      second === 'you always have that spell and the <spell> spell prepared' &&
      filters.length === 1 &&
      !!preparedSchools &&
      agreesWithSchools(preparedSchools[1].toLowerCase())
    if (!learned && !prepared) return
    matching.push({ prepared })
  }
  if (matching.length === 1) return matching[0]
}

export function getMentalFeatAbilityIncrease(feat: Pick<Feat5e, 'ability'>) {
  const increases = asArray(feat.ability).map(asObject)
  const increase = asObject(increases[0]?.choose)
  const abilities = asArray(increase.from).filter(
    (value): value is string => typeof value === 'string',
  )
  if (
    increases.length !== 1 ||
    Object.keys(increases[0]).length !== 1 ||
    Object.keys(increase).some((key) => key !== 'from' && key !== 'amount' && key !== 'count') ||
    (increase.count !== undefined && increase.count !== 1) ||
    (increase.amount !== undefined && increase.amount !== 1) ||
    abilities.length !== asArray(increase.from).length ||
    abilities.length !== mentalAbilities.length ||
    !mentalAbilities.every((ability) => abilities.includes(ability))
  )
    return
  return abilities
}

function readIncreasedAbilityFeatSpellRule(
  feat: Feat5e,
): IncreasedAbilityFeatSpellRule | undefined {
  const blocks = feat.additionalSpells as AdditionalSpellBlock[] | undefined
  const abilities = getMentalFeatAbilityIncrease(feat)
  if (
    !abilities ||
    !Array.isArray(blocks) ||
    blocks.length !== 1 ||
    blocks[0]?.ability !== 'inherit' ||
    feat.expertise ||
    feat.optionalfeatureProgression ||
    feat.skillProficiencies ||
    feat.skillToolLanguageProficiencies ||
    feat.languageProficiencies ||
    feat.toolProficiencies ||
    feat.weaponProficiencies ||
    feat.armorProficiencies ||
    feat.savingThrowProficiencies
  )
    return
  const [block] = parseAdditionalSpellBlocks(blocks, {
    allowInheritedAbility: true,
    allowSchool: true,
    includeGrantUsage: true,
  })
  const [grant] = block.grants
  const [choice] = block.choices
  if (
    block.name ||
    block.expanded?.length ||
    block.grants.length !== 1 ||
    block.choices.length !== 1 ||
    grant.source !== 'innate' ||
    grant.level !== 0 ||
    grant.isCantrip ||
    grant.usage !== 'daily:1e' ||
    grant.castLevel !== undefined ||
    !hasSchoolChoice(choice) ||
    choice.source !== 'innate' ||
    choice.level !== 0 ||
    choice.usage !== 'daily:1e' ||
    choice.count !== 1 ||
    choice.filter.level !== 1 ||
    choice.filter.classes.length
  )
    return
  const fixedReference = getSpellReferenceKey(grant.spellName)
  const benefit = readSpellBenefit(feat, fixedReference, choice.filter.schools)
  if (benefit)
    return {
      kind: 'increased-ability',
      abilities,
      spellChoice: choice,
      fixedReference,
      prepared: benefit.prepared,
    }
}

export function getIncreasedAbilityFeatSpellRule(feat: Feat5e) {
  if (feat.sourceIdentityConflict) return
  const projected = (feat as ProjectedFeat)[reprintedSpell]
  if (projected) return projected
  const cached = rules.get(feat)
  if (cached !== undefined) return cached ?? undefined
  let rule: IncreasedAbilityFeatSpellRule | undefined
  try {
    rule = readIncreasedAbilityFeatSpellRule(feat)
  } catch {
    // A supported spell profile requires agreement between structured fields and the feat’s text.
  }
  rules.set(feat, rule ?? null)
  return rule
}

export function projectIncreasedAbilityFeatSpellReprint(
  feat: Feat5e,
  revised: (reference: string) => string,
) {
  const rule = getIncreasedAbilityFeatSpellRule(feat)
  if (!rule) return feat
  const fixedReference = revised(rule.fixedReference)
  return fixedReference === rule.fixedReference
    ? feat
    : { ...feat, [reprintedSpell]: { ...rule, fixedReference } }
}
