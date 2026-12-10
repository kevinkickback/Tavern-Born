import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getSpellNameKey } from '@/lib/calculations/spellIdentity'
import { buildClassChoiceOwner, type CollectBuildChoice } from '@/lib/character/buildChoices'
import {
  getNewCompanionSpellSheetRoutes,
  type RosterCompanion,
} from '@/lib/character/companionDetails'
import {
  hasCompanionSpellForm,
  uniqueCompanionSpellBond,
} from '@/lib/character/companionSpellSheets'
import { getReanimatedCompanionChoices } from '@/lib/character/tceCompanions'
import { companionSetupPath } from '@/lib/navigation/companionNavigation'
import { readinessIssue } from './readinessIssue'

export function recommendCompanionSetup(
  calculation: CharacterCalculationContext,
  companions: readonly RosterCompanion[],
) {
  const suggestions = new Map<string, ReturnType<typeof readinessIssue>>()
  for (const route of getNewCompanionSpellSheetRoutes(calculation, companions)) {
    const { spell } = route
    if (!uniqueCompanionSpellBond(spell)) {
      continue
    }
    const id = `companion:spell:${getSpellNameKey(spell.name)}`
    if (suggestions.has(id)) continue
    if (!hasCompanionSpellForm(route, calculation)) continue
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
