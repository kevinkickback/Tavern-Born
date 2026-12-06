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
  formatSpellReference,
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
import { replayMagicInitiateSpells } from './magicInitiateProgression'
import { isPlainSpellReference } from './managedClassSpellIdentity'
import { getRevisedMagicInitiateLists, hasMagicInitiateSpellChange } from './revisedMagicInitiate'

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

export function getRitualBookSpellPool(
  character: Character,
  feat: Feat5e,
  spellcastingClass: string | undefined,
  spells: readonly Spell5e[],
) {
  const rule = getCoreFeatSpellRule(feat)
  const list =
    rule?.kind === 'classic-ritual' &&
    rule.lists.find(
      ({ label }) => normalizeOwnerIdentity(label) === normalizeOwnerIdentity(spellcastingClass),
    )
  const copyDeclarations = (Array.isArray(feat.entries) ? feat.entries : []).filter(
    (entry) =>
      typeof entry === 'string' &&
      entry.startsWith('If you come across a spell in written form,') &&
      entry.includes(
        "The spell must be on the spell list for the class you chose, the spell's level can be no higher than half your level (rounded up), and it must have the ritual tag.",
      ) &&
      entry.includes('takes 2 hours per level of the spell, and costs 50 gp per level'),
  )
  if (!list || copyDeclarations.length !== 1) return []
  const maxRank = Math.min(9, Math.ceil(getTotalCharacterLevel(character) / 2))
  return spells.filter(
    (spell) =>
      spell.level >= 1 &&
      spell.level <= maxRank &&
      isRitualSpell(spell) &&
      isCoreFeatSpellListOption(character, feat, spell, list.name),
  )
}

export function canConfirmRitualBookCopies(
  character: Character,
  feat: Feat5e,
  current: FeatOptionSelections | undefined,
  selections: FeatOptionSelections,
  lookups: EntityLookupSet,
) {
  const copies = selections.ritualBookSpells ?? []
  if (!copies.length) return true
  const sameList =
    normalizeOwnerIdentity(current?.spellcastingClass) ===
    normalizeOwnerIdentity(selections.spellcastingClass)
  if (!lookups.spellsByKey || getCoreFeatSpellKind(feat) !== 'classic-ritual') return false
  const references = [...(selections.spells ?? []), ...copies]
  const previous = new Set(
    current?.ritualBookSpells?.map((reference) => getSpellReferenceKey(reference)),
  )
  if (
    copies.some((reference) => !isPlainSpellReference(reference)) ||
    new Set(references.map((reference) => getSpellNameKey(reference))).size !== references.length ||
    (!sameList && copies.some((reference) => previous.has(getSpellReferenceKey(reference))))
  )
    return false
  const spellLookup = lookups.spellsByKey
  const candidateSpells = copies.flatMap((reference) => {
    const spell = resolveSpellReference(reference, spellLookup)
    return spell ? [spell] : []
  })
  const eligible = new Set(
    getRitualBookSpellPool(character, feat, selections.spellcastingClass, candidateSpells).map(
      ({ name, source }) => getSpellReferenceKey(name, source),
    ),
  )
  return copies.every((reference) => {
    const key = getSpellReferenceKey(reference)
    return eligible.has(key) || (sameList && previous.has(key))
  })
}

export function isRitualBookOnlyEdit(
  current: FeatOptionSelections | undefined,
  selections: FeatOptionSelections,
) {
  const exact = (values?: string[]) =>
    JSON.stringify(values?.map((reference) => getSpellReferenceKey(reference)).sort() ?? [])
  return (
    current?.spells?.length === 2 &&
    normalizeOwnerIdentity(current.spellcastingClass) ===
      normalizeOwnerIdentity(selections.spellcastingClass) &&
    exact(current.spells) === exact(selections.spells) &&
    exact(current.ritualBookSpells) !== exact(selections.ritualBookSpells)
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
    ...(isRevisedInitiate ? ['spellcastingAbility', 'magicInitiateReplacements'] : []),
    ...(rule.kind === 'classic-ritual' ? ['ritualBookSpells'] : []),
  ])
  if (Object.keys(options).some((key) => !allowed.has(key))) return
  const list = !isRevisedRitual
    ? rule.lists.find(({ label }) => normalizeOwnerIdentity(label) === name)
    : undefined
  const fixedList = target.fixedGrant
    ? normalizeOwnerIdentity(getFixedSpellcastingClass(feat, target.grantVariant))
    : undefined
  if (!isRevisedRitual && (!list || (fixedList && fixedList !== name))) return
  if (
    isRevisedInitiate &&
    !getRevisedMagicInitiateLists(character, feat, lookups, target).some(
      (label) => normalizeOwnerIdentity(label) === name,
    )
  )
    return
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
  const classicRitual = rule.kind === 'classic-ritual'
  if (classicRitual && references.length !== 2) return
  const canSwap = isRevisedInitiate && hasMagicInitiateSpellChange(feat)
  const replacement = canSwap
    ? replayMagicInitiateSpells(character, options, (reference) => {
        const spell = resolveExact(reference)
        if (!spell) return undefined
        return choices.some((choice) => matchesCoreFeatChoice(character, feat, spell, choice))
          ? spell.level
          : null
      })
    : undefined
  const matched = choices.map(() => [] as string[])
  for (const reference of replacement ? replacement.available : references) {
    const spell = resolveExact(reference)
    const chosen = spell
      ? choices.findIndex((choice) => matchesCoreFeatChoice(character, feat, spell, choice))
      : -1
    if (spell && chosen >= 0) {
      matched[chosen].push(`${spell.name}|${spell.source}`)
    } else if (!classicRitual) {
      return
    }
  }

  const complete = choices.every((choice, index) => matched[index].length === choice.count)
  if (!complete && !classicRitual) return
  const leveled = choices.flatMap((choice, index) => (choice.isCantrip ? [] : matched[index]))
  if (rule.kind === 'classic-ritual' && options.ritualBookSpells?.length) {
    const starting = new Set(leveled.map(getSpellNameKey))
    const copied = options.ritualBookSpells.flatMap((reference) => {
      const spell = resolveExact(reference)
      return spell && !starting.has(getSpellNameKey(reference)) ? [spell] : []
    })
    const activeCopies = getRitualBookSpellPool(character, feat, options.spellcastingClass, copied)
    leveled.push(...activeCopies.map(({ name, source }) => `${name}|${source}`))
  }
  return {
    kind: rule.kind,
    spellList: list?.name,
    ability,
    cantrips: choices.flatMap((choice, index) => (choice.isCantrip ? matched[index] : [])),
    leveled,
    complete,
    canReplace: replacement?.current === true && complete,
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

export function getMagicInitiateReplacementChoices(character: Character, lookups: EntityLookupSet) {
  if (character.originSystem !== '2024') return []
  const feats = (lookups.featExpertiseFeats ?? Object.values(lookups.featsByKey ?? {})).filter(
    (feat) => getCoreFeatSpellKind(feat) === 'revised-initiate',
  )
  if (feats.length !== 1 || !hasMagicInitiateSpellChange(feats[0])) return []
  const [feat] = feats
  const spells = Object.values(lookups.spellsByKey ?? {})
  return getFeatSetupOwners(character, feats).flatMap((owner) => {
    const { target, options, focusKey } = owner
    if (!options || !owner.data || !hasCurrentFeatCastingOwner(character, owner, lookups)) return []
    const casting = resolveCoreFeatSpellCasting(character, target, feat, options, lookups)
    if (!casting || !('spellList' in casting) || !casting.spellList || !casting.canReplace)
      return []
    const { spellList } = casting
    const names = new Set(
      [...casting.cantrips, ...casting.leveled].map((ref) => getSpellNameKey(ref)),
    )
    const optionsByLevel = ([0, 1] as const)
      .map((spellLevel) => {
        const incoming = [
          ...new Set(
            spells
              .filter(
                (spell) =>
                  spell.level === spellLevel &&
                  !names.has(getSpellNameKey(spell.name)) &&
                  isCoreFeatSpellListOption(character, feat, spell, spellList),
              )
              .map(({ name, source }) => formatSpellReference(name, source)),
          ),
        ].sort()
        const outgoing = spellLevel === 0 ? casting.cantrips : casting.leveled
        return { spellLevel, incoming, outgoing }
      })
      .filter(({ incoming }) => incoming.length > 0)
    return optionsByLevel.length
      ? [{ target, options, focusKey, list: spellList, optionsByLevel }]
      : []
  })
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
      if (!casting || (!casting.cantrips.length && !casting.leveled.length)) continue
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
          label:
            kind === 'revised-initiate' && 'spellList' in casting
              ? `${data.name} (${casting.spellList})`
              : data.name,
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
