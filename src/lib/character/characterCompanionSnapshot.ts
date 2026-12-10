import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { ABILITY_FULL_TO_ABBREV } from '@/lib/calculations/abilityNames'
import { formatModifier } from '@/lib/calculations/abilityScores'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import { projectCharacterActions } from '@/lib/calculations/characterActionProjection'
import { getEffectiveDefensiveTraits } from '@/lib/calculations/defensiveTraits'
import { getSkillAbility } from '@/lib/calculations/skills'
import {
  captureCompanionSnapshot,
  withoutInheritedSimulacrum,
} from '@/lib/character/companionSpellSheets'
import { SAVED_CHARACTER_SNAPSHOT_SOURCE } from '@/lib/schema/customCompanionSchema'
import type { Creature5e, GameData } from '@/types/5etools'
import type { CharacterAction } from '@/types/actions'
import type { Character } from '@/types/character'
import { describeActionMechanics, projectCharacterCombatStats } from './characterCombatProjection'
import { projectCharacterSpellcasting } from './characterSpellProjection'
import {
  getPactOfTheBladeSheetRules,
  withPactOfTheBladeSheetActions,
} from './pactOfTheBladeProjection'

function getSubject(character: Character, data: GameData | null) {
  if (!data || !character.id || character.id.length > 180) return
  const filtered = filterCharacterGameData(data, {
    allowedSources: character.allowedSources,
    originSystem: character.originSystem,
    preferNewerPrintings: character.variantRules?.preferNewerPrintings,
  })
  const lookups = data.lookups ?? buildGameDataLookups(data)
  const calculation = getCachedCharacterCalculationContext(character, filtered, lookups)
  const { mergedRace, subraceData } = calculation.raceResolution
  if (
    !mergedRace ||
    (character.subrace && !subraceData) ||
    mergedRace.sourceIdentityConflict ||
    '_copy' in mergedRace
  )
    return
  const types = mergedRace.creatureTypes
  const type =
    types === undefined || (Array.isArray(types) && types.includes('humanoid'))
      ? 'humanoid'
      : Array.isArray(types) && types.includes('beast')
        ? 'beast'
        : undefined
  if (type) return { calculation, type, filtered, lookups }
}

export function canCaptureSavedCompanionSubject(character: Character, data: GameData | null) {
  return getSubject(character, data) !== undefined
}

export function captureSavedCompanionSubject(
  character: Character,
  data: GameData | null,
  spellSource: string,
) {
  const subject = getSubject(character, data)
  if (!subject) return
  const { type, filtered, lookups } = subject
  const legacy = spellSource.toUpperCase() === 'PHB'
  // The 2014 duplicate forms without equipment. Recalculate without item-derived stats.
  const calculation = legacy
    ? getCachedCharacterCalculationContext({ ...character, equipment: [] }, filtered, lookups)
    : subject.calculation
  const combat = projectCharacterCombatStats(calculation)
  const { spellcastingPages } = projectCharacterSpellcasting(calculation, lookups.spellsByKey ?? {})
  const actions = withPactOfTheBladeSheetActions(
    projectCharacterActions(calculation, {
      itemLookup: lookups.itemLookup,
      propertyLookup: lookups.itemPropertyByAbbr,
      spellsByKey: lookups.spellsByKey,
      optionalFeaturesByKey: lookups.optionalFeaturesByKey,
    }),
    getPactOfTheBladeSheetRules(
      character,
      calculation.lookups.primary.classChoiceFeatureCatalogs,
      calculation.classChoices.prerequisites,
    ),
  )
  const defenses = getEffectiveDefensiveTraits(
    calculation.effects.declarations,
    calculation.effects.resolutionContext,
  )
  const saves = Object.fromEntries(
    [...combat.savingThrowByAbility].flatMap(([ability, result]) =>
      result.proficient || result.modifier !== combat.abilityModifiers[ability]
        ? [[ABILITY_FULL_TO_ABBREV[ability], formatModifier(result.modifier)]]
        : [],
    ),
  )
  const skills = Object.fromEntries(
    [...combat.skillByName].flatMap(([skill, result]) => {
      const ability = getSkillAbility(skill)
      return result.proficient || (ability && result.modifier !== combat.abilityModifiers[ability])
        ? [[skill, formatModifier(result.modifier)]]
        : []
    }),
  )
  function rules(test: (kind: CharacterAction['kind']) => boolean) {
    return (
      actions
        // The spellcasting block carries spell references without duplicating every description.
        .filter((action) => action.active && action.source.kind !== 'spell' && test(action.kind))
        .flatMap((action) => {
          const mechanics = describeActionMechanics(action, (bonus) => `{@hit ${bonus}}`)
          const entries = [mechanics.join('; '), action.description].filter(Boolean)
          return entries.length ? [{ name: action.name, entries }] : []
        })
    )
  }
  const spellcasting = spellcastingPages.flatMap(({ detail, spellRows }) => {
    const wizardSpellbook =
      detail.classDetail?.className === 'Wizard' &&
      ['PHB', 'XPHB'].includes(detail.classDetail.classSource ?? '')
    const available = spellRows.filter(
      (spell) =>
        spell.prepared ||
        spell.castOnly ||
        spell.castingTime === 'Ritual only' ||
        (wizardSpellbook && spell.ritual) ||
        spell.level === 'C',
    )
    if (!available.length) return []
    const details = [
      detail.spellAttackBonus != null && `{@hit ${detail.spellAttackBonus}} to hit`,
      detail.spellSaveDC != null && `Save DC ${detail.spellSaveDC}`,
    ].filter(Boolean)
    const spells: Record<string, { spells: string[] }> = {}
    for (const { id, name, level } of available) {
      const source = id?.split('|')[1]
      const key = level === 'C' ? '0' : level
      spells[key] ??= { spells: [] }
      const group = spells[key]
      group.spells.push(source ? `{@spell ${name}|${source.toUpperCase()}}` : name)
    }
    return [
      {
        name: `${detail.sourceName} Spellcasting`,
        headerEntries: details.length ? [details.join(', ')] : [],
        spells,
      },
    ]
  })
  const base: Creature5e = {
    ...Object.fromEntries(
      Object.entries(combat.effectiveAbilityScores).map(([ability, score]) => [
        ABILITY_FULL_TO_ABBREV[ability],
        score,
      ]),
    ),
    name: character.name,
    source: SAVED_CHARACTER_SNAPSHOT_SOURCE,
    type,
    size: combat.sizeSummary ? [combat.sizeSummary] : undefined,
    ac: [combat.effectiveArmorClass],
    hp: { average: combat.maxHP },
    speed: { ...combat.movement.speeds, ...(combat.movement.hover && { canHover: true }) },
    pb: combat.proficiencyBonus,
    save: Object.keys(saves).length ? saves : undefined,
    saveProficiencies: [...combat.savingThrowByAbility].flatMap(([ability, result]) =>
      result.proficient ? [ABILITY_FULL_TO_ABBREV[ability]] : [],
    ),
    skill: Object.keys(skills).length ? skills : undefined,
    skillProficiencies: [...combat.skillByName].flatMap(([skill, result]) =>
      result.proficient ? [skill] : [],
    ),
    passive:
      10 + (combat.skillByName.get('perception')?.modifier ?? combat.abilityModifiers.wisdom),
    senses: combat.visionSummary ? [combat.visionSummary] : undefined,
    languages: combat.languageLabels,
    immune: defenses.damageImmunities,
    resist: defenses.damageResistances,
    conditionImmune: defenses.conditionImmunities,
    trait: rules((kind) => kind === 'passive'),
    action: rules((kind) => kind === 'attack' || kind === 'action' || kind === 'special'),
    bonus: rules((kind) => kind === 'bonus-action'),
    reaction: rules((kind) => kind === 'reaction'),
    spellcasting: legacy ? spellcasting : withoutInheritedSimulacrum(spellcasting),
  }
  return captureCompanionSnapshot(base)
}
