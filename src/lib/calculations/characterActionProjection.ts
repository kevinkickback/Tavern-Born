import { getTotalCharacterLevel } from '@/lib/characterUtils'
import { type CharacterActionProjectionContext, deriveCharacterActions } from './actions'
import type { CharacterCalculationContext } from './characterCalculationContext'
import { getProficiencyBonus } from './gameRules'

type ActionLookupInputs = Pick<
  CharacterActionProjectionContext,
  'itemLookup' | 'propertyLookup' | 'spellsByKey' | 'optionalFeaturesByKey'
>

/** Actions read the same calculated character and current catalogs as their other consumers. */
export function projectCharacterActions(
  calculation: CharacterCalculationContext,
  raw: ActionLookupInputs,
  allowDeclaredFeatureAction?: CharacterActionProjectionContext['allowDeclaredFeatureAction'],
) {
  const { character, classChoices, raceResolution, featCasting } = calculation
  return deriveCharacterActions(character, {
    ...raw,
    abilityModifiers: calculation.abilityScores.modifiers,
    abilityScores: calculation.abilityScores.total,
    proficiencyBonus: getProficiencyBonus(getTotalCharacterLevel(character)),
    effects: calculation.effects.declarations,
    effectContext: calculation.effects.resolutionContext,
    effectiveSpellProfiles: featCasting
      ? [...character.spells.spellProfiles, featCasting.profile]
      : character.spells.spellProfiles,
    featCasting,
    managedClassSpellStatuses: calculation.managedClassSpellStatuses,
    fixedClassSpellStatuses: calculation.fixedClassSpellStatuses,
    classChoicePrerequisites: classChoices.prerequisites,
    race: raceResolution.mergedRace,
    raceResolution,
    classes: calculation.classes,
    availableClasses: classChoices.classes,
    classChoiceFeatureCatalogs: classChoices.catalogs,
    feats: calculation.feats,
    allowDeclaredFeatureAction,
  })
}
