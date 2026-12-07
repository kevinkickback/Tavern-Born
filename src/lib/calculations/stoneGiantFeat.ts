import { findClassReference } from '@/lib/5etools/classReference'
import { getCurrentSelectedClass } from '@/lib/5etools/earnedClassFeatureSource'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { asArray, asObject } from '@/lib/5etools/parsers/shared'
import {
  getFeatOptionGrantName,
  getFeatOptionSourceTag,
  isSameFeatOptionSource,
} from '@/lib/character/commands/featCommandIdentity'
import { getFeatClassSlot } from '@/lib/character/featClassSlot'
import { getFeatPrerequisiteEvidence } from '@/lib/character/featPrerequisiteEvidence'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import { getTotalClassLevels } from '@/lib/characterUtils'
import { renderEntriesToText } from '@/lib/entryText'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import type { CharacterAction } from '@/types/actions'
import type { AbilityName, Character } from '@/types/character'
import type { CharacterEffect } from '@/types/effects'
import { type AbilityScores, normalizeAbilityName } from './abilityScores'
import { type EffectResolutionContext, resolveNumericEffect } from './effects'
import { getASILevelsFromClass, getProficiencyBonus } from './gameRules'
import { checkAllPrerequisites } from './prerequisiteRules'
import { calculateSpellcastingNumbers } from './spellProfiles.casting'

const featIdentity = { name: 'Keenness of the Stone Giant', source: 'BGG' }
const darkvision = { kind: 'sense', sense: 'darkvision' } as const
const sightId = 'feat:keenness-of-the-stone-giant|bgg:cavernous-sight'
const stoneId = 'feat:keenness-of-the-stone-giant|bgg:stone-throw'

export function isStoneGiantKeenness({ name, source }: { name: string; source?: string }) {
  return norm(name) === norm(featIdentity.name) && norm(source) === norm(featIdentity.source)
}

const sightRule =
  /^You gain \{@sense darkvision\} with a range of (\d+) feet\. If you already have \{@sense darkvision\} from another source, its range increases by (\d+) feet\.$/
const throwRule =
  /^As a bonus action, you can take a rock and make a magical attack with it\. The attack is a ranged spell attack with a range of (\d+) feet that uses the ability score you increased with this feat as the spellcasting ability\. On a hit, the rock deals \{@damage (\d+d\d+)\} (\w+) damage, and the target must succeed on a Strength saving throw \(DC equals 8 \+ your proficiency bonus \+ the spellcasting ability modifier\) or have the prone condition\. You can use this bonus action a number of times equal to your proficiency bonus, and you regain all expended uses when you finish a long rest\.$/

function readKeennessRule(feat: Feat5e) {
  const items = (feat.entries ?? [])
    .map(asObject)
    .flatMap((entry) => asArray(entry.items).map(asObject))
  const lines = (name: string) =>
    items.filter((item) => item.name === name).flatMap((item) => asArray(item.entries))
  const sight = lines('Cavernous Sight')
  const stone = lines('Stone Throw')
  const vision = sight.length === 1 && typeof sight[0] === 'string' && sightRule.exec(sight[0])
  const attack = stone.length === 1 && typeof stone[0] === 'string' && throwRule.exec(stone[0])
  const senses = asArray(feat.bonusSenses).map(asObject)
  const choice = feat.ability?.length === 1 ? feat.ability[0].choose : undefined
  if (
    !vision ||
    !attack ||
    senses.length !== 1 ||
    Object.keys(senses[0]).length !== 1 ||
    senses[0].darkvision !== Number(vision[1]) ||
    choice?.amount !== 1 ||
    !choice.from?.length
  )
    return undefined
  return {
    range: Number(vision[1]),
    addition: Number(vision[2]),
    throwRange: Number(attack[1]),
    dice: attack[2],
    damageType: attack[3],
    entries: stone,
    abilities: choice.from.map(normalizeAbilityName),
  }
}

type KeennessRule = NonNullable<ReturnType<typeof readKeennessRule>>

interface KeennessState {
  rule: KeennessRule
  ability?: AbilityName
}

export function projectKeennessFeat(
  character: Character,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
) {
  const isFeatBonus = ({ sourceTag }: Character['provenance']['abilityBonuses'][number]) =>
    sourceTag.sourceType === 'feat' &&
    isStoneGiantKeenness({
      name: getFeatOptionGrantName(sourceTag),
      source: sourceTag.sourceRef,
    })
  const withoutInactiveBonus = (
    keep?: ReturnType<typeof getFeatOptionSourceTag>,
    ability?: AbilityName,
  ) => {
    const bonuses = character.provenance.abilityBonuses
    const filtered = bonuses.filter(
      (record) =>
        !isFeatBonus(record) ||
        (keep &&
          ability &&
          isSameFeatOptionSource(record.sourceTag, keep) &&
          normalizeAbilityName(record.ability) === ability &&
          record.value === 1),
    )
    return filtered.length === bonuses.length
      ? character
      : {
          ...character,
          provenance: { ...character.provenance, abilityBonuses: filtered },
        }
  }
  if (
    !character.feats.some(isStoneGiantKeenness) &&
    !character.specialFeats?.some(isStoneGiantKeenness)
  )
    return { character: withoutInactiveBonus() }
  const exact = feats.filter(isStoneGiantKeenness)
  const [feat] = exact
  const rule = exact.length === 1 && !feat.sourceIdentityConflict && readKeennessRule(feat)
  const owners = getFeatSetupOwners(character, exact).filter(
    ({ target }) => target.selectionKind && isStoneGiantKeenness(target),
  )
  const [owner] = owners
  const levels = getTotalClassLevels(character.classProgression)
  const slot = owner && getFeatClassSlot(owner.target)
  const classEntry =
    slot &&
    findClassReference(
      { name: slot.className, source: slot.classSource },
      character.classProgression,
    )
  const catalogs = lookups.classChoiceFeatureCatalogs
  if (
    !rule ||
    owners.length !== 1 ||
    levels < 4 ||
    (owner.target.selectionKind === 'ordinary' &&
      (!slot ||
        !classEntry ||
        classEntry.levels < slot.classLevel ||
        !getASILevelsFromClass(getCurrentSelectedClass(character, classEntry, catalogs)).includes(
          slot.classLevel,
        ))) ||
    (character.originSystem === '2014' &&
      !checkAllPrerequisites(feat, {
        progression: character.classProgression,
        ...getFeatPrerequisiteEvidence(character, catalogs, feats, { originLookups: lookups }),
      }).met)
  )
    return { character: withoutInactiveBonus() }
  const chosen = owner.options?.abilityScore && normalizeAbilityName(owner.options.abilityScore)
  const ability = chosen && rule.abilities.includes(chosen) ? chosen : undefined
  const keenness: KeennessState = { rule, ability }
  return {
    character: withoutInactiveBonus(getFeatOptionSourceTag(owner.target), ability),
    keenness,
  }
}

export function getCavernousSight(
  state: KeennessState | undefined,
  character: Character,
  sourceEffects: readonly CharacterEffect[],
  context: EffectResolutionContext,
): CharacterEffect | undefined {
  if (!state) return undefined
  const saved =
    character.visions?.reduce(
      (range, sense) => (norm(sense.type) === darkvision.sense ? (sense.range ?? 0) : range),
      0,
    ) ?? 0
  const prior = resolveNumericEffect(saved, darkvision, sourceEffects, context).value
  return {
    id: sightId,
    label: 'Cavernous Sight',
    target: darkvision,
    source: { kind: 'feat', ...featIdentity },
    operation:
      prior > 0
        ? { kind: 'add', value: state.rule.addition }
        : { kind: 'base', value: state.rule.range },
  }
}

export function getStoneThrow(
  state: KeennessState | undefined,
  scores: AbilityScores,
  levels: number,
  effects: readonly CharacterEffect[],
  context: EffectResolutionContext,
): CharacterAction | undefined {
  if (!state?.ability) return undefined
  const { ability, rule } = state
  const { spellAttackBonus, spellSaveDC } = calculateSpellcastingNumbers(
    stoneId,
    ability,
    scores,
    levels,
    effects,
    context,
  )
  if (spellAttackBonus === null || spellSaveDC === null) return undefined
  const uses = getProficiencyBonus(levels)
  return {
    id: stoneId,
    name: 'Stone Throw',
    kind: 'bonus-action',
    active: true,
    source: { kind: 'feat', ...featIdentity },
    ability,
    proficient: true,
    attackBonus: spellAttackBonus,
    save: { ability: 'strength', dc: spellSaveDC },
    range: `${rule.throwRange} ft.`,
    damage: [{ dice: rule.dice, bonus: 0, damageType: rule.damageType }],
    recharge: { rest: 'long', note: `${uses} uses` },
    description: `${uses} uses per long rest. ${renderEntriesToText(rule.entries)}`,
  }
}
