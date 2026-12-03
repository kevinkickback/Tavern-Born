import { isSelectedInvocationRitualSlot } from '@/lib/5etools/selectedFeatureSpellIdentity'
import type { Character } from '@/types/character'
import type { ManagedClassSpellSlot } from '@/types/classCasting'
import { getManagedClassSpellFeatureLabel } from './managedClassSpellIdentity'
import {
  getManagedClassSpellPool,
  type ManagedClassSpellContext,
  type ManagedClassSpellStatus,
} from './managedClassSpells'

export function sharesManagedSpellGainPool(slot: ManagedClassSpellSlot): boolean {
  return (
    slot[1] === 'feature-cantrip' ||
    isSelectedInvocationRitualSlot(slot) ||
    (['class-cantrip', 'class-known', 'class-spellbook'].includes(slot[1]) &&
      !getManagedClassSpellFeatureLabel(slot))
  )
}

export function groupManagedSpellPicks<
  T extends Pick<ReturnType<typeof getManagedClassSpellPool>, 'schools' | 'privileged'>,
>(slots: readonly ManagedClassSpellSlot[], getPool: (slot: ManagedClassSpellSlot) => T) {
  const gains = new Map<string, [ManagedClassSpellSlot, ...ManagedClassSpellSlot[]]>()
  for (const slot of slots) {
    const key = JSON.stringify(sharesManagedSpellGainPool(slot) ? slot.slice(0, 4) : slot)
    const gain = gains.get(key)
    if (gain) gain.push(slot)
    else gains.set(key, [slot])
  }
  return [...gains.values()].flatMap(
    (slots): { slots: [ManagedClassSpellSlot, ...ManagedClassSpellSlot[]]; pool: T }[] => {
      const [first, second, ...rest] = slots
      const pool = getPool(first)
      if (!second || !pool.privileged || !pool.schools?.length) return [{ slots, pool }]
      return [
        { slots: [first], pool },
        { slots: [second, ...rest], pool: getPool(second) },
      ]
    },
  )
}

export function getManagedSpellPickGroups(
  character: Character,
  slots: readonly ManagedClassSpellSlot[],
  context: ManagedClassSpellContext,
  statuses: readonly ManagedClassSpellStatus[],
) {
  return groupManagedSpellPicks(slots, (slot) =>
    getManagedClassSpellPool(character, slot, context, statuses),
  )
}
