import { extractProficiencyBlockNames } from '@/lib/5etools/proficiencyBlockNames'
import {
  getRaceAbilityDistributionIndices,
  retainRaceAbilityDistribution,
} from '@/lib/calculations/abilityScores'
import {
  deriveEffectiveRaceLanguageBlocks,
  deriveEffectiveSubraceLanguageBlocks,
  ensureOriginLanguageBaseline,
  materializeOriginLanguages,
} from '@/lib/calculations/languageOrigin'
import { normalizeRaceMovement } from '@/lib/calculations/movement'
import type { NativeSpellLookups } from '@/lib/calculations/nativeRacialSpellChoices'
import {
  ensureRaceOriginInvariants,
  normalizeRaceSelectionForOriginSystem,
} from '@/lib/calculations/originSystem'
import { getRaceSelectionParent } from '@/lib/calculations/raceSelection'
import type { RaceSpellSelectionOptions } from '@/lib/calculations/raceSpellSelection'
import { reconcileSkillExpertise } from '@/lib/calculations/skills'
import { retractFeatChoiceOptionsForSources } from '@/lib/character/commands/featCommands'
import { reconcileFixedFeatOptionsCommand } from '@/lib/character/commands/fixedFeatCommands'
import { extractFixedGrantNames } from '@/lib/character/equipmentHelpers'
import {
  hasResolvedRaceAbilitySelection,
  rebuildRaceAbilityGrants,
  refreshRaceAbilityState,
} from '@/lib/character/raceAbilityState'
import { buildRacialDefenseState } from '@/lib/character/racialDefenseState'
import {
  applyProficiencyBlocks,
  applyRaceGrants,
  makeSourceTag,
  reconcileRaceChange,
  reconcileSubraceChange,
  removeGrantsBySourceRef,
  resolveRaceAsiChoicesInLedger,
  toProficiencyBlocks,
} from '@/lib/provenance'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { getSelectedRaceAbilityChoices } from '@/lib/provenance/raceOwnership'
import type { ProvenanceLedger } from '@/lib/provenance/types'
import type { Race5e } from '@/types/5etools'
import type { Character, RaceAbilityDistributionIndex } from '@/types/character'
import type { CharacterCommandResult } from './commandResult'
import { reconcileRaceSpellProfileCommand } from './raceSpellProfileCommand'

export type ResolveRaceChoiceOptions = (domain: 'armor' | 'weapons', fromFilter: string) => string[]
export type RaceSelectionCommandOptions = Pick<RaceSpellSelectionOptions, 'subraceIsNested'> &
  NativeSpellLookups & {
    previousSubrace?: Race5e
    previousSubraceIsNested?: boolean
  }

function removeSourceProficiencies(
  character: Character,
  ledger: ProvenanceLedger,
  retainedLedger: ProvenanceLedger,
): Character['proficiencies'] {
  const proficiencies = { ...character.proficiencies }
  for (const domain of ['skills', 'languages', 'tools', 'armor', 'weapons'] as const) {
    const toRemove = new Set(
      Object.entries(ledger.proficiencies[domain])
        .filter(
          ([key, tags]) => tags.length > 0 && !retainedLedger.proficiencies[domain][key]?.length,
        )
        .map(([key]) => normalizeKey(key)),
    )
    if (toRemove.size > 0) {
      proficiencies[domain] = proficiencies[domain].filter(
        (name) => !toRemove.has(normalizeKey(name)),
      )
    }
  }
  return proficiencies
}

function buildRaceMaterializedPatch(
  character: Character,
  ledger: ProvenanceLedger,
  retainedLedger: ProvenanceLedger,
  race: Race5e,
  subrace: Race5e | undefined,
  currentLedger: ProvenanceLedger,
): Pick<Character, 'proficiencies' | 'visions' | 'racialDefenses'> {
  const racialDefenses = buildRacialDefenseState(race, subrace)
  race = getRaceSelectionParent(race, subrace)
  let proficiencies = removeSourceProficiencies(character, ledger, retainedLedger)
  const raceSkills = subrace?.overwrite?.skillProficiencies
    ? []
    : extractProficiencyBlockNames(race.skillProficiencies ?? [], {
        includeAnyStandard: false,
      }).filter((name) => !name.toLowerCase().startsWith('choose '))
  const raceLanguages = extractProficiencyBlockNames(deriveEffectiveRaceLanguageBlocks(race), {
    includeAnyStandard: false,
  }).filter((name) => !name.toLowerCase().startsWith('choose '))
  const subraceSkills = extractProficiencyBlockNames(subrace?.skillProficiencies ?? [], {
    includeAnyStandard: false,
  }).filter((name) => !name.toLowerCase().startsWith('choose '))
  const subraceLanguages = extractProficiencyBlockNames(
    deriveEffectiveSubraceLanguageBlocks(subrace),
    {
      includeAnyStandard: false,
    },
  ).filter((name) => !name.toLowerCase().startsWith('choose '))
  const languages = character.originSystem === '2024' ? [] : [...raceLanguages, ...subraceLanguages]

  proficiencies = {
    ...proficiencies,
    skills: [
      ...new Set([
        ...proficiencies.skills,
        ...raceSkills.map(normalizeKey),
        ...subraceSkills.map(normalizeKey),
      ]),
    ],
    languages: materializeOriginLanguages(
      [...new Set([...proficiencies.languages, ...languages])],
      currentLedger,
      character.originSystem,
    ),
    tools: [
      ...new Set([
        ...proficiencies.tools,
        ...extractFixedGrantNames(race.toolProficiencies),
        ...extractFixedGrantNames(subrace?.toolProficiencies),
      ]),
    ],
    weapons: [
      ...new Set([
        ...proficiencies.weapons,
        ...extractFixedGrantNames(race.weaponProficiencies),
        ...extractFixedGrantNames(subrace?.weaponProficiencies),
      ]),
    ],
    armor: [
      ...new Set([
        ...proficiencies.armor,
        ...extractFixedGrantNames(race.armorProficiencies),
        ...extractFixedGrantNames(subrace?.armorProficiencies),
      ]),
    ],
  }

  const visions = (character.visions ?? []).filter((vision) => vision.type !== 'darkvision')
  const darkvisionRange = subrace?.darkvision ?? race.darkvision
  if (typeof darkvisionRange === 'number' && darkvisionRange > 0) {
    visions.push({ type: 'darkvision', range: darkvisionRange })
  }

  return {
    proficiencies: reconcileSkillExpertise(proficiencies),
    visions: visions.length > 0 ? visions : undefined,
    racialDefenses,
  }
}

export function applyRaceSelectionCommand(
  character: Character,
  ledger: ProvenanceLedger,
  race: Race5e,
  subrace: Race5e | undefined,
  raceAsiBlockIndex: RaceAbilityDistributionIndex,
  resolveRaceChoiceOptions: ResolveRaceChoiceOptions,
  options?: RaceSelectionCommandOptions,
): CharacterCommandResult {
  const normalized = normalizeRaceSelectionForOriginSystem(race, subrace, character.originSystem)
  if (!normalized.race) return { characterPatch: {}, provenanceUpdate: ledger }
  if (
    !getRaceAbilityDistributionIndices(normalized.race, normalized.subrace).includes(
      raceAsiBlockIndex,
    )
  )
    raceAsiBlockIndex = 0

  const oldRaceName = character.race || undefined
  const oldSubraceName = character.subrace || undefined
  const retracted = retractFeatChoiceOptionsForSources(character, ledger, [
    { sourceType: 'race', sourceName: oldRaceName, sourceRef: character.raceSource ?? '' },
    { sourceType: 'subrace', sourceName: oldSubraceName, sourceRef: character.subraceSource ?? '' },
  ])
  const workingCharacter = { ...character, ...retracted.characterPatch }
  const retainedProvenance = reconcileRaceChange(
    retracted.provenanceUpdate,
    { name: oldRaceName, source: character.raceSource },
    { name: oldSubraceName, source: character.subraceSource },
  )
  let provenanceUpdate = applyRaceGrants(
    normalized.race,
    normalized.subrace,
    retainedProvenance,
    resolveRaceChoiceOptions,
    raceAsiBlockIndex,
    { suppressLanguageGrants: character.originSystem === '2024' },
  )
  provenanceUpdate = ensureOriginLanguageBaseline(provenanceUpdate, character.originSystem)
  ensureRaceOriginInvariants(provenanceUpdate, character.originSystem)
  const movement = normalizeRaceMovement(normalized.race, normalized.subrace)
  const racialSpells = reconcileRaceSpellProfileCommand(
    workingCharacter,
    provenanceUpdate,
    race,
    subrace,
    options,
  )
  provenanceUpdate = racialSpells.provenanceUpdate

  return reconcileFixedFeatOptionsCommand(character, ledger, {
    characterPatch: {
      race: race.name,
      raceSource: race.source || undefined,
      subrace: subrace?.name,
      subraceSource: subrace?.source || undefined,
      raceSize:
        character.race === race.name &&
        character.raceSource === race.source &&
        character.subrace === subrace?.name &&
        character.subraceSource === subrace?.source
          ? character.raceSize
          : undefined,
      raceAsiBlockIndex,
      raceAsiChoices: [],
      movement,
      spells: racialSpells.spells,
      abilityScores: workingCharacter.abilityScores,
      ...buildRaceMaterializedPatch(
        workingCharacter,
        retracted.provenanceUpdate,
        retainedProvenance,
        normalized.race,
        normalized.subrace,
        provenanceUpdate,
      ),
    },
    provenanceUpdate,
  })
}

export function applySubraceSelectionCommand(
  character: Character,
  ledger: ProvenanceLedger,
  race: Race5e,
  subrace: Race5e | undefined,
  resolveRaceChoiceOptions: ResolveRaceChoiceOptions,
  options?: RaceSelectionCommandOptions,
): CharacterCommandResult {
  const previousCandidates = [
    ...(options?.previousSubrace ? [options.previousSubrace] : []),
    ...(race.subraces ?? []),
  ]
  const previous = previousCandidates.find(
    (candidate) =>
      normalizeOwnerIdentity(candidate.name) === normalizeOwnerIdentity(character.subrace) &&
      normalizeOwnerIdentity(candidate.source) === normalizeOwnerIdentity(character.subraceSource),
  )
  const missingPrevious = !!character.subrace && !previous
  const mode =
    missingPrevious && race.homebrewAbilityDistributions
      ? 0
      : retainRaceAbilityDistribution(race, previous, subrace, character.raceAsiBlockIndex ?? 0)
  // An unavailable previous child may have replaced all parent mechanics. Rebuild the
  // complete selection rather than assume that parent ownership can be retained.
  if (subrace?._isVersion === true || previous?._isVersion === true || missingPrevious) {
    return applyRaceSelectionCommand(
      character,
      ledger,
      race,
      subrace,
      mode,
      resolveRaceChoiceOptions,
      options,
    )
  }
  const normalized = normalizeRaceSelectionForOriginSystem(race, subrace, character.originSystem)
  if (!normalized.race) return { characterPatch: {}, provenanceUpdate: ledger }
  const oldSubraceName = character.subrace || undefined
  const retracted = retractFeatChoiceOptionsForSources(character, ledger, [
    { sourceType: 'subrace', sourceName: oldSubraceName, sourceRef: character.subraceSource ?? '' },
  ])
  const workingCharacter = { ...character, ...retracted.characterPatch }
  let retainedProvenance = reconcileSubraceChange(retracted.provenanceUpdate, {
    name: oldSubraceName,
    source: character.subraceSource,
  })
  if (normalized.subrace?.overwrite?.skillProficiencies) {
    retainedProvenance = removeGrantsBySourceRef(
      retainedProvenance,
      'race',
      race.name,
      race.source,
      undefined,
      { normalizeIdentity: true, preserve: (_, domain) => domain !== 'skills' },
    )
    retainedProvenance = {
      ...retainedProvenance,
      choices: retainedProvenance.choices.filter(
        ({ domain, sourceTag }) =>
          domain !== 'skills' ||
          sourceTag.sourceType !== 'race' ||
          normalizeOwnerIdentity(sourceTag.sourceName) !== normalizeOwnerIdentity(race.name) ||
          normalizeOwnerIdentity(sourceTag.sourceRef) !== normalizeOwnerIdentity(race.source),
      ),
    }
  }
  let provenanceUpdate = retainedProvenance
  if (
    previous?.overwrite?.skillProficiencies &&
    !normalized.subrace?.overwrite?.skillProficiencies
  ) {
    provenanceUpdate = applyProficiencyBlocks(
      provenanceUpdate,
      'skills',
      toProficiencyBlocks(normalized.race.skillProficiencies),
      makeSourceTag('race', race.name, 'fixed', race.source),
    )
  }
  if (normalized.subrace) {
    provenanceUpdate = applyRaceGrants(
      {
        name: race.name,
        source: race.source,
        skillProficiencies: [],
        languageProficiencies: [],
        toolProficiencies: [],
        weaponProficiencies: [],
        armorProficiencies: [],
        ability: [],
      },
      normalized.subrace,
      provenanceUpdate,
      resolveRaceChoiceOptions,
      mode,
      {
        suppressLanguageGrants: character.originSystem === '2024',
        suppressAbilityGrants: true,
      },
    )
  }
  provenanceUpdate = rebuildRaceAbilityGrants(
    provenanceUpdate,
    normalized.race,
    normalized.subrace,
    mode,
  )
  provenanceUpdate = ensureOriginLanguageBaseline(provenanceUpdate, character.originSystem)
  ensureRaceOriginInvariants(provenanceUpdate, character.originSystem)
  const movement = normalizeRaceMovement(normalized.race, normalized.subrace)
  const racialSpells = reconcileRaceSpellProfileCommand(
    workingCharacter,
    provenanceUpdate,
    race,
    subrace,
    options,
    options?.previousSubraceIsNested === undefined
      ? undefined
      : { subrace: previous, isNested: options.previousSubraceIsNested },
  )
  provenanceUpdate = racialSpells.provenanceUpdate

  return reconcileFixedFeatOptionsCommand(character, ledger, {
    characterPatch: {
      subrace: subrace?.name,
      subraceSource: subrace?.source || undefined,
      ...(mode !== (character.raceAsiBlockIndex ?? 0) && { raceAsiBlockIndex: mode }),
      raceSize:
        (character.subrace === subrace?.name && character.subraceSource === subrace?.source) ||
        (!previous?.size && !subrace?.size)
          ? character.raceSize
          : undefined,
      raceAsiChoices: [],
      movement,
      spells: racialSpells.spells,
      abilityScores: workingCharacter.abilityScores,
      ...buildRaceMaterializedPatch(
        workingCharacter,
        retracted.provenanceUpdate,
        retainedProvenance,
        normalized.race,
        normalized.subrace,
        provenanceUpdate,
      ),
    },
    provenanceUpdate,
  })
}

/** Change only ability distribution; retain all other race benefits and player choices. */
export function applyRaceAsiDistributionCommand(
  character: Character,
  ledger: ProvenanceLedger,
  race: Race5e,
  subrace: Race5e | undefined,
  mode: RaceAbilityDistributionIndex,
): CharacterCommandResult {
  if (
    character.originSystem === '2024' ||
    (character.raceAsiBlockIndex ?? 0) === mode ||
    normalizeOwnerIdentity(character.race) !== normalizeOwnerIdentity(race.name) ||
    normalizeOwnerIdentity(character.raceSource) !== normalizeOwnerIdentity(race.source) ||
    normalizeOwnerIdentity(character.subrace) !== normalizeOwnerIdentity(subrace?.name) ||
    normalizeOwnerIdentity(character.subraceSource) !== normalizeOwnerIdentity(subrace?.source)
  )
    return { characterPatch: {}, provenanceUpdate: ledger }
  const normalized = normalizeRaceSelectionForOriginSystem(race, subrace, character.originSystem)
  if (
    !normalized.race ||
    !getRaceAbilityDistributionIndices(normalized.race, normalized.subrace).includes(mode)
  )
    return { characterPatch: {}, provenanceUpdate: ledger }
  return {
    characterPatch: { raceAsiBlockIndex: mode, raceAsiChoices: [] },
    provenanceUpdate: rebuildRaceAbilityGrants(ledger, normalized.race, normalized.subrace, mode),
  }
}

export function applyRaceAsiChoicesCommand(
  character: Character,
  ledger: ProvenanceLedger,
  choices: string[][],
  resolution?: { parentRace: Race5e | undefined; subraceData: Race5e | undefined },
): CharacterCommandResult {
  let refreshPatch: Partial<Character> = {}
  if (resolution) {
    if (!hasResolvedRaceAbilitySelection(character, resolution.parentRace, resolution.subraceData))
      return { characterPatch: {}, provenanceUpdate: ledger }
    const working = { ...character, provenance: ledger }
    character = refreshRaceAbilityState(working, resolution.parentRace, resolution.subraceData)
    if (character !== working) {
      refreshPatch = {
        raceAsiBlockIndex: character.raceAsiBlockIndex,
        raceAsiChoices: character.raceAsiChoices,
      }
      if (refreshPatch.raceAsiBlockIndex !== working.raceAsiBlockIndex)
        return { characterPatch: refreshPatch, provenanceUpdate: character.provenance }
    }
    ledger = character.provenance ?? ledger
  }
  if (
    !character.race ||
    character.originSystem === '2024' ||
    getSelectedRaceAbilityChoices(ledger, character).length === 0
  )
    return { characterPatch: refreshPatch, provenanceUpdate: ledger }
  return {
    characterPatch: { raceAsiChoices: choices },
    provenanceUpdate: resolveRaceAsiChoicesInLedger(character, ledger, choices),
  }
}
