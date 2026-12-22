import type {
  AbilityName,
  AbilityScores,
  CharacterClassChoiceSelection,
  CharacterClassEntry,
  Currency,
  FeatOptionSelections,
  HitPointAdjustment,
  HitPointGainMethod,
  HitPoints,
  MysticDisciplineReplacement,
  OptionalClassFeatureOwner,
  Proficiencies,
  RaceAbilityDistributionIndex,
  RaceSize,
  RaceSpellChoice,
  RacialSpellContext,
  StartingItemReference,
  VariantRules,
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

interface CatalogHistoryEvent extends CharacterHistoryEvent {
  actor: 'catalog'
  catalogBefore: string
  catalogAfter: string
}

export interface PendingCatalogSpellHistoryEntry extends SpellHistoryEvent, CatalogHistoryEvent {
  kind: 'catalog-spell-status'
  before: CatalogSpellStatus
  after: CatalogSpellStatus
}

type PrintedEntity = { name: string; source: string }

export interface DailySpellHistoryReference {
  owner: PrintedEntity
  declaration: string
  spell: PrintedEntity
}

export type IndependentSpellHistoryChange = {
  spell: PrintedEntity
  ownerLabel: string
  before: boolean
  after: boolean
} & (
  | ({ kind: 'daily-spell-preparation' } & DailySpellHistoryReference)
  | { kind: 'bonus-spell'; spellKind: 'cantrip' | 'spell' }
)

type PendingIndependentSpellHistoryEntry = CharacterHistoryEvent &
  IndependentSpellHistoryChange & { actor: 'player' }

export type RacialSpellAbility = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'

export type RacialSpellHistoryChange = {
  ownerLabel: string
  context: RacialSpellContext
  ownerType: 'race' | 'subrace'
} & (
  | { kind: 'racial-spell-suite'; before: string | null; after: string | null }
  | {
      kind: 'racial-spell-choice'
      suiteId: string
      choiceId: string
      descriptor: Omit<RaceSpellChoice, 'id' | 'selected'>
      before: string[]
      after: string[]
    }
  | {
      kind: 'racial-spell-ability'
      suiteId: string
      before: RacialSpellAbility | null
      after: RacialSpellAbility | null
    }
)

type PendingRacialSpellHistoryEntry = CharacterHistoryEvent &
  RacialSpellHistoryChange & { actor: 'player' }

export type CatalogHistoryReference = PrintedEntity &
  (
    | { kind: 'race' | 'background' | 'class' | 'feat'; parent?: never }
    | { kind: 'subrace' | 'subclass'; parent: PrintedEntity }
  )

export type CatalogBenefitChange = { ownerLabel: string } & (
  | {
      kind: 'catalog-reference-status'
      reference: CatalogHistoryReference
      before: boolean
      after: boolean
    }
  | { kind: 'catalog-ability'; ability: AbilityName; before: number; after: number }
  | {
      kind: 'catalog-proficiency'
      domain: keyof Proficiencies
      name: string
      before: boolean
      after: boolean
    }
  | { kind: 'catalog-initiative'; before: number; after: number }
  | { kind: 'catalog-movement'; mode: string; before: number | null; after: number | null }
  | {
      kind: 'catalog-sense'
      sense: string
      before: number | true | null
      after: number | true | null
    }
)

type PendingCatalogBenefitHistoryEntry = CatalogHistoryEvent & CatalogBenefitChange
export interface CatalogDailyPreparationHistoryChange extends DailySpellHistoryReference {
  kind: 'catalog-daily-preparation-status'
  ownerLabel: string
  before: boolean
  after: boolean
}

export type PendingCatalogCharacterHistoryEntry =
  | PendingCatalogSpellHistoryEntry
  | PendingCatalogBenefitHistoryEntry
  | (CatalogHistoryEvent & CatalogDailyPreparationHistoryChange)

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

type OriginHistoryOwner = PrintedEntity & { type: 'race' | 'subrace' | 'background' }
export type LanguageChoiceHistoryOwner = OriginHistoryOwner | { type: 'origin-2024' }

export type ProficiencyHistoryOwner = PrintedEntity &
  ({ type: 'race' | 'background' | 'class' } | { type: 'subrace'; parent: PrintedEntity })

export interface ProficiencyChoiceAddress {
  choiceId: string
  domain: 'skills' | 'tools' | 'armor' | 'weapons'
  owner: ProficiencyHistoryOwner
}

export interface ProficiencyChoiceChange extends ProficiencyChoiceAddress {
  before: string[]
  after: string[]
}

export interface PendingProficiencyHistoryEntry
  extends CharacterHistoryEvent,
    ProficiencyChoiceChange {
  actor: 'player'
  kind: 'proficiency-choice'
}

export type OriginChoiceHistoryChange = { ownerLabel: string } & (
  | { kind: 'origin-race'; before: RacialSpellContext | null; after: RacialSpellContext | null }
  | { kind: 'origin-background'; before: PrintedEntity | null; after: PrintedEntity | null }
  | {
      kind: 'origin-size'
      race: RacialSpellContext
      before: RaceSize | null
      after: RaceSize | null
    }
  | {
      kind: 'origin-racial-abilities'
      race: RacialSpellContext
      before: {
        distribution: RaceAbilityDistributionIndex
        choices: Array<Array<AbilityName | null>>
      }
      after: {
        distribution: RaceAbilityDistributionIndex
        choices: Array<Array<AbilityName | null>>
      }
    }
  | {
      kind: 'origin-background-abilities'
      background: PrintedEntity
      before: { distribution: number; choices: Array<AbilityName | null> }
      after: { distribution: number; choices: Array<AbilityName | null> }
    }
)

export type PendingOriginChoiceHistoryEntry = CharacterHistoryEvent &
  OriginChoiceHistoryChange & { actor: 'player' }

export interface AbilityAssignmentHistoryValue {
  method: NonNullable<VariantRules['abilityScoreMethod']> | null
  scores: AbilityScores
}

export interface PendingAbilityAssignmentHistoryEntry extends CharacterHistoryEvent {
  kind: 'base-ability-assignment'
  actor: 'player'
  before: AbilityAssignmentHistoryValue | null
  after: AbilityAssignmentHistoryValue
}

export interface PendingLanguageChoiceHistoryEntry extends CharacterHistoryEvent {
  actor: 'player'
  kind: 'language-choice'
  choiceId: string
  owner: LanguageChoiceHistoryOwner
  before: string[]
  after: string[]
}

export interface ClassAdvancementHistorySlot {
  name: string
  source: string
  level: number
  epicBoonTarget?: string
}

type FeatSetupHistoryOptions = Omit<FeatOptionSelections, 'abilityScore'> & {
  abilityScore?: AbilityName
  savingThrow?: AbilityName
}

export interface FeatSetupHistoryChange {
  ownerLabel: string
  feat: PrintedEntity
  owner: string
  origin?: PrintedEntity &
    ({ type: 'race' | 'background' } | { type: 'subrace'; parent: PrintedEntity })
  slot?: ClassAdvancementHistorySlot
  before: FeatSetupHistoryOptions
  after: FeatSetupHistoryOptions
}

export interface PendingFeatSetupHistoryEntry
  extends CharacterHistoryEvent,
    FeatSetupHistoryChange {
  actor: 'player'
  kind: 'feat-setup'
}

export type FeatSelectionHistoryOwner =
  | { type: 'class-slot'; slot: ClassAdvancementHistorySlot }
  | { type: 'origin'; origin: OriginHistoryOwner; choiceId: string }
  | { type: 'ordinary' | 'bonus'; feat: PrintedEntity }

export type FeatAbilityHistoryChange = { ownerLabel: string } & (
  | {
      kind: 'feat-selection'
      owner: FeatSelectionHistoryOwner
      before: PrintedEntity[]
      after: PrintedEntity[]
    }
  | {
      kind: 'ability-improvement'
      slot: ClassAdvancementHistorySlot
      before: Partial<Record<AbilityName, 1 | 2>> | null
      after: Partial<Record<AbilityName, 1 | 2>> | null
    }
)

type PendingFeatAbilityHistoryEntry = CharacterHistoryEvent &
  FeatAbilityHistoryChange & { actor: 'player' }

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
  | { kind: 'quick-ritual'; before: boolean; after: boolean; spell?: string }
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
  | PendingIndependentSpellHistoryEntry
  | PendingRacialSpellHistoryEntry
  | PendingClassProgressionHistoryEntry
  | PendingSkilledSkillHistoryEntry
  | PendingLanguageChoiceHistoryEntry
  | PendingProficiencyHistoryEntry
  | PendingOriginChoiceHistoryEntry
  | PendingAbilityAssignmentHistoryEntry
  | PendingFeatAbilityHistoryEntry
  | PendingFeatSetupHistoryEntry
  | PendingClassChoiceHistoryEntry
  | PendingEquipmentHistoryEntry
  | PendingRuntimeHistoryEntry
export type PendingCharacterHistoryEntry =
  | PendingPlayerHistoryEntry
  | PendingCatalogCharacterHistoryEntry

export interface CharacterHistory {
  version: 1
  entries: Array<PendingCharacterHistoryEntry & { order: number }>
}
