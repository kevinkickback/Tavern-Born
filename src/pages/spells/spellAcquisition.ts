import {
  getInvocationRitualBookProducer,
  isInvocationRitualTranscriptionSlot,
  isSelectedInvocationRitualSlot,
} from '@/lib/5etools/selectedFeatureSpellIdentity'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getSchoolName } from '@/lib/calculations/spellUtils'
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
  slots: [ManagedClassSpellSlot, ...ManagedClassSpellSlot[]]
  kind: AcquisitionKind
  label: string
  remaining: number
}

function sharesGainPool(slot: ManagedClassSpellSlot): boolean {
  return (
    slot[1] === 'feature-cantrip' ||
    isSelectedInvocationRitualSlot(slot) ||
    (['class-cantrip', 'class-known', 'class-spellbook'].includes(slot[1]) &&
      !getManagedClassSpellFeatureLabel(slot))
  )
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
    const gains = new Map<string, ClassSpellOffer['slots']>()
    for (const slot of vacant) {
      // These gains share a declaration-level pool, subject to school privileges below.
      const gainKey = JSON.stringify(sharesGainPool(slot) ? slot.slice(0, 4) : slot)
      const gain = gains.get(gainKey)
      if (gain) gain.push(slot)
      else gains.set(gainKey, [slot])
    }
    for (const { slot } of getInvocationRitualTranscriptionOffers(
      character,
      entry,
      featureSetups,
    )) {
      while (occupied.has(managedClassSpellId(slot))) slot[4]++
      gains.set(managedClassSpellId(slot), [slot])
    }

    const pools = [...gains.values()].flatMap((slots) => {
      const [first, second, ...rest] = slots
      const pool = getManagedClassSpellPool(character, first, context, statuses)
      if (!second || !pool.privileged || !pool.schools?.length) return [{ slots, pool }]
      // The unrestricted ordinal at this gain must retain its own school eligibility.
      const restricted = getManagedClassSpellPool(character, second, context, statuses)
      return [
        { slots: [first] as ClassSpellOffer['slots'], pool },
        { slots: [second, ...rest] as ClassSpellOffer['slots'], pool: restricted },
      ]
    })

    return pools.flatMap(({ slots, pool }): ClassSpellOffer[] => {
      const [slot] = slots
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
        feature && kind !== 'ritual' && !sharesGainPool(slot) ? ` · Choice ${slot[4] + 1}` : ''
      const schools =
        !feature && kind !== 'cantrip' && pool.schools?.length
          ? ` · ${pool.privileged ? 'Any school' : pool.schools.map(getSchoolName).join(' or ')}`
          : ''
      const label = `${entry.name} · Lv ${slot[3]} ${source}${ranks}${ordinal}${schools}`
      return [{ entry, slots, kind, label, remaining: kind === 'ritual' ? 0 : slots.length }]
    })
  })
}
