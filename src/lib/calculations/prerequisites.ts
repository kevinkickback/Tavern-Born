import type { ClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import {
  type ClassChoicePrerequisiteContext,
  projectEffectiveClassChoiceFeatures,
} from '@/lib/character/effectiveClassChoiceFeatures'
import { getFeatPrerequisiteEvidence } from '@/lib/character/featPrerequisiteEvidence'
import { getProficiencyPrerequisiteEvidence } from '@/lib/character/proficiencyPrerequisiteEvidence'
import type { Feat5e } from '@/types/5etools'
import { buildEffectivePrerequisiteSnapshot } from './prerequisiteSnapshot'

export * from './prerequisiteRules'

export function buildPrerequisiteSnapshot({
  classChoiceFeatureCatalogs,
  classChoicePrerequisites,
  featCatalog,
  featOriginLookups,
  ...params
}: Parameters<typeof buildEffectivePrerequisiteSnapshot>[0] & {
  classChoiceFeatureCatalogs?: ClassChoiceFeatureCatalogs
  classChoicePrerequisites?: ClassChoicePrerequisiteContext
  featCatalog?: readonly Feat5e[]
  featOriginLookups?: NonNullable<
    Parameters<typeof getFeatPrerequisiteEvidence>[3]
  >['originLookups']
}) {
  const character = params.character
    ? projectEffectiveClassChoiceFeatures(
        params.character,
        classChoiceFeatureCatalogs,
        classChoicePrerequisites,
      )
    : null
  return {
    ...buildEffectivePrerequisiteSnapshot({ ...params, character }),
    ...(featCatalog
      ? getFeatPrerequisiteEvidence(character, classChoiceFeatureCatalogs, featCatalog, {
          progression: params.classProgression,
          rawClasses: params.classLookup,
          originLookups: featOriginLookups,
        })
      : character
        ? getProficiencyPrerequisiteEvidence(character, classChoiceFeatureCatalogs, {
            progression: params.classProgression,
            originLookups: featOriginLookups ?? classChoiceFeatureCatalogs?.featOriginLookups,
          })
        : {}),
  }
}
