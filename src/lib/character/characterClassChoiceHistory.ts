import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type {
  Character,
  CharacterClassChoiceOption,
  CharacterClassChoiceSelection,
} from '@/types/character'
import type {
  ClassChoiceHistoryChange,
  ClassChoiceHistoryValue,
  PendingPlayerHistoryEntry,
} from '@/types/characterHistory'
import { getClassChoiceOptionKey } from './classChoiceIdentity'
import { getOptionalClassAdoptionKey } from './optionalClassFeatureIdentity'

type ChoiceOwner = Extract<ClassChoiceHistoryChange, { kind: 'class-choice' }>['owner']

function ownerFor(selection: CharacterClassChoiceSelection): ChoiceOwner {
  const { className, classSource, subclassName, subclassSource } = selection
  return { className, classSource, subclassName, subclassSource }
}

const ownerKey = (owner: ChoiceOwner) => [
  normalizeOwnerIdentity(owner.className),
  normalizeOwnerIdentity(owner.classSource),
  normalizeOwnerIdentity(owner.subclassName),
  normalizeOwnerIdentity(owner.subclassSource),
]

export function classChoiceHistoryAddress(event: PendingPlayerHistoryEntry) {
  switch (event.kind) {
    case 'class-choice':
      return JSON.stringify([event.kind, event.choiceId, event.level, ...ownerKey(event.owner)])
    case 'class-feature-adoption':
      return JSON.stringify([event.kind, event.owner, event.target, event.level])
    case 'mystic-discipline-replacement':
      return JSON.stringify([
        event.kind,
        event.choiceId,
        event.level,
        event.slotLevel,
        ...ownerKey(event.owner),
      ])
  }
}

const ownerLabel = (owner: ChoiceOwner) => owner.subclassName ?? owner.className

const optionKey = (option: CharacterClassChoiceOption) =>
  JSON.stringify([
    option.slotLevel,
    getClassChoiceOptionKey(option),
    option.optionalFeatureFollowUp,
  ])

function value(selection?: CharacterClassChoiceSelection): ClassChoiceHistoryValue | null {
  if (!selection) return null
  const { selected, favoredEnemy, proficiencyAtGain } = selection
  if (!selected.length && !favoredEnemy && !proficiencyAtGain) return null
  return {
    selected: selected
      .map(
        ({
          entityType,
          name,
          source,
          ref,
          invocationCantrip,
          slotLevel,
          optionalFeatureFollowUp,
        }) => ({
          entityType,
          name,
          slotLevel,
          ...(source && { source }),
          ...(ref && { ref }),
          ...(optionalFeatureFollowUp && { optionalFeatureFollowUp }),
          ...(invocationCantrip && {
            invocationCantrip: { name: invocationCantrip.name, source: invocationCantrip.source },
          }),
        }),
      )
      .sort((a, b) => optionKey(a).localeCompare(optionKey(b))),
    ...(favoredEnemy && { favoredEnemy }),
    ...(proficiencyAtGain && { proficiencyAtGain }),
  }
}

export function sameClassChoiceHistoryValue(
  previous: ClassChoiceHistoryValue | null,
  next: ClassChoiceHistoryValue | null,
): boolean {
  const identity = (snapshot: ClassChoiceHistoryValue | null) => {
    if (!snapshot) return null
    const { selected, favoredEnemy, proficiencyAtGain } = snapshot
    return [
      selected.map(optionKey).sort(),
      proficiencyAtGain && [
        normalizeKey(proficiencyAtGain.name),
        proficiencyAtGain.alreadyProficient,
      ],
      favoredEnemy && [
        favoredEnemy.mode,
        favoredEnemy.humanoidsConfirmed,
        favoredEnemy.language?.kind,
        favoredEnemy.language?.kind === 'spoken' ? normalizeKey(favoredEnemy.language.name) : null,
      ],
    ]
  }
  return JSON.stringify(identity(previous)) === JSON.stringify(identity(next))
}

const selectionKey = (selection: CharacterClassChoiceSelection) =>
  JSON.stringify([selection.choiceId, selection.classLevel, ...ownerKey(selection)])

export function retainCreatorClassHistory(
  events: readonly PendingPlayerHistoryEntry[],
  character: Character,
) {
  return events.filter((event) => {
    if (event.kind !== 'class-choice' && event.kind !== 'class-feature-adoption') return true
    const [name, source, subclass, subclassSource] =
      event.kind === 'class-choice' ? ownerKey(event.owner) : event.owner.slice(1)
    return character.classProgression.some(
      (owner) =>
        normalizeOwnerIdentity(owner.name) === name &&
        normalizeOwnerIdentity(owner.source) === source &&
        owner.levels >= event.level &&
        (!subclass ||
          (normalizeOwnerIdentity(owner.subclass) === subclass &&
            normalizeOwnerIdentity(owner.subclassSource) === subclassSource)),
    )
  })
}

export function captureClassChoiceHistory(previous: Character, next: Character) {
  const changes: ClassChoiceHistoryChange[] = []
  if (previous.classChoiceSelections !== next.classChoiceSelections) {
    const before = new Map(previous.classChoiceSelections?.map((row) => [selectionKey(row), row]))
    const after = new Map(next.classChoiceSelections?.map((row) => [selectionKey(row), row]))
    for (const key of new Set([...before.keys(), ...after.keys()])) {
      const oldValue = value(before.get(key))
      const newValue = value(after.get(key))
      const selection = after.get(key) ?? before.get(key)
      if (!selection || sameClassChoiceHistoryValue(oldValue, newValue)) continue
      const owner = ownerFor(selection)
      changes.push({
        kind: 'class-choice',
        owner,
        ownerLabel: ownerLabel(owner),
        choiceId: selection.choiceId,
        choiceLabel: selection.label,
        choiceKind: selection.kind,
        level: selection.classLevel,
        before: oldValue,
        after: newValue,
      })
    }
  }
  if (previous.optionalClassFeatureAdoptions !== next.optionalClassFeatureAdoptions) {
    const before = new Map(
      previous.optionalClassFeatureAdoptions?.map((row) => [getOptionalClassAdoptionKey(row), row]),
    )
    const after = new Map(
      next.optionalClassFeatureAdoptions?.map((row) => [getOptionalClassAdoptionKey(row), row]),
    )
    for (const key of new Set([...before.keys(), ...after.keys()])) {
      if (before.has(key) === after.has(key)) continue
      const adoption = after.get(key) ?? before.get(key)
      if (!adoption) continue
      const actor = after.has(key) ? next : previous
      const classEntry = actor.classProgression.find(
        (row) =>
          normalizeOwnerIdentity(row.name) === adoption.owner[1] &&
          normalizeOwnerIdentity(row.source) === adoption.owner[2],
      )
      const label =
        adoption.owner[0] === 'subclass'
          ? (classEntry?.subclass ?? adoption.owner[3])
          : (classEntry?.name ?? adoption.owner[1])
      changes.push({
        kind: 'class-feature-adoption',
        owner: adoption.owner,
        ownerLabel: label,
        target: adoption.target,
        level: adoption.earnedLevel,
        before: before.has(key),
        after: after.has(key),
      })
    }
  }
  if (previous.mysticDisciplineReplacements !== next.mysticDisciplineReplacements) {
    const read = (character: Character) =>
      new Map(
        character.mysticDisciplineReplacements?.map((row) => [
          JSON.stringify([row.choiceId, row.slotLevel, row.classLevel]),
          row,
        ]),
      )
    const before = read(previous)
    const after = read(next)
    for (const key of new Set([...before.keys(), ...after.keys()])) {
      const old = before.get(key)
      const current = after.get(key)
      const row = current ?? old
      if (!row || JSON.stringify(old) === JSON.stringify(current)) continue
      const selection = (current ? next : previous).classChoiceSelections?.find(
        ({ choiceId }) => choiceId === row.choiceId,
      )
      if (!selection) continue
      const owner = ownerFor(selection)
      changes.push({
        kind: 'mystic-discipline-replacement',
        owner,
        ownerLabel: ownerLabel(owner),
        choiceId: row.choiceId,
        slotLevel: row.slotLevel,
        level: row.classLevel,
        before: old ? { from: old.from, to: old.to } : null,
        after: current ? { from: current.from, to: current.to } : null,
      })
    }
  }
  if (!changes.length) return []
  const operationId = crypto.randomUUID()
  const at = new Date().toISOString()
  return changes.map(
    (change): PendingPlayerHistoryEntry => ({
      ...change,
      actor: 'player',
      id: crypto.randomUUID(),
      operationId,
      at,
    }),
  )
}
