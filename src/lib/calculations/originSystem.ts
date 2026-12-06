import {
  getBackgroundFeatChoice,
  normalizeBackgroundOriginRules,
} from '@/lib/5etools/backgroundRuleNormalization'
import {
  getClassicFixedBackgroundFeat,
  getStrixhavenStudentCollege,
} from '@/lib/5etools/classicBackgroundFeatRules'
import { hasRaceAbilityOriginGrants } from '@/lib/provenance/raceOwnership'
import type { Background5e, Race5e } from '@/types/5etools'
import type { OriginSystem } from '@/types/character'
import {
  count2024OriginLanguageChoiceUnits,
  ORIGIN_2024_BASE_LANGUAGE,
  ORIGIN_2024_LANGUAGE_CHOICE_COUNT,
} from './languageOrigin'
import { getRaceSelectionParent } from './raceSelection'

type OriginNormalizedRace = Race5e & {
  _tavernBornFlexibleAsi?: boolean
  _tavernBornSuppressFlexibleAsi?: boolean
}

export function getOriginSystemLabel(originSystem: OriginSystem): string {
  return originSystem === '2024' ? '5.5e Revised (2024)' : '5e Legacy (2014)'
}

export function getOriginEditionLabel(originSystem: OriginSystem): string {
  return originSystem === '2024' ? '5.5e (2024)' : '5e (2014)'
}

export function usesRaceOriginBenefits(originSystem: OriginSystem): boolean {
  return originSystem === '2014'
}

function hasAbilityEntries(entity?: { ability?: unknown[] } | null): boolean {
  return Array.isArray(entity?.ability) && entity.ability.length > 0
}

function stripRaceOriginFeats<T extends Race5e | undefined>(race: T): T {
  if (!race) return race
  const { feats: _feats, ...rest } = race
  return rest as T
}

function isRevisedRace(race: Race5e | undefined): boolean {
  return (
    race?.edition === 'one' ||
    race?.source === 'XPHB' ||
    race?.basicRules2024 === true ||
    (race?._isVersion === true && race._baseFreeRules2024 === true)
  )
}

function stripRevisedRaceOriginFeats<T extends Race5e | undefined>(race: T): T {
  return isRevisedRace(race) ? stripRaceOriginFeats(race) : race
}

function stripRaceOriginBenefits<T extends Race5e | undefined>(race: T): T {
  if (!race) return race
  const { ability: _ability, feats: _feats, ...rest } = race
  return rest as T
}

export function normalizeRaceSelectionForOriginSystem(
  race: Race5e | undefined,
  subrace: Race5e | undefined,
  originSystem: OriginSystem,
): {
  race: OriginNormalizedRace | undefined
  subrace: OriginNormalizedRace | undefined
} {
  if (!race) {
    return {
      race: undefined,
      subrace:
        originSystem === '2024'
          ? (stripRaceOriginBenefits(subrace) as OriginNormalizedRace | undefined)
          : (stripRaceOriginFeats(subrace) as OriginNormalizedRace | undefined),
    }
  }

  if (originSystem === '2024') {
    return {
      race: {
        ...(stripRaceOriginBenefits(getRaceSelectionParent(race, subrace)) as OriginNormalizedRace),
        _tavernBornSuppressFlexibleAsi: true,
      },
      subrace: subrace
        ? {
            ...(stripRaceOriginBenefits(subrace) as OriginNormalizedRace),
            _tavernBornSuppressFlexibleAsi: true,
          }
        : undefined,
    }
  }

  race = getRaceSelectionParent(race, subrace)
  const normalizedRace = stripRevisedRaceOriginFeats(race) as OriginNormalizedRace
  const normalizedSubrace = stripRevisedRaceOriginFeats(subrace) as OriginNormalizedRace | undefined
  const hasAnyRaceAsi = hasAbilityEntries(race) || hasAbilityEntries(subrace)

  if (hasAnyRaceAsi) {
    return { race: normalizedRace, subrace: normalizedSubrace }
  }

  return {
    race: {
      ...normalizedRace,
      _tavernBornFlexibleAsi: true,
    },
    subrace: normalizedSubrace?._isVersion
      ? { ...normalizedSubrace, _tavernBornFlexibleAsi: true }
      : normalizedSubrace,
  }
}

export function normalizeBackgroundForOriginSystem(
  background: Background5e | undefined,
  originSystem: OriginSystem,
): Background5e | undefined {
  if (!background) return undefined
  const alternatives = getBackgroundFeatChoice(background, originSystem)

  if (originSystem === '2014') {
    const { ability: _ability, feats: _feats, ...rest } = background
    const feat = alternatives ?? getClassicFixedBackgroundFeat(background)
    return feat ? { ...rest, feats: [feat] } : rest
  }

  const normalizedRules =
    background.normalizedOriginRules ?? normalizeBackgroundOriginRules(background)
  const strixhavenGrant =
    getStrixhavenStudentCollege(background.name, background.source) &&
    getClassicFixedBackgroundFeat(background)

  return {
    ...background,
    ability: normalizedRules.ability,
    feats: alternatives
      ? [alternatives]
      : strixhavenGrant
        ? [strixhavenGrant]
        : normalizedRules.feats,
    ...(normalizedRules.fallbackSource
      ? { _tavernBornOriginFallback: normalizedRules.fallbackSource }
      : {}),
  }
}

export function countOriginFeatUnits(ledger: {
  feats: Record<string, Array<{ sourceType?: string; grantType?: string }>>
  choices: Array<{ domain: string; chooseCount: number; sourceTag: { sourceType?: string } }>
}): number {
  const fixedBackgroundFeats = Object.values(ledger.feats).reduce((total, tags) => {
    return (
      total +
      tags.filter((tag) => tag.sourceType === 'background' && tag.grantType !== 'choice').length
    )
  }, 0)

  const backgroundFeatChoices = ledger.choices
    .filter((choice) => choice.domain === 'feats' && choice.sourceTag.sourceType === 'background')
    .reduce((total, choice) => total + choice.chooseCount, 0)

  return fixedBackgroundFeats + backgroundFeatChoices
}

type OriginInvariantLedger = {
  proficiencies: {
    languages: Record<string, Array<{ sourceType?: string; sourceName?: string }>>
  }
  abilityBonuses: Array<{ sourceTag: { sourceType?: string } }>
  feats: Record<string, Array<{ sourceType?: string; grantType?: string }>>
  choices: Array<{
    domain: string
    chooseCount: number
    sourceTag: { sourceType?: string; sourceName?: string }
  }>
}

export function ensureRaceOriginInvariants(
  ledger: OriginInvariantLedger,
  originSystem: OriginSystem,
): void {
  if (originSystem !== '2024') return
  const hasRaceFeatBenefits =
    Object.values(ledger.feats).some((tags) =>
      tags.some((tag) => tag.sourceType === 'race' || tag.sourceType === 'subrace'),
    ) ||
    ledger.choices.some(
      (choice) =>
        choice.domain === 'feats' &&
        (choice.sourceTag.sourceType === 'race' || choice.sourceTag.sourceType === 'subrace'),
    )
  const hasRaceLanguageBenefits = Object.values(ledger.proficiencies.languages)
    .flat()
    .some((tag) => tag.sourceType === 'race' || tag.sourceType === 'subrace')

  if (hasRaceAbilityOriginGrants(ledger)) {
    throw new Error('2024 origin system cannot retain race or subrace ability-score origin grants.')
  }
  if (hasRaceFeatBenefits) {
    throw new Error('2024 origin system cannot retain race or subrace origin feats.')
  }
  if (hasRaceLanguageBenefits) {
    throw new Error('2024 origin system cannot retain race or subrace language grants.')
  }
}

export function ensureOriginSystemInvariants(
  ledger: OriginInvariantLedger,
  originSystem: OriginSystem,
  expectedClassicBackgroundFeatUnits = 0,
): void {
  ensureRaceOriginInvariants(ledger, originSystem)

  const hasBackgroundAbilityBonuses = ledger.abilityBonuses.some(
    (record) => record.sourceTag.sourceType === 'background',
  )
  const hasBackgroundAbilityChoices = ledger.choices.some(
    (choice) => choice.domain === 'abilityBonuses' && choice.sourceTag.sourceType === 'background',
  )
  const languageTags = Object.values(ledger.proficiencies.languages).flat()
  const hasBackgroundLanguageBenefits = languageTags.some((tag) => tag.sourceType === 'background')
  const hasCommonLanguage = (ledger.proficiencies.languages.common ?? []).length > 0
  const originLanguageChoiceUnits = count2024OriginLanguageChoiceUnits(ledger.choices)

  if (originSystem === '2024') {
    if (countOriginFeatUnits(ledger) !== 1) {
      throw new Error('2024 origin system must provide exactly one background origin feat.')
    }
    if (hasBackgroundLanguageBenefits) {
      throw new Error('2024 origin system cannot retain background language grants.')
    }
    if (!hasCommonLanguage) {
      throw new Error(`2024 origin system must include ${ORIGIN_2024_BASE_LANGUAGE}.`)
    }
    if (originLanguageChoiceUnits !== ORIGIN_2024_LANGUAGE_CHOICE_COUNT) {
      throw new Error('2024 origin system must provide exactly two origin language choices.')
    }
    return
  }

  if (hasBackgroundAbilityBonuses || hasBackgroundAbilityChoices) {
    throw new Error('2014 origin system cannot retain background ability-score origin grants.')
  }
  if (countOriginFeatUnits(ledger) !== expectedClassicBackgroundFeatUnits) {
    throw new Error('2014 background feats must match the authored background grant.')
  }
}
