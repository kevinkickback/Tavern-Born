import type { CharacterSheetViewModel } from './characterSheetViewModel'
import type { CharacterSheetPageOptions } from './types'

export const COMPANION_CONTENT_GROUP = 'companions'

type Companion = CharacterSheetViewModel['companions'][number]

export function companionPageEnabled(
  companion: Companion,
  pages: CharacterSheetPageOptions,
): boolean {
  return companion.referenceOnly ? pages.companionReferences === true : pages.companion !== false
}

export function selectCompanionSheets(
  companions: readonly Companion[],
  pages: CharacterSheetPageOptions,
  selected?: readonly string[],
) {
  const enabled = companions.filter((row) => companionPageEnabled(row, pages))
  if (selected !== undefined) {
    const ids = new Set(selected)
    return enabled.filter(({ id }) => id && ids.has(id))
  }

  const automatic = enabled.filter(({ excludedFromAutomaticPdf }) => !excludedFromAutomaticPdf)
  const replaced = new Set(
    automatic.flatMap(({ referenceOf }) => (referenceOf ? [referenceOf] : [])),
  )
  const hasRevisedFamiliar = companions.some(
    ({ revisedFamiliar, creature }) => revisedFamiliar && creature,
  )
  return automatic.filter(
    (row) =>
      (!row.id || !replaced.has(row.id)) &&
      !(row.battleFamiliar && !row.referenceOf && hasRevisedFamiliar),
  )
}
