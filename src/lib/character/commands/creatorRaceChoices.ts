import type { ResolvedRaceReference } from '@/lib/5etools/entityResolvers'
import { buildRaceLookup } from '@/lib/5etools/lookups'
import { resolveCurrentOriginFeatChoicePool } from '@/lib/calculations/featChoices'
import { refreshNativeRacialSpellState } from '@/lib/calculations/nativeRacialSpells'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import { getSkilledToolPool } from '@/lib/character/featSkillSelections'
import {
  type LanguageChoiceCatalog,
  matchLanguageChoice,
  sameLanguageSelection,
} from '@/lib/character/languageChoices'
import { hasResolvedRaceAbilitySelection } from '@/lib/character/raceAbilityState'
import type { ToolProficiencyPools } from '@/lib/character/toolProficiencyChoices'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import { getFixedFeatOptionKey } from '@/lib/featGrants'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import { normalizeKey } from '@/lib/provenance/normalization'
import { isSelectedRaceOwner } from '@/lib/provenance/raceOwnership'
import { isRevisedHumanFeatAddress } from '@/lib/provenance/revisedHumanFeatIdentity'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { AbilityScores, Character, FeatOptionSelections } from '@/types/character'
import { confirmFeatOptionsCommand } from './confirmFeatOptions'
import { confirmLanguageChoice } from './confirmLanguageChoice'
import { type FeatOptionTarget, isSameGrantSource } from './featCommandIdentity'
import { applyCharacterCommandResult, getFeatChoiceSelectedRefs } from './featCommandSupport'
import {
  removeFeatChoiceCommand,
  resolveConcreteToolChoiceCommand,
  resolveFeatChoiceCommand,
  resolveProficiencyChoiceCommand,
} from './featCommands'
import type { InitialCharacterLookups } from './originSelectionCommand'
import { applyRaceAsiChoicesCommand, applyRaceAsiDistributionCommand } from './raceCommands'

export function applyCreatorRaceAsi(
  character: Character,
  { parentRace, subraceData }: ResolvedRaceReference,
  distribution: NonNullable<Character['raceAsiBlockIndex']>,
  choices: string[][],
): Character {
  if (
    !parentRace ||
    character.originSystem === '2024' ||
    !hasResolvedRaceAbilitySelection(character, parentRace, subraceData)
  )
    return character
  const distributed = applyCharacterCommandResult(
    character,
    applyRaceAsiDistributionCommand(
      character,
      character.provenance,
      parentRace,
      subraceData,
      distribution,
    ),
  )
  return applyCharacterCommandResult(
    distributed,
    applyRaceAsiChoicesCommand(distributed, distributed.provenance, choices),
  )
}

/** Apply edits from the same exact race to a complete Creator draft without rebuilding other owners. */
export function synchronizeCreatorRaceChoices(
  complete: Character,
  raceDraft: Character,
  before: Character,
  resolution: ResolvedRaceReference,
  {
    feats,
    spells,
    lookups,
    languageRules,
    toolPools,
    retainedToolPools,
    effectiveCharacter,
    effectiveAbilityScores,
  }: {
    feats: Feat5e[]
    spells: Spell5e[]
    lookups: InitialCharacterLookups
    languageRules: LanguageChoiceCatalog
    toolPools: ToolProficiencyPools
    retainedToolPools?: ToolProficiencyPools
    effectiveCharacter: (character: Character) => Character
    effectiveAbilityScores?: (draft: Character) => AbilityScores
  },
): Character {
  const { parentRace, subraceData } = resolution
  if (
    !parentRace ||
    [before, complete, raceDraft].some(
      (character) =>
        character.originSystem !== raceDraft.originSystem ||
        character.race !== parentRace.name ||
        character.raceSource !== parentRace.source ||
        character.subrace !== subraceData?.name ||
        character.subraceSource !== subraceData?.source,
    )
  ) {
    throw new RangeError('Review the choices for your selected race.')
  }
  let current: Character = { ...complete, raceSize: raceDraft.raceSize }
  const apply = (result: ReturnType<typeof resolveFeatChoiceCommand>) => {
    current = applyCharacterCommandResult(current, result)
  }
  const applyFeatOptions = (
    target: FeatOptionTarget,
    previous: FeatOptionSelections | undefined,
    options: FeatOptionSelections,
  ) => {
    try {
      apply(
        confirmFeatOptionsCommand(current, target, previous ?? {}, options, {
          effectiveCharacter: effectiveCharacter(current),
          effectiveAbilityScores: effectiveAbilityScores?.(current),
          feats,
          spells,
          catalogs: lookups.classChoiceFeatureCatalogs,
          lookups: {
            ...lookups,
            racesByKey: buildRaceLookup([parentRace]),
          },
          skilledTools: getSkilledToolPool(target.source, toolPools.tool),
          toolPools,
        }),
      )
    } catch {
      throw new RangeError(
        `Review ${target.name} on the Race step. Its options conflict with your other choices.`,
      )
    }
  }
  for (const choice of raceDraft.provenance.choices) {
    const { id, domain, sourceTag, selected } = choice
    if (!isSelectedRaceOwner(sourceTag, raceDraft)) continue
    const previous = before.provenance.choices.find(
      (row) =>
        row.id === id && row.domain === domain && isSameGrantSource(row.sourceTag, sourceTag),
    )
    if (!previous) continue
    if (domain === 'feats') {
      const [oldFeat] = getFeatChoiceSelectedRefs(previous)
      const [newFeat] = getFeatChoiceSelectedRefs(choice)
      if (JSON.stringify(oldFeat) === JSON.stringify(newFeat)) continue
      const sameTarget =
        oldFeat && newFeat && getFeatSelectionKey(oldFeat) === getFeatSelectionKey(newFeat)
      const resetSetup = sameTarget && oldFeat.options && !newFeat?.options
      if (oldFeat && (!newFeat || resetSetup))
        apply(
          removeFeatChoiceCommand(current, current.provenance, id, oldFeat.name, oldFeat.source),
        )
      if (newFeat) {
        if (!sameTarget || resetSetup) {
          const currentChoice = current.provenance.choices.find(
            (row) => row.id === id && row.domain === 'feats',
          )
          const native = currentChoice && isRevisedHumanFeatAddress(currentChoice)
          const pool =
            native && currentChoice
              ? resolveCurrentOriginFeatChoicePool(feats, currentChoice, current, [], [parentRace])
                  .exactOptionPool
              : undefined
          const result = resolveFeatChoiceCommand(
            current,
            current.provenance,
            id,
            {
              name: newFeat.name,
              source: newFeat.source,
            },
            pool,
          )
          if (native && result.provenanceUpdate === current.provenance)
            throw new RangeError('Review the Human Origin feat on the Race step.')
          apply(result)
        }
        if (newFeat.options)
          applyFeatOptions(
            { ...newFeat, provenanceChoiceId: id },
            sameTarget ? oldFeat.options : undefined,
            newFeat.options,
          )
      }
    } else if (domain === 'languages') {
      if (sameLanguageSelection(previous.selected, selected)) continue
      const opening = matchLanguageChoice(current, choice)
      // Race already accepted these picks. Other grants are retained for Creator overlap review.
      const approved = new Set(selected.map(normalizeKey))
      const result =
        opening &&
        confirmLanguageChoice(current, choice, previous.selected, selected, {
          rules: languageRules,
          catalogs: lookups.classChoiceFeatureCatalogs,
          currentLanguages: effectiveCharacter(current).proficiencies.languages.filter(
            (name) => !approved.has(normalizeKey(name)),
          ),
        })
      if (!result) throw new RangeError('Review the languages for your selected race.')
      apply(result)
    } else if (
      domain === 'skills' ||
      domain === 'tools' ||
      domain === 'armor' ||
      domain === 'weapons'
    ) {
      for (const name of previous.selected.filter((name) => !selected.includes(name)))
        apply(
          resolveProficiencyChoiceCommand(
            current,
            current.provenance,
            domain,
            name,
            false,
            id,
            lookups.classChoiceFeatureCatalogs,
          ),
        )
      for (const name of selected.filter((name) => !previous.selected.includes(name))) {
        const result =
          domain === 'tools'
            ? resolveConcreteToolChoiceCommand(
                current,
                choice,
                name,
                true,
                toolPools,
                lookups.classChoiceFeatureCatalogs,
                retainedToolPools,
              )
            : resolveProficiencyChoiceCommand(
                current,
                current.provenance,
                domain,
                name,
                true,
                id,
                lookups.classChoiceFeatureCatalogs,
              )
        if (result.provenanceUpdate === current.provenance)
          throw new RangeError(
            `Choose a different option for ${formatProficiencyLabel(name)} on the Race step. It is unavailable with your other choices.`,
          )
        apply(result)
      }
    }
  }
  const previousFeatOptions = getFeatSetupOwners(before, feats)
  const replayedFixedOptions = new Set<string>()
  for (const { target, provider, options, focusKey } of getFeatSetupOwners(raceDraft, feats)) {
    if (!target.fixedGrant || !provider || !isSelectedRaceOwner(provider, raceDraft)) continue
    const key = getFixedFeatOptionKey(target.name, target.source, target.grantVariant)
    if (replayedFixedOptions.has(key)) continue
    replayedFixedOptions.add(key)
    const previous = previousFeatOptions.find((row) => row.focusKey === focusKey)?.options
    if (JSON.stringify(previous) === JSON.stringify(options)) continue
    applyFeatOptions(target, previous, options ?? {})
    if (!options) {
      const fixedFeatOptions = { ...current.fixedFeatOptions }
      delete fixedFeatOptions[key]
      current = { ...current, fixedFeatOptions }
    }
  }
  current = applyCreatorRaceAsi(
    current,
    resolution,
    raceDraft.raceAsiBlockIndex ?? 0,
    raceDraft.raceAsiChoices ?? [],
  )
  const racialProfiles = raceDraft.spells.spellProfiles.filter(
    (profile) => profile.type === 'racial',
  )
  current = {
    ...current,
    spells: {
      ...current.spells,
      spellProfiles: [
        ...current.spells.spellProfiles.filter((profile) => profile.type !== 'racial'),
        ...racialProfiles,
      ],
    },
  }
  return refreshNativeRacialSpellState(current, resolution, lookups)
}
