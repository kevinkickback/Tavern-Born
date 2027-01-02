import { normalizedChoiceIdPart } from '@/lib/5etools/classChoiceId'
import { isSkilledFeatTarget } from '@/lib/5etools/featSkillRules'
import { exactStartingItemUid } from '@/lib/5etools/startingEquipmentIdentity'
import { normalizeAbilityName } from '@/lib/calculations/abilityScores'
import {
  formatSpellReference,
  getSpellReferenceKey,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import {
  getFeatSelectionKey,
  isEarnedFeatOwner,
  isFeatSetupHistoryOwner,
  isOriginFeatHistoryOwner,
} from '@/lib/provenance/featSelectionIdentity'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'
import type {
  FeatSetupHistoryChange,
  PendingFeatSetupHistoryEntry,
  PendingPlayerHistoryEntry,
} from '@/types/characterHistory'
import { getClassAdvancementHistorySlot } from './characterFeatHistory'
import { classLevelGainKey } from './classLevelGainHistory'
import { type FeatOptionTarget, getFeatOptionOwnerKey } from './commands/featCommandIdentity'
import { getFeatOptionEarnedGains } from './featOptionProgression'
import { getResilientSaveGrant } from './featProficiencyChoices'
import { getFeatSetupOwners, resolveFeatSetupOwner } from './featSetupOwners'
import { sameSkilledToolChoices } from './featSkillSelections'
import { isPlainSpellReference } from './managedClassSpellIdentity'

type Address = Pick<FeatSetupHistoryChange, 'feat' | 'owner' | 'origin' | 'slot'>
type SetupOwner = NonNullable<ReturnType<typeof resolveFeatSetupOwner>>
type Options = FeatSetupHistoryChange['before']

export function matchesClassFeatSetupSlot(owner: string, slot: FeatSetupHistoryChange['slot']) {
  if (!slot || slot.epicBoonTarget) return false
  const choiceId = owner.slice('class:'.length)
  const parts =
    /^class:([a-z0-9-]+)\|([a-z0-9-]+)(?:\|subclass:[a-z0-9-]+\|[a-z0-9-]+)?\|choice:[a-z0-9-]+\|([1-9]\d*)$/.exec(
      choiceId,
    )
  return (
    !!parts &&
    parts[1] === normalizedChoiceIdPart(slot.name) &&
    parts[2] === normalizedChoiceIdPart(slot.source) &&
    Number(parts[3]) <= slot.level
  )
}

function featAddress(character: Character, target: SetupOwner['target']): Address | undefined {
  const key = getFeatOptionOwnerKey(target)
  if (!key) return
  const owner = key.startsWith('fixed:') ? normalizeOwnerIdentity(key) : key
  if (!isFeatSetupHistoryOwner(owner)) return
  const feat = { name: target.name, source: target.source }
  const slot =
    owner === 'selection:ordinary' || isEarnedFeatOwner(owner) || owner.startsWith('class:')
      ? getClassAdvancementHistorySlot(target, target.classLevel)
      : undefined
  if (owner.startsWith('class:') && !matchesClassFeatSetupSlot(owner, slot)) return
  const base = { feat, owner, ...(slot && { slot }) }
  if (!target.provenanceChoiceId) return base
  const matches = character.provenance.choices.filter(
    ({ id, domain }) => domain === 'feats' && id === target.provenanceChoiceId,
  )
  if (matches.length !== 1) return
  const { sourceType, sourceName, sourceRef } = matches[0].sourceTag
  if (
    (sourceType !== 'race' && sourceType !== 'subrace' && sourceType !== 'background') ||
    !sourceName.trim() ||
    !sourceRef?.trim()
  )
    return
  const { race, raceSource } = character
  if (sourceType === 'subrace' && (!race.trim() || !raceSource?.trim())) return
  const printing = { name: sourceName, source: sourceRef }
  const origin: FeatSetupHistoryChange['origin'] =
    sourceType === 'subrace'
      ? { ...printing, type: 'subrace', parent: { name: race, source: raceSource ?? '' } }
      : { ...printing, type: sourceType }
  return isOriginFeatHistoryOwner(owner, origin) ? { ...base, origin } : undefined
}

export function featSetupHistoryAddress({ feat, owner, origin, slot }: Address) {
  return JSON.stringify([
    normalizeOwnerIdentity(feat.name),
    normalizeOwnerIdentity(feat.source),
    owner,
    origin?.type,
    normalizeOwnerIdentity(origin?.name),
    normalizeOwnerIdentity(origin?.source),
    ...(origin?.type === 'subrace'
      ? [normalizeOwnerIdentity(origin.parent.name), normalizeOwnerIdentity(origin.parent.source)]
      : []),
    normalizeOwnerIdentity(slot?.name),
    normalizeOwnerIdentity(slot?.source),
    slot?.level,
    slot?.epicBoonTarget,
  ])
}

function optionsValue(options: FeatOptionSelections = {}): Options {
  const names = (values?: string[]) =>
    [...new Set(values?.map(normalizeKey).filter(Boolean))].sort()
  const exactSpells = (refs?: string[]) =>
    [
      ...new Map(
        refs
          ?.filter(isSourceQualifiedSpellReference)
          .map((ref) => formatSpellReference(ref))
          .filter(isPlainSpellReference)
          .map((ref) => [getSpellReferenceKey(ref), ref] as const),
      ),
    ]
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([, ref]) => ref)
  const spells = exactSpells(options.spells)
  const ritualBookSpells = exactSpells(options.ritualBookSpells)
  const skills = names(options.skills)
  const languages = names(options.languages)
  const tools = names(options.tools)
  const weapons = [...new Set(options.weapons?.map((ref) => getSpellReferenceKey(ref)))].sort()
  const weaponMastery = options.weaponMastery && exactStartingItemUid(options.weaponMastery)
  const abilityScore = options.abilityScore && normalizeAbilityName(options.abilityScore)
  const spellcastingClass = normalizeOwnerIdentity(options.spellcastingClass)
  const optionalFeature = normalizeOwnerIdentity(options.optionalFeature)
  const optionalFeatures = exactSpells(options.optionalFeatures)
  const optionalFeatureFollowUps = options.optionalFeatureFollowUps?.flatMap(
    ({ parent, choices, ability, copiedRituals }) => {
      if (!isPlainSpellReference(parent)) return []
      const refs = exactSpells(choices)
      const copies = exactSpells(copiedRituals)
      return refs.length
        ? [
            {
              parent: formatSpellReference(parent),
              choices: refs,
              ability,
              ...(copies.length && { copiedRituals: copies }),
            },
          ]
        : []
    },
  )
  const expertiseSkill = normalizeKey(options.expertiseSkill)
  const homebrewSpellSelections = options.homebrewSpellSelections && {
    activeBlock: options.homebrewSpellSelections.activeBlock,
    blocks: options.homebrewSpellSelections.blocks
      .map((block) => ({
        ...block,
        choices: block.choices
          .map((choice) => ({ ...choice, spells: exactSpells(choice.spells) }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  }
  return {
    ...(homebrewSpellSelections && { homebrewSpellSelections }),
    ...(spellcastingClass && { spellcastingClass }),
    ...(options.spellListOwner && { spellListOwner: options.spellListOwner }),
    ...(options.spellcastingAbility && { spellcastingAbility: options.spellcastingAbility }),
    ...(options.featVariant && { featVariant: normalizeOwnerIdentity(options.featVariant) }),
    ...(spells.length && { spells }),
    ...(ritualBookSpells.length && { ritualBookSpells }),
    ...(skills.length && { skills }),
    ...(languages.length && { languages }),
    ...(tools.length && { tools }),
    ...(weapons.length && { weapons }),
    ...(weaponMastery && { weaponMastery: `${weaponMastery.name}|${weaponMastery.source}` }),
    ...(abilityScore && { abilityScore }),
    ...(optionalFeature && { optionalFeature }),
    ...(optionalFeatures.length && { optionalFeatures }),
    ...(optionalFeatureFollowUps?.length && { optionalFeatureFollowUps }),
    ...(options.maneuverAbility && { maneuverAbility: options.maneuverAbility }),
    ...(expertiseSkill && { expertiseSkill }),
  }
}

export function sameFeatHistoryOptions(before: Options, after: Options) {
  return (
    JSON.stringify({
      ...before,
      spells: before.spells?.map((ref) => getSpellReferenceKey(ref)),
      ritualBookSpells: before.ritualBookSpells?.map((ref) => getSpellReferenceKey(ref)),
      weaponMastery: before.weaponMastery && getSpellReferenceKey(before.weaponMastery),
      optionalFeatures: before.optionalFeatures?.map((ref) => getSpellReferenceKey(ref)),
    }) ===
    JSON.stringify({
      ...after,
      spells: after.spells?.map((ref) => getSpellReferenceKey(ref)),
      ritualBookSpells: after.ritualBookSpells?.map((ref) => getSpellReferenceKey(ref)),
      weaponMastery: after.weaponMastery && getSpellReferenceKey(after.weaponMastery),
      optionalFeatures: after.optionalFeatures?.map((ref) => getSpellReferenceKey(ref)),
    })
  )
}

export function describeFeatSetupHistory(
  previous: Character,
  next: Character,
  target: FeatOptionTarget,
  feats: readonly Feat5e[],
  selections?: { before: FeatOptionSelections; after: FeatOptionSelections },
): FeatSetupHistoryChange | undefined {
  const key = getFeatSelectionKey(target)
  const printings = feats.filter((feat) => getFeatSelectionKey(feat) === key)
  const opening = resolveFeatSetupOwner(previous, printings, target)
  const closing = resolveFeatSetupOwner(next, printings, target)
  if (!opening || !closing) return
  if (isSkilledFeatTarget(target) && sameSkilledToolChoices(opening.options, closing.options))
    return
  const original = featAddress(previous, opening.target)
  const address = featAddress(next, closing.target)
  if (
    !original ||
    !address ||
    featSetupHistoryAddress(original) !== featSetupHistoryAddress(address)
  )
    return
  const before = optionsValue(selections?.before ?? opening.options)
  const after = optionsValue(selections?.after ?? closing.options)
  if (getResilientSaveGrant(previous, opening.target, before.abilityScore))
    before.savingThrow = before.abilityScore
  if (getResilientSaveGrant(next, closing.target, after.abilityScore))
    after.savingThrow = after.abilityScore
  if (!sameFeatHistoryOptions(before, after))
    return { ...address, ownerLabel: closing.label, before, after }
}

export function captureFeatSetupHistory(
  change?: FeatSetupHistoryChange,
): PendingFeatSetupHistoryEntry[] {
  return change
    ? [
        {
          ...change,
          kind: 'feat-setup',
          actor: 'player',
          id: crypto.randomUUID(),
          operationId: crypto.randomUUID(),
          at: new Date().toISOString(),
        },
      ]
    : []
}

export function captureFeatOptionProgressionHistory(previous: Character, next: Character) {
  const beforeOwners = new Map(
    getFeatSetupOwners(previous, []).map((owner) => [owner.focusKey, owner]),
  )
  const previousGains = getFeatOptionEarnedGains(previous)
  return getFeatSetupOwners(next, []).flatMap((owner) => {
    const beforeOptions = beforeOwners.get(owner.focusKey)?.options
    const address = featAddress(next, owner.target)
    if (!address) return []
    const groups = [
      ['spells', 'magicInitiateReplacements'],
      ['spells', 'featSpellReplacements'],
      ['optionalFeatures', 'optionalFeatureReplacements'],
    ] as const
    return groups.flatMap(([field, replacementField]) => {
      const past = [...(beforeOptions?.[replacementField] ?? [])].sort(
        (left, right) =>
          (previousGains.get(classLevelGainKey(left))?.characterLevel ?? 0) -
          (previousGains.get(classLevelGainKey(right))?.characterLevel ?? 0),
      )
      const current = owner.options?.[replacementField] ?? []
      const before = new Set(past.map(classLevelGainKey))
      const after = new Set(current.map(classLevelGainKey))
      const changes = [
        ...current
          .filter((row) => !before.has(classLevelGainKey(row)))
          .map((row) => ({ row, removed: false })),
        ...past
          .filter((row) => !after.has(classLevelGainKey(row)))
          .map((row) => ({ row, removed: true })),
      ]
      return changes.flatMap(({ row, removed }) => {
        const incoming = 'followUp' in row ? row.followUp : undefined
        const previousFollowUp = (
          removed
            ? past.slice(
                0,
                past.findIndex((candidate) => candidate === row),
              )
            : [...past]
        )
          .reverse()
          .find((previous) => getSpellReferenceKey(previous.to) === getSpellReferenceKey(row.from))
        const outgoing =
          previousFollowUp && 'followUp' in previousFollowUp
            ? previousFollowUp.followUp
            : beforeOptions?.optionalFeatureFollowUps?.find(
                ({ parent }) => getSpellReferenceKey(parent) === getSpellReferenceKey(row.from),
              )
        const from = {
          [field]: [row.from],
          ...(outgoing && { optionalFeatureFollowUps: [outgoing] }),
        }
        const to = { [field]: [row.to], ...(incoming && { optionalFeatureFollowUps: [incoming] }) }
        return captureFeatSetupHistory({
          ...address,
          ownerLabel: owner.label,
          before: removed ? to : from,
          after: removed ? from : to,
        })
      })
    })
  })
}

export function retainCreatorFeatSetupHistory(
  events: readonly PendingPlayerHistoryEntry[],
  character: Character,
) {
  if (!events.some(({ kind }) => kind === 'feat-setup')) return events
  const active = new Set(
    getFeatSetupOwners(character, []).flatMap(({ target }) => {
      const address = featAddress(character, target)
      return address ? [featSetupHistoryAddress(address)] : []
    }),
  )
  return events.filter(
    (event) => event.kind !== 'feat-setup' || active.has(featSetupHistoryAddress(event)),
  )
}
