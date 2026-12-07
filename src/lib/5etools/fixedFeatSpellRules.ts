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
  `^(?:the spell's spellcasting ability is (${abilityList}) when you cast it with this feat|(${abilityList}) is your spellcasting ability for (?:this spell|these spells)) \\(choose when you (?:gain|select) (?:the|this) feat\\)$`,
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
const laterPreparedSpell =
  /^when you reach character level (\d+), you also always have the <spell> spell prepared and can cast it the same way\.$/
const slotsForEachSpell =
  /^you can also cast these spells using any spell slots you have(?: of the appropriate level)?$/
const freeCastForEachSpell =
  /^you can cast each spell once without a spell slot, and you regain the ability to cast it in that way when you finish a long rest$/
const laterCreatureTarget =
  /^when you reach character level ([1-9]|1\d|20), you can target (?:a|an) [a-z][a-z -]* when you cast <spell>(?: or <spell>)? if the creature's (?:strength|dexterity|constitution|intelligence|wisdom|charisma) score is \d+ or lower\.$/

type PreparedSpellUnlock = { reference: string; level: number }

type FixedFeatSpellRule = {
  kind: 'fixed-ability'
  abilities: string[]
  cantrip?: string
  references: string[]
  prepared: boolean
  unlocks?: PreparedSpellUnlock[]
  targeting?: { level: number; references: string[]; text: string }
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
  { references, abilities, prepared, castingFromAbilityIncrease, cantrip }: FixedFeatSpellRule,
  primaryLevel: number | undefined,
  unlocks: readonly PreparedSpellUnlock[],
  mentionsOnlyLeveledAbility: boolean,
) {
  const primarySpells = cantrip ? [...references, cantrip] : references
  let targeting: FixedFeatSpellRule['targeting']
  const spellGroups: Array<{
    text: string
    hasThresholds: boolean
    hasUnlocks: boolean
    hasAllSpells: boolean
  }> = []
  for (const paragraphs of entryTextGroups(entries)) {
    const described = paragraphs.map((paragraph) => {
      const segments = splitInlineTagSegments(paragraph)
      const spells = segments.flatMap(({ tag }) =>
        tag?.name === 'spell' ? [getSpellReferenceKey(tag.fields[0], tag.fields[1] || 'PHB')] : [],
      )
      const text = segments
        .map(({ text, tag }) => {
          if (tag?.name !== 'spell') return tag?.fields[0] ?? text
          return getSpellReferenceKey(tag.fields[0], tag.fields[1] || 'PHB') === cantrip
            ? '<cantrip>'
            : '<spell>'
        })
        .join('')
        .toLowerCase()
      return { spells, text, segments }
    })
    const thresholdParagraphs = described.filter(({ text }) => laterPreparedSpell.test(text))
    const matchesUnlock = (
      { spells, text }: (typeof described)[number],
      rule: PreparedSpellUnlock,
    ) =>
      spells.length === 1 &&
      spells[0] === rule.reference &&
      Number(laterPreparedSpell.exec(text)?.[1]) === rule.level
    if (
      !described.some(({ spells }) =>
        spells.some(
          (spell) =>
            primarySpells.includes(spell) || unlocks.some(({ reference }) => reference === spell),
        ),
      )
    )
      continue
    const baseParagraphs = described.filter((paragraph) => !thresholdParagraphs.includes(paragraph))
    const spells = baseParagraphs.flatMap((paragraph) => paragraph.spells)
    if (
      spells.some((spell) => primarySpells.includes(spell)) &&
      spells.some((spell) => !primarySpells.includes(spell))
    )
      return
    const [paragraph] = baseParagraphs
    const targetPermission = paragraph && laterCreatureTarget.exec(paragraph.text)
    if (
      prepared &&
      targetPermission &&
      described.length === 1 &&
      spells.length &&
      spells.every((spell) => references.includes(spell))
    ) {
      if (targeting) return
      targeting = {
        level: Number(targetPermission[1]),
        references: [...new Set(spells)],
        text: paragraph.segments
          .map(({ tag, text }) => tag?.fields[2] || tag?.fields[0] || text)
          .join(''),
      }
      continue
    }
    spellGroups.push({
      text: baseParagraphs.map((paragraph) => paragraph.text).join(' '),
      hasThresholds: !!thresholdParagraphs.length,
      hasAllSpells: primarySpells.every((reference) => spells.includes(reference)),
      hasUnlocks:
        thresholdParagraphs.length === unlocks.length &&
        unlocks.every(
          (rule) =>
            thresholdParagraphs.filter((paragraph) => matchesUnlock(paragraph, rule)).length === 1,
        ),
    })
  }
  const plural = references.length > 1
  const acquisition = plural
    ? 'you always have the <spell> and <spell> spells prepared'
    : prepared
      ? primaryLevel
        ? `when you reach character level ${primaryLevel}, you also always have the <spell> spell prepared`
        : `you ${cantrip ? 'also ' : ''}always have the <spell> spell prepared`
      : 'you learn the <spell> spell'
  const benefits = spellGroups.flatMap((group) => {
    const { text, hasUnlocks, hasAllSpells } = group
    if (!hasUnlocks || !hasAllSpells) return []
    const benefitSentences = text
      .split('.')
      .map((sentence) => sentence.trim())
      .filter(Boolean)
    const knownCondition = (sentence: string) =>
      freeCastConcentrationProtection.test(sentence) ||
      (castingFromAbilityIncrease && freeCastWithoutConcentration.test(sentence))
    const conditions = benefitSentences.filter(knownCondition)
    if (conditions.length > 1 || (conditions.length && (plural || unlocks.length))) return []
    const sentences = benefitSentences.filter((sentence) => !knownCondition(sentence))
    const slots = plural ? slotsForEachSpell : slotCast
    const uses = plural ? freeCastForEachSpell : freeCastWithRecharge
    if (
      !sentences.includes(acquisition) ||
      (cantrip && !sentences.includes('you know the <cantrip> cantrip')) ||
      !sentences.some((sentence) => slots.test(sentence))
    )
      return []
    const abilityPattern = castingFromAbilityIncrease ? abilityFromIncrease : abilityChoice
    const [ability, ...otherAbilities] = sentences
      .map((sentence) => abilityPattern.exec(sentence))
      .filter((match) => match !== null)
    if (!ability || otherAbilities.length) return []
    const allSpellsAbility = ability[0].includes('for these spells')
    if (
      ((plural || (cantrip && !mentionsOnlyLeveledAbility)) && !allSpellsAbility) ||
      (!plural && !cantrip && !unlocks.length && allSpellsAbility)
    )
      return []
    const listed = ability[1] ?? ability[2] ?? ''
    const baseSentenceCount = cantrip ? 5 : 4
    const valid =
      (castingFromAbilityIncrease ||
        mentalAbilities.every(
          ([key, label]) => listed.includes(label) === abilities.includes(key),
        )) &&
      ((sentences.length === baseSentenceCount &&
        sentences.some((sentence) => uses.test(sentence))) ||
        (!plural &&
          sentences.length === baseSentenceCount + 1 &&
          sentences.some((sentence) => freeCast.test(sentence)) &&
          sentences.some((sentence) => recharge.test(sentence))))
    return valid ? [{ group, condition: conditions[0] }] : []
  })
  const [benefit] = benefits
  if (
    benefits.length === 1 &&
    !spellGroups.some(
      (group) =>
        group !== benefit.group &&
        (group.hasThresholds || /\b(?:cast(?:s|ing)?|prepared|learns?)\b/.test(group.text)),
    )
  )
    return {
      ...(targeting && { targeting }),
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
    const learned = block.grants.filter((grant) => grant.source === 'known')
    const [cantripGrant] = learned
    const leveled = block.grants.filter((grant) => grant.source !== 'known')
    const starting = leveled.filter((grant) => !grant.level)
    const [grant] = leveled
    const prepared = grant?.source === 'prepared'
    const abilities = block.abilityOptions ?? increased
    if (
      block.name ||
      block.choices.length ||
      !abilities?.length ||
      !abilities.every((ability) => mentalAbilities.some(([key]) => key === ability)) ||
      (increased &&
        (abilities.length !== increased.length ||
          !increased.every((ability) => abilities.includes(ability)))) ||
      !grant ||
      starting.length > 2 ||
      learned.length > 1 ||
      (cantripGrant &&
        (!prepared ||
          !cantripGrant.isCantrip ||
          !!cantripGrant.level ||
          cantripGrant.usage !== 'direct')) ||
      ((!prepared || increased) && (block.grants.length !== 1 || block.expanded?.length)) ||
      (grant.source !== 'innate' && !prepared) ||
      leveled.some(
        (spell) =>
          spell.source !== grant.source ||
          spell.isCantrip ||
          spell.castLevel !== undefined ||
          (spell.usage !== 'daily:1' && spell.usage !== 'daily:1e'),
      )
    )
      return
    const references = starting.map((spell) => getSpellReferenceKey(spell.spellName))
    // The published feat prepares both spells. EFA's native schedule can omit the
    // second one. The exact authored benefit below still has to verify both.
    if (
      feat.name === 'Mark of Detection' &&
      feat.source === 'EFA' &&
      references.length === 1 &&
      references[0] === 'detect magic|xphb'
    )
      references.push('detect poison and disease|xphb')
    const unlocks = leveled
      .filter((spell) => spell.level)
      .map((spell) => ({ reference: getSpellReferenceKey(spell.spellName), level: spell.level }))
    const cantrip = cantripGrant && getSpellReferenceKey(cantripGrant.spellName)
    // Message requires no save, attack or ability modifier. The printed ability
    // clause describes the prepared spell, and the native ability covers the group.
    const mentionsOnlyLeveledAbility =
      feat.name === 'Mark of Scribing' && feat.source === 'EFA' && cantrip === 'message|xphb'
    const delayedPrimary =
      !references.length && cantrip && unlocks.length === 1 ? unlocks[0] : undefined
    if (!references.length && !delayedPrimary) return
    const declaredReferences = [...references, ...unlocks.map((spell) => spell.reference)]
    if (cantrip) declaredReferences.push(cantrip)
    if (new Set(declaredReferences).size !== declaredReferences.length) return
    const rule: FixedFeatSpellRule = {
      kind: 'fixed-ability',
      abilities,
      references,
      prepared,
      ...(cantrip && { cantrip }),
      ...(unlocks.length && { unlocks }),
      ...(increased && { castingFromAbilityIncrease: true as const }),
    }
    const benefit = readFixedSpellBenefit(
      feat.entries,
      delayedPrimary ? { ...rule, references: [delayedPrimary.reference] } : rule,
      delayedPrimary?.level,
      delayedPrimary ? [] : unlocks,
      mentionsOnlyLeveledAbility,
    )
    if (benefit) return { ...rule, ...benefit }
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
  const cantrip = rule.cantrip && revised(rule.cantrip)
  const references = rule.references.map(revised)
  const targeting = rule.targeting && {
    ...rule.targeting,
    references: rule.targeting.references.map(revised),
  }
  const unlocks = rule.unlocks?.map(({ level, reference }) => ({
    level,
    reference: revised(reference),
  }))
  const changed =
    cantrip !== rule.cantrip ||
    references.some((reference, index) => reference !== rule.references[index]) ||
    unlocks?.some(({ reference }, index) => reference !== rule.unlocks?.[index].reference)
  return changed
    ? { ...feat, [revisedFixedSpell]: { ...rule, references, unlocks, cantrip, targeting } }
    : feat
}
