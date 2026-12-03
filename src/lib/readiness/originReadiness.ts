import {
  ABILITY_ABBREVIATIONS,
  getRaceAbilityChoiceCompletion,
  normalizeAbilityName,
} from '@/lib/calculations/abilityScores'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { isFixedBackgroundAbilityBlock } from '@/lib/calculations/originAbilityChoices'
import {
  getEffectiveRaceSize,
  getRaceSizeOptions,
  RACE_SIZE_LABELS,
  requiresDraconicAncestry,
} from '@/lib/calculations/raceUtils'
import {
  buildChoiceKey,
  buildChoiceOwner,
  buildChoiceSource,
  type CollectBuildChoice,
} from '@/lib/character/buildChoices'
import { raceAbilityChoiceReadinessId } from '@/lib/navigation/readinessFocus'
import type { AbilityName, Character, RaceSize } from '@/types/character'
import { readinessIssue } from './readinessIssue'
import type { CharacterReadinessIssue } from './types'

export function validateOriginAbilityChoices(
  character: Character,
  calculation: CharacterCalculationContext,
  collect?: CollectBuildChoice,
): CharacterReadinessIssue[] {
  const issues: CharacterReadinessIssue[] = []
  const race = calculation.raceResolution.parentRace
  const subrace = calculation.raceResolution.subraceData
  const raceOwner = buildChoiceOwner('race', character.race || 'Race', character.raceSource)
  const abilityLabel = (value: string) => {
    const ability = normalizeAbilityName(value)
    return ability ? ABILITY_ABBREVIATIONS[ability] : value
  }
  if (collect && race) {
    const ancestry = requiresDraconicAncestry(race)
    if (ancestry)
      collect({
        id: buildChoiceKey('race-ancestry', race.name, race.source),
        issueIds: ['identity:race'],
        ...raceOwner,
        label: 'Draconic Ancestry',
        type: 'Traits',
        selected: character.subrace
          ? [buildChoiceSource(character.subrace, character.subraceSource)]
          : [],
        required: true,
        status: subrace?._isVersion ? 'complete' : character.subrace ? 'invalid' : 'incomplete',
        editor: { kind: 'race-ancestry' },
        destination: '/build/race',
      })
    const displayRace = calculation.raceResolution.mergedRace ?? race
    if ((!character.subrace || subrace) && getRaceSizeOptions(displayRace).length > 1) {
      const size = getEffectiveRaceSize(displayRace, character.raceSize)
      collect({
        id: buildChoiceKey('race-size', race.name, race.source, subrace?.name, subrace?.source),
        ...raceOwner,
        label: 'Size',
        type: 'Traits',
        selected: size ? [RACE_SIZE_LABELS[size as RaceSize] ?? size] : [],
        required: false,
        status: size ? 'complete' : 'empty',
        editor: { kind: 'race-size' },
        destination: '/build/race',
      })
    }
  }
  const raceChoiceCompletion = getRaceAbilityChoiceCompletion(
    calculation.abilityScores.raceAsiData,
    character.raceAsiChoices ?? [],
  )
  for (const [index, choice] of calculation.abilityScores.raceAsiData.choices.entries()) {
    const picks = (character.raceAsiChoices?.[index] ?? []).filter(Boolean)
    collect?.({
      id: buildChoiceKey(
        'race-ability',
        character.race,
        character.raceSource,
        character.subrace,
        character.subraceSource,
        index,
      ),
      issueIds: [raceAbilityChoiceReadinessId(index)],
      ...raceOwner,
      label: `Racial Ability Scores${calculation.abilityScores.raceAsiData.choices.length > 1 ? ` · Choice ${index + 1}` : ''}`,
      type: 'Ability Scores',
      required: true,
      selected: picks.map(abilityLabel),
      status: raceChoiceCompletion[index]
        ? 'complete'
        : picks.length >= choice.count
          ? 'invalid'
          : 'incomplete',
      progress: { selected: picks.length, required: choice.count },
      editor: { kind: 'race-ability', index },
      destination: '/build/race',
    })
    if (!raceChoiceCompletion[index]) {
      issues.push(
        readinessIssue(
          raceAbilityChoiceReadinessId(index),
          'blocking',
          'ability-scores',
          'Finish race ability choices',
          `Choose ${choice.count} valid ${choice.count === 1 ? 'ability' : 'abilities'} for this race benefit.`,
        ),
      )
    }
  }

  const backgroundBlock =
    calculation.abilityScores.backgroundAbilityData.blocks[character.backgroundAsiBlockIndex ?? 0]
  const backgroundBlocks = calculation.abilityScores.backgroundAbilityData.blocks
  const collectBackground = (
    status: 'invalid' | 'incomplete' | 'complete',
    selected: string[],
    quota?: number,
  ) =>
    collect?.({
      id: buildChoiceKey('background-ability', character.background, character.backgroundSource),
      issueIds: ['background:ability-choices'],
      ...buildChoiceOwner(
        'background',
        character.background || 'Background',
        character.backgroundSource,
      ),
      label: 'Background Ability Scores',
      type: 'Ability Scores',
      required: true,
      status,
      selected: selected.map(abilityLabel),
      progress: quota === undefined ? undefined : { selected: selected.length, required: quota },
      editor: { kind: 'background-ability' },
      destination: '/build/background',
    })
  if (!backgroundBlock && backgroundBlocks.length)
    collectBackground('invalid', character.backgroundAsiChoices ?? [])
  if (!backgroundBlock && calculation.abilityScores.backgroundAbilityData.blocks.length > 0)
    issues.push(
      readinessIssue(
        'background:ability-choices',
        'blocking',
        'ability-scores',
        'Review background ability choices',
        'The saved ability method is unavailable. Choose a current background method and abilities.',
      ),
    )
  if (backgroundBlock) {
    const selected = (character.backgroundAsiChoices ?? [])
      .map(normalizeAbilityName)
      .filter((ability): ability is AbilityName => ability !== null)
      .filter((ability, selectedIndex, all) => all.indexOf(ability) === selectedIndex)
    const valid = selected.filter((ability) => backgroundBlock.from.includes(ability))
    if (
      !isFixedBackgroundAbilityBlock(backgroundBlock) ||
      backgroundBlocks.length > 1 ||
      valid.length < backgroundBlock.weights.length
    ) {
      collectBackground(
        valid.length >= backgroundBlock.weights.length
          ? 'complete'
          : selected.length >= backgroundBlock.weights.length
            ? 'invalid'
            : 'incomplete',
        selected,
        backgroundBlock.weights.length,
      )
    }
    if (valid.length < backgroundBlock.weights.length) {
      issues.push(
        readinessIssue(
          'background:ability-choices',
          'blocking',
          'ability-scores',
          'Finish background ability choices',
          `Choose ${backgroundBlock.weights.length} different abilities from the selected background method.`,
        ),
      )
    }
  }
  return issues
}
