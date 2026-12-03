import { useCallback, useMemo } from 'react'
import { useStore } from 'zustand'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useRaceLookup } from '@/hooks/data/useGameData'
import { resolveRaceReference } from '@/lib/5etools/entityResolvers'
import {
  applyRaceAsiChoicesCommand,
  applyRaceAsiDistributionCommand,
  applyRaceSelectionCommand,
  applySubraceSelectionCommand,
} from '@/lib/character/commands/raceCommands'
import { resolveRaceGrantFilterOptions } from '@/lib/provenance/raceGrantFilterOptions'
import type { ProvenanceLedger } from '@/lib/provenance/types'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { emptyProvenance } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Race5e } from '@/types/5etools'
import type { Character } from '@/types/character'

const EMPTY_ITEMS: never[] = []

function getSpellSelectionContext(
  race: Race5e,
  subrace: Race5e | undefined,
  racesByKey: Readonly<Record<string, Race5e>>,
  character: Character,
) {
  const resolved = resolveRaceReference(
    {
      name: race.name,
      source: race.source,
      subraceName: subrace?.name,
      subraceSource: subrace?.source,
    },
    { racesByKey },
  )
  const previous = resolveRaceReference(
    {
      name: character.race,
      source: character.raceSource,
      subraceName: character.subrace,
      subraceSource: character.subraceSource,
    },
    { racesByKey },
  )
  return {
    subraceIsNested: resolved.subraceData ? resolved.subraceIsNested : undefined,
    previousSubrace: previous.subraceData,
    previousSubraceIsNested: previous.subraceIsNested,
  }
}

export function useRaceProvenanceMutations() {
  const store = useCharacterEditingStore()
  const character = useStore(store, (s) => s.activeCharacter)
  const updateCharacter = useStore(store, (s) => s.updateCharacter)
  const gameData = useGameDataStore((s) => s.gameData)
  const items = gameData?.items ?? EMPTY_ITEMS
  const itemsBase = gameData?.itemsBase ?? EMPTY_ITEMS
  const racesByKey = useRaceLookup()
  const calculationContext = useCharacterCalculationContext(character)
  const ledger = useMemo<ProvenanceLedger>(
    () => character?.provenance ?? emptyProvenance(),
    [character],
  )
  const resolveRaceChoiceOptions = useCallback(
    (domain: 'armor' | 'weapons', fromFilter: string) =>
      resolveRaceGrantFilterOptions(domain, fromFilter, {
        items,
        itemsBase,
        allowedSources: character?.allowedSources,
      }),
    [character?.allowedSources, items, itemsBase],
  )
  const applyRaceSelection = useCallback(
    (race: Race5e, subrace?: Race5e, raceAsiBlockIndex: 0 | 1 = 0) => {
      if (!character) return
      const result = applyRaceSelectionCommand(
        character,
        ledger,
        race,
        subrace,
        raceAsiBlockIndex,
        resolveRaceChoiceOptions,
        {
          ...getSpellSelectionContext(race, subrace, racesByKey, character),
          spellsByKey: calculationContext?.lookups.primary.spellsByKey,
          rawSpellsByKey: calculationContext?.lookups.raw.spellsByKey,
        },
      )
      updateCharacter(character.id, {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      })
    },
    [character, ledger, resolveRaceChoiceOptions, updateCharacter, racesByKey, calculationContext],
  )
  const applySubraceChange = useCallback(
    (race: Race5e, subrace?: Race5e) => {
      if (!character) return
      const result = applySubraceSelectionCommand(
        character,
        ledger,
        race,
        subrace,
        resolveRaceChoiceOptions,
        {
          ...getSpellSelectionContext(race, subrace, racesByKey, character),
          spellsByKey: calculationContext?.lookups.primary.spellsByKey,
          rawSpellsByKey: calculationContext?.lookups.raw.spellsByKey,
        },
      )
      updateCharacter(character.id, {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      })
    },
    [character, ledger, resolveRaceChoiceOptions, updateCharacter, racesByKey, calculationContext],
  )
  const applyRaceAsiChoices = useCallback(
    (choices: string[][]) => {
      if (!character) return
      const result = applyRaceAsiChoicesCommand(
        character,
        ledger,
        choices,
        resolveRaceReference(
          {
            name: character.race,
            source: character.raceSource,
            subraceName: character.subrace,
            subraceSource: character.subraceSource,
          },
          { racesByKey },
        ),
      )
      if (result.provenanceUpdate === ledger && Object.keys(result.characterPatch).length === 0)
        return
      updateCharacter(character.id, {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      })
    },
    [character, ledger, updateCharacter, racesByKey],
  )
  const applyRaceAsiDistribution = useCallback(
    (race: Race5e, subrace: Race5e | undefined, mode: 0 | 1) => {
      if (!character) return
      const result = applyRaceAsiDistributionCommand(character, ledger, race, subrace, mode)
      if (result.provenanceUpdate === ledger && Object.keys(result.characterPatch).length === 0)
        return
      updateCharacter(character.id, {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      })
    },
    [character, ledger, updateCharacter],
  )
  return { applyRaceSelection, applySubraceChange, applyRaceAsiChoices, applyRaceAsiDistribution }
}
