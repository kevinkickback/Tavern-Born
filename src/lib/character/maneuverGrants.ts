import { formatClassResourceRecovery } from '@/lib/5etools/classRuleNormalization'
import { isSuperiorTechnique } from '@/lib/5etools/optionalFeatureFollowUpRules'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { CharacterAction } from '@/types/actions'
import type { Character } from '@/types/character'
import type { OptionalFeatureFollowUpSelection } from '@/types/feat'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { classLevelGainKey } from './classLevelGainHistory'
import { getEffectiveClassChoiceFeatureRoutes } from './effectiveClassChoiceFeatures'
import { getFeatOptionReplacementFor } from './featOptionProgression'
import { getCurrentFightingInitiates } from './fightingInitiate'
import { getCurrentMartialAdepts } from './martialAdept'
import {
  getOptionalFeatureFollowUp,
  resolveOptionalFeatureFollowUp,
} from './optionalFeatureChoices'

function projectFollowUp(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  parent: string,
  choice: OptionalFeatureFollowUpSelection | undefined,
  ownerKey: string,
  source: CharacterAction['source'],
  ownerName: string,
  ownerSource: string,
) {
  const followUp = getOptionalFeatureFollowUp(character, parent, catalogs)
  if (followUp?.kind !== 'maneuver') return []
  const setup = resolveOptionalFeatureFollowUp(followUp, choice)
  return [
    {
      actionPrefix: `optional-maneuver:${ownerKey}`,
      resourceId: `optional-feature-superiority-die:${ownerKey}`,
      ownerName,
      ownerSource,
      source,
      label: source.name,
      rule: followUp.rule,
      ability: choice?.ability === 'str' ? ('strength' as const) : ('dexterity' as const),
      picks: setup?.picks ?? [],
    },
  ]
}

export function getManeuverGrants(character: Character, catalogs?: ClassChoiceFeatureCatalogs) {
  const feats = getCurrentFightingInitiates(character, catalogs).flatMap(
    ({ owner, setup }) =>
      setup?.picks.flatMap(({ reference, name, source }) => {
        const gain = getFeatOptionReplacementFor(reference, setup.appliedReplacements)
        return projectFollowUp(
          character,
          catalogs,
          reference,
          setup.followUps.get(getSpellReferenceKey(reference)),
          encodeURIComponent(
            JSON.stringify([
              'feat',
              owner.focusKey,
              getSpellReferenceKey(reference),
              gain && classLevelGainKey(gain),
            ]),
          ),
          { kind: 'feat', name: `${name} · ${owner.target.name}`, source },
          owner.target.name,
          owner.target.source,
        )
      }) ?? [],
  )
  const hasClassFollowUp = character.classChoiceSelections?.some(
    ({ inactive, selected }) =>
      !inactive &&
      selected.some(
        (option) => option.entityType === 'optionalFeature' && isSuperiorTechnique(option),
      ),
  )
  const classOptions = (
    hasClassFollowUp
      ? getEffectiveClassChoiceFeatureRoutes(character, catalogs).selectedOptions
      : []
  ).flatMap(({ option, selection }) =>
    option.entityType === 'optionalFeature' && option.source
      ? projectFollowUp(
          character,
          catalogs,
          `${option.name}|${option.source}`,
          option.optionalFeatureFollowUp,
          encodeURIComponent(JSON.stringify([selection.choiceId, option.slotLevel])),
          { kind: 'class', name: `${option.name} · ${selection.className}`, source: option.source },
          selection.className,
          selection.classSource,
        )
      : [],
  )
  return [
    ...getCurrentMartialAdepts(character, catalogs).map(({ rule, label, owner, setup }) => ({
      actionPrefix: `feat:martial-adept:${encodeURIComponent(owner.focusKey)}`,
      resourceId: `feat-martial-adept-superiority-die:${encodeURIComponent(owner.focusKey)}`,
      ownerName: owner.target.name,
      ownerSource: owner.target.source,
      source: {
        kind: 'feat' as const,
        name: [owner.target.name, label].filter(Boolean).join(' · '),
        source: owner.target.source,
      },
      label,
      rule,
      ability: setup?.ability ?? ('strength' as const),
      picks: setup?.picks ?? [],
    })),
    ...classOptions,
    ...feats,
  ]
}

export function getManeuverGrantResources(
  character: Character,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const recovery = { shortRest: 'all', longRest: 'all' } as const
  return getManeuverGrants(character, catalogs).map(
    ({ rule, resourceId: id, source, label, ownerName, ownerSource }) => ({
      id,
      label: [`Superiority Die (${rule.die})`, label].filter(Boolean).join(' · '),
      current: Math.max(0, Math.min(1, character.classResources?.[id] ?? 1)),
      max: 1,
      restType: 'short' as const,
      recovery,
      recoveryText: formatClassResourceRecovery(recovery),
      usageText: 'Use for a maneuver.',
      className: ownerName,
      classSource: ownerSource,
      ...(source.kind === 'feat' && { featOwner: true as const }),
      declarationTarget: undefined,
      previewEntries: [rule.resource],
      inherited: false,
    }),
  )
}
