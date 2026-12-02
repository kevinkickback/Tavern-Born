import {
  getInvocationRitualBookProducer,
  isInvocationRitualTranscriptionSlot,
} from '@/lib/5etools/selectedFeatureSpellIdentity'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import {
  allowsManagedSpellListBypass,
  getManagedClassSpellFeatureLabel,
  managedClassSpellId,
  managedClassSpellUniquenessGroup,
} from '@/lib/character/managedClassSpellIdentity'
import { getManagedClassSpellSlots } from '@/lib/character/managedClassSpellSlots'
import {
  getManagedClassSpellPool,
  type ManagedClassSpellContext,
  type ManagedClassSpellStatus,
} from '@/lib/character/managedClassSpells'
import {
  getInvocationRitualTranscriptionOffers,
  getSelectedFeatureCantripSetups,
} from '@/lib/character/selectedFeatureSpells'
import type { Character, CharacterClassEntry } from '@/types/character'
import type { ManagedClassSpellSlot } from '@/types/classCasting'

export type AcquisitionKind = 'cantrip' | 'spell' | 'spellbook choice' | 'ritual'

export interface ClassSpellOffer {
  entry: CharacterClassEntry
  slot: ManagedClassSpellSlot
  kind: AcquisitionKind
  label: string
  remaining: number
}

export function getClassSpellAcquisition(
  character: Character,
  context: ManagedClassSpellContext,
  statuses: readonly ManagedClassSpellStatus[],
): ClassSpellOffer[] {
  const choices = character.managedClassSpellChoices ?? []
  const occupied = new Set(choices.map((choice) => managedClassSpellId(choice.slot)))
  const prerequisites = {
    effectiveAbilityScores: context.abilityScores,
    effectiveSpellProfiles: context.independentSpellProfiles,
  }
  const featureSetups = getSelectedFeatureCantripSetups(character, context.catalogs, prerequisites)
  const featureNames = new Map(featureSetups.map(({ producer, name }) => [producer, name]))

  return character.classProgression.flatMap((entry) => {
    const vacant = getManagedClassSpellSlots(
      entry,
      character,
      context.catalogs,
      prerequisites,
    ).filter(
      (slot) =>
        slot[1] !== 'subclass-spell-replacement' &&
        !isInvocationRitualTranscriptionSlot(slot) &&
        !occupied.has(managedClassSpellId(slot)),
    )
    const gains = new Map<string, { slot: ManagedClassSpellSlot; count: number }>()
    for (const slot of vacant) {
      // Ordinary gains share a pool. Authored features can assign different pools per ordinal.
      const ordinary =
        ['class-cantrip', 'class-known', 'class-spellbook'].includes(slot[1]) &&
        !getManagedClassSpellFeatureLabel(slot)
      const gainKey = JSON.stringify(ordinary ? slot.slice(0, 4) : slot)
      const gain = gains.get(gainKey)
      if (gain) gain.count++
      else gains.set(gainKey, { slot, count: 1 })
    }
    for (const { slot } of getInvocationRitualTranscriptionOffers(
      character,
      entry,
      featureSetups,
    )) {
      while (occupied.has(managedClassSpellId(slot))) slot[4]++
      gains.set(managedClassSpellId(slot), { slot, count: 0 })
    }

    return [...gains.values()].flatMap(({ slot, count }): ClassSpellOffer[] => {
      const peerGroup = managedClassSpellUniquenessGroup(slot)
      const peerNames = new Set(
        choices
          .filter(
            ({ slot: peer }) =>
              peer[0][1] === slot[0][1] &&
              peer[0][2] === slot[0][2] &&
              managedClassSpellUniquenessGroup(peer) === peerGroup,
          )
          .map(({ target }) => getSpellNameKey(target.name)),
      )
      const pool = getManagedClassSpellPool(character, slot, context, statuses)
      const bypass = allowsManagedSpellListBypass(slot)
      if (
        !pool.spells.some(
          (spell) =>
            !peerNames.has(getSpellNameKey(spell.name)) &&
            (bypass || pool.defaultReferences.has(getSpellReferenceKey(spell.name, spell.source))),
        )
      )
        return []

      const kind = isInvocationRitualTranscriptionSlot(slot)
        ? 'ritual'
        : slot[1] === 'class-spellbook-specialty'
          ? 'spellbook choice'
          : slot[1] === 'class-cantrip' || slot[1] === 'feature-cantrip'
            ? 'cantrip'
            : 'spell'
      const feature =
        featureNames.get(getInvocationRitualBookProducer(slot[2])) ??
        getManagedClassSpellFeatureLabel(slot)
      const source = feature
        ? `${feature}${kind === 'cantrip' ? ' cantrip' : ''}`
        : kind === 'cantrip'
          ? 'Cantrips'
          : 'Spells'
      const ranks =
        feature && kind !== 'cantrip' && pool.allowedLevels?.length === 1
          ? ` · Spell level ${pool.allowedLevels[0]}`
          : ''
      const ordinal = feature && kind !== 'ritual' ? ` · Choice ${slot[4] + 1}` : ''
      const label = `${entry.name} · Lv ${slot[3]} ${source}${ranks}${ordinal}`
      return [{ entry, slot, kind, label, remaining: count }]
    })
  })
}
