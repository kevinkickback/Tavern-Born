import type { Character } from '@/types/character'
import type { CharacterHistory, PendingSpellHistoryEntry } from '@/types/characterHistory'
import type { ManagedClassSpellChoice, ManagedClassSpellSlot } from '@/types/classCasting'
import { getManagedClassSpellOwnerEntry, managedClassSpellId } from './managedClassSpellIdentity'

function describeChoice(choice: ManagedClassSpellChoice | undefined) {
  return choice
    ? { ...choice.target, policy: choice.policy, prepared: choice.prepare === true }
    : null
}

/** Only the slots addressed by an accepted managed spell operation belong to its history. */
export function captureSpellHistory(
  previous: Character,
  next: Character,
  addresses: readonly ManagedClassSpellSlot[],
): PendingSpellHistoryEntry[] {
  if (!addresses.length) return []
  const previousChoices = new Map(
    previous.managedClassSpellChoices?.map((choice) => [managedClassSpellId(choice.slot), choice]),
  )
  const nextChoices = new Map(
    next.managedClassSpellChoices?.map((choice) => [managedClassSpellId(choice.slot), choice]),
  )
  const at = new Date().toISOString()
  let operationId: string | undefined
  return addresses.flatMap((slot) => {
    const id = managedClassSpellId(slot)
    const oldChoice = previousChoices.get(id)
    const newChoice = nextChoices.get(id)
    const before = describeChoice(oldChoice)
    const after = describeChoice(newChoice)
    if (JSON.stringify(before) === JSON.stringify(after)) return []
    const owner = getManagedClassSpellOwnerEntry(
      slot,
      newChoice ? next.classProgression : previous.classProgression,
    )
    operationId ??= crypto.randomUUID()
    return [
      {
        id: crypto.randomUUID(),
        operationId,
        at,
        actor: 'player',
        kind: 'managed-spell',
        slot,
        ownerLabel:
          slot[0][0] === 'subclass' ? (owner?.subclass ?? slot[0][3]) : (owner?.name ?? slot[0][1]),
        before,
        after,
      },
    ]
  })
}

export function appendSpellHistory(
  saved: CharacterHistory | undefined,
  pending: readonly PendingSpellHistoryEntry[],
): CharacterHistory | undefined {
  if (!pending.length) return saved
  const entries = [...(saved?.entries ?? [])]
  const ids = new Set(entries.map(({ id }) => id.toLowerCase()))
  for (const event of pending) {
    const id = event.id.toLowerCase()
    if (ids.has(id)) continue
    entries.push({ ...event, order: entries.length + 1 })
    ids.add(id)
  }
  return { version: 1, entries }
}

export function groupDraftSpellHistory(
  existing: readonly PendingSpellHistoryEntry[],
  events: readonly PendingSpellHistoryEntry[],
): readonly PendingSpellHistoryEntry[] {
  if (!events.length) return existing
  const operationId = existing[0]?.operationId ?? events[0].operationId
  return [...existing, ...events.map((event) => ({ ...event, operationId }))]
}
