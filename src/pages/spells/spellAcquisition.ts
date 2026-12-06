import {
  getInvocationRitualBookProducer,
  isInvocationRitualTranscriptionSlot,
} from '@/lib/5etools/selectedFeatureSpellIdentity'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getSchoolName } from '@/lib/calculations/spellUtils'
import {
  allowsManagedSpellListBypass,
  getManagedClassSpellFeatureLabel,
  getManagedSpellChoicesAtGain,
  managedClassSpellId,
  managedClassSpellUniquenessGroup,
} from '@/lib/character/managedClassSpellIdentity'
import { getManagedClassSpellSlots } from '@/lib/character/managedClassSpellSlots'
import type {
  ManagedClassSpellContext,
  ManagedClassSpellStatus,
} from '@/lib/character/managedClassSpells'
import {
  getManagedSpellPickGroups,
  sharesManagedSpellGainPool,
} from '@/lib/character/managedSpellPickGroups'
import {
  getInvocationRitualTranscriptionOffers,
  getSelectedFeatureCantripSetups,
} from '@/lib/character/selectedFeatureSpells'
import type { Character, CharacterClassEntry } from '@/types/character'
import type { ManagedClassSpellSlot } from '@/types/classCasting'

export type AcquisitionKind = 'cantrip' | 'spell' | 'spellbook choice' | 'ritual'

export interface ClassSpellOffer {
  entry: CharacterClassEntry
  slots: [ManagedClassSpellSlot, ...ManagedClassSpellSlot[]]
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
    for (const { slot } of getInvocationRitualTranscriptionOffers(
      character,
      entry,
      featureSetups,
    )) {
      while (occupied.has(managedClassSpellId(slot))) slot[4]++
      vacant.push(slot)
    }

    const pools = getManagedSpellPickGroups(character, vacant, context, statuses)

    return pools.flatMap(({ slots, pool }): ClassSpellOffer[] => {
      const [slot] = slots
      const peerGroup = managedClassSpellUniquenessGroup(slot)
      const peerNames = new Set(
        getManagedSpellChoicesAtGain(choices, slot)
          .filter(
            ({ slot: peer }) =>
              peer[0][1] === slot[0][1] &&
              peer[0][2] === slot[0][2] &&
              managedClassSpellUniquenessGroup(peer) === peerGroup,
          )
          .map(({ target }) => getSpellNameKey(target.name)),
      )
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
      const ordinal =
        feature && kind !== 'ritual' && !sharesManagedSpellGainPool(slot)
          ? ` · Choice ${slot[4] + 1}`
          : ''
      const schools =
        !feature && kind !== 'cantrip' && pool.schools?.length
          ? ` · ${pool.privileged ? 'Any school' : pool.schools.map(getSchoolName).join(' or ')}`
          : ''
      const label = `${entry.name} · Lv ${slot[3]} ${source}${ranks}${ordinal}${schools}`
      return [{ entry, slots, kind, label, remaining: kind === 'ritual' ? 0 : slots.length }]
    })
  })
}
