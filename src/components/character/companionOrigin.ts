import { PawPrint, PlusCircle } from '@phosphor-icons/react'
import type { RosterCompanion } from '@/lib/character/companionDetails'

export function getCompanionOrigin(companion: RosterCompanion) {
  if (companion.kind !== 'manual') {
    return {
      label: companion.featureName,
      description:
        companion.kind === 'reference'
          ? 'Optional companion PDF reference'
          : 'Feature-granted companion',
      manuallyAdded: false,
    }
  }
  const spell = companion.custom.spellSetup?.spell.name
  return {
    label: spell ?? companion.manualCompanionType,
    description: companion.custom.spellSetup?.summonForm
      ? 'Optional companion PDF reference'
      : spell
        ? 'Spell companion'
        : 'Manually added companion',
    manuallyAdded: !spell,
  }
}

export function getCompanionOriginIcon(manuallyAdded: boolean) {
  return manuallyAdded ? PlusCircle : PawPrint
}
