import { startingItemSelectionKey } from '@/lib/5etools/startingEquipmentIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Character, Currency, Equipment } from '@/types/character'
import type {
  EquipmentHistoryChange,
  PendingPlayerHistoryEntry,
  StartingEquipmentHistoryOwner,
} from '@/types/characterHistory'
import { CURRENCY_KEYS, sameStartingReference } from './startingEquipmentGrants'

type EquipmentRole = StartingEquipmentHistoryOwner['role']

export interface StartingEquipmentHistoryIntent {
  packages?: number | 'all'
  items?: boolean
}

function inventoryValue(row: Equipment | undefined) {
  return row
    ? { quantity: row.quantity, equipped: row.equipped, attuned: row.attuned === true }
    : null
}

function equipmentChanges(
  before: Equipment[],
  after: Equipment[],
  owner?: StartingEquipmentHistoryOwner,
  equipmentId?: string,
): EquipmentHistoryChange[] {
  const oldRows = new Map(
    (equipmentId ? before.filter((row) => row.id === equipmentId) : before).map((row) => [
      row.id,
      row,
    ]),
  )
  const newRows = new Map(
    (equipmentId ? after.filter((row) => row.id === equipmentId) : after).map((row) => [
      row.id,
      row,
    ]),
  )
  const ids = new Set([...oldRows.keys(), ...newRows.keys()])
  const changes: EquipmentHistoryChange[] = []
  for (const id of ids) {
    const oldRow = oldRows.get(id)
    const newRow = newRows.get(id)
    const previous = inventoryValue(oldRow)
    const next = inventoryValue(newRow)
    const position = newRow ?? oldRow
    if (!position || JSON.stringify(previous) === JSON.stringify(next)) continue
    changes.push({
      kind: 'equipment-item',
      ownerLabel: owner?.name ?? 'Inventory',
      ...(owner && { owner }),
      equipmentId: id,
      item: {
        name: position.name,
        ...(position.source?.trim() && { source: position.source }),
      },
      before: previous,
      after: next,
    })
  }
  return changes
}

function currencyChanges(
  before: Currency | undefined,
  after: Currency,
  keys: readonly (keyof Currency)[],
  owner?: StartingEquipmentHistoryOwner,
): EquipmentHistoryChange[] {
  return keys.flatMap((denomination) => {
    const previous = before?.[denomination] ?? 0
    const next = after[denomination]
    return previous === next
      ? []
      : [
          {
            kind: 'equipment-currency',
            ownerLabel: owner?.name ?? 'Wallet',
            ...(owner && { owner }),
            denomination,
            before: previous,
            after: next,
          },
        ]
  })
}

function recordEquipmentChanges(changes: EquipmentHistoryChange[]): PendingPlayerHistoryEntry[] {
  if (!changes.length) return []
  const at = new Date().toISOString()
  const operationId = crypto.randomUUID()
  return changes.map((change) => ({
    ...change,
    actor: 'player',
    id: crypto.randomUUID(),
    at,
    operationId,
  }))
}

export function captureInventoryHistory(
  character: Character,
  equipment: Equipment[] | undefined,
  equipmentId?: string,
) {
  return recordEquipmentChanges(
    equipment ? equipmentChanges(character.equipment, equipment, undefined, equipmentId) : [],
  )
}

export function captureWalletHistory(
  character: Character,
  currency: Currency | undefined,
  denomination: keyof Currency,
) {
  return recordEquipmentChanges(
    currency ? currencyChanges(character.currency, currency, [denomination]) : [],
  )
}

function startingEquipmentSelections(character: Character, owner: StartingEquipmentHistoryOwner) {
  if (owner.role === 'background') {
    const background = { name: character.background, source: character.backgroundSource ?? '' }
    return sameStartingReference(background, owner)
      ? {
          packages: character.backgroundEquipmentChoices ?? [],
          items: character.backgroundEquipmentItemChoices ?? {},
        }
      : { packages: [], items: {} }
  }
  const key = `${owner.name}|${owner.source}`
  return {
    packages: character.classEquipmentChoices?.[key] ?? [],
    items: character.classEquipmentItemChoices?.[key] ?? {},
  }
}

function packageKey(value: string | undefined) {
  const key = normalizeOwnerIdentity(value)
  return key && key !== '_' ? key : null
}

export function captureStartingEquipmentHistory(
  character: Character,
  patch: Partial<Character>,
  role: EquipmentRole,
  intent: StartingEquipmentHistoryIntent,
) {
  const resolved = patch.startingEquipmentGrants?.[role]?.owner
  if (!resolved) return []
  const owner = { ...resolved, role }
  const ownerLabel = owner.name
  const before = startingEquipmentSelections(character, owner)
  const after = startingEquipmentSelections({ ...character, ...patch }, owner)
  const changes: EquipmentHistoryChange[] = []
  const blocks =
    intent.packages === 'all'
      ? Array.from(
          { length: Math.max(before.packages.length, after.packages.length) },
          (_, index) => index,
        )
      : typeof intent.packages === 'number'
        ? [intent.packages]
        : []
  for (const block of blocks) {
    const previous = packageKey(before.packages[block])
    const next = packageKey(after.packages[block])
    if (previous !== next)
      changes.push({
        kind: 'starting-package',
        owner,
        ownerLabel,
        block,
        before: previous,
        after: next,
      })
  }
  if (intent.items) {
    const slots = new Set([...Object.keys(before.items), ...Object.keys(after.items)])
    for (const slot of slots) {
      const previous = before.items[slot] ?? []
      const next = after.items[slot] ?? []
      if (startingItemSelectionKey(previous) !== startingItemSelectionKey(next))
        changes.push({
          kind: 'starting-items',
          owner,
          ownerLabel,
          slot,
          before: previous,
          after: next,
        })
    }
  }
  if (patch.equipment)
    changes.push(...equipmentChanges(character.equipment, patch.equipment, owner))
  if (patch.currency)
    changes.push(...currencyChanges(character.currency, patch.currency, CURRENCY_KEYS, owner))
  return recordEquipmentChanges(changes)
}

/** Creation clears a replaced Background's choices but retains the per-Class banks. */
export function retainCreatorEquipmentHistory(
  history: readonly PendingPlayerHistoryEntry[],
  character: Character,
) {
  const background = { name: character.background, source: character.backgroundSource ?? '' }
  return history.filter(
    (event) =>
      !('owner' in event) ||
      typeof event.owner !== 'object' ||
      !('role' in event.owner) ||
      event.owner.role !== 'background' ||
      sameStartingReference(event.owner, background),
  )
}
