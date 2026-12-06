import { getBardLoreSpellRule } from '@/lib/5etools/bardSpellSources'
import {
  getClassLevelSpellReplacement,
  getManagedClassSpellRule,
  isManagedClassSpellSlot,
} from '@/lib/5etools/classCastingRules'
import { getClassicSorcererReplacementRule } from '@/lib/5etools/classicSorcererBonusSpells'
import { getClericArcanaSpellRule } from '@/lib/5etools/clericArcanaSpells'
import { isArcaneDabblerSlot } from '@/lib/5etools/mysticArcaneDabbler'
import { ARCANE_DABBLER } from '@/lib/5etools/mysticFeatureIdentity'
import { getSavantSpellbookGain, getSavantSpellbookLabel } from '@/lib/5etools/savantSpellbookRules'
import {
  decodeSelectedFeatureSpellAddress,
  getInvocationRitualBookProducer,
  isSelectedClassicInvocationRitualSlot,
  isSelectedInvocationRitualSlot,
} from '@/lib/5etools/selectedFeatureSpellIdentity'
import { getSpellbookSpecialtyRule } from '@/lib/5etools/spellbookSpecialtyRules'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { makeSourceTag } from '@/lib/provenance/sourceLabels'
import type { SpellSourceTag } from '@/lib/provenance/types'
import type { CharacterClassEntry, SpellProfile } from '@/types/character'
import type { ManagedClassSpellChoice, ManagedClassSpellSlot } from '@/types/classCasting'

const MANAGED_CLASS_SPELL_PREFIX = 'class-spell-choice:'
export const isManagedClassSpellTag = (tag: { grantVariant?: string }) =>
  tag.grantVariant?.startsWith(MANAGED_CLASS_SPELL_PREFIX) === true
export const isPlainSpellIdentityPart = (value: unknown): value is string =>
  typeof value === 'string' && !!value.trim() && !/[|#{}]/u.test(value)
export const isPlainSpellReference = (reference: string) => {
  const parts = reference.split('|')
  return parts.length === 2 && parts.every(isPlainSpellIdentityPart)
}
export const managedClassSpellId = (slot: ManagedClassSpellSlot) =>
  MANAGED_CLASS_SPELL_PREFIX + encodeURIComponent(JSON.stringify(slot))

export function allowsManagedSpellListBypass(slot: ManagedClassSpellSlot): boolean {
  return (
    slot[1] !== 'class-spellbook-specialty' &&
    slot[1] !== 'subclass-spell-replacement' &&
    slot[1] !== 'class-level-spell-replacement' &&
    slot[1] !== 'feature-cantrip' &&
    slot[1] !== 'feature-prepared' &&
    !getSavantSpellbookGain(slot) &&
    !getClericArcanaSpellRule(slot) &&
    !getBardLoreSpellRule(slot)
  )
}

export const getManagedClassSpellDomain = (slot: ManagedClassSpellSlot) =>
  getClassLevelSpellReplacement(slot)?.domain ?? slot[1]

export function getClassLevelSpellReplacementGroup(slot: ManagedClassSpellSlot) {
  const replacement = getClassLevelSpellReplacement(slot)
  return (
    replacement &&
    JSON.stringify([slot[0].slice(1, 3), replacement.optionalTarget ?? replacement.domain, slot[3]])
  )
}

/** Thaumaturge and the classic Circle bonus share the parent class cantrip pool. */
export function managedClassSpellUniquenessGroup(slot: ManagedClassSpellSlot) {
  if (slot[1] === 'class-level-spell-replacement') return getClassLevelSpellReplacementGroup(slot)
  if (slot[1] === 'subclass-spell-replacement') return `${slot[2]}|${slot[3]}`
  if (
    slot[1] === 'class-arcanum' ||
    slot[1] === 'class-spellbook-specialty' ||
    slot[1] === 'feature-prepared'
  )
    return getInvocationRitualBookProducer(slot[2])
  if (
    slot[1] === 'feature-cantrip' &&
    !['classFeature', 'subclassFeature'].includes(
      decodeSelectedFeatureSpellAddress(slot[2])?.[1] ?? '',
    )
  )
    return slot[2]
  return null
}

/** Saved chronological intent for option lists. Commands still verify current authority. */
export function getManagedSpellChoicesAtGain(
  choices: readonly ManagedClassSpellChoice[],
  slot: ManagedClassSpellSlot,
) {
  const owned = choices.filter(
    (choice) => choice.slot[0][1] === slot[0][1] && choice.slot[0][2] === slot[0][2],
  )
  const prior = owned.filter(
    (choice) =>
      !choice.cleared &&
      choice.slot[1] === 'class-level-spell-replacement' &&
      choice.slot[3] < slot[3],
  )
  const sameGain = owned.flatMap((choice) => {
    if (choice.cleared || choice.slot[3] !== slot[3]) return []
    const swap = getClassLevelSpellReplacement(choice.slot)
    return swap ? [{ ...choice, slot: swap.acquisition }] : []
  })
  if (!prior.length) return [...owned, ...sameGain]
  const current = new Map(
    owned
      .filter(
        (choice) => choice.slot[1] !== 'class-level-spell-replacement' && choice.slot[3] <= slot[3],
      )
      .map((choice) => [managedClassSpellId(choice.slot), choice]),
  )
  for (const choice of prior.sort((a, b) => a.slot[3] - b.slot[3])) {
    const replacement = getClassLevelSpellReplacement(choice.slot)
    if (!replacement) continue
    const id = managedClassSpellId(replacement.acquisition)
    const before = current.get(id)
    if (
      before &&
      getSpellReferenceKey(before.target.name, before.target.source) === replacement.outgoing
    )
      current.set(id, { ...choice, slot: before.slot })
  }
  return [...current.values(), ...sameGain]
}

export const getManagedClassSpellFeatureLabel = (slot: ManagedClassSpellSlot) => {
  if (slot[1] === 'class-level-spell-replacement') {
    const replacement = getClassLevelSpellReplacement(slot)
    if (replacement?.optionalTarget)
      return replacement.optionalTarget
        .split('|')[1]
        ?.replace(/\b[a-z]/g, (letter) => letter.toUpperCase())
    const domain = replacement?.domain
    return domain === 'class-cantrip'
      ? 'Replace a cantrip'
      : domain === 'class-arcanum'
        ? 'Replace a Mystic Arcanum spell'
        : 'Replace a spell'
  }
  if (slot[1] === 'subclass-spell-replacement') return getClassicSorcererReplacementRule(slot)?.name
  if (isArcaneDabblerSlot(slot)) return ARCANE_DABBLER
  if (isSelectedInvocationRitualSlot(slot))
    return decodeSelectedFeatureSpellAddress(slot[2])?.[2].replace(/\b[a-z]/g, (letter) =>
      letter.toUpperCase(),
    )
  if (slot[1] === 'class-spellbook-specialty') return getSpellbookSpecialtyRule(slot)?.name
  if (slot[1] !== 'class-arcanum')
    return (
      getBardLoreSpellRule(slot)?.name ??
      getClericArcanaSpellRule(slot)?.name ??
      getSavantSpellbookLabel(slot)
    )
  const declaration = getManagedClassSpellRule(slot)?.rule.declaration
  return declaration?.target.split('|')[1]?.replace(/\b[a-z]/g, (letter) => letter.toUpperCase())
}

export function decodeManagedClassSpellId(value: string): ManagedClassSpellSlot | undefined {
  if (!value.startsWith(MANAGED_CLASS_SPELL_PREFIX)) return undefined
  try {
    const slot = JSON.parse(decodeURIComponent(value.slice(MANAGED_CLASS_SPELL_PREFIX.length)))
    return isManagedClassSpellSlot(slot) && managedClassSpellId(slot) === value ? slot : undefined
  } catch {
    return undefined
  }
}

export function isManagedClassSpellProfile(slot: ManagedClassSpellSlot, profile: SpellProfile) {
  return (
    profile.type === 'class' &&
    normalizeOwnerIdentity(profile.className) === slot[0][1] &&
    normalizeOwnerIdentity(profile.classSource) === slot[0][2]
  )
}

export function getManagedClassSpellOwnerEntry(
  slot: ManagedClassSpellSlot,
  entries: readonly CharacterClassEntry[],
) {
  const owner = slot[0]
  const found = entries.filter(
    (entry) =>
      normalizeOwnerIdentity(entry.name) === owner[1] &&
      normalizeOwnerIdentity(entry.source) === owner[2] &&
      (owner[0] === 'class' ||
        (normalizeOwnerIdentity(entry.subclass) === owner[3] &&
          normalizeOwnerIdentity(entry.subclassSource) === owner[4])),
  )
  return found.length === 1 ? found[0] : undefined
}

export function makeManagedClassSpellTag(
  choice: ManagedClassSpellChoice,
  entry?: CharacterClassEntry,
  featureName?: string,
): SpellSourceTag {
  const [owner] = choice.slot
  const name = owner[0] === 'class' ? (entry?.name ?? owner[1]) : (entry?.subclass ?? owner[3])
  const source =
    owner[0] === 'class' ? (entry?.source ?? owner[2]) : (entry?.subclassSource ?? owner[4])
  return {
    ...makeSourceTag(owner[0], name, 'choice', source),
    ...(choice.slot[1] === 'feature-cantrip' ||
    choice.slot[1] === 'subclass-spell-replacement' ||
    isSelectedInvocationRitualSlot(choice.slot) ||
    isArcaneDabblerSlot(choice.slot) ||
    choice.slot[1] === 'class-arcanum' ||
    getBardLoreSpellRule(choice.slot) ||
    getClericArcanaSpellRule(choice.slot) ||
    getSavantSpellbookLabel(choice.slot)
      ? {
          label:
            featureName ??
            getManagedClassSpellFeatureLabel(choice.slot) ??
            decodeSelectedFeatureSpellAddress(choice.slot[2])?.[2] ??
            name,
        }
      : {}),
    grantVariant: managedClassSpellId(choice.slot),
    grantSource: choice.target.source,
    spellGrantedAtLevel: choice.slot[3],
    spellAttributionMode: 'exact',
  }
}

export function matchesManagedClassSpellTag(
  choice: ManagedClassSpellChoice,
  name: string,
  tag: SpellSourceTag,
) {
  const [owner] = choice.slot
  return (
    !choice.cleared &&
    !isSelectedClassicInvocationRitualSlot(choice.slot) &&
    tag.grantVariant === managedClassSpellId(choice.slot) &&
    tag.sourceType === owner[0] &&
    normalizeOwnerIdentity(tag.sourceName) === (owner[0] === 'class' ? owner[1] : owner[3]) &&
    normalizeOwnerIdentity(tag.sourceRef) === (owner[0] === 'class' ? owner[2] : owner[4]) &&
    (choice.slot[1] === 'class-arcanum' ||
    choice.slot[1] === 'subclass-spell-replacement' ||
    isSelectedInvocationRitualSlot(choice.slot) ||
    isArcaneDabblerSlot(choice.slot) ||
    getBardLoreSpellRule(choice.slot) ||
    getClericArcanaSpellRule(choice.slot) ||
    getSavantSpellbookLabel(choice.slot)
      ? normalizeOwnerIdentity(tag.label) ===
        normalizeOwnerIdentity(getManagedClassSpellFeatureLabel(choice.slot))
      : choice.slot[1] === 'feature-cantrip'
        ? normalizeOwnerIdentity(tag.label) ===
          decodeSelectedFeatureSpellAddress(choice.slot[2])?.[2]
        : tag.label === tag.sourceName) &&
    tag.grantType === 'choice' &&
    tag.spellGrantedAtLevel === choice.slot[3] &&
    tag.spellAttributionMode === 'exact' &&
    !!tag.grantSource &&
    isPlainSpellIdentityPart(tag.grantSource) &&
    getSpellReferenceKey(name, tag.grantSource) ===
      getSpellReferenceKey(choice.target.name, choice.target.source)
  )
}
