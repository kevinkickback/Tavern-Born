import { getTotalCharacterLevel } from '@/lib/characterUtils'
import { renderEntriesToText } from '@/lib/entryText'
import type { CharacterAction } from '@/types/actions'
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
): CharacterAction[] {
  const {
    effectiveCharacter: character,
    classChoices,
    raceResolution,
    featCastings,
    giantStrike,
    stoneThrow,
    quickRitual,
  } = calculation
  return [
    ...deriveCharacterActions(character, {
      ...raw,
      itemLookup: calculation.lookups.raw.itemLookup ?? raw.itemLookup,
      spellsByKey: calculation.lookups.raw.spellsByKey ?? raw.spellsByKey,
      abilityModifiers: calculation.abilityScores.modifiers,
      abilityScores: calculation.abilityScores.total,
      proficiencyBonus: getProficiencyBonus(getTotalCharacterLevel(character)),
      effects: calculation.effects.declarations,
      effectContext: calculation.effects.resolutionContext,
      effectiveSpellProfiles: [
        ...character.spells.spellProfiles,
        ...featCastings.map(({ profile }) => profile),
      ],
      featCastings,
      featSpellTargetingNotes: calculation.featSpellTargetingNotes,
      activeInheritedFeatKeys: calculation.activeInheritedFeatKeys,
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
    }),
    ...(stoneThrow ? [stoneThrow] : []),
    ...(quickRitual
      ? [
          {
            id: 'feat:ritual-caster:xphb:quick-ritual',
            name: 'Quick Ritual',
            kind: 'special' as const,
            active: !quickRitual.used && quickRitual.spells.length > 0,
            inactiveReason: quickRitual.used
              ? 'Restore after a long rest'
              : quickRitual.spells.length
                ? undefined
                : 'No prepared ritual spells',
            description: quickRitual.description,
            source: { kind: 'feat' as const, name: 'Ritual Caster', source: 'XPHB' },
            recharge: { rest: 'long' as const, note: 'One shared use' },
          },
        ]
      : []),
    ...(giantStrike
      ? [
          {
            id: giantStrike.id,
            name: giantStrike.name,
            kind: 'special' as const,
            active: true,
            description: renderEntriesToText(giantStrike.entries).replace(/\n/g, ' '),
            source: { kind: 'feat' as const, name: giantStrike.feat, source: giantStrike.source },
          },
        ]
      : []),
  ]
}
