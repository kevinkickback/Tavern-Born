import type { ClassSpellSelectionPolicy, ManagedClassSpellSlot } from './classCasting'

interface ManagedSpellHistoryValue {
  name: string
  source: string
  policy: ClassSpellSelectionPolicy
  prepared: boolean
}

export interface PendingSpellHistoryEntry {
  id: string
  operationId: string
  at: string
  actor: 'player'
  kind: 'managed-spell'
  slot: ManagedClassSpellSlot
  ownerLabel: string
  before: ManagedSpellHistoryValue | null
  after: ManagedSpellHistoryValue | null
}

export interface CharacterHistory {
  version: 1
  entries: Array<PendingSpellHistoryEntry & { order: number }>
}
