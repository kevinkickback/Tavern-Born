import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getSpellNameKey } from '@/lib/calculations/spellIdentity'
import { buildClassChoiceOwner, type CollectBuildChoice } from '@/lib/character/buildChoices'
import { resolveCompanionCreature } from '@/lib/character/companionBestiary'
import {
  getNewCompanionSpellSheetRoutes,
  type RosterCompanion,
} from '@/lib/character/companionDetails'
import {
  captureCompanionSnapshot,
  isCompanionSpellForm,
  uniqueCompanionSpellBond,
} from '@/lib/character/companionSpellSheets'
import { getReanimatedCompanionChoices } from '@/lib/character/tceCompanions'
import { companionSetupPath } from '@/lib/navigation/companionNavigation'
import { readinessIssue } from './readinessIssue'

export function recommendCompanionSetup(
  calculation: CharacterCalculationContext,
  companions: readonly RosterCompanion[],
) {
  const creatures = calculation.lookups.primary.classChoiceFeatureCatalogs?.creatures
  const suggestions = new Map<string, ReturnType<typeof readinessIssue>>()
  for (const route of getNewCompanionSpellSheetRoutes(calculation, companions)) {
    const { spell, kind, mascot } = route
    if (!uniqueCompanionSpellBond(spell) || mascot?.forms.length === 0) {
      continue
    }
    const id = `companion:spell:${getSpellNameKey(spell.name)}`
    if (suggestions.has(id)) continue
    if (
      kind !== 'battleFamiliar' &&
      !creatures?.some(
        (creature) =>
          isCompanionSpellForm(route, creature) &&
          resolveCompanionCreature(creature, creatures) === creature &&
          (kind !== 'simulacrum' || captureCompanionSnapshot(creature) !== undefined),
      )
    ) {
      continue
    }
    suggestions.set(
      id,
      readinessIssue(
        id,
        'recommendation',
        'companions',
        `Add a companion from ${spell.name}`,
        'Set up an optional companion sheet for this spell.',
      ),
    )
  }
  return [...suggestions.values()]
}

export function validateCompanionSetup(
  calculation: CharacterCalculationContext,
  collect?: CollectBuildChoice,
) {
  const { character } = calculation
  return getReanimatedCompanionChoices(
    character,
    calculation.lookups.primary.classChoiceFeatureCatalogs,
  ).flatMap((choice) => {
    const { id, selected, required, featureName } = choice
    const complete = selected.length >= required
    const issueId = `companion:setup:${id}`
    const destination = companionSetupPath(character.id, id)
    collect?.({
      ...buildClassChoiceOwner(
        { name: choice.className, source: choice.classSource },
        choice.subclassName,
        choice.subclassSource,
      ),
      id: issueId,
      issueIds: [issueId],
      label: `${featureName} modifications`,
      type: 'Features',
      selected,
      required: true,
      status: complete ? 'complete' : 'incomplete',
      progress: { selected: selected.length, required },
      destination,
    })
    return complete
      ? []
      : [
          readinessIssue(
            issueId,
            'blocking',
            'companions',
            `Choose ${featureName} modifications`,
            `${selected.length} of ${required} required modifications selected.`,
            destination,
          ),
        ]
  })
}
