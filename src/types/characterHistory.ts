import type { CharacterClassEntry, Currency, StartingItemReference } from './character'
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

export interface StartingEquipmentHistoryOwner extends StartingItemReference {
  role: 'class' | 'background'
}

interface InventoryHistoryValue {
  quantity: number
  equipped: boolean
  attuned: boolean
}

export type EquipmentHistoryChange = { ownerLabel: string } & (
  | {
      kind: 'starting-package'
      owner: StartingEquipmentHistoryOwner
      block: number
      before: string | null
      after: string | null
    }
  | {
      kind: 'starting-items'
      owner: StartingEquipmentHistoryOwner
      slot: string
      before: StartingItemReference[]
      after: StartingItemReference[]
    }
  | {
      kind: 'equipment-item'
      owner?: StartingEquipmentHistoryOwner
      equipmentId: string
      item: { name: string; source?: string }
      before: InventoryHistoryValue | null
      after: InventoryHistoryValue | null
    }
  | {
      kind: 'equipment-currency'
      owner?: StartingEquipmentHistoryOwner
      denomination: keyof Currency
      before: number
      after: number
    }
)

type PendingEquipmentHistoryEntry = CharacterHistoryEvent &
  EquipmentHistoryChange & { actor: 'player' }

export type PendingPlayerHistoryEntry =
  | PendingSpellHistoryEntry
  | PendingClassProgressionHistoryEntry
  | PendingSkilledSkillHistoryEntry
  | PendingEquipmentHistoryEntry
export type PendingCharacterHistoryEntry =
  | PendingPlayerHistoryEntry
  | PendingCatalogSpellHistoryEntry

export interface CharacterHistory {
  version: 1
  entries: Array<PendingCharacterHistoryEntry & { order: number }>
}
