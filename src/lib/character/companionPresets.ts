import type { CompanionPresetId, CompanionPresetKind } from '@/lib/schema/companionPresetIds'
import {
  CUSTOM_COMPANION_SIZES,
  type SelectableManualCompanionType,
} from '@/lib/schema/customCompanionSchema'
import type { Creature5e } from '@/types/5etools'
import type { CharacterCustomCompanion, OriginSystem } from '@/types/character'
import presetData from './companionPresetCreatures.json'

// Tavern Born adapts the Wizards of the Coast SRD 5.1 and 5.2.1 stat blocks
// under CC BY 4.0. See resources/srd/THIRD_PARTY_NOTICES.md for the original sources.
const creatures: Readonly<Record<CompanionPresetId, Creature5e>> = presetData

const people: readonly CompanionPresetKind[] = ['commoner', 'guard', 'scout']
const options: Readonly<Record<SelectableManualCompanionType, readonly CompanionPresetKind[]>> = {
  mount: ['riding-horse', 'pony', 'mule', 'warhorse'],
  familiar: ['owl', 'cat', 'raven', 'bat', 'weasel'],
  pet: ['mastiff', 'cat', 'raven', 'wolf'],
  sidekick: people,
  hireling: people,
  follower: people,
}

export function getCompanionPreset(id: CompanionPresetId) {
  const creature = creatures[id]
  const size = creature.size?.includes('M') ? 'M' : creature.size?.[0]

  return {
    id,
    creature,
    size:
      size && Object.keys(CUSTOM_COMPANION_SIZES).includes(size)
        ? (size as CharacterCustomCompanion['size'])
        : ('M' as const),
    sourceLabel: id.startsWith('2014:') ? 'SRD 5.1' : 'SRD 5.2.1',
  }
}

export function getCompanionPresetOptions(
  edition: OriginSystem,
  type?: SelectableManualCompanionType,
) {
  return type ? options[type].map((kind) => getCompanionPreset(`${edition}:${kind}`)) : []
}
