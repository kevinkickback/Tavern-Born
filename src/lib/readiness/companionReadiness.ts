import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { buildClassChoiceOwner, type CollectBuildChoice } from '@/lib/character/buildChoices'
import { getReanimatedCompanionChoices } from '@/lib/character/tceCompanions'
import { companionSetupPath } from '@/lib/navigation/companionNavigation'
import { readinessIssue } from './readinessIssue'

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
