import type { ClassSpellSelectionPolicy, ManagedClassSpellSlot } from './classCasting'

interface ManagedSpellHistoryValue {
  name: string
  source: string
  policy: ClassSpellSelectionPolicy
  prepared: boolean
}

interface SpellHistoryEvent {
  id: string
  operationId: string
  at: string
  slot: ManagedClassSpellSlot
  ownerLabel: string
}

export interface PendingSpellHistoryEntry extends SpellHistoryEvent {
  actor: 'player'
  kind: 'managed-spell'
  before: ManagedSpellHistoryValue | null
  after: ManagedSpellHistoryValue | null
}

interface CatalogSpellStatus extends ManagedSpellHistoryValue {
  available: boolean
}

export interface PendingCatalogSpellHistoryEntry extends SpellHistoryEvent {
  actor: 'catalog'
  kind: 'catalog-spell-status'
  catalogBefore: string
  catalogAfter: string
  before: CatalogSpellStatus
  after: CatalogSpellStatus
}

export interface CharacterHistory {
  version: 1
  entries: Array<(PendingSpellHistoryEntry | PendingCatalogSpellHistoryEntry) & { order: number }>
}
