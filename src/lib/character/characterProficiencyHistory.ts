import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { ChoiceRecord } from '@/lib/provenance/types'
import type { Character } from '@/types/character'
import type {
  PendingPlayerHistoryEntry,
  PendingProficiencyHistoryEntry,
  ProficiencyHistoryOwner,
} from '@/types/characterHistory'

type ProficiencyAddress = Pick<PendingProficiencyHistoryEntry, 'choiceId' | 'domain' | 'owner'>

function exactChoiceId(
  domain: ProficiencyAddress['domain'],
  owner: ProficiencyHistoryOwner,
  suffix: string,
) {
  return JSON.stringify([
    owner.type,
    normalizeOwnerIdentity(owner.name),
    normalizeOwnerIdentity(owner.source),
    'parent' in owner
      ? [normalizeOwnerIdentity(owner.parent.name), normalizeOwnerIdentity(owner.parent.source)]
      : null,
    domain,
    suffix,
  ])
}

export function matchesProficiencyChoiceAddress({ choiceId, domain, owner }: ProficiencyAddress) {
  let parts: unknown
  try {
    parts = JSON.parse(choiceId)
  } catch {
    return false
  }
  if (!Array.isArray(parts) || typeof parts[5] !== 'string') return false
  const suffix = parts[5]
  if (choiceId !== exactChoiceId(domain, owner, suffix)) return false
  if (owner.type === 'class' && domain === 'skills') return suffix === 'choose'
  if (owner.type === 'class' && domain !== 'tools') return false
  if (owner.type === 'background' && domain !== 'tools' && domain !== 'skills') return false
  return (
    /^(any|choose):(?:0|[1-9]\d*)$/.test(suffix) ||
    (domain === 'tools' && /^generic:(?:0|[1-9]\d*)$/.test(suffix))
  )
}

function describeChoice(
  choice: ChoiceRecord,
  character: Character,
): ProficiencyAddress | undefined {
  const { domain, sourceTag, id } = choice
  if (domain !== 'skills' && domain !== 'tools' && domain !== 'armor' && domain !== 'weapons')
    return
  const { sourceType, sourceName, sourceRef, grantSource, grantVariant } = sourceTag
  if (
    sourceType !== 'class' &&
    sourceType !== 'race' &&
    sourceType !== 'subrace' &&
    sourceType !== 'background'
  )
    return
  if (!sourceName.trim() || !sourceRef?.trim() || grantSource || grantVariant) return
  const { race, raceSource } = character
  if (sourceType === 'subrace' && (!race.trim() || !raceSource?.trim())) return
  const printing = { name: sourceName, source: sourceRef }
  const owner: ProficiencyHistoryOwner =
    sourceType === 'subrace'
      ? { ...printing, type: 'subrace', parent: { name: race, source: raceSource ?? '' } }
      : { ...printing, type: sourceType }
  // The live ledger still uses its display-key prefix. History keeps full owner fields separately.
  const ledgerOwner = `${sourceType}:${normalizeKey(sourceName)}`
  const prefix =
    sourceType === 'class'
      ? `${ledgerOwner}:${normalizeKey(sourceRef)}:${domain}:`
      : `${ledgerOwner}:${domain}:`
  if (!id.startsWith(prefix)) return
  const address = { choiceId: exactChoiceId(domain, owner, id.slice(prefix.length)), domain, owner }
  return matchesProficiencyChoiceAddress(address) ? address : undefined
}

function indexChoices(character: Character, only?: ReadonlySet<string>) {
  const choices = new Map<string, { address: ProficiencyAddress; selected: string[] } | null>()
  for (const choice of character.provenance.choices) {
    if (only && !only.has(choice.id)) continue
    const address = describeChoice(choice, character)
    if (!address) continue
    const key = address.choiceId
    const selected = [...new Set(choice.selected.map(normalizeKey).filter(Boolean))].sort()
    choices.set(key, choices.has(key) ? null : { address, selected })
  }
  return choices
}

/** Read the accepted ledger so exact picker eligibility stays with its existing command. */
export function captureProficiencyChoiceHistory(
  previous: Character,
  next: Character,
  only?: ReadonlySet<string>,
): PendingProficiencyHistoryEntry[] {
  const opening = indexChoices(previous, only)
  const closing = indexChoices(next, only)
  const ownerKey = ({ name, source }: { name: string; source: string }) =>
    JSON.stringify([normalizeOwnerIdentity(name), normalizeOwnerIdentity(source)])
  const previousClasses = new Set(previous.classProgression.map(ownerKey))
  const retainedClasses = new Set(next.classProgression.map(ownerKey))
  const changes: PendingProficiencyHistoryEntry[] = []
  const at = new Date().toISOString()
  let operationId: string | undefined
  for (const [key, before] of opening) {
    if (!before) continue
    const after = closing.get(key)
    const { owner } = before.address
    const retired =
      !only &&
      owner.type === 'class' &&
      previousClasses.has(ownerKey(owner)) &&
      !retainedClasses.has(ownerKey(owner))
    if ((!after && !retired) || after === null) continue
    const selected = after?.selected ?? []
    if (JSON.stringify(before.selected) === JSON.stringify(selected)) continue
    operationId ??= crypto.randomUUID()
    changes.push({
      ...before.address,
      kind: 'proficiency-choice',
      actor: 'player',
      id: crypto.randomUUID(),
      operationId,
      at,
      ownerLabel: owner.name,
      before: before.selected,
      after: selected,
    })
  }
  return changes
}

export function withProficiencyChoiceHistory(
  previous: Character,
  next: Character,
  patch: Partial<Character>,
  events: readonly PendingPlayerHistoryEntry[],
): readonly PendingPlayerHistoryEntry[] {
  if (!patch.provenance && !patch.classProgression) return events
  const addressed = new Set(
    events.flatMap((entry) => (entry.kind === 'proficiency-choice' ? [entry.choiceId] : [])),
  )
  const changes = captureProficiencyChoiceHistory(previous, next).filter(
    (entry) => !addressed.has(entry.choiceId),
  )
  if (!changes.length) return events
  const progression = events.find(({ kind }) => kind === 'class-progression')
  return [
    ...events,
    ...changes.map((entry) =>
      progression ? { ...entry, operationId: progression.operationId } : entry,
    ),
  ]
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
