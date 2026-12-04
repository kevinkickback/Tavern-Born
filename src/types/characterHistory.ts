import type {
  CharacterClassChoiceSelection,
  CharacterClassEntry,
  Currency,
  HitPointAdjustment,
  HitPointGainMethod,
  HitPoints,
  MysticDisciplineReplacement,
  OptionalClassFeatureOwner,
  StartingItemReference,
} from './character'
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

export type LanguageChoiceHistoryOwner =
  | { type: 'race' | 'subrace' | 'background'; name: string; source: string }
  | { type: 'origin-2024' }

export interface PendingLanguageChoiceHistoryEntry extends CharacterHistoryEvent {
  actor: 'player'
  kind: 'language-choice'
  choiceId: string
  owner: LanguageChoiceHistoryOwner
  before: string[]
  after: string[]
}

export type ClassChoiceHistoryValue = Pick<
  CharacterClassChoiceSelection,
  'selected' | 'favoredEnemy' | 'proficiencyAtGain'
>

type ClassChoiceHistoryOwner = Pick<
  CharacterClassChoiceSelection,
  'className' | 'classSource' | 'subclassName' | 'subclassSource'
>

type MysticReplacementHistoryValue = Pick<MysticDisciplineReplacement, 'from' | 'to'>

export type ClassChoiceHistoryChange = { ownerLabel: string } & (
  | {
      kind: 'class-choice'
      owner: ClassChoiceHistoryOwner
      choiceId: string
      choiceLabel: string
      choiceKind: CharacterClassChoiceSelection['kind']
      level: number
      before: ClassChoiceHistoryValue | null
      after: ClassChoiceHistoryValue | null
    }
  | {
      kind: 'class-feature-adoption'
      owner: OptionalClassFeatureOwner
      target: string
      level: number
      before: boolean
      after: boolean
    }
  | {
      kind: 'mystic-discipline-replacement'
      owner: ClassChoiceHistoryOwner
      choiceId: string
      slotLevel: number
      level: number
      before: MysticReplacementHistoryValue | null
      after: MysticReplacementHistoryValue | null
    }
)

type PendingClassChoiceHistoryEntry = CharacterHistoryEvent &
  ClassChoiceHistoryChange & { actor: 'player' }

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

type HistoryClassOwner = Pick<CharacterClassEntry, 'name' | 'source'>
type HitPointHistoryValue = HitPoints & { initialized: boolean }
type AdjustmentHistoryValue = Omit<HitPointAdjustment, 'id' | 'createdAt'>
type DieHistoryValue = { hitDie: number; dieResult: number; method: HitPointGainMethod }

export type RuntimeHistoryChange = { ownerLabel: string } & (
  | { kind: 'hit-points'; before: HitPointHistoryValue; after: HitPointHistoryValue }
  | { kind: 'hit-point-limit'; before: number | null; after: number | null }
  | {
      kind: 'hit-point-adjustment'
      adjustmentId: string
      before: AdjustmentHistoryValue | null
      after: AdjustmentHistoryValue | null
    }
  | {
      kind: 'hit-point-die'
      owner: HistoryClassOwner
      level: number
      entry: 'override' | 'gain'
      before: DieHistoryValue | null
      after: DieHistoryValue | null
    }
  | {
      kind: 'hit-dice-used' | 'class-resource'
      owner: HistoryClassOwner
      poolId: string
      declarationTarget?: string
      before: number
      after: number
    }
)

type PendingRuntimeHistoryEntry = CharacterHistoryEvent & RuntimeHistoryChange & { actor: 'player' }

export type PendingPlayerHistoryEntry =
  | PendingSpellHistoryEntry
  | PendingClassProgressionHistoryEntry
  | PendingSkilledSkillHistoryEntry
  | PendingLanguageChoiceHistoryEntry
  | PendingClassChoiceHistoryEntry
  | PendingEquipmentHistoryEntry
  | PendingRuntimeHistoryEntry
export type PendingCharacterHistoryEntry =
  | PendingPlayerHistoryEntry
  | PendingCatalogSpellHistoryEntry

export interface CharacterHistory {
  version: 1
  entries: Array<PendingCharacterHistoryEntry & { order: number }>
}
