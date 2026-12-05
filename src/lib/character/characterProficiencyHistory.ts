import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { getProficiencyChoiceAddress } from '@/lib/provenance/proficiencyChoiceIdentity'
import type { ChoiceRecord } from '@/lib/provenance/types'
import type { Character } from '@/types/character'
import type {
  PendingPlayerHistoryEntry,
  PendingProficiencyHistoryEntry,
  ProficiencyChoiceAddress,
  ProficiencyChoiceChange,
} from '@/types/characterHistory'

export interface ConfirmedProficiencyEdit {
  opening: Character
  changes: readonly ProficiencyChoiceChange[]
}

function selectionKeys(selected: string[]) {
  return [...new Set(selected.map(normalizeKey).filter(Boolean))].sort()
}

export function proficiencyChoiceChange(
  character: Character,
  choice: ChoiceRecord,
  selected: string[],
): ProficiencyChoiceChange | undefined {
  const address = getProficiencyChoiceAddress(choice, {
    name: character.race,
    source: character.raceSource,
  })
  if (!address) return
  return { ...address, before: selectionKeys(choice.selected), after: selectionKeys(selected) }
}

function indexChoices(character: Character, ids?: ReadonlySet<string>) {
  const choices = new Map<
    string,
    { address: ProficiencyChoiceAddress; selected: string[] } | null
  >()
  for (const choice of character.provenance.choices) {
    if (ids && !ids.has(choice.id)) continue
    const address = getProficiencyChoiceAddress(choice, {
      name: character.race,
      source: character.raceSource,
    })
    if (!address) continue
    const key = address.choiceId
    const selected = selectionKeys(choice.selected)
    choices.set(key, choices.has(key) ? null : { address, selected })
  }
  return choices
}

function compareProficiencyChoices(
  previous: Character,
  next: Character,
): ProficiencyChoiceChange[] {
  const opening = indexChoices(previous)
  const closing = indexChoices(next)
  const ownerKey = ({ name, source }: { name: string; source: string }) =>
    JSON.stringify([normalizeOwnerIdentity(name), normalizeOwnerIdentity(source)])
  const previousClasses = new Set(previous.classProgression.map(ownerKey))
  const retainedClasses = new Set(next.classProgression.map(ownerKey))
  const changes: ProficiencyChoiceChange[] = []
  for (const [key, before] of opening) {
    if (!before) continue
    const after = closing.get(key)
    const { owner } = before.address
    const retired =
      owner.type === 'class' &&
      previousClasses.has(ownerKey(owner)) &&
      !retainedClasses.has(ownerKey(owner))
    if ((!after && !retired) || after === null) continue
    changes.push({ ...before.address, before: before.selected, after: after?.selected ?? [] })
  }
  return changes
}

function sameSelection(left: readonly string[], right: readonly string[]) {
  return (
    left.length === right.length && left.every((selection, index) => selection === right[index])
  )
}

function mergeProficiencyChanges(changes: readonly ProficiencyChoiceChange[]) {
  const byChoice = new Map<string, ProficiencyChoiceChange>()
  for (const change of changes) {
    const opening = byChoice.get(change.choiceId)
    byChoice.set(change.choiceId, opening ? { ...opening, after: change.after } : change)
  }
  return byChoice
}

export function confirmProficiencyChanges(
  previous: Character,
  next: Character,
  reported: readonly ProficiencyChoiceChange[],
): readonly ProficiencyChoiceChange[] | null {
  if (!reported.length) return reported
  const requested = mergeProficiencyChanges(reported)
  const ids = new Set(requested.keys())
  const opening = indexChoices(previous, ids)
  const closing = indexChoices(next, ids)
  const accepted: ProficiencyChoiceChange[] = []
  for (const [id, change] of requested) {
    const before = opening.get(id)
    const after = closing.get(id)
    if (!before || !after || !sameSelection(after.selected, change.after)) return null
    if (sameSelection(before.selected, after.selected)) continue
    if (!sameSelection(before.selected, change.before)) return null
    accepted.push({ ...before.address, before: before.selected, after: after.selected })
  }
  return accepted
}

export function captureProficiencyChoiceHistory(
  changes: readonly ProficiencyChoiceChange[],
  operationId?: string,
): PendingProficiencyHistoryEntry[] {
  if (!changes.length) return []
  const at = new Date().toISOString()
  return [...mergeProficiencyChanges(changes).values()].flatMap((change) => {
    if (sameSelection(change.before, change.after)) return []
    operationId ??= crypto.randomUUID()
    return [
      {
        ...change,
        kind: 'proficiency-choice',
        actor: 'player',
        id: crypto.randomUUID(),
        operationId,
        at,
        ownerLabel: change.owner.name,
      },
    ]
  })
}

export function withProficiencyChoiceHistory(
  previous: Character,
  next: Character,
  patch: Partial<Character>,
  events: readonly PendingPlayerHistoryEntry[],
  confirmed?: readonly ProficiencyChoiceChange[],
): readonly PendingPlayerHistoryEntry[] {
  if (!patch.provenance && !patch.classProgression) return events
  const addressed = new Set(
    events.flatMap((entry) => (entry.kind === 'proficiency-choice' ? [entry.choiceId] : [])),
  )
  const changes = captureProficiencyChoiceHistory(
    (confirmed ?? compareProficiencyChoices(previous, next)).filter(
      ({ choiceId }) => !addressed.has(choiceId),
    ),
    events.find(({ kind }) => kind === 'class-progression')?.operationId,
  )
  return changes.length ? [...events, ...changes] : events
}

export function retainCreatorProficiencyHistory(
  events: readonly PendingPlayerHistoryEntry[],
  character: Character,
) {
  if (!events.some(({ kind }) => kind === 'proficiency-choice')) return events
  const active = indexChoices(character)
  return events.filter(
    (event) => event.kind !== 'proficiency-choice' || !!active.get(event.choiceId),
  )
}
