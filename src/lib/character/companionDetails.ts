import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { MANUAL_COMPANION_TYPES } from '@/lib/schema/customCompanionSchema'
import type { Class5e, Creature5e } from '@/types/5etools'
import type { Character, CharacterCompanionDetails } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getClassChoiceOptionKey } from './classChoiceIdentity'
import { getCompanionSelectionStates, isRegisteredCompanionSelection } from './companionSelections'

export function getCompanionRows(
  character: Character,
  classes: readonly Class5e[],
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  options?: { includeUnavailableAdoptions?: boolean },
) {
  return getCompanionSelectionStates(character, classes, catalogs, options).map((state) => {
    const { selection, family, creature, classicRangerLevel } = state
    const option = selection.selected[0]
    const id = JSON.stringify([
      selection.choiceId,
      [
        selection.className,
        selection.classSource,
        selection.subclassName,
        selection.subclassSource,
      ].map(normalizeOwnerIdentity),
      getClassChoiceOptionKey(option),
    ])
    const beastMaster =
      selection.subclassName?.trim().toLowerCase() === 'beast master' &&
      isRegisteredCompanionSelection(selection)
    const details = beastMaster ? character.companionDetails?.[id] : undefined
    const baseName = family?.family.name ?? creature?.name ?? option.name
    return {
      id,
      beastMaster,
      baseName,
      name: details?.name ?? baseName,
      notes: details?.notes,
      details,
      source: family?.source.source ?? creature?.source ?? option.source,
      className: selection.className,
      classSource: selection.classSource,
      creature,
      classicRangerLevel,
    }
  })
}

/** A manual entry is an independent creature with only the statistics entered by the player. */
export function getCustomCompanionRows(character: Pick<Character, 'customCompanions'>) {
  return (character.customCompanions ?? []).map((custom) => {
    const creature: Creature5e = {
      name: custom.name,
      source: 'Custom companion',
      size: [custom.size],
      type: custom.creatureType,
      ...(custom.armorClass != null && { ac: [custom.armorClass] }),
      ...(custom.maxHp != null && { hp: { average: custom.maxHp } }),
      ...(custom.walkingSpeed != null && { speed: { walk: custom.walkingSpeed } }),
    }
    return {
      id: `custom:${custom.id}`,
      name: custom.name,
      notes: custom.notes,
      baseName: custom.name,
      source: creature.source,
      creature,
      custom,
      companionTypeLabel: MANUAL_COMPANION_TYPES[custom.companionType ?? 'custom'],
    }
  })
}

export function updateCompanionDetails(
  current: Character['companionDetails'],
  id: string,
  input: CharacterCompanionDetails,
): Character['companionDetails'] {
  const name = input.name?.trim()
  const notes = input.notes?.trim()
  const next = { ...current }
  if (name || notes) next[id] = { ...(name && { name }), ...(notes && { notes }) }
  else delete next[id]
  return Object.keys(next).length ? next : undefined
}
