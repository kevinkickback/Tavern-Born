import type { BuildChoice, CollectBuildChoice } from '@/lib/character/buildChoices'
import type { Character } from '@/types/character'
import { validateClassChoices } from './classReadiness'
import { validateCompanionSetup } from './companionReadiness'
import {
  validateBaseScores,
  validateEquipment,
  validateFeatSetup,
  validateIdentity,
  validateProvenanceChoices,
} from './coreReadiness'
import { validateOriginAbilityChoices } from './originReadiness'
import { readinessIssue } from './readinessIssue'
import { validateSourceReferences } from './sourceReadiness'
import { validateSpells } from './spellReadiness'
import { validateStartingEquipment } from './startingEquipmentReadiness'
import type {
  CharacterReadinessContext,
  CharacterReadinessIssue,
  CharacterReadinessResult,
} from './types'

export type {
  CharacterReadinessContext,
  CharacterReadinessResult,
} from './types'

export function getCharacterReadiness(
  character: Character,
  context: CharacterReadinessContext = {},
): CharacterReadinessResult {
  character = context.calculation?.character ?? character
  const choices = context.includeBuildChoices ? new Map<string, BuildChoice>() : undefined
  const collect: CollectBuildChoice | undefined = choices
    ? (choice) => {
        const previous = choices.get(choice.id)
        choices.set(
          choice.id,
          previous
            ? {
                ...choice,
                issueIds: [...new Set([...(previous.issueIds ?? []), ...(choice.issueIds ?? [])])],
              }
            : choice,
        )
      }
    : undefined
  const issues: CharacterReadinessIssue[] = [
    ...validateIdentity(character),
    ...validateBaseScores(character),
    ...validateProvenanceChoices(
      character,
      collect,
      context.featsByKey,
      context.calculation?.lookups.primary,
    ),
  ]
  const calculation = context.calculation
  if (calculation) {
    issues.push(
      ...validateSourceReferences(character, calculation),
      ...validateOriginAbilityChoices(character, calculation, collect),
      ...validateClassChoices(character, calculation, context.classChoiceCatalogs, collect),
      ...validateCompanionSetup(calculation, collect),
      ...validateSpells(character, calculation, context.spellsByKey, collect),
    )
  }
  issues.push(
    ...validateFeatSetup(
      character,
      context.featsByKey,
      calculation?.lookups.primary.featExpertiseFeats,
      collect,
      calculation?.lookups.primary,
      calculation?.abilityScores.total,
    ),
    ...validateEquipment(character, calculation ?? undefined),
    ...validateStartingEquipment(character, calculation ?? undefined),
  )

  if (!character.portrait) {
    issues.push(
      readinessIssue(
        'portrait:missing',
        'recommendation',
        'portrait',
        'Add a portrait',
        'A portrait is optional, but helps identify the character in the library.',
      ),
    )
  }

  const deduplicated = [...new Map(issues.map((entry) => [entry.id, entry])).values()]
  const blockingIssues = deduplicated.filter((entry) => entry.severity === 'blocking')
  const recommendations = deduplicated.filter((entry) => entry.severity === 'recommendation')
  return {
    status: blockingIssues.length > 0 ? 'incomplete' : 'ready',
    issues: deduplicated,
    blockingIssues,
    recommendations,
    ...(choices && { buildChoices: [...choices.values()] }),
  }
}
