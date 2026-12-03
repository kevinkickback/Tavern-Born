import type { CharacterClassEntry } from './character'
import type { ClassSpellSelectionPolicy, ManagedClassSpellSlot } from './classCasting'

interface ManagedSpellHistoryValue {
  name: string
  source: string
  policy: ClassSpellSelectionPolicy
  prepared: boolean
}

interface CharacterHistoryEvent {
  id: string
  operationId: string
  at: string
  ownerLabel: string
}

interface SpellHistoryEvent extends CharacterHistoryEvent {
  slot: ManagedClassSpellSlot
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

export interface PendingClassProgressionHistoryEntry extends CharacterHistoryEvent {
  actor: 'player'
  kind: 'class-progression'
  before: CharacterClassEntry | null
  after: CharacterClassEntry | null
}

export interface SkilledSkillChange {
  feat: { name: 'Skilled'; source: 'PHB' | 'XPHB' }
  owner: string
  origin?: { type: 'race' | 'subrace' | 'background'; name: string; source: string }
  ownerLabel: string
  before: string[]
  after: string[]
}

export interface PendingSkilledSkillHistoryEntry extends CharacterHistoryEvent, SkilledSkillChange {
  actor: 'player'
  kind: 'skilled-skills'
}

export type PendingPlayerHistoryEntry =
  | PendingSpellHistoryEntry
  | PendingClassProgressionHistoryEntry
  | PendingSkilledSkillHistoryEntry
export type PendingCharacterHistoryEntry =
  | PendingPlayerHistoryEntry
  | PendingCatalogSpellHistoryEntry

export interface CharacterHistory {
  version: 1
  entries: Array<PendingCharacterHistoryEntry & { order: number }>
}
