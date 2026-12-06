import {
  ARCANA_CASTING_ABILITIES,
  getArcanaCastingFeatRule,
  isArcanaCastingFeat,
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
  if (!lookups || character.originSystem !== '2024' || !isArcanaFeatCastingTarget(target))
    return false
  const owner = resolveFeatSetupOwner(character, feats, target)
  if (!owner?.data || !getArcanaCastingFeatRule(owner.data)) return false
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

type ArcanaFixedSpell = Extract<
  NonNullable<ReturnType<typeof getArcanaCastingFeatRule>>,
  { reference: string }
>

function resolveArcanaFixedSpell(rule: ArcanaFixedSpell, lookup: EntityLookupSet['spellsByKey']) {
  const spell = resolveSpellReference(rule.reference, lookup ?? {})
  if (
    spell &&
    !spell.sourceIdentityConflict &&
    hasUniqueSpellRouteSource(spell) &&
    getSpellReferenceKey(spell.name, spell.source) === rule.reference &&
    spell.level === (rule.kind === 'prepared' ? 1 : 0)
  )
    return spell
}

export function isArcanaFixedSpellMissing(feat: Feat5e, lookups?: EntityLookupSet) {
  const rule = getArcanaCastingFeatRule(feat)
  return !!rule && rule.kind !== 'choice' && !resolveArcanaFixedSpell(rule, lookups?.spellsByKey)
}

export function resolveArcanaFeatCasting(
  character: Character,
  feat: Feat5e,
  options: FeatOptionSelections | undefined,
  lookups?: EntityLookupSet,
) {
  const rule = getArcanaCastingFeatRule(feat)
  const ability = ARCANA_CASTING_ABILITIES.find((score) => score === options?.spellcastingAbility)
  if (
    !rule ||
    !options ||
    !ability ||
    Object.keys(options).some((key) => key !== 'spellcastingAbility' && key !== 'spells')
  )
    return
  const selected = options.spells ?? []
  const lookup = lookups?.spellsByKey ?? {}
  if (rule.kind === 'choice') {
    const matches = createFeatSpellMatcher(rule.filter, (spell, classes) =>
      isArcanaFeatSpellListOption(character, spell, classes),
    )
    if (
      selected.length !== rule.count ||
      new Set(selected.map((ref) => getSpellReferenceKey(ref))).size !== rule.count ||
      selected.some((ref) => {
        const spell = isSourceQualifiedSpellReference(ref) && resolveSpellReference(ref, lookup)
        return !spell || !matches(spell)
      })
    )
      return
    return { ability, cantrips: selected, preparedSpells: [] as string[] }
  }
  const spell = resolveArcanaFixedSpell(rule, lookup)
  if (selected.length || !spell) return
  const reference = `${spell.name}|${spell.source}`
  return {
    ability,
    cantrips: rule.kind === 'cantrip' ? [reference] : [],
    preparedSpells: rule.kind === 'prepared' ? [reference] : [],
  }
}

export function projectArcanaFeatSpells(
  character: Character,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
) {
  const castings: ClassicBackgroundFeatCasting[] = []
  const arcana = feats.filter((feat) => isArcanaCastingFeat(feat.name, feat.source))
  for (const { target, data, options } of getFeatSetupOwners(character, arcana)) {
    if (!data || !options || !hasCurrentArcanaFeatOwner(character, target, arcana, lookups))
      continue
    const casting = resolveArcanaFeatCasting(character, data, options, lookups)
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
        note: 'Cast once per long rest without a spell slot or material components. You can also cast it using spell slots.',
      })),
    })
  }
  // Earlier saves can contain a generic spell grant without a valid ability or current owner.
  const before = character.provenance.spells
  const isLegacyGrant = (tag: (typeof before)[string][number]) =>
    tag.sourceType === 'feat' && isArcanaCastingFeat(getFeatOptionGrantName(tag), tag.sourceRef)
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
