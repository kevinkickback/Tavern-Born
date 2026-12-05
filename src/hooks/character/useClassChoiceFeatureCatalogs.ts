import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { getCachedClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'

/** Qualified feature targets share one complete character-filtered catalog boundary. */
export function useClassChoiceFeatureCatalogs() {
  return getCachedClassChoiceFeatureCatalogs(useFilteredGameData())
}
