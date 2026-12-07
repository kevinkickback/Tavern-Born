import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { Feat5e } from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import { parseAdditionalSpellBlocks } from './additionalSpells'
import { getMentalFeatAbilityIncrease } from './increasedAbilityFeatSpellRules'
import { splitInlineTagSegments } from './inlineTagSegments'
import { entryTextGroups } from './parsers/shared'

const mentalAbilities = [
  ['int', 'intelligence'],
  ['wis', 'wisdom'],
  ['cha', 'charisma'],
] as const
const abilityName = `(?:${mentalAbilities.map(([, label]) => label).join('|')})`
const abilityList = `${abilityName}(?:, ${abilityName})*(?:,? or ${abilityName})?`
const abilityChoice = new RegExp(
  `^(?:the spell's spellcasting ability is (${abilityList}) when you cast it with this feat|(${abilityList}) is your spellcasting ability for this spell) \\(choose when you (?:gain|select) (?:the|this) feat\\)$`,
)
const abilityFromIncrease =
  /^(?:the spell's spellcasting ability|your spellcasting ability for (?:this|the) spell) is the ability increased by this feat$/
const slotCast =
  /^you can also cast (?:it|(?:this|the) spell) using (?:any )?spell slots you have(?: of the appropriate level)?$/
const freeCastWithRecharge =
  /^you can cast (?:it|(?:this|the) spell) once without (?:expending )?a spell slot, and you regain the ability to cast (?:it|(?:this|the) spell) in that way when you finish a long rest$/
const freeCast = /^you can cast (?:it|(?:this|the) spell) without (?:expending )?a spell slot$/
const recharge =
  /^once you cast (?:it|(?:this|the) spell) in this way, you can't do so again until you finish a long rest$/
const freeCastConcentrationProtection =
  /^when you cast <spell> without a spell slot using this benefit, taking damage (?:can't|cannot) break your concentration on the spell$/
const freeCastWithoutConcentration =
  /^when you cast (?:<spell>|it) without a spell slot using this feature, it doesn't require concentration$/

type FixedFeatSpellRule = {
  kind: 'fixed-ability'
  abilities: string[]
  reference: string
  prepared: boolean
  castingFromAbilityIncrease?: true
  freeCastDamageCannotBreakConcentration?: true
  freeCastNeedsNoConcentration?: true
}

const revisedFixedSpell = Symbol('revised fixed feat spell')
type ProjectedFeat = Feat5e & { [revisedFixedSpell]?: FixedFeatSpellRule }
const rules = new WeakMap<Feat5e, FixedFeatSpellRule | null>()

/** The ability and free/slot cast must describe the same fixed spell. */
function readFixedSpellBenefit(
  entries: Feat5e['entries'],
  reference: string,
  abilities: readonly string[],
  prepared: boolean,
  fromIncrease: boolean,
) {
  const spellGroups: string[] = []
  for (const paragraphs of entryTextGroups(entries)) {
    const segments = paragraphs.map(splitInlineTagSegments)
    const spells = segments
      .flat()
      .flatMap(({ tag }) =>
        tag?.name === 'spell' ? [getSpellReferenceKey(tag.fields[0], tag.fields[1] || 'PHB')] : [],
      )
    if (!spells.includes(reference)) continue
    if (spells.some((spell) => spell !== reference)) return
    spellGroups.push(
      segments
        .map((paragraph) =>
          paragraph
            .map(({ text, tag }) => (tag?.name === 'spell' ? '<spell>' : (tag?.fields[0] ?? text)))
            .join(''),
        )
        .join(' ')
        .toLowerCase(),
    )
  }
  const acquisition = prepared
    ? 'you always have the <spell> spell prepared'
    : 'you learn the <spell> spell'
  const benefits = spellGroups.flatMap((text) => {
    const benefitSentences = text
      .split('.')
      .map((sentence) => sentence.trim())
      .filter(Boolean)
    const knownCondition = (sentence: string) =>
      freeCastConcentrationProtection.test(sentence) ||
      (fromIncrease && freeCastWithoutConcentration.test(sentence))
    const conditions = benefitSentences.filter(knownCondition)
    if (conditions.length > 1) return []
    const sentences = benefitSentences.filter((sentence) => !knownCondition(sentence))
    if (!sentences.includes(acquisition) || !sentences.some((sentence) => slotCast.test(sentence)))
      return []
    const abilityPattern = fromIncrease ? abilityFromIncrease : abilityChoice
    const [ability, ...otherAbilities] = sentences
      .map((sentence) => abilityPattern.exec(sentence))
      .filter((match) => match !== null)
    if (!ability || otherAbilities.length) return []
    const listed = ability[1] ?? ability[2] ?? ''
    const valid =
      (fromIncrease ||
        mentalAbilities.every(
          ([key, label]) => listed.includes(label) === abilities.includes(key),
        )) &&
      ((sentences.length === 4 &&
        sentences.some((sentence) => freeCastWithRecharge.test(sentence))) ||
        (sentences.length === 5 &&
          sentences.some((sentence) => freeCast.test(sentence)) &&
          sentences.some((sentence) => recharge.test(sentence))))
    return valid ? [{ text, condition: conditions[0] }] : []
  })
  const [benefit] = benefits
  if (
    benefits.length === 1 &&
    !spellGroups.some(
      (text) => text !== benefit.text && /\b(?:cast(?:s|ing)?|prepared|learns?)\b/.test(text),
    )
  )
    return {
      ...(benefit.condition &&
        (freeCastConcentrationProtection.test(benefit.condition)
          ? { freeCastDamageCannotBreakConcentration: true as const }
          : { freeCastNeedsNoConcentration: true as const })),
    }
}

function readFixedFeatSpellRule(feat: Feat5e): FixedFeatSpellRule | undefined {
  const blocks = feat.additionalSpells as AdditionalSpellBlock[] | undefined
  const increased = getMentalFeatAbilityIncrease(feat)
  if (
    !Array.isArray(blocks) ||
    blocks.length !== 1 ||
    !blocks[0]?.ability ||
    (typeof blocks[0].ability !== 'object' && !(increased && blocks[0].ability === 'inherit')) ||
    (feat.ability && !increased) ||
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

  try {
    const [block] = parseAdditionalSpellBlocks(blocks, {
      includeGrantUsage: true,
      allowInheritedAbility: !!increased,
    })
    const [grant] = block.grants
    const abilities = block.abilityOptions ?? increased
    if (
      block.name ||
      block.expanded?.length ||
      block.choices.length ||
      !abilities?.length ||
      !abilities.every((ability) => mentalAbilities.some(([key]) => key === ability)) ||
      (increased &&
        (abilities.length !== increased.length ||
          !increased.every((ability) => abilities.includes(ability)))) ||
      block.grants.length !== 1 ||
      grant.level ||
      grant.isCantrip ||
      grant.castLevel !== undefined ||
      (grant.usage !== 'daily:1' && grant.usage !== 'daily:1e') ||
      (grant.source !== 'innate' && grant.source !== 'prepared')
    )
      return
    const reference = getSpellReferenceKey(grant.spellName)
    const prepared = grant.source === 'prepared'
    const benefit = readFixedSpellBenefit(feat.entries, reference, abilities, prepared, !!increased)
    if (benefit)
      return {
        kind: 'fixed-ability',
        abilities,
        reference,
        prepared,
        ...(increased && { castingFromAbilityIncrease: true as const }),
        ...benefit,
      }
  } catch {
    // An unsupported source declaration cannot supply automatic casting.
  }
}

export function getFixedFeatSpellRule(feat: Feat5e): FixedFeatSpellRule | undefined {
  if (feat.sourceIdentityConflict) return
  const projected = (feat as ProjectedFeat)[revisedFixedSpell]
  if (projected) return projected
  const cached = rules.get(feat)
  if (cached !== undefined) return cached ?? undefined
  const rule = readFixedFeatSpellRule(feat)
  rules.set(feat, rule ?? null)
  return rule
}

export function projectFixedFeatSpellReprint(feat: Feat5e, revised: (reference: string) => string) {
  const rule = getFixedFeatSpellRule(feat)
  if (!rule) return feat
  const reference = revised(rule.reference)
  return reference === rule.reference
    ? feat
    : { ...feat, [revisedFixedSpell]: { ...rule, reference } }
}
