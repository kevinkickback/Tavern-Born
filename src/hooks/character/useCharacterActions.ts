import { useMemo } from 'react'
import { useItemPropertyLookup } from '@/hooks/data/useGameData'
import { projectCharacterActions } from '@/lib/calculations/characterActionProjection'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Character } from '@/types/character'
import { useCharacterCalculationContext } from './useCharacterCalculationContext'

export function useCharacterActions(
  character: Character | null | undefined,
  existingCalculation?: CharacterCalculationContext | null,
) {
  const derived = useCharacterCalculationContext(
    existingCalculation === undefined ? character : null,
  )
  const calculation = existingCalculation === undefined ? derived : existingCalculation
  const lookups = useGameDataStore((state) => state.gameData?.lookups)
  const propertyLookup = useItemPropertyLookup()

  return useMemo(() => {
    if (!calculation) return []
    return projectCharacterActions(calculation, {
      itemLookup: lookups?.itemLookup,
      propertyLookup,
      spellsByKey: lookups?.spellsByKey,
      optionalFeaturesByKey: lookups?.optionalFeaturesByKey,
    })
  }, [calculation, lookups, propertyLookup])
}
