import type { FeatOptionSelections } from '@/types/feat'

export const sourceTypes = [
  'race',
  'subrace',
  'class',
  'subclass',
  'background',
  'feat',
  'optionalFeature',
  'manual',
  'ASI',
] as const

export type SourceType = (typeof sourceTypes)[number]

export type GrantType = 'fixed' | 'choice' | 'placeholder'

type SpellAttributionMode = 'exact' | 'inferred-lowest-eligible'

/** SourceTag extended with spell-specific attribution metadata. Only used in ledger.spells. */
export type SpellSourceTag = SourceTag & {
  spellGrantedAtLevel?: number
  spellAttributionMode?: SpellAttributionMode
}

export type ChoiceStatus = 'pending' | 'resolved' | 'partially-resolved'

export type ChoiceDomain =
  | 'skills'
  | 'languages'
  | 'tools'
  | 'armor'
  | 'weapons'
  | 'spells'
  | 'features'
  | 'feats'
  | 'abilityBonuses'
  | 'equipment'
  | 'featOptions'

/** Attribution metadata attached to a single granted item. */
export interface SourceTag {
  sourceType: SourceType
  sourceName: string
  /** Printing of the granting owner (e.g. 'PHB', 'XPHB'). */
  sourceRef?: string
  /** Printing of a granted feat or spell; distinct from its granting owner's printing. */
  grantSource?: string
  /** Fixed grant parameter or domain owner key (e.g. 'selection:bonus', 'class:<choice ID>'). */
  grantVariant?: string
  grantType: GrantType
  /**
   * User-visible label. Always 'User Choice' for manual toggling or user-driven
   * picks; otherwise the entity name (race, class, background, etc.).
   */
  label: string
}

/** A single ability score bonus attributed to a source. */
export interface AbilityBonusProvenanceRecord {
  ability: string
  value: number
  sourceTag: SourceTag
}

/** A pending or resolved choice originating from a source. */
export interface ChoiceRecord {
  id: string
  domain: ChoiceDomain
  sourceTag: SourceTag
  chooseCount: number
  /** Bonus amount per selected ability (only relevant for abilityBonuses domain). */
  amount?: number
  /** All valid options the user may pick from. Empty means open-ended. */
  optionPool: string[]
  /** Names the user has selected so far. */
  selected: string[]
  /** Source-qualified feat selections and their owned follow-up choices. */
  selectedRefs?: Array<{
    name: string
    source?: string
    options?: FeatOptionSelections
  }>
  status: ChoiceStatus
}

export interface ProficiencyProvenance {
  armor: Record<string, SourceTag[]>
  weapons: Record<string, SourceTag[]>
  tools: Record<string, SourceTag[]>
  languages: Record<string, SourceTag[]>
  skills: Record<string, SourceTag[]>
  /** Omitted until an Expertise grant has been recorded. */
  expertise?: Record<string, SourceTag[]>
  savingThrows: Record<string, SourceTag[]>
}

/** The full provenance ledger added to each character. */
export interface ProvenanceLedger {
  proficiencies: ProficiencyProvenance
  abilityBonuses: AbilityBonusProvenanceRecord[]
  features: Record<string, SourceTag[]>
  feats: Record<string, SourceTag[]>
  spells: Record<string, SpellSourceTag[]>
  equipment: Record<string, SourceTag[]>
  choices: ChoiceRecord[]
}

/** A single row for the Sources UI accordion. */
export interface SourceRow {
  /** Display name of the item (e.g. 'Insight', 'Draconic Bloodline'). */
  itemName: string
  /** Target printing when the row represents a source-qualified spell. */
  itemSource?: string
  /** Domain/category label (e.g. 'Weapons', 'Skills', 'Spells'). */
  category: string
  /** Full formatted attribution string shown to the user. */
  attribution: string
  /** Source types represented by this row (used for cross-page filtering). */
  sourceTypes: SourceType[]
  /** True when this row is an unresolved or partially-resolved choice placeholder. */
  isPending: boolean
}
