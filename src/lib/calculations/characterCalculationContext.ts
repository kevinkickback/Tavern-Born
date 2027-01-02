import { getAlchemistChemicalDefenses } from '@/lib/5etools/artificerAlchemistSpells'
import {
  getArtificerAttunedSaveBonus,
  getArtificerAttunementLimit,
  getCurrentArtificerRules,
} from '@/lib/5etools/artificerJourneyRules'
import { isTceArtificer } from '@/lib/5etools/artificerSpellReprints'
import {
  BEAR_ASPECT_TARGET,
  CLASSIC_ASPECT_TARGET,
  getCurrentBarbarianJourneyFeature,
  getInheritedBarbarianJourneyFeature,
  hasCurrentBearAspect,
} from '@/lib/5etools/barbarianJourneySources'
import {
  getSavedBarbarianPathOption,
  WILD_HEART_ASPECT,
} from '@/lib/5etools/barbarianPathChoiceIdentity'
import { getCurrentWildHeartAspects } from '@/lib/5etools/barbarianPathChoices'
import { hasCurrentBardDanceDefense } from '@/lib/5etools/bardCollegeFeatures'
import { getCurrentBardJackOfAllTrades } from '@/lib/5etools/bardSpellSources'
import { getClassicSpellReprints } from '@/lib/5etools/classicSpellReprints'
import { CLASS_ORDERS } from '@/lib/5etools/classOrderIdentity'
import { decodeClassProficiencyChoiceId } from '@/lib/5etools/classProficiencyIdentity'
import { findClassReference } from '@/lib/5etools/classReference'
import { getEarnedDraconicResilience } from '@/lib/5etools/draconicResilience'
import {
  type EntityLookupSet,
  type ResolvedRaceReference,
  resolveBackgroundReference,
  resolveClassReference,
  resolveFeatReference,
  resolveRaceReference,
} from '@/lib/5etools/entityResolvers'
import {
  getCurrentMonkBaseRules,
  getInheritedMonkBaseRules,
  getMonkAbilityIncrease,
  getMonkUnarmoredDefense,
  getMonkUnarmoredMovement,
} from '@/lib/5etools/monkBaseRules'
import { deriveMonkSubclassSenses } from '@/lib/5etools/monkSubclassRules'
import {
  getCurrentMysticRules,
  getMysticBodyEffects,
  getMysticImmortalDurability,
  isMysticJourneyOwner,
} from '@/lib/5etools/mysticJourneyRules'
import { getRetainedRankedExpansion } from '@/lib/5etools/retainedSubclassSpells'
import { deriveRevisedAffinityEffects } from '@/lib/5etools/revisedElementalAffinity'
import { getScionResistance } from '@/lib/5etools/rogueScion'
import { CORE_RULES_METADATA } from '@/lib/5etools/rulesetMetadata'
import { projectArcanaFeatSpells } from '@/lib/character/arcanaFeatCasting'
import {
  type AtWillInvocationSpellStatus,
  getAtWillInvocationSpellStatuses,
} from '@/lib/character/atWillInvocationSpells'
import { scopeClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import {
  getClassChoiceDeclaration,
  getClassChoiceFeatureTarget,
  getFeatureOwnerKey,
} from '@/lib/character/classChoiceIdentity'
import type { ClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceOptions'
import {
  projectCurrentClassicBackgroundFeat,
  resolveCurrentClassicBackgroundFeat,
} from '@/lib/character/classicBackgroundFeatAuthority'
import { projectClassicBackgroundFeatSpells } from '@/lib/character/classicBackgroundFeatSpells'
import { getCurrentClassOrder } from '@/lib/character/classOrder'
import {
  getEffectiveOwnerProficiencyChoices,
  getOwnedSubclassSkillModifiers,
} from '@/lib/character/classProficiencyAuthority'
import { resolveClassProficiencyState } from '@/lib/character/classProficiencySelections'
import { getFeatOptionGrantName } from '@/lib/character/commands/featCommandIdentity'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import { retractFeatOptionsCommand } from '@/lib/character/commands/featCommands'
import { deriveConditionalProficiencyNotes } from '@/lib/character/conditionalProficiencyNotes'
import {
  projectCoreFeatSpells,
  projectInheritedListFeatAbilityBonuses,
} from '@/lib/character/coreFeatCasting'
import type { DailyClassSpellStatus } from '@/lib/character/dailyClassSpells'
import { projectDeclaredInvocationSpells } from '@/lib/character/declaredInvocationSpells'
import {
  type ClassChoicePrerequisiteContext,
  getEffectiveClassChoiceFeatureRoutes,
  projectEffectiveClassChoiceFeatures,
} from '@/lib/character/effectiveClassChoiceFeatures'
import { getEldritchAdeptCastings } from '@/lib/character/eldritchAdept'
import {
  type EpicBoonSlot,
  getEpicBoonSlots,
  isEpicBoonIncreaseWithinCap,
  projectEpicBoonSlots,
  withoutEpicBoonSelection,
} from '@/lib/character/epicBoonSlots'
import {
  createFeatSetupGrantFilter,
  hasCurrentFeatCastingOwner,
} from '@/lib/character/featCastingOwner'
import type { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import { createFeatSpellListExpansionLookup } from '@/lib/character/featSpellListExpansion'
import { getFighterStylePair } from '@/lib/character/fighterStyleChoices'
import {
  getHomebrewFeatAbilityBonuses,
  isCurrentFeatAbilityBonus,
} from '@/lib/character/homebrewFeatAbility'
import {
  applySpellbookSpecialtyPreparation,
  type ManagedClassSpellContext,
  type ManagedClassSpellStatus,
  projectManagedClassSpellState,
} from '@/lib/character/managedClassSpells'
import type { ClassFixedSpellStatus } from '@/lib/character/optionalClassFixedSpells'
import { getPresentPactEquipment } from '@/lib/character/pactWeapons'
import { deriveQuickRitual, type QuickRitual } from '@/lib/character/quickRitual'
import { refreshRaceAbilityState } from '@/lib/character/raceAbilityState'
import {
  deriveRacialDefenseEffects,
  refreshRacialDefenseState,
} from '@/lib/character/racialDefenseState'
import { refreshRevisedHumanFeatState } from '@/lib/character/revisedHumanFeatState'
import { refreshSpecialSpellKinds } from '@/lib/character/specialSpellState'
import {
  deriveStormAuraEffects,
  getStormAuraSelectionStates,
} from '@/lib/character/stormAuraSelections'
import { getCharacterClassEntries, getTotalCharacterLevel } from '@/lib/characterUtils'
import {
  gateHomebrewMechanicalLookups,
  projectHomebrewCharacterMechanics,
} from '@/lib/homebrew/characterMechanics'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { getSelectedRaceAbilityChoices, isSelectedRaceOwner } from '@/lib/provenance/raceOwnership'
import { getEffectiveSources } from '@/lib/sourceCompatibility'
import type { Background5e, Class5e, Feat5e, Race5e } from '@/types/5etools'
import type { AbilityName, AbilityScores, Character, Equipment } from '@/types/character'
import type { CharacterEffect } from '@/types/effects'
import {
  ABILITY_NAMES,
  type BackgroundAbilityData,
  buildBackgroundBonuses,
  buildRacialBonuses,
  getBackgroundAbilityData,
  getRaceAbilityData,
  makeDefaultAbilityScores,
  normalizeAbilityName,
  type RaceAbilityData,
} from './abilityScores'
import {
  deriveStructuredFeatEffects,
  deriveStructuredItemEffects,
  deriveStructuredRaceEffects,
  getCharacterEffectResolutionContext,
  getCharacterEffects,
} from './characterEffects'
import { deriveClassicAlertInitiative } from './classicAlertInitiative'
import { deriveCurrentClassCasting } from './currentClassCasting'
import {
  type EffectResolutionContext,
  isCharacterEffectActive,
  resolveNumericEffect,
} from './effects'
import { deriveFighterPassiveEffects } from './fighterPassiveEffects'
import {
  ABILITY_SCORE_ABSOLUTE_MAX,
  ABILITY_SCORE_MAX,
  getAbilityModifier,
  getAbilityScoreCap,
  getProficiencyBonus,
} from './gameRules'
import { deriveInvocationMovementEffects } from './invocationMovementEffects'
import { getArmorEquipmentSlots, getNormalizedItemTraits } from './itemClassification'
import { type EffectiveMovement, getEffectiveCharacterMovement, getWalkingSpeed } from './movement'
import { refreshNativeRacialSpellState } from './nativeRacialSpells'
import {
  normalizeBackgroundForOriginSystem,
  normalizeRaceSelectionForOriginSystem,
} from './originSystem'
import { deriveRangerPassiveEffects } from './rangerPassiveEffects'
import { deriveRoguePassiveEffects } from './roguePassiveEffects'
import { ALL_SKILLS } from './skills'
import { calculateSpellcastingNumbers, type SpellcastingNumbers } from './spellProfiles.casting'
import { getCavernousSight, getStoneThrow, projectKeennessFeat } from './stoneGiantFeat'

type CoreRulesMetadata = (typeof CORE_RULES_METADATA)[keyof typeof CORE_RULES_METADATA] & {
  originSystem: Character['originSystem']
}

export interface EffectiveAbilityScoreData {
  base: AbilityScores
  intrinsic: AbilityScores
  total: AbilityScores
  modifiers: Record<AbilityName, number>
  normalizedRaceSelection: ReturnType<typeof normalizeRaceSelectionForOriginSystem>
  raceAsiData: RaceAbilityData
  hasDataDrivenRacialBonuses: boolean
  racialBonuses: Partial<Record<AbilityName, number>>
  normalizedBackground: Background5e | undefined
  backgroundAbilityData: BackgroundAbilityData
  backgroundBonuses: Partial<Record<AbilityName, number>>
  asiBonuses: Partial<Record<AbilityName, number>>
  featBonuses: Partial<Record<AbilityName, number>>
}

interface CharacterEquipmentCalculationState {
  attunementLimit: number
  all: readonly Equipment[]
  present: readonly Equipment[]
  equipped: readonly Equipment[]
  attuned: readonly Equipment[]
}

export interface CharacterCalculationContext {
  /** Read-only mechanics; character retains persistable selections and recovery snapshots. */
  effectiveCharacter: Character
  character: Character
  lookups: {
    primary: EntityLookupSet
    raw: EntityLookupSet
    /** Readiness requires an explicitly supplied raw item map to establish absence. */
    rawItemsAuthoritative: boolean
  }
  rules: CoreRulesMetadata
  raceResolution: ResolvedRaceReference
  background: Background5e | undefined
  classes: readonly Class5e[]
  classChoices: {
    classes: readonly Class5e[]
    epicBoonSlots: readonly EpicBoonSlot[]
    catalogs?: ClassChoiceFeatureCatalogs
    feats?: readonly Feat5e[]
    spellContext?: ManagedClassSpellContext
    prerequisites: ClassChoicePrerequisiteContext
  }
  feats: readonly Feat5e[]
  abilityScores: EffectiveAbilityScoreData
  managedClassSpellStatuses: readonly ManagedClassSpellStatus[]
  dailyClassSpellStatuses: readonly DailyClassSpellStatus[]
  fixedClassSpellStatuses: readonly ClassFixedSpellStatus[]
  atWillInvocationSpellStatuses: readonly AtWillInvocationSpellStatus[]
  classCasting: ReturnType<typeof deriveCurrentClassCasting>
  quickRitual?: QuickRitual
  featCasting?: FeatCastingDetail
  featCastings: FeatCastingDetail[]
  featSpellTargetingNotes: ReadonlyMap<string, readonly string[]>
  giantStrike: ReturnType<typeof projectClassicBackgroundFeatSpells>['giantStrike']
  stoneThrow?: ReturnType<typeof getStoneThrow>
  planarInfusion: ReturnType<typeof projectClassicBackgroundFeatSpells>['planarInfusion']
  activeInheritedFeatKeys: ReadonlySet<string>
  initiativeModifier: number
  senses: readonly EffectiveSense[]
  equipment: CharacterEquipmentCalculationState
  movement: EffectiveMovement
  effects: {
    sourceDeclarations: readonly CharacterEffect[]
    declarations: readonly CharacterEffect[]
    resolutionContext: EffectResolutionContext
  }
}

type FeatCastingDetail = ReturnType<
  typeof projectClassicBackgroundFeatSpells
>['castings'][number] & {
  detail: SpellcastingNumbers & { sourceName: string; source: string }
}

interface EffectiveSense {
  type: string
  range?: number
}

function deriveEffectiveSenses(
  character: Character,
  effects: readonly CharacterEffect[],
  context: EffectResolutionContext,
): EffectiveSense[] {
  const senses = new Map<string, EffectiveSense>()
  const storedSenseKeys = new Set<string>()
  for (const vision of character.visions ?? []) {
    const key = vision.type.trim().toLowerCase()
    if (key) {
      senses.set(key, { ...vision })
      storedSenseKeys.add(key)
    }
  }
  for (const effect of effects) {
    if (effect.target.kind !== 'sense') continue
    const key = effect.target.sense.trim().toLowerCase()
    if (key && !senses.has(key)) senses.set(key, { type: effect.target.sense })
  }

  return [...senses.entries()].flatMap(([key, sense]) => {
    const resolved = resolveNumericEffect(
      sense.range ?? 0,
      { kind: 'sense', sense: key },
      effects,
      context,
    )
    if (resolved.steps.length === 0 && sense.range === undefined) {
      return storedSenseKeys.has(key) ? [sense] : []
    }
    const range = Math.max(0, Math.trunc(resolved.value))
    return range > 0 ? [{ ...sense, range }] : []
  })
}

function getProvenanceRacialBonuses(
  character: Character | null | undefined,
): Partial<Record<AbilityName, number>> {
  if (!character?.race || character.originSystem === '2024') return {}
  const fixed = (character.provenance?.abilityBonuses ?? []).flatMap((record) => {
    const ability = normalizeAbilityName(record.ability)
    return ability && isSelectedRaceOwner(record.sourceTag, character)
      ? [{ ability, value: record.value }]
      : []
  })
  const records = character.provenance
    ? getSelectedRaceAbilityChoices(character.provenance, character)
    : []
  return buildRacialBonuses(
    {
      fixed,
      choices: records.map((record) => ({
        amount: record.amount,
        count: record.chooseCount,
        from:
          record.optionPool.length === 0
            ? [...ABILITY_NAMES]
            : record.optionPool
                .map(normalizeAbilityName)
                .filter((ability): ability is AbilityName => ability !== null),
      })),
    },
    records.map((record) => record.selected),
  )
}

function addBonuses(scores: AbilityScores, bonuses: Partial<Record<AbilityName, number>>): void {
  for (const [ability, bonus] of Object.entries(bonuses)) {
    scores[ability as AbilityName] = (scores[ability as AbilityName] ?? 0) + (bonus ?? 0)
  }
}

function getIntrinsicAbilityScores({
  base,
  racialBonuses,
  backgroundBonuses,
  asiBonuses,
  featBonuses,
}: Pick<
  EffectiveAbilityScoreData,
  'base' | 'racialBonuses' | 'backgroundBonuses' | 'asiBonuses' | 'featBonuses'
>): AbilityScores {
  const scores = { ...base }
  addBonuses(scores, racialBonuses)
  addBonuses(scores, backgroundBonuses)
  addBonuses(scores, asiBonuses)
  addBonuses(scores, featBonuses)
  return scores
}

function getProvenanceFeatBonuses(
  character: Character | null | undefined,
): Partial<Record<AbilityName, number>> {
  const bonuses: Partial<Record<AbilityName, number>> = {}
  for (const record of character?.provenance?.abilityBonuses ?? []) {
    if (record.sourceTag.sourceType !== 'feat') continue
    const ability = normalizeAbilityName(record.ability)
    if (ability) bonuses[ability] = (bonuses[ability] ?? 0) + record.value
  }
  return bonuses
}

function getFeatIncreasesWithHigherCap(
  character: Character | null | undefined,
  resolveFeat: ((name: string, source: string) => Feat5e | undefined) | undefined,
  maximumScore: number,
) {
  return (character?.provenance?.abilityBonuses ?? []).flatMap((bonus) => {
    const { value, sourceTag } = bonus
    if (sourceTag.sourceType !== 'feat') return []
    const ability = normalizeAbilityName(bonus.ability)
    if (!ability) return []
    const feat = sourceTag.sourceRef
      ? resolveFeat?.(getFeatOptionGrantName(sourceTag), sourceTag.sourceRef)
      : undefined
    // Retain saved gains within the previous ceiling while their exact source limit is unknown.
    if (!feat && value > 0) {
      return [{ ability, value, maximum: Math.min(ABILITY_SCORE_ABSOLUTE_MAX, maximumScore) }]
    }
    const maximum = feat?.ability?.reduce((highest, block) => {
      if (!(typeof block.max === 'number' && block.max > highest)) return highest
      const matchesChoice =
        Array.isArray(block.choose?.from) &&
        block.choose.from.some((option) => normalizeAbilityName(option) === ability)
      const matchesFixed = Object.entries(block).some(
        ([key, amount]) =>
          normalizeAbilityName(key) === ability && typeof amount === 'number' && amount > 0,
      )
      return matchesChoice || matchesFixed ? Math.min(block.max, maximumScore) : highest
    }, ABILITY_SCORE_MAX)
    return maximum && maximum > ABILITY_SCORE_MAX ? [{ ability, value, maximum }] : []
  })
}

export function deriveEffectiveAbilityScores(
  character: Character | null | undefined,
  race?: Race5e,
  subrace?: Race5e,
  background?: Background5e,
  sourceEffects: readonly CharacterEffect[] = [],
  intrinsicIncreases: readonly {
    abilities: readonly AbilityName[]
    amount: number
    maximum: number
  }[] = [],
  featAbility?: {
    resolve?: (name: string, source: string) => Feat5e | undefined
    current?: readonly Feat5e[]
    sourceCatalog?: EntityLookupSet['sourceCatalog']
    ownerAvailable?: (owner: ReturnType<typeof getFeatSetupOwners>[number]) => boolean
  },
): EffectiveAbilityScoreData {
  if (character && featAbility?.current && featAbility.ownerAvailable) {
    const active = createFeatSetupGrantFilter(
      character,
      featAbility.current,
      featAbility.sourceCatalog,
      featAbility.ownerAvailable,
    )
    character = {
      ...character,
      provenance: {
        ...character.provenance,
        abilityBonuses: character.provenance.abilityBonuses.filter((record) =>
          active(record.sourceTag, (owner) =>
            isCurrentFeatAbilityBonus(owner.data, owner.options, record),
          ),
        ),
      },
    }
  }
  if (character) character = refreshRaceAbilityState(character, race, subrace)
  const base = character ? { ...character.abilityScores } : makeDefaultAbilityScores(8)
  const originSystem = character?.originSystem ?? '2014'
  const normalizedRaceSelection = normalizeRaceSelectionForOriginSystem(race, subrace, originSystem)
  const hasResolvedRaceSelection = Boolean(race) && (!character?.subrace || Boolean(subrace))
  const raceAsiData = hasResolvedRaceSelection
    ? getRaceAbilityData(
        normalizedRaceSelection.race,
        normalizedRaceSelection.subrace,
        character?.raceAsiBlockIndex ?? 0,
      )
    : { fixed: [], choices: [] }
  const hasDataDrivenRacialBonuses = raceAsiData.fixed.length > 0 || raceAsiData.choices.length > 0
  const racialBonuses = hasResolvedRaceSelection
    ? buildRacialBonuses(raceAsiData, character?.raceAsiChoices ?? [])
    : getProvenanceRacialBonuses(character)

  const normalizedBackground = normalizeBackgroundForOriginSystem(background, originSystem)
  const backgroundAbilityData = getBackgroundAbilityData(normalizedBackground)
  const backgroundBonuses = buildBackgroundBonuses(
    backgroundAbilityData,
    character?.backgroundAsiBlockIndex ?? 0,
    character?.backgroundAsiChoices ?? [],
  )
  const asiBonuses: Partial<Record<AbilityName, number>> = {}
  for (const choice of character?.asiChoices ?? []) {
    for (const [abilityName, amount] of Object.entries(choice.abilityChanges)) {
      const ability = abilityName as AbilityName
      asiBonuses[ability] = (asiBonuses[ability] ?? 0) + amount
    }
  }
  const featBonuses = getProvenanceFeatBonuses(character)
  const homebrewBonuses =
    character && featAbility?.current
      ? getHomebrewFeatAbilityBonuses(
          character,
          featAbility.current,
          featAbility.sourceCatalog,
          featAbility.ownerAvailable,
        )
      : []
  for (const { ability, value } of homebrewBonuses)
    featBonuses[ability] = (featBonuses[ability] ?? 0) + value

  const total = getIntrinsicAbilityScores({
    base,
    racialBonuses,
    backgroundBonuses,
    asiBonuses,
    featBonuses,
  })
  const allowAbove20 = character?.variantRules?.allowAbilityScoresAbove20
  const cap = getAbilityScoreCap(allowAbove20)
  const maximumScore = allowAbove20
    ? cap
    : CORE_RULES_METADATA[originSystem].abilityScoreAbsoluteMaximum
  // A feat with its own higher limit follows that limit after applying ordinary increases.
  const cappedFeatIncreases = getFeatIncreasesWithHigherCap(
    character,
    featAbility?.resolve,
    maximumScore,
  )
  const cappedHomebrew = homebrewBonuses.flatMap(({ ability, value, maximum }) =>
    maximum !== undefined && maximum !== cap
      ? [{ ability, value, maximum: Math.min(maximum, maximumScore) }]
      : [],
  )
  cappedFeatIncreases.push(...cappedHomebrew)
  const mixedCapAbilities = new Set(cappedHomebrew.map(({ ability }) => ability))
  for (const { ability, value } of cappedFeatIncreases) total[ability] -= value
  for (const ability of ABILITY_NAMES) {
    total[ability] = Math.min(total[ability], cap)
    const increases = cappedFeatIncreases.filter((increase) => increase.ability === ability)
    if (mixedCapAbilities.has(ability)) increases.sort((a, b) => a.maximum - b.maximum)
    for (const { value, maximum } of increases) {
      total[ability] = Math.max(total[ability], Math.min(total[ability] + value, maximum))
    }
  }
  const intrinsic = { ...total }
  // Earned capstones change intrinsic scores. Item effects still resolve afterwards.
  for (const increase of intrinsicIncreases) {
    for (const ability of increase.abilities) {
      const score = total[ability]
      total[ability] = Math.max(score, Math.min(increase.maximum, score + increase.amount))
    }
  }

  if (character) {
    const effects = getCharacterEffects(character, getTotalCharacterLevel(character), sourceEffects)
    const effectContext = getCharacterEffectResolutionContext(character)
    for (const ability of Object.keys(total) as AbilityName[]) {
      total[ability] = Math.max(
        1,
        Math.min(
          maximumScore,
          Math.trunc(
            resolveNumericEffect(
              total[ability],
              { kind: 'ability-score', ability },
              effects,
              effectContext,
            ).value,
          ),
        ),
      )
    }
  }

  return {
    base,
    intrinsic,
    total,
    modifiers: Object.fromEntries(
      Object.entries(total).map(([ability, score]) => [ability, getAbilityModifier(score)]),
    ) as Record<AbilityName, number>,
    normalizedRaceSelection,
    raceAsiData,
    hasDataDrivenRacialBonuses,
    racialBonuses,
    normalizedBackground,
    backgroundAbilityData,
    backgroundBonuses,
    asiBonuses,
    featBonuses,
  }
}

export function createCharacterCalculationContext(
  character: Character,
  primaryLookups: EntityLookupSet,
  rawLookups?: EntityLookupSet,
): CharacterCalculationContext {
  rawLookups = rawLookups && gateHomebrewMechanicalLookups(primaryLookups, rawLookups)
  const intent = calculateCharacterContext(character, primaryLookups, rawLookups)
  const projected = projectHomebrewCharacterMechanics(
    intent.character,
    primaryLookups,
    intent.abilityScores.total,
  )
  if (projected === intent.character) return intent
  const effective = calculateCharacterContext(projected, primaryLookups, rawLookups)
  return {
    ...effective,
    character: intent.character,
    effectiveCharacter: projectHomebrewCharacterMechanics(
      effective.character,
      primaryLookups,
      effective.abilityScores.total,
    ),
  }
}

function calculateCharacterContext(
  character: Character,
  primaryLookups: EntityLookupSet,
  rawLookups?: EntityLookupSet,
): CharacterCalculationContext {
  const rawItemsAuthoritative = rawLookups?.itemLookup !== undefined
  rawLookups ??= primaryLookups
  const raceResolution = resolveRaceReference(
    {
      name: character.race,
      source: character.raceSource,
      subraceName: character.subrace,
      subraceSource: character.subraceSource,
    },
    primaryLookups,
    rawLookups,
  )
  character = refreshRaceAbilityState(
    character,
    raceResolution.parentRace,
    raceResolution.subraceData,
  )
  character = refreshRacialDefenseState(
    character,
    raceResolution.parentRace,
    raceResolution.subraceData,
  )
  character = refreshSpecialSpellKinds(
    character,
    primaryLookups.spellsByKey,
    rawLookups.spellsByKey,
  )
  character = refreshNativeRacialSpellState(character, raceResolution, {
    spellsByKey: primaryLookups.spellsByKey,
    rawSpellsByKey: rawLookups.spellsByKey,
  })
  const currentFeats =
    primaryLookups.featExpertiseFeats ??
    primaryLookups.classChoiceFeatureCatalogs?.featExpertiseFeats ??
    Object.values(primaryLookups.featsByKey ?? {})
  const managedSpellContext = {
    catalogs: primaryLookups.classChoiceFeatureCatalogs,
    spellsByKey: primaryLookups.spellsByKey,
    oathSpellSourceByKey: rawLookups.spellsByKey,
    featSpellListExpansions: createFeatSpellListExpansionLookup(currentFeats, primaryLookups),
    classicSpellReprints:
      character.originSystem === '2024' &&
      character.classProgression.some(
        (entry) =>
          isTceArtificer(entry) ||
          findClassReference(
            entry,
            primaryLookups.classChoiceFeatureCatalogs?.classes,
          )?.subclasses?.some(
            (subclass) =>
              findClassReference({ name: entry.subclass, source: entry.subclassSource }, [
                subclass,
              ]) && getRetainedRankedExpansion(subclass),
          ),
      )
        ? getClassicSpellReprints(rawLookups.spellsByKey)
        : undefined,
    currentRaceResolution: resolveRaceReference(
      {
        name: character.race,
        source: character.raceSource,
        subraceName: character.subrace,
        subraceSource: character.subraceSource,
      },
      primaryLookups,
      primaryLookups,
    ),
  }
  character = refreshRevisedHumanFeatState(
    character,
    managedSpellContext.currentRaceResolution?.parentRace,
  )
  character = projectCurrentClassicBackgroundFeat(character, currentFeats, primaryLookups)
  const featSpells = projectClassicBackgroundFeatSpells(
    character,
    currentFeats,
    primaryLookups,
    rawLookups.spellsByKey,
  )
  character = featSpells.character
  let epicBoonSlots = getEpicBoonSlots(
    character,
    primaryLookups.classChoiceFeatureCatalogs,
    currentFeats,
    rawLookups.classesByKey,
  )
  character = projectEpicBoonSlots(character, epicBoonSlots)
  const dailyIntentSource = character
  const initialManagedSpells = projectManagedClassSpellState(character, managedSpellContext)
  character = initialManagedSpells.character
  const savedClassFeats = character.classFeatChoices
  character = projectEffectiveClassChoiceFeatures(
    character,
    primaryLookups.classChoiceFeatureCatalogs,
    { knownWarlockCantrips: initialManagedSpells.knownWarlockCantrips },
  )
  if (character.classFeatChoices !== savedClassFeats) {
    for (const saved of savedClassFeats ?? []) {
      if (!getFighterStylePair(saved.id)) continue
      const active = character.classFeatChoices?.find((choice) => choice.id === saved.id)
      for (const feat of saved.feats) {
        if (
          !feat.options ||
          active?.feats.some((row) => getFeatSelectionKey(row) === getFeatSelectionKey(feat))
        )
          continue
        character = applyCharacterCommandResult(
          character,
          retractFeatOptionsCommand(
            { ...character, classFeatChoices: savedClassFeats },
            character.provenance,
            { ...feat, classFeatChoiceId: saved.id },
            feat.options,
          ),
        )
      }
    }
  }
  const proficiencyState = resolveClassProficiencyState(character, {
    ...(primaryLookups.classChoiceFeatureCatalogs ?? { classFeatures: [], subclassFeatures: [] }),
    featOriginLookups: primaryLookups,
    featExpertiseFeats:
      primaryLookups.featExpertiseFeats ?? Object.values(primaryLookups.featsByKey ?? {}),
  })
  character = proficiencyState.character
  character = projectInheritedListFeatAbilityBonuses(character, currentFeats, primaryLookups)
  const background = resolveBackgroundReference(
    { name: character.background, source: character.backgroundSource },
    primaryLookups,
    rawLookups,
  )
  const classes = getCharacterClassEntries(character).flatMap((entry) => {
    const resolved = resolveClassReference(entry, primaryLookups, rawLookups)
    return resolved ? [resolved] : []
  })
  const allEquipment = character.equipment ?? []
  const selectedFeats = [
    ...(character.feats ?? []),
    ...(character.specialFeats ?? []),
    ...(character.classFeatChoices ?? []).flatMap((choice) => choice.feats),
  ]
  const resolvedFeats = selectedFeats.flatMap((feat) => {
    const resolved = resolveFeatReference(feat, primaryLookups, rawLookups)
    return resolved ? [resolved] : []
  })
  const resolveAbilityFeat = (name: string, source: string) =>
    resolveFeatReference({ name, source }, primaryLookups, rawLookups)
  const featAbility = {
    resolve: resolveAbilityFeat,
    current: currentFeats,
    ownerAvailable: (owner: ReturnType<typeof getFeatSetupOwners>[number]) =>
      hasCurrentFeatCastingOwner(character, owner, primaryLookups),
    sourceCatalog:
      primaryLookups.sourceCatalog ?? primaryLookups.classChoiceFeatureCatalogs?.sourceCatalog,
  }
  const choiceClasses =
    primaryLookups.classChoiceClasses ?? Object.values(primaryLookups.classesByKey ?? {})
  const choiceCatalogs = primaryLookups.classChoiceFeatureCatalogs
  const presentEquipment = getPresentPactEquipment(character, choiceCatalogs)
  const equipmentContext =
    presentEquipment === allEquipment ? character : { ...character, equipment: presentEquipment }
  const effectResolutionContext = getCharacterEffectResolutionContext(equipmentContext)
  const baseSourceEffects = [
    ...deriveStructuredRaceEffects(raceResolution.mergedRace),
    ...deriveRacialDefenseEffects(character.racialDefenses),
    ...deriveStructuredFeatEffects(resolvedFeats),
    ...featSpells.effects,
    ...deriveClassicAlertInitiative(character, currentFeats, primaryLookups),
    ...deriveClassicBackgroundTough(character, currentFeats, primaryLookups),
    ...deriveRevisedAffinityEffects(character, choiceCatalogs),
    ...deriveStormAuraEffects(
      getStormAuraSelectionStates(character, choiceClasses, choiceCatalogs),
    ),
    ...deriveStructuredItemEffects(
      presentEquipment,
      primaryLookups.itemLookup,
      rawLookups.itemLookup,
      character.allowedSources &&
        getEffectiveSources(
          character.allowedSources,
          character.originSystem,
          primaryLookups.sourceCatalog,
        ),
    ),
  ]
  // Recheck the cap against current intrinsic scores before applying the slot's own bonus.
  for (const slot of epicBoonSlots) {
    if (!slot.asi) continue
    const withoutAsi = withoutEpicBoonSelection(character, slot.owner)
    const before = deriveEffectiveAbilityScores(
      projectKeennessFeat(withoutAsi, currentFeats, primaryLookups).character,
      raceResolution.parentRace,
      raceResolution.subraceData,
      background,
      [],
      [],
      featAbility,
    ).intrinsic
    if (
      isEpicBoonIncreaseWithinCap(
        slot.asi.abilityChanges,
        before,
        getAbilityScoreCap(character.variantRules?.allowAbilityScoresAbove20),
      )
    )
      continue
    character = withoutAsi
    epicBoonSlots = epicBoonSlots.map((row) =>
      row === slot ? { ...row, state: 'unavailable', asi: undefined } : row,
    )
  }
  const champion = getCurrentBarbarianJourneyFeature(character, choiceCatalogs, 'primal champion')
  const monk = getCurrentMonkBaseRules(character, choiceCatalogs)
  const monkIncrease = getMonkAbilityIncrease(monk)
  const keenness = projectKeennessFeat(character, currentFeats, primaryLookups)
  const abilityScores = deriveEffectiveAbilityScores(
    keenness.character,
    raceResolution.parentRace,
    raceResolution.subraceData,
    background,
    baseSourceEffects,
    [
      ...(champion
        ? [
            {
              abilities: ['strength', 'constitution'] as const,
              amount: 4,
              maximum: champion.source === 'phb' ? 24 : 25,
            },
          ]
        : []),
      ...(monkIncrease ? [monkIncrease] : []),
    ],
    featAbility,
  )
  const managedSpells = projectManagedClassSpellState(
    character,
    {
      ...managedSpellContext,
      abilityScores: abilityScores.total,
    },
    dailyIntentSource,
  )
  const prerequisites = {
    effectiveAbilityScores: abilityScores.total,
    effectiveSpellProfiles: managedSpells.independentSpellProfiles,
    knownWarlockCantrips: managedSpells.knownWarlockCantrips,
  }
  const classChoices = {
    classes: choiceClasses,
    epicBoonSlots,
    catalogs: choiceCatalogs,
    feats: primaryLookups.featExpertiseFeats,
    prerequisites,
    spellContext: {
      ...managedSpellContext,
      abilityScores: abilityScores.total,
      independentSpellProfiles: managedSpells.independentSpellProfiles,
      bookPreparationProfiles: managedSpells.bookPreparationProfiles,
    },
  }
  const currentSpells = applySpellbookSpecialtyPreparation(
    managedSpells.character,
    managedSpells.statuses,
  )
  const atWillInvocationSpellStatuses = getAtWillInvocationSpellStatuses(
    currentSpells,
    choiceCatalogs,
    prerequisites,
    primaryLookups.spellsByKey,
  )
  const invocationSpells = projectDeclaredInvocationSpells(
    currentSpells,
    choiceCatalogs,
    prerequisites,
    primaryLookups.spellsByKey,
    rawLookups.spellsByKey,
  )
  character = projectEffectiveClassChoiceFeatures(
    invocationSpells.character,
    choiceCatalogs,
    prerequisites,
  )
  const arcana = projectArcanaFeatSpells(character, currentFeats, primaryLookups)
  const coreFeatSpells = projectCoreFeatSpells(
    arcana.character,
    currentFeats,
    primaryLookups,
    rawLookups.featsByKey,
  )
  character = coreFeatSpells.character
  // Skill modifiers and explanatory notes do not feed back into ability or prerequisite calculations.
  const orderSkillEffects = CLASS_ORDERS.flatMap((order): CharacterEffect[] => {
    const current = getCurrentClassOrder(character, order, choiceCatalogs)
    if (current?.branch !== 'caster') return []
    const label = order.caster.name
    return order.caster.skills.map((skill) => ({
      id: `${order.id}:${label.toLowerCase()}:${skill}`,
      label,
      source: { kind: 'class', name: label, source: 'XPHB', provenance: { choiceId: order.id } },
      target: { kind: 'skill-modifier', skill, ability: 'intelligence' },
      operation: { kind: 'add', value: Math.max(1, abilityScores.modifiers.wisdom) },
    }))
  })
  const fighterEffects = deriveFighterPassiveEffects(character, choiceCatalogs)
  const fighterHalfProficiencySkills = new Set(
    fighterEffects.flatMap(({ target, operation }) =>
      target.kind === 'skill-modifier' && operation.kind === 'add' ? [target.skill] : [],
    ),
  )
  const fighterHasInitiativeProficiency = fighterEffects.some(
    (effect) =>
      effect.target.kind === 'initiative' &&
      effect.operation.kind === 'add' &&
      isCharacterEffectActive(effect, effectResolutionContext),
  )
  const artificer = getCurrentArtificerRules(character, choiceCatalogs)
  const attuned = allEquipment.filter((item) => item.attuned)
  const artificerBonus = getArtificerAttunedSaveBonus(artificer, attuned.length)
  const sourceEffects = [
    ...baseSourceEffects,
    ...deriveDraconicResilienceEffects(character, choiceCatalogs, abilityScores.modifiers),
    ...deriveMysticPassiveEffects(character, choiceCatalogs, abilityScores.modifiers),
    ...getOwnedSubclassSkillModifiers(character, abilityScores.modifiers, proficiencyState.fixed),
    ...deriveGeniesSplendorEffects(character, choiceCatalogs, abilityScores.modifiers),
    ...deriveBardDanceEffects(character, choiceCatalogs, abilityScores.modifiers),
    ...deriveBardJackOfAllTradesEffects(character, choiceCatalogs).filter(({ target }) =>
      target.kind === 'initiative'
        ? !fighterHasInitiativeProficiency
        : target.kind !== 'skill-modifier' || !fighterHalfProficiencySkills.has(target.skill),
    ),
    ...fighterEffects,
    ...getScionResistance(character, choiceCatalogs?.classes),
    ...getAlchemistChemicalDefenses(character, choiceCatalogs?.classes),
    ...(artificer && artificerBonus
      ? ABILITY_NAMES.map(
          (ability): CharacterEffect => ({
            id: `${artificerBonus.feature.target}:${ability}`,
            label: artificerBonus.feature.name,
            source: {
              kind: 'class',
              name: artificerBonus.feature.name,
              source: artificer.owner.source,
            },
            target: { kind: 'saving-throw-modifier', ability },
            operation: { kind: 'add', value: artificerBonus.value },
          }),
        )
      : []),
    ...allMonkUnarmoredEffects(character, choiceCatalogs, abilityScores.modifiers, monk),
    ...deriveMonkSubclassSenses(character, choiceCatalogs?.classes),
    ...deriveBarbarianPassiveEffects(
      character,
      choiceCatalogs,
      abilityScores.modifiers,
      prerequisites,
    ),
    ...orderSkillEffects,
    ...deriveConditionalProficiencyNotes(
      character,
      choiceCatalogs,
      abilityScores.total,
      character.spells.spellProfiles,
      prerequisites,
    ),
  ]
  sourceEffects.push(
    ...deriveRangerPassiveEffects(
      character,
      choiceCatalogs,
      abilityScores.modifiers.wisdom,
      sourceEffects,
    ),
  )
  const wildHeart = deriveWildHeartAspectEffect(character, choiceCatalogs, sourceEffects)
  if (wildHeart) sourceEffects.push(wildHeart)
  sourceEffects.push(
    ...deriveRoguePassiveEffects(
      character,
      choiceCatalogs,
      abilityScores.modifiers.charisma,
      sourceEffects,
    ),
  )
  sourceEffects.push(
    ...deriveInvocationMovementEffects(character, choiceCatalogs, prerequisites, sourceEffects),
  )
  const cavernousSight = getCavernousSight(
    keenness.keenness,
    character,
    sourceEffects,
    effectResolutionContext,
  )
  if (cavernousSight) sourceEffects.push(cavernousSight)
  const totalLevel = getTotalCharacterLevel(character)
  const effects = getCharacterEffects(character, totalLevel, sourceEffects)
  const featCastings = [
    ...featSpells.castings,
    ...arcana.castings,
    ...coreFeatSpells.castings,
    ...getEldritchAdeptCastings(character, primaryLookups, managedSpells.independentSpellProfiles),
  ].map(
    (casting): FeatCastingDetail => ({
      ...casting,
      detail: {
        ...calculateSpellcastingNumbers(
          casting.profile.id,
          casting.profile.castingAbility,
          abilityScores.total,
          totalLevel,
          effects,
          effectResolutionContext,
        ),
        sourceName: casting.profile.label,
        source: casting.source,
      },
    }),
  )

  const classCasting = deriveCurrentClassCasting(
    character,
    choiceCatalogs,
    abilityScores.total,
    effects,
    effectResolutionContext,
    dailyIntentSource,
  )

  return {
    character,
    effectiveCharacter: character,
    lookups: { primary: primaryLookups, raw: rawLookups, rawItemsAuthoritative },
    rules: {
      originSystem: character.originSystem,
      ...CORE_RULES_METADATA[character.originSystem],
    },
    raceResolution,
    background,
    classes,
    classChoices,
    feats: resolvedFeats,
    abilityScores,
    managedClassSpellStatuses: managedSpells.statuses,
    dailyClassSpellStatuses: managedSpells.dailyStatuses,
    fixedClassSpellStatuses: [
      ...managedSpells.fixedClassSpellStatuses,
      ...invocationSpells.statuses,
    ],
    atWillInvocationSpellStatuses,
    giantStrike: featSpells.giantStrike,
    stoneThrow: getStoneThrow(
      keenness.keenness,
      abilityScores.total,
      totalLevel,
      effects,
      effectResolutionContext,
    ),
    planarInfusion: featSpells.planarInfusion,
    activeInheritedFeatKeys: featSpells.activeInheritedFeatKeys,
    featCasting: featSpells.castings.length ? featCastings[0] : undefined,
    featCastings,
    featSpellTargetingNotes: coreFeatSpells.targetingNotes,
    classCasting,
    quickRitual: deriveQuickRitual(
      character,
      currentFeats,
      primaryLookups,
      featCastings.map(({ profile }) => profile),
      classCasting.details,
      managedSpells.statuses,
    ),
    initiativeModifier: Math.trunc(
      resolveNumericEffect(
        abilityScores.modifiers.dexterity,
        { kind: 'initiative' },
        effects,
        effectResolutionContext,
      ).value,
    ),
    senses: deriveEffectiveSenses(character, effects, effectResolutionContext),
    equipment: {
      all: allEquipment,
      present: presentEquipment,
      equipped: presentEquipment.filter((item) => item.equipped),
      attuned,
      attunementLimit: getArtificerAttunementLimit(
        artificer,
        CORE_RULES_METADATA[character.originSystem].maxAttunedItems,
      ),
    },
    movement: getEffectiveCharacterMovement(
      presentEquipment === allEquipment ? character : { ...character, equipment: presentEquipment },
      sourceEffects,
    ),
    effects: {
      sourceDeclarations: sourceEffects,
      declarations: effects,
      resolutionContext: effectResolutionContext,
    },
  }
}

function deriveClassicBackgroundTough(
  character: Character,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
): CharacterEffect[] {
  const feat = character.provenance.feats.tough
    ?.map((tag) => resolveCurrentClassicBackgroundFeat(character, 'tough', tag, feats, lookups))
    .find(Boolean)
  if (!feat) return []
  return [
    {
      id: 'feat:Tough|PHB:hp',
      label: feat.name,
      source: { kind: 'feat', name: feat.name, source: feat.source },
      target: { kind: 'hit-point-maximum' },
      operation: { kind: 'add', value: 2 * getTotalCharacterLevel(character) },
    },
  ]
}

function deriveDraconicResilienceEffects(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  { dexterity, charisma }: AbilityScores,
): CharacterEffect[] {
  return getEarnedDraconicResilience(character, catalogs).flatMap((resilience) => {
    const { id, name, source, target, levels, revised } = resilience
    const origin = { kind: 'subclass' as const, name, source, entityId: target }
    const effects: CharacterEffect[] = [
      {
        id: `${id}:hp`,
        label: name,
        source: origin,
        target: { kind: 'hit-point-maximum' },
        operation: { kind: 'add', value: levels },
      },
    ]
    const ac = unarmoredBaseEffect(
      character.equipment,
      id,
      origin,
      dexterity + (revised ? 10 + charisma : 13),
    )
    if (ac) effects.push(ac)
    return effects
  })
}

function deriveMysticPassiveEffects(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  { dexterity, constitution }: AbilityScores,
): CharacterEffect[] {
  const owner = character.classProgression.find(isMysticJourneyOwner)
  const current = owner && getCurrentMysticRules(character, owner, catalogs)
  if (!current) return []
  const effects = getMysticBodyEffects(current)
  const durability = getMysticImmortalDurability(character, current)
  if (!durability) return effects
  const { target, hitPoints, armorClass } = durability
  const source = {
    kind: 'subclass' as const,
    name: 'Immortal Durability',
    source: current.owner.source,
    entityId: target,
  }
  effects.push({
    id: `${target}:hp`,
    label: source.name,
    source,
    target: { kind: 'hit-point-maximum' },
    operation: { kind: 'add', value: hitPoints },
  })
  const armor = unarmoredBaseEffect(
    character.equipment,
    target,
    source,
    armorClass + dexterity + constitution,
    false,
  )
  if (armor) effects.push(armor)
  return effects
}

const GENIES_SPLENDOR_TARGET =
  "subclass-feature|genie's splendor|paladin|xphb|noble genies|frhof|3|frhof"

function deriveGeniesSplendorEffects(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  { dexterity, charisma }: AbilityScores,
): CharacterEffect[] {
  const owners = character.classProgression.filter(
    (entry) => entry.name.toLowerCase() === 'paladin' && entry.source.toLowerCase() === 'xphb',
  )
  const owner = owners[0]
  if (
    owners.length !== 1 ||
    owner.levels < 3 ||
    owner.subclass?.toLowerCase() !== 'oath of the noble genies' ||
    owner.subclassSource?.toLowerCase() !== 'frhof'
  )
    return []
  const benefit = getEffectiveOwnerProficiencyChoices(character, owner, catalogs).find(
    (choice) => decodeClassProficiencyChoiceId(choice.id)?.target === GENIES_SPLENDOR_TARGET,
  )
  if (!benefit) return []
  const effect = unarmoredBaseEffect(
    character.equipment,
    GENIES_SPLENDOR_TARGET,
    {
      kind: 'subclass',
      name: benefit.owner.featureName ?? "Genie's Splendor",
      source: benefit.owner.featureSource ?? 'FRHoF',
      entityId: GENIES_SPLENDOR_TARGET,
    },
    10 + dexterity + charisma,
  )
  return effect ? [effect] : []
}

function deriveBardJackOfAllTradesEffects(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
): CharacterEffect[] {
  if (!catalogs) return []
  const bards = character.classProgression.filter(
    (row) => normalizeOwnerIdentity(row.name) === 'bard',
  )
  if (bards.length !== 1 || bards[0].levels < 2) return []
  const classes = catalogs.classes?.filter((row) => findClassReference(bards[0], [row]))
  if (classes?.length !== 1) return []
  const feature = getCurrentBardJackOfAllTrades(classes[0], catalogs)
  if (!feature) return []
  const proficient = new Set(character.proficiencies.skills.map(normalizeOwnerIdentity))
  const value = Math.floor(getProficiencyBonus(getTotalCharacterLevel(character)) / 2)
  const source = { kind: 'class' as const, name: feature.name, source: feature.source }
  const effects: CharacterEffect[] = ALL_SKILLS.filter((skill) => !proficient.has(skill)).map(
    (skill) => ({
      id: `bard:${feature.source}:jack-of-all-trades:${skill}`,
      label: feature.name,
      source,
      target: { kind: 'skill-modifier', skill },
      operation: { kind: 'add', value },
    }),
  )
  // The 2014 feature applies to nonproficient ability checks, including initiative.
  if (normalizeOwnerIdentity(feature.source) === 'phb') {
    effects.push({
      id: 'bard:PHB:jack-of-all-trades:initiative',
      label: feature.name,
      source,
      target: { kind: 'initiative' },
      operation: { kind: 'add', value },
    })
  }
  return effects
}

function deriveBardDanceEffects(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  { dexterity, charisma }: AbilityScores,
): CharacterEffect[] {
  const printing = { name: 'Bard', source: 'XPHB' }
  const owners = character.classProgression.filter((row) => findClassReference(printing, [row]))
  const classes = catalogs?.classes?.filter((row) => findClassReference(printing, [row]))
  const owner = owners[0]
  if (
    owners.length !== 1 ||
    owner.levels < 3 ||
    normalizeOwnerIdentity(owner.subclass) !== 'college of dance' ||
    normalizeOwnerIdentity(owner.subclassSource) !== 'xphb' ||
    classes?.length !== 1
  )
    return []
  const cls = classes[0]
  const colleges = cls.subclasses?.filter((row) =>
    findClassReference({ name: owner.subclass, source: owner.subclassSource }, [row]),
  )
  if (colleges?.length !== 1 || !hasCurrentBardDanceDefense(cls, colleges[0])) return []
  const target = 'subclass-feature|unarmored defense|bard|xphb|dance|xphb|3|xphb'
  const effect = unarmoredBaseEffect(
    character.equipment,
    target,
    { kind: 'subclass', name: 'Dazzling Footwork', source: 'XPHB', entityId: target },
    10 + dexterity + charisma,
    false,
  )
  return effect ? [effect] : []
}

function deriveWildHeartAspectEffect(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  sourceEffects: readonly CharacterEffect[],
): CharacterEffect | undefined {
  const owners = character.classProgression.filter(
    (row) => normalizeOwnerIdentity(row.name) === 'barbarian',
  )
  const owner = owners[0]
  if (
    character.originSystem !== '2024' ||
    owners.length !== 1 ||
    owner.levels < 6 ||
    normalizeOwnerIdentity(owner.source) !== 'xphb' ||
    normalizeOwnerIdentity(owner.subclass) !== 'path of the wild heart' ||
    normalizeOwnerIdentity(owner.subclassSource) !== 'xphb'
  )
    return undefined
  const saved = character.classChoiceSelections?.filter(
    (row) => row.choiceId === WILD_HEART_ASPECT.id,
  )
  const aspect = saved?.length === 1 && !saved[0].inactive && getSavedBarbarianPathOption(saved[0])
  if (!aspect || !getCurrentWildHeartAspects(catalogs).some((row) => row.name === aspect))
    return undefined
  const label = `Aspect of the Wilds: ${aspect}`
  const effect = {
    id: WILD_HEART_ASPECT.target,
    label,
    source: {
      kind: 'subclass' as const,
      name: label,
      source: 'XPHB',
      entityId: WILD_HEART_ASPECT.target,
    },
  }
  if (aspect === 'Owl') {
    return {
      ...effect,
      target: { kind: 'sense', sense: 'darkvision' },
      operation: { kind: 'add', value: 60 },
    }
  }
  const walk = getWalkingSpeed(getEffectiveCharacterMovement(character, sourceEffects))
  return {
    ...effect,
    target: { kind: 'speed', mode: aspect === 'Panther' ? 'climb' : 'swim' },
    operation: { kind: 'minimum', value: walk },
  }
}

function deriveBarbarianPassiveEffects(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  { constitution, dexterity }: AbilityScores,
  prerequisites: ClassChoicePrerequisiteContext,
): CharacterEffect[] {
  const results: CharacterEffect[] = []
  const defense =
    getCurrentBarbarianJourneyFeature(character, catalogs, 'unarmored defense') ??
    getInheritedBarbarianJourneyFeature(character, catalogs, 'unarmored defense')
  if (defense) {
    const effect = unarmoredBaseEffect(
      character.equipment,
      defense.target,
      {
        kind: 'class',
        name: defense.feature.name,
        source: defense.feature.source,
        entityId: defense.target,
      },
      10 + dexterity + constitution,
    )
    if (effect) results.push(effect)
  }
  const movement =
    getCurrentBarbarianJourneyFeature(character, catalogs, 'fast movement') ??
    getInheritedBarbarianJourneyFeature(character, catalogs, 'fast movement')
  const wearsHeavyArmor = character.equipment?.some(
    (item) => item.equipped && getNormalizedItemTraits(item).armorCategory === 'heavy',
  )
  if (movement && !wearsHeavyArmor) {
    results.push({
      id: `${movement.target}:speed`,
      label: movement.feature.name,
      source: {
        kind: 'class',
        name: movement.feature.name,
        source: movement.feature.source,
        entityId: movement.target,
      },
      target: { kind: 'speed', mode: 'walk' },
      operation: { kind: 'add', value: 10 },
    })
  }
  if (
    character.originSystem === '2014' &&
    character.classProgression.some(
      (owner) =>
        findClassReference({ name: 'Barbarian', source: 'PHB' }, [owner]) &&
        owner.levels >= 6 &&
        normalizeOwnerIdentity(owner.subclass) === 'path of the totem warrior' &&
        normalizeOwnerIdentity(owner.subclassSource) === 'phb',
    ) &&
    catalogs &&
    hasCurrentBearAspect(
      scopeClassChoiceFeatureCatalogs(
        catalogs,
        getFeatureOwnerKey('Barbarian', 'PHB', 'Path of the Totem Warrior', 'PHB'),
      ).subclassFeatureCandidates,
    ) &&
    getEffectiveClassChoiceFeatureRoutes(character, catalogs, prerequisites).selectedOptions.some(
      ({ choice, option }) =>
        choice.level === 6 &&
        getClassChoiceDeclaration(choice)?.target === CLASSIC_ASPECT_TARGET &&
        getClassChoiceFeatureTarget(option) === BEAR_ASPECT_TARGET,
    )
  )
    results.push({
      id: BEAR_ASPECT_TARGET,
      label: 'Aspect of the Beast: Bear',
      source: {
        kind: 'subclass',
        name: 'Aspect of the Beast: Bear',
        source: 'PHB',
        entityId: BEAR_ASPECT_TARGET,
      },
      target: { kind: 'carrying-capacity' },
      operation: { kind: 'multiply', value: 2 },
    })
  return results
}

function deriveMonkUnarmoredEffects(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  monk: ReturnType<typeof getCurrentMonkBaseRules>,
  modifiers: AbilityScores,
): CharacterEffect[] {
  if (!monk) return []
  const { bodyArmor, shield } = getArmorEquipmentSlots(character.equipment ?? [])
  if (bodyArmor || shield) return []
  const defense = getMonkUnarmoredDefense(monk)
  const earlierBarbarian =
    monk.cls.source === 'PHB' &&
    character.classProgression
      .slice(0, character.classProgression.indexOf(monk.owner))
      .some((entry) => findClassReference({ name: 'Barbarian', source: 'PHB' }, [entry])) &&
    getCurrentBarbarianJourneyFeature(character, catalogs, 'unarmored defense')
  const ac =
    defense && !earlierBarbarian
      ? unarmoredBaseEffect(
          character.equipment,
          defense.target,
          {
            kind: 'class',
            name: defense.feature.name,
            source: defense.feature.source,
            entityId: defense.target,
          },
          defense.base + modifiers[defense.firstAbility] + modifiers[defense.secondAbility],
          false,
        )
      : undefined
  const movement = getMonkUnarmoredMovement(monk)
  return [
    ...(ac ? [ac] : []),
    ...(movement
      ? [
          {
            id: `${movement.target}:speed`,
            label: movement.feature.name,
            source: {
              kind: 'class' as const,
              name: movement.feature.name,
              source: movement.feature.source,
              entityId: movement.target,
            },
            target: { kind: 'speed' as const, mode: 'walk' },
            operation: { kind: 'add' as const, value: movement.bonus },
          },
        ]
      : []),
  ]
}

function allMonkUnarmoredEffects(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  modifiers: AbilityScores,
  native: ReturnType<typeof getCurrentMonkBaseRules>,
) {
  const candidates = [
    ...deriveMonkUnarmoredEffects(character, catalogs, native, modifiers),
    ...character.classProgression.flatMap((entry) => {
      const rules = getInheritedMonkBaseRules(character, entry, catalogs)
      return deriveMonkUnarmoredEffects(character, catalogs, rules, modifiers)
    }),
  ]
  return candidates.filter(
    (effect, index) =>
      !candidates.some(
        (row, other) =>
          row.target.kind === effect.target.kind &&
          row.operation.kind === effect.operation.kind &&
          'value' in row.operation &&
          'value' in effect.operation &&
          (row.operation.value > effect.operation.value ||
            (row.operation.value === effect.operation.value && other < index)),
      ),
  )
}

function unarmoredBaseEffect(
  equipment: readonly Equipment[] | undefined,
  target: string,
  origin: CharacterEffect['source'],
  base: number,
  allowsShield = true,
): CharacterEffect | undefined {
  const { bodyArmor, shield } = getArmorEquipmentSlots(equipment ?? [])
  if (bodyArmor || (!allowsShield && shield)) return undefined
  return {
    id: `${target}:ac`,
    label: origin.name,
    source: origin,
    target: { kind: 'armor-class' },
    operation: { kind: 'base', value: base + (shield ? (shield.ac ?? 2) : 0) },
  }
}
