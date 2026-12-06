import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Character, CharacterClassEntry } from '@/types/character'
import type {
  PendingClassProgressionHistoryEntry,
  PendingPlayerHistoryEntry,
} from '@/types/characterHistory'
import { captureClassChoiceHistory, classChoiceHistoryAddress } from './characterClassChoiceHistory'
import { captureMagicInitiateProgressionHistory } from './characterFeatSetupHistory'
import { captureProgressionDieHistory } from './characterRuntimeHistory'
import { captureSpellHistory, groupPlayerHistory } from './characterSpellHistory'
import {
  captureIndependentSpellHistory,
  describeRetiredDailySpells,
} from './independentSpellHistory'
import { managedClassSpellId } from './managedClassSpellIdentity'

function owner({ name, source }: CharacterClassEntry) {
  return JSON.stringify([normalizeOwnerIdentity(name), normalizeOwnerIdentity(source)])
}

function snapshot(entry: CharacterClassEntry | undefined): CharacterClassEntry | null {
  if (!entry) return null
  const { name, source, levels, subclass, subclassSource } = entry
  if (!name.trim() || !source.trim()) return null
  return {
    name,
    source,
    levels,
    ...(subclass?.trim() && subclassSource?.trim() ? { subclass, subclassSource } : {}),
  }
}

export function captureProgressionHistory(
  previous: Character,
  next: Character,
  choices: readonly PendingPlayerHistoryEntry[] = [],
): readonly PendingPlayerHistoryEntry[] {
  const beforeByOwner = new Map(previous.classProgression.map((entry) => [owner(entry), entry]))
  const afterByOwner = new Map(next.classProgression.map((entry) => [owner(entry), entry]))
  const at = new Date().toISOString()
  let operationId: string | undefined
  const progression: PendingClassProgressionHistoryEntry[] = []
  for (const key of new Set([...beforeByOwner.keys(), ...afterByOwner.keys()])) {
    const before = snapshot(beforeByOwner.get(key))
    const after = snapshot(afterByOwner.get(key))
    const entry = after ?? before
    if (
      !entry ||
      (before &&
        after &&
        before.levels === after.levels &&
        normalizeOwnerIdentity(before.subclass) === normalizeOwnerIdentity(after.subclass) &&
        normalizeOwnerIdentity(before.subclassSource) ===
          normalizeOwnerIdentity(after.subclassSource))
    )
      continue
    operationId ??= crypto.randomUUID()
    progression.push({
      id: crypto.randomUUID(),
      operationId,
      at,
      actor: 'player',
      kind: 'class-progression',
      ownerLabel: entry.name,
      before,
      after,
    })
  }
  if (!progression.length) return choices
  const retainedSlots = new Set(
    next.managedClassSpellChoices?.map(({ slot }) => managedClassSpellId(slot)),
  )
  const handledSlots = new Set(
    choices.flatMap((event) =>
      event.kind === 'managed-spell' ? [managedClassSpellId(event.slot)] : [],
    ),
  )
  const retired =
    previous.managedClassSpellChoices?.flatMap(({ slot }) => {
      const key = managedClassSpellId(slot)
      return !retainedSlots.has(key) && !handledSlots.has(key) ? [slot] : []
    }) ?? []
  const handledChoices = new Set(
    choices.map(classChoiceHistoryAddress).filter((address) => address !== undefined),
  )
  return groupPlayerHistory(progression, [
    ...captureProgressionDieHistory(previous, next),
    ...captureMagicInitiateProgressionHistory(previous, next),
    ...captureSpellHistory(previous, next, retired),
    ...captureIndependentSpellHistory(describeRetiredDailySpells(previous, next)),
    ...captureClassChoiceHistory(previous, next).filter((event) => {
      const address = classChoiceHistoryAddress(event)
      return address === undefined || !handledChoices.has(address)
    }),
    ...choices.map((entry) =>
      entry.kind === 'proficiency-choice' || entry.kind === 'feat-setup'
        ? { ...entry, operationId: progression[0].operationId }
        : entry,
    ),
  ])
}
