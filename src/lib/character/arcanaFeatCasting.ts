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
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { hasUniqueSpellRouteSource } from '@/lib/5etools/spellRouteSources'
import {
  getSpellReferenceKey,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import { removeProjectedSpellGrants } from '@/lib/calculations/spellOwnership'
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
} from './commands/featCommandIdentity'
import { hasCurrentFeatCastingOwner } from './featCastingOwner'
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
  return hasCurrentFeatCastingOwner(character, owner, lookups)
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
  return {
    character: removeProjectedSpellGrants(
      character,
      (tag) =>
        tag.sourceType === 'feat' && hasArcanaSpell(getFeatOptionGrantName(tag), tag.sourceRef),
    ),
    castings,
  }
}
