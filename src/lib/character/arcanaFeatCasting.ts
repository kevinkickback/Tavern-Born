import {
  ARCANA_CASTING_ABILITIES,
  getArcanaCastingFeatRule,
  getWarlikeFamiliarSpellRule,
  hasArcaneWarriorReplacementRule,
  isArcanaCastingFeat,
  isArcaneWarrior,
  isWarlikeFamiliar,
} from '@/lib/5etools/arcanaFeatSpellRules'
import { findClassReference } from '@/lib/5etools/classReference'
import { getCurrentSelectedClass } from '@/lib/5etools/earnedClassFeatureSource'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { hasUniqueSpellRouteSource } from '@/lib/5etools/spellRouteSources'
import { resolveCurrentOriginFeatChoicePool } from '@/lib/calculations/featChoices'
import { getASILevelsFromClass } from '@/lib/calculations/gameRules'
import {
  getSpellReferenceKey,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import { removeUnsupportedSpecialSpells } from '@/lib/calculations/spellOwnership'
import { isExactOriginFeatChoice } from '@/lib/provenance/featSelectionIdentity'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'
import type { ArcaneWarriorCantripReplacement } from '@/types/feat'
import type { ClassicBackgroundFeatCasting } from './classicBackgroundFeatSpells'
import { hasCurrentClassSpellListRoute } from './classSpellAuthority'
import {
  type FeatOptionTarget,
  getFeatOptionGrantName,
  getFeatOptionOwnerKey,
  getFeatSelectionKey,
  isSameGrantSource,
} from './commands/featCommandIdentity'
import { getEffectiveClassChoiceFeatureRoutes } from './effectiveClassChoiceFeatures'
import { getFeatClassSlot } from './featClassSlot'
import { getCurrentOriginFeatGrants } from './featPrerequisiteEvidence'
import { getFeatSetupOwners, resolveFeatSetupOwner } from './featSetupOwners'
import { createFeatSpellMatcher } from './featSpellChoices'

export function isArcanaFeatCastingTarget(target: FeatOptionTarget) {
  return !!getFeatOptionOwnerKey(target) && isArcanaCastingFeat(target.name, target.source)
}

export function isArcanaFeatSpellListOption(character: Character, spell: Spell5e, classes: string) {
  return (
    !spell.sourceIdentityConflict &&
    hasUniqueSpellRouteSource(spell) &&
    classes
      .split(';')
      .some((name) =>
        hasCurrentClassSpellListRoute(
          character,
          { name, source: 'XPHB', levels: 1 },
          spell,
          {},
          { directOnly: true, allowOptional: false },
        ),
      )
  )
}

export function hasCurrentArcanaFeatOwner(
  character: Character,
  target: FeatOptionTarget,
  feats: readonly Feat5e[],
  lookups?: EntityLookupSet,
) {
  if (!lookups || character.originSystem !== '2024' || !getFeatOptionOwnerKey(target)) return false
  const owner = resolveFeatSetupOwner(character, feats, target)
  if (!owner?.data) return false
  const inherited = getWarlikeFamiliarSpellRule(owner.data)
  if (!inherited && !getArcanaCastingFeatRule(owner.data)) return false
  const { provider } = owner
  const key = getFeatSelectionKey(target)
  if (target.classFeatChoiceId)
    return getEffectiveClassChoiceFeatureRoutes(
      character,
      lookups.classChoiceFeatureCatalogs,
    ).selectedOptions.some(
      ({ selection, option }) =>
        selection.choiceId === target.classFeatChoiceId &&
        option.entityType === 'feat' &&
        getFeatSelectionKey(option) === key,
    )
  if (provider || target.provenanceChoiceId) {
    const origin = getCurrentOriginFeatGrants(character, lookups)
    if (provider)
      return (origin.feats[normalizeKey(target.name)] ?? []).some(
        (tag) =>
          tag.grantType === 'fixed' &&
          normalizeOwnerIdentity(tag.grantSource) ===
            normalizeOwnerIdentity(provider.grantSource) &&
          isSameGrantSource(tag, provider),
      )
    const matches = ({ id, domain }: { id: string; domain: string }) =>
      domain === 'feats' && id === target.provenanceChoiceId
    const [saved, ...otherSaved] = character.provenance.choices.filter(matches)
    const [current, ...otherCurrent] = origin.choices.filter(matches)
    return (
      !!saved &&
      !otherSaved.length &&
      !!current &&
      !otherCurrent.length &&
      isSameGrantSource(saved.sourceTag, current.sourceTag) &&
      saved.selectedRefs?.length === saved.selected.length &&
      saved.selected.some((name) => normalizeKey(name) === normalizeKey(target.name)) &&
      saved.selected.length <= current.chooseCount &&
      resolveCurrentOriginFeatChoicePool(
        [owner.data],
        isExactOriginFeatChoice(current) ? saved : current,
        character,
        Object.values(lookups.backgroundsByKey ?? {}),
      ).eligibleFeats.length === 1
    )
  }
  if (target.selectionKind === 'bonus') return true
  const slot = getFeatClassSlot(owner.target)
  const entry =
    slot &&
    findClassReference(
      { name: slot.className, source: slot.classSource },
      character.classProgression,
    )
  return (
    target.selectionKind === 'ordinary' &&
    !!slot &&
    !!entry &&
    entry.levels >= slot.classLevel &&
    getASILevelsFromClass(
      getCurrentSelectedClass(character, entry, lookups.classChoiceFeatureCatalogs),
    ).includes(slot.classLevel)
  )
}

function resolveArcanaFixedSpell(
  reference: string,
  level: number,
  lookup: EntityLookupSet['spellsByKey'],
) {
  const spell = resolveSpellReference(reference, lookup ?? {})
  if (
    spell &&
    !spell.sourceIdentityConflict &&
    hasUniqueSpellRouteSource(spell) &&
    getSpellReferenceKey(spell.name, spell.source) === reference &&
    spell.level === level
  )
    return spell
}

export function isArcanaFixedSpellMissing(feat: Feat5e, lookups?: EntityLookupSet) {
  const rule = getArcanaCastingFeatRule(feat)
  return (
    !!rule &&
    rule.kind !== 'choice' &&
    !resolveArcanaFixedSpell(rule.reference, rule.kind === 'prepared' ? 1 : 0, lookups?.spellsByKey)
  )
}

function readArcanaCastingAbility(options?: FeatOptionSelections, warrior = false) {
  if (
    !options ||
    Object.keys(options).some(
      (key) =>
        key !== 'spellcastingAbility' &&
        key !== 'spells' &&
        !(warrior && key === 'arcaneWarriorReplacements'),
    )
  )
    return
  return ARCANA_CASTING_ABILITIES.find((score) => score === options.spellcastingAbility)
}

function arcaneLevelKey(
  gain: Pick<ArcaneWarriorCantripReplacement, 'className' | 'classSource' | 'classLevel'>,
) {
  return JSON.stringify([gain.className, gain.classSource, gain.classLevel])
}

export function retainArcaneWarriorReplacements(
  options: FeatOptionSelections | undefined,
  gains: NonNullable<Character['hitPointGains']>,
) {
  if (!options?.arcaneWarriorReplacements?.length) return options
  const { arcaneWarriorReplacements: stored, ...base } = options
  const earned = new Set(gains.map(arcaneLevelKey))
  const retained = stored.filter((row) => earned.has(arcaneLevelKey(row)))
  if (retained.length === stored.length) return options
  return retained.length ? { ...base, arcaneWarriorReplacements: retained } : base
}

function replayArcaneWarriorCantrips(
  character: Character,
  options: FeatOptionSelections,
  eligible: (reference: string) => boolean,
) {
  const initial = options.spells ?? []
  if (
    initial.length !== 2 ||
    initial.some((reference) => !isSourceQualifiedSpellReference(reference)) ||
    getSpellReferenceKey(initial[0]) === getSpellReferenceKey(initial[1])
  )
    return { available: [], current: false }
  const selections = [...initial]
  let available = selections.every(eligible) ? [...selections] : []
  const byGain = new Map(
    options.arcaneWarriorReplacements?.map((row) => [arcaneLevelKey(row), row]),
  )
  const gains = [...(character.hitPointGains ?? [])].sort(
    (a, b) => a.characterLevel - b.characterLevel,
  )
  for (const gain of gains) {
    const current = findClassReference(
      { name: gain.className, source: gain.classSource },
      character.classProgression,
    )
    const replacement = byGain.get(arcaneLevelKey(gain))
    if (
      !current ||
      current.levels < gain.classLevel ||
      !replacement ||
      !isSourceQualifiedSpellReference(replacement.from) ||
      !isSourceQualifiedSpellReference(replacement.to)
    )
      continue
    const from = getSpellReferenceKey(replacement.from)
    const to = getSpellReferenceKey(replacement.to)
    const slot = selections.findIndex((reference) => getSpellReferenceKey(reference) === from)
    if (slot < 0 || selections.some((reference) => getSpellReferenceKey(reference) === to)) continue
    selections[slot] = replacement.to
    if (selections.every(eligible)) available = [...selections]
  }
  return { available, current: selections.every(eligible) }
}

export function resolveArcanaFeatCasting(
  character: Character,
  feat: Feat5e,
  options: FeatOptionSelections | undefined,
  lookups?: EntityLookupSet,
) {
  const rule = getArcanaCastingFeatRule(feat)
  const warrior = hasArcaneWarriorReplacementRule(feat)
  const ability = readArcanaCastingAbility(options, warrior)
  if (!rule || !options || !ability) return
  const selected = options.spells ?? []
  const lookup = lookups?.spellsByKey ?? {}
  if (rule.kind === 'choice') {
    const matches = createFeatSpellMatcher(rule.filter, (spell, classes) =>
      isArcanaFeatSpellListOption(character, spell, classes),
    )
    const eligible = (ref: string) => {
      const spell = isSourceQualifiedSpellReference(ref) && resolveSpellReference(ref, lookup)
      return !!spell && matches(spell)
    }
    const replacement = warrior && replayArcaneWarriorCantrips(character, options, eligible)
    const cantrips = replacement ? replacement.available : selected
    if (
      cantrips.length !== rule.count ||
      new Set(cantrips.map((ref) => getSpellReferenceKey(ref))).size !== rule.count ||
      (!warrior && cantrips.some((ref) => !eligible(ref)))
    )
      return
    return {
      ability,
      cantrips,
      preparedSpells: [] as string[],
      canReplace: !!replacement && replacement.current,
    }
  }
  const spell = resolveArcanaFixedSpell(rule.reference, rule.kind === 'prepared' ? 1 : 0, lookup)
  if (selected.length || !spell) return
  const reference = `${spell.name}|${spell.source}`
  return {
    ability,
    cantrips: rule.kind === 'cantrip' ? [reference] : [],
    preparedSpells: rule.kind === 'prepared' ? [reference] : [],
  }
}

export function getArcaneWarriorReplacementOptions(character: Character, lookups: EntityLookupSet) {
  const ownsWarrior = (feat: { name: string; source?: string }) =>
    isArcaneWarrior(feat.name, feat.source)
  if (
    !character.specialFeats?.some(ownsWarrior) &&
    !character.classFeatChoices?.some((choice) => choice.feats.some(ownsWarrior))
  )
    return []
  const feats = (lookups.featExpertiseFeats ?? Object.values(lookups.featsByKey ?? {})).filter(
    ownsWarrior,
  )
  if (!feats.length) return []
  const owners = getFeatSetupOwners(character, feats).flatMap(
    ({ target, data, options, label }) => {
      if (
        !(target.classFeatChoiceId || target.selectionKind === 'bonus') ||
        !data ||
        !options ||
        !hasArcaneWarriorReplacementRule(data) ||
        !hasCurrentArcanaFeatOwner(character, target, feats, lookups)
      )
        return []
      const casting = resolveArcanaFeatCasting(character, data, options, lookups)
      return casting?.canReplace ? [{ target, options, label, cantrips: casting.cantrips }] : []
    },
  )
  if (!owners.length) return []
  const wizardCantrips = Object.values(lookups.spellsByKey ?? {}).flatMap((spell) =>
    spell.level === 0 && isArcanaFeatSpellListOption(character, spell, 'Wizard')
      ? [`${spell.name}|${spell.source}`]
      : [],
  )
  return owners.flatMap((owner) => {
    const used = new Set(owner.cantrips.map((reference) => getSpellReferenceKey(reference)))
    const incoming = wizardCantrips.filter(
      (reference) => !used.has(getSpellReferenceKey(reference)),
    )
    return incoming.length ? [{ ...owner, incoming }] : []
  })
}

export function projectArcanaFeatSpells(
  character: Character,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
) {
  const castings: ClassicBackgroundFeatCasting[] = []
  const hasArcanaSpell = (name?: string, source?: string) =>
    isArcanaCastingFeat(name, source) || isWarlikeFamiliar(name, source)
  const arcana = feats.filter((feat) => hasArcanaSpell(feat.name, feat.source))
  const owners = getFeatSetupOwners(character, arcana).filter(
    ({ data, target }) => data && hasCurrentArcanaFeatOwner(character, target, arcana, lookups),
  )
  const knownFriendAbilities = new Set(
    owners.flatMap(({ target, options }) => {
      if (
        getFeatSelectionKey(target) !==
          getFeatSelectionKey({ name: 'Familiar Friend', source: 'AU' }) ||
        options?.spells?.length
      )
        return []
      const ability = readArcanaCastingAbility(options)
      return ability ? [ability] : []
    }),
  )
  const [friendAbility] = knownFriendAbilities.size === 1 ? knownFriendAbilities : []
  for (const { target, data, options } of owners) {
    if (!data) continue
    const inherited = getWarlikeFamiliarSpellRule(data)
    const grantedSpell =
      inherited &&
      friendAbility &&
      resolveArcanaFixedSpell(inherited.reference, inherited.level, lookups.spellsByKey)
    const casting = inherited
      ? grantedSpell &&
        friendAbility && {
          ability: friendAbility,
          cantrips: [],
          preparedSpells: [`${grantedSpell.name}|${grantedSpell.source}`],
        }
      : resolveArcanaFeatCasting(character, data, options, lookups)
    if (!casting) continue
    const { ability, cantrips, preparedSpells } = casting
    const id = `feat:${getFeatSelectionKey(target)}:${getFeatOptionOwnerKey(target)}`
    if (castings.some((entry) => entry.profile.id === id)) continue
    castings.push({
      source: data.source,
      profile: {
        id,
        type: 'special',
        label: data.name,
        castingAbility: ability,
        cantrips,
        spellsKnown: [],
        preparedSpells,
        alwaysPreparedSpells: preparedSpells,
        fixedSpells: [...cantrips, ...preparedSpells],
      },
      spellUses: preparedSpells.map((reference) => ({
        reference,
        allowsSpellSlots: true,
        note: inherited
          ? 'Cast once per long rest without a spell slot. You can also cast it using a spell slot of the appropriate level.'
          : 'Cast once per long rest without a spell slot or material components. You can also cast it using spell slots.',
      })),
    })
  }
  // Earlier saves can contain a generic spell grant without a valid ability or current owner.
  const before = character.provenance.spells
  const isLegacyGrant = (tag: (typeof before)[string][number]) =>
    tag.sourceType === 'feat' && hasArcanaSpell(getFeatOptionGrantName(tag), tag.sourceRef)
  if (!Object.values(before).some((tags) => tags.some(isLegacyGrant)))
    return { character, castings }
  const spells = Object.fromEntries(
    Object.entries(before).flatMap(([name, tags]) => {
      const retained = tags.filter((tag) => !isLegacyGrant(tag))
      return retained.length ? [[name, retained]] : []
    }),
  )
  character = {
    ...character,
    provenance: { ...character.provenance, spells },
    spells: {
      ...character.spells,
      spellProfiles: removeUnsupportedSpecialSpells(character.spells.spellProfiles, before, spells),
    },
  }
  return { character, castings }
}
