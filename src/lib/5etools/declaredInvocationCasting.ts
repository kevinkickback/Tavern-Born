import { toAbilityName } from '@/lib/calculations/abilityNames'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import type { OptionalFeatureLike } from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import { parseAdditionalSpellBlocks } from './additionalSpells'
import { optionalDeclarationObject as record } from './optionalClassDeclarationStructure'
import { parseSpellToken } from './spellTokens'

const qualified = '[^|#{}]+\\|[^|#{}]+'
const unmodified = '[^|#{}]+(?:\\|[^|#{}]+)?'
const unmodifiedSpell = new RegExp(`^${unmodified}$`)
const pactRitualLearning = new RegExp(
  `^You learn the \\{@spell (${unmodified})\\} spell and can cast it as a ritual\\. The spell doesn['’]t count against your number of spells known\\.$`,
)
const learning = new RegExp(
  `^You learn the \\{@spell (${qualified})\\} spell and can cast it as a \\{@action Magic\\|XPHB\\} action without expending a spell slot\\.( When you cast the spell, you summon (?:a|an) \\{@creature ${qualified}\\} familiar\\.)?$`,
)
const familiarForms = new RegExp(
  `^When you cast the spell, you choose one of the normal forms for your familiar or one of the following special forms: \\{@creature ${qualified}\\}(?:, \\{@creature ${qualified}\\})*, or \\{@creature ${qualified}\\} \\(see (?:appendix [A-Z]|"[^"()]+") for the familiar's stat block\\)\\.$`,
)
const familiarAttack =
  /^Additionally, when you take the \{@action Attack\|XPHB\} action, you can forgo one of your own attacks to allow your familiar to make one attack(?: of its own)? with its \{@variantrule Reaction\|XPHB\}\.$/
const daily = new RegExp(
  `^You can cast \\{@spell (${qualified})\\} without expending a spell slot\\. When you do, you summon (.+), and that [A-Z][a-z]+ becomes the target of the spell\\. Once you cast the spell in this way, you can't do so again until you finish a \\{@variantrule Long Rest\\|XPHB\\}\\.$`,
)
const creatureList = new RegExp(
  `^(?:a|an) \\{@creature ${qualified}\\}(?:(?:, (?:or )?| or )(?:a|an) \\{@creature ${qualified}\\})*$`,
)

/** A classic boon teaches the ritual listed in its schedule when both declarations agree. */
export function readDeclaredPactRitual(feature: OptionalFeatureLike) {
  const clause = feature.entries?.[0]
  const learned = typeof clause === 'string' ? pactRitualLearning.exec(clause) : null
  if (!learned || feature.additionalSpells?.length !== 1) return undefined

  const block = record(feature.additionalSpells[0])
  const ability = typeof block.ability === 'string' && toAbilityName(block.ability)
  const innate = record(block.innate)
  const schedule = record(innate._)
  const rituals = schedule.ritual
  if (
    !ability ||
    Object.keys(block).length !== 2 ||
    Object.keys(innate).length !== 1 ||
    Object.keys(schedule).length !== 1 ||
    !Array.isArray(rituals) ||
    rituals.length !== 1 ||
    typeof rituals[0] !== 'string' ||
    !unmodifiedSpell.test(rituals[0])
  )
    return undefined

  const reference = parseSpellToken(rituals[0]).name
  const printedReference = parseSpellToken(learned[1]).name
  if (reference && getSpellReferenceKey(reference) === getSpellReferenceKey(printedReference))
    return { ability, reference }
}

/** The schedule supplies a qualified spell and ability. The exact prose supplies the cast terms. */
export function readDeclaredInvocationCast(feature: OptionalFeatureLike | undefined) {
  if (
    !feature ||
    feature.featureType?.length !== 1 ||
    feature.featureType[0] !== 'EI' ||
    !Array.isArray(feature.additionalSpells) ||
    feature.additionalSpells.length !== 1 ||
    !Array.isArray(feature.entries) ||
    typeof feature.entries[0] !== 'string'
  )
    return undefined
  const [clause] = feature.entries
  const learned = learning.exec(clause)
  const limited = learned ? undefined : daily.exec(clause)
  const match = learned ?? limited
  if (!match || (limited && (feature.entries.length !== 1 || !creatureList.test(limited[2]))))
    return undefined
  const [, forms, attack] = feature.entries
  const choosesFamiliar =
    !!learned && !learned[2] && typeof forms === 'string' && familiarForms.test(forms)
  if (learned) {
    const rider = choosesFamiliar ? attack : forms
    const baseLength = choosesFamiliar ? 2 : 1
    if (
      feature.entries.length !== baseLength &&
      (feature.entries.length !== baseLength + 1 ||
        typeof rider !== 'string' ||
        !familiarAttack.test(rider))
    )
      return undefined
  }

  const raw = record(feature.additionalSpells[0])
  const ability = typeof raw.ability === 'string' && toAbilityName(raw.ability)
  const innate = record(raw.innate)
  if (!ability || Object.keys(raw).length !== 2 || Object.keys(innate).length !== 1)
    return undefined
  const schedule = innate._
  const rest = record(record(schedule).daily)
  const ritual = record(schedule).ritual
  // Some sources encode an out-of-slot familiar cast under ritual. The feature
  // text supplies its actual casting time and whether it teaches the spell.
  const tokens = learned ? (choosesFamiliar ? ritual : schedule) : rest['1']
  if (
    !Array.isArray(tokens) ||
    tokens.length !== 1 ||
    typeof tokens[0] !== 'string' ||
    !new RegExp(`^${qualified}$`).test(tokens[0]) ||
    (choosesFamiliar && Object.keys(record(schedule)).length !== 1) ||
    (limited && (Object.keys(record(schedule)).length !== 1 || Object.keys(rest).length !== 1))
  )
    return undefined
  const reference = match[1]
  if (getSpellReferenceKey(reference) !== getSpellReferenceKey(tokens[0])) return undefined
  try {
    const [block] = parseAdditionalSpellBlocks(feature.additionalSpells as AdditionalSpellBlock[])
    const [grant] = block.grants
    if (
      block.grants.length !== 1 ||
      grant.isCantrip ||
      grant.source !== 'innate' ||
      grant.dailyUses !== (limited ? 1 : undefined)
    )
      return undefined
    return {
      reference,
      ability,
      learned: !!learned,
      rules: choosesFamiliar ? `${clause} ${forms}` : clause,
    }
  } catch {
    return undefined
  }
}

/** Read a fixed spell grant and preserve the printed casting terms for the builder and PDF. */
export function readFixedInvocationSpell(feature: OptionalFeatureLike | undefined) {
  if (
    feature?.featureType?.length !== 1 ||
    feature.featureType[0] !== 'EI' ||
    feature.additionalSpells?.length !== 1 ||
    !Array.isArray(feature.entries) ||
    !feature.entries.every((entry) => typeof entry === 'string')
  )
    return undefined

  const block = record(feature.additionalSpells[0])
  const innate = record(block.innate)
  const schedule = innate._
  const daily = record(record(schedule).daily)
  const limited = !Array.isArray(schedule)
  const tokens = limited ? (daily['1e'] ?? daily['1']) : schedule
  if (
    Object.keys(block).length !== 1 ||
    Object.keys(innate).length !== 1 ||
    (limited && (Object.keys(record(schedule)).length !== 1 || Object.keys(daily).length !== 1)) ||
    !Array.isArray(tokens) ||
    tokens.length !== 1 ||
    typeof tokens[0] !== 'string' ||
    !/^[^|#{}]+(?:\|[^|#{}]+)?$/.test(tokens[0])
  )
    return undefined

  const rules = feature.entries.join(' ')
  const casts = [
    ...rules.matchAll(/\byou can (?:also )?cast (?:the (?:spell )?)?\{@spell ([^}]+)\}/gi),
  ]
  const reference = parseSpellToken(tokens[0]).name
  if (
    casts.length !== 1 ||
    getSpellReferenceKey(parseSpellToken(casts[0][1]).name) !== getSpellReferenceKey(reference) ||
    (limited ? !/long rest/i.test(rules) : !/without (?:expending|using) a spell slot/i.test(rules))
  )
    return undefined

  return { reference, limited, rules }
}

const slotFreeCastClause =
  /\byou can (?:also )?cast (?:the )?\{@spell [^}]+\}(?: at will,?| once(?: on yourself)?| spell, targeting a creature whose name is on the page,)? without (?:expending|using) a spell slot(?: and without using material components)?\./i

// The schedule supplies the exact spell. Verify that the printed cast terms fit the
// existing granted-cast display before projecting the spell and its original rules.
export function readNativeInvocationCast(feature: OptionalFeatureLike) {
  const cast = readFixedInvocationSpell(feature)
  if (!cast) return undefined
  const clause =
    /\byou can (?:also )?cast (?:the (?:spell )?)?\{@spell [^}]+\}(?: spell)?(?: on yourself)?( once)?( at will)?[,]? (using a warlock spell slot|without (?:expending|using) a spell slot)( and without using material components| or (?:using )?material components)?\./i.exec(
      cast.rules,
    )
  if (!clause) return undefined
  const [, once, atWill, slots, material] = clause
  const restores =
    /\b(?:can['’]t (?:do so again|cast (?:the spell |it )?(?:again(?: in this way)?|in this way again))|regain the ability to do so) (?:until|when) you finish a long rest\b/i
  const usesWarlockSlot = /^using /i.test(slots)
  if (
    (material && usesWarlockSlot) ||
    (cast.limited ? atWill || !restores.test(cast.rules) : !atWill || once || usesWarlockSlot)
  )
    return undefined
  return { reference: cast.reference, ignoresMaterial: !!material }
}
/** Either catalog field can identify a fixed grant while the other is unavailable. */
export function hasSupplementalInvocationSpellDeclaration(feature: OptionalFeatureLike) {
  if (
    feature.homebrewChoice ||
    !feature.source ||
    norm(feature.source) === 'xphb' ||
    !Array.isArray(feature.featureType) ||
    !feature.featureType.includes('EI')
  )
    return false
  const hasSchedule =
    Array.isArray(feature.additionalSpells) &&
    feature.additionalSpells.some((block) => {
      const schedule = record(record(block).innate)._
      return Array.isArray(schedule)
        ? schedule.some((value) => typeof value === 'string')
        : 'daily' in record(schedule)
    })
  const hasCastClause =
    Array.isArray(feature.entries) &&
    feature.entries.some((line) => typeof line === 'string' && slotFreeCastClause.test(line))
  return hasSchedule || hasCastClause
}

/** Extending a revised pool does not revive an invocation with a declared newer printing. */
export function readSupplementalInvocationCast(feature: OptionalFeatureLike | undefined) {
  if (
    !feature ||
    feature.homebrewChoice ||
    !feature.source ||
    norm(feature.source) === 'xphb' ||
    'reprintedAs' in feature
  )
    return undefined
  const cast = readFixedInvocationSpell(feature)
  const clause = cast?.rules.match(slotFreeCastClause)?.[0]
  if (!cast) return undefined
  if (readNativeInvocationCast(feature)) return cast
  if (!clause) return undefined
  if (
    cast.limited &&
    !(
      /\b(?:once\b[^.!?]*without (?:expending|using) a spell slot|once you do so)\b/i.test(
        cast.rules,
      ) &&
      /\b(?:regain the ability to do so when you finish|can't cast it in this way again until you finish) a long rest\b/i.test(
        cast.rules,
      )
    )
  )
    return undefined
  if (!cast.limited && !/\bat will\b/i.test(clause) && !/\bBook of Shadows\b/i.test(cast.rules))
    return undefined
  return cast
}
