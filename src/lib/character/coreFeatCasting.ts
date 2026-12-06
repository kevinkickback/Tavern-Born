import { findClassReference } from '@/lib/5etools/classReference'
import {
  type CoreFeatSpellList,
  coreFeatCastingAbilities,
  getCoreFeatSpellKind,
  getCoreFeatSpellRule,
  getPreparedRitualPickCount,
  hasAuthoredSpellAttack,
} from '@/lib/5etools/coreFeatSpellRules'
import { getCurrentSelectedClass } from '@/lib/5etools/earnedClassFeatureSource'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { hasUniqueSpellRouteSource } from '@/lib/5etools/spellRouteSources'
import { normalizeAbilityName } from '@/lib/calculations/abilityScores'
import {
  getSpellNameKey,
  getSpellReferenceKey,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import { removeProjectedSpellGrants } from '@/lib/calculations/spellOwnership'
import { isRitualSpell } from '@/lib/calculations/spellUtils'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import { getFixedSpellcastingClass } from '@/lib/featGrants'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'
import type { ClassicBackgroundFeatCasting } from './classicBackgroundFeatSpells'
import { hasCurrentClassSpellListRoute } from './classSpellAuthority'
import {
  type FeatOptionTarget,
  getFeatOptionGrantName,
  getFeatOptionOwnerKey,
  getFeatSelectionKey,
} from './commands/featCommandIdentity'
import { hasCurrentFeatCastingOwner } from './featCastingOwner'
import { getFeatSetupOwners } from './featSetupOwners'

export function isCoreFeatSpellListOption(
  character: Character,
  feat: Feat5e,
  spell: Spell5e,
  classNames: string,
) {
  return (
    !spell.sourceIdentityConflict &&
    hasUniqueSpellRouteSource(spell) &&
    classNames
      .split(';')
      .some((name) =>
        hasCurrentClassSpellListRoute(
          character,
          { name: name.trim(), source: feat.source, levels: 1 },
          spell,
          {},
          { directOnly: true, allowOptional: false },
        ),
      )
  )
}

function matchesCoreFeatChoice(
  character: Character,
  feat: Feat5e,
  spell: Spell5e,
  { filter }: CoreFeatSpellList['spellChoices'][number],
) {
  return (
    !spell.sourceIdentityConflict &&
    hasUniqueSpellRouteSource(spell) &&
    spell.level === filter.level &&
    (!filter.ritual || isRitualSpell(spell)) &&
    (!filter.spellAttack || hasAuthoredSpellAttack(spell)) &&
    (!filter.classes.length ||
      isCoreFeatSpellListOption(character, feat, spell, filter.classes.join(';')))
  )
}

export function resolveCoreFeatSpellCasting(
  character: Character,
  target: FeatOptionTarget,
  feat: Feat5e,
  options: FeatOptionSelections | undefined,
  lookups?: EntityLookupSet,
) {
  const rule = getCoreFeatSpellRule(feat)
  const spellsByKey = lookups?.spellsByKey
  if (!rule || !options || !spellsByKey) return
  const isRevisedRitual = rule.kind === 'revised-ritual'
  const isRevisedInitiate = rule.kind === 'revised-initiate'
  const name = normalizeOwnerIdentity(options.spellcastingClass)
  const allowed = new Set<string>([
    'spells',
    isRevisedRitual ? 'abilityScore' : 'spellcastingClass',
    ...(isRevisedInitiate ? ['spellcastingAbility'] : []),
  ])
  if (Object.keys(options).some((key) => !allowed.has(key))) return
  const list = !isRevisedRitual
    ? rule.lists.find(({ label }) => normalizeOwnerIdentity(label) === name)
    : undefined
  const fixedList = target.fixedGrant
    ? normalizeOwnerIdentity(getFixedSpellcastingClass(feat, target.grantVariant))
    : undefined
  if (!isRevisedRitual && (!list || (fixedList && fixedList !== name))) return
  const ability = isRevisedRitual
    ? coreFeatCastingAbilities.find(
        (score) => normalizeAbilityName(score) === normalizeAbilityName(options.abilityScore ?? ''),
      )
    : isRevisedInitiate
      ? coreFeatCastingAbilities.find((score) => score === options.spellcastingAbility)
      : list?.ability
  if (!ability) return

  const references = options.spells ?? []
  if (
    references.some((reference) => !isSourceQualifiedSpellReference(reference)) ||
    new Set(references.map((reference) => getSpellNameKey(reference))).size !== references.length
  )
    return
  const resolveExact = (reference: string) => {
    const spell = resolveSpellReference(reference, spellsByKey)
    if (spell && getSpellReferenceKey(spell.name, spell.source) === getSpellReferenceKey(reference))
      return spell
  }
  if (isRevisedRitual) {
    const eligible = getPreparedRitualPickCount(rule, getTotalCharacterLevel(character))
    if (references.length < 2 || references.length > getPreparedRitualPickCount(rule, 20)) return
    const leveled = references.slice(0, eligible).flatMap((reference) => {
      const spell = resolveExact(reference)
      return spell && matchesCoreFeatChoice(character, feat, spell, rule.spellChoices[0])
        ? [`${spell.name}|${spell.source}`]
        : []
    })
    if (!leveled.length) return
    return {
      kind: rule.kind,
      ability,
      cantrips: [],
      leveled,
      complete: references.length === eligible && leveled.length === eligible,
    }
  }

  const choices = list?.spellChoices ?? []
  const matched = choices.map(() => [] as string[])
  for (const reference of references) {
    const spell = resolveExact(reference)
    if (!spell) return
    const chosen = choices.findIndex((choice) =>
      matchesCoreFeatChoice(character, feat, spell, choice),
    )
    if (chosen < 0) return
    matched[chosen].push(`${spell.name}|${spell.source}`)
  }

  if (!choices.every((choice, index) => matched[index].length === choice.count)) return
  return {
    kind: rule.kind,
    spellList: list?.name,
    ability,
    cantrips: choices.flatMap((choice, index) => (choice.isCantrip ? matched[index] : [])),
    leveled: choices.flatMap((choice, index) => (choice.isCantrip ? [] : matched[index])),
    complete: true,
  }
}

export function isCoreFeatSpellSetupTarget(character: Character, target: FeatOptionTarget) {
  const kind = getCoreFeatSpellKind(target)
  return (
    !!kind &&
    !(
      kind === 'classic-initiate' &&
      target.fixedGrant &&
      normalizeOwnerIdentity(character.background) === 'astral drifter' &&
      normalizeOwnerIdentity(character.backgroundSource) === 'aag'
    )
  )
}

export function projectCoreFeatSpells(
  character: Character,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
) {
  const castings: ClassicBackgroundFeatCasting[] = []
  const coreFeats = feats.filter((feat) => getCoreFeatSpellKind(feat))
  if (coreFeats.length) {
    for (const owner of getFeatSetupOwners(character, coreFeats)) {
      const { data, target, options } = owner
      if (
        !data ||
        !isCoreFeatSpellSetupTarget(character, target) ||
        !hasCurrentFeatCastingOwner(character, owner, lookups)
      )
        continue
      const casting = resolveCoreFeatSpellCasting(character, target, data, options, lookups)
      if (!casting) continue
      const { ability, cantrips, leveled, kind } = casting
      const prepared = kind === 'revised-initiate' || kind === 'revised-ritual'
      const classicKnownSpellClass =
        kind === 'classic-initiate' &&
        'spellList' in casting &&
        casting.spellList &&
        ['Bard', 'Sorcerer', 'Warlock'].includes(casting.spellList)
          ? findClassReference(
              { name: casting.spellList, source: 'PHB' },
              character.classProgression,
            )
          : undefined
      const classicClassSlots =
        !!classicKnownSpellClass &&
        !!getCurrentSelectedClass(
          character,
          classicKnownSpellClass,
          lookups.classChoiceFeatureCatalogs,
        )
      const id = `feat:${getFeatSelectionKey(target)}:${getFeatOptionOwnerKey(target)}`
      castings.push({
        source: data.source,
        profile: {
          id,
          type: 'special',
          label: data.name,
          castingAbility: ability,
          cantrips,
          spellsKnown: prepared ? [] : leveled,
          preparedSpells: prepared ? leveled : [],
          alwaysPreparedSpells: prepared ? leveled : [],
          fixedSpells: [...cantrips, ...leveled],
        },
        spellUses: leveled.map((reference) => ({
          reference,
          allowsSpellSlots: prepared || classicClassSlots,
          ...(kind === 'classic-ritual' && { ritualOnly: true }),
          note:
            kind === 'classic-ritual'
              ? 'Cast only as a ritual while holding your ritual book. Casting takes 10 minutes longer than normal.'
              : kind === 'revised-ritual'
                ? 'Always prepared. Cast as a ritual or with an appropriate spell slot.'
                : kind === 'revised-initiate'
                  ? 'Cast once per long rest without a spell slot. You can also cast it using a spell slot.'
                  : classicClassSlots
                    ? 'Cast once per long rest at its lowest level. You can also cast it with your class’s spell slots.'
                    : 'Cast once per long rest at its lowest level. Regular slot casting follows your class spellcasting rules.',
        })),
      })
    }
  }

  return {
    character: removeProjectedSpellGrants(
      character,
      (tag) =>
        tag.sourceType === 'feat' &&
        !!getCoreFeatSpellKind({ name: getFeatOptionGrantName(tag), source: tag.sourceRef }),
    ),
    castings,
  }
}
