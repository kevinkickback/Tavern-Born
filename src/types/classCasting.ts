/** Parsed catalog evidence, separate from optional adoption and saved character state. */
export interface ClassCastingSourceProof {
  version: 1
  kind: 'casting-declaration' | 'casting-parent' | 'casting-copy' | 'homebrew-casting'
  target: string
  certificate: string
  origin: string
  verified: boolean
  /** Exact casting roots checked before filtering can hide competing declarations. */
  copyTargets?: string[]
  /** Current native Spellcasting or Pact Magic root text; separate from pack ownership. */
  nativeRoot?: string
  homebrew?: HomebrewClassCasting
}

/** Source-derived setup capacity; this does not authorize a level-up or rest replacement. */
export interface ClassPreparationRule {
  mode: 'daily' | 'spellbook' | 'level'
  ability: string
  capacity:
    | { kind: 'formula'; formula: string; minimum: number }
    | { kind: 'progression'; values: readonly number[] }
  /** Finite intent bounds over the supported levels and legal effective ability scores. */
  maximumByLevel: readonly number[]
}

export type ClassSpellOwner =
  | ['class', string, string]
  | ['subclass', string, string, string, string]
export type ManagedClassSpellDomain =
  | 'class-cantrip'
  | 'class-known'
  | 'class-spellbook'
  | 'class-spellbook-specialty'
  | 'subclass-spell-replacement'
  | 'class-level-spell-replacement'
  | 'class-arcanum'
  | 'feature-cantrip'
  | 'feature-prepared'
export type ManagedClassSpellSlot = [
  ClassSpellOwner,
  ManagedClassSpellDomain,
  string,
  number,
  number,
]
export type ClassSpellSelectionPolicy = 'default' | 'ignore-class-list'

/** Player intent; current source eligibility and materialization are derived independently. */
export interface ManagedClassSpellChoice {
  slot: ManagedClassSpellSlot
  target: { name: string; source: string }
  revision: number
  policy: ClassSpellSelectionPolicy
  /** Preparation requested for this learned spell, including while its rules are unavailable. */
  prepare?: true
  /** A cleared replacement may retain its historical address for a later relearning. */
  cleared?: true
}
export interface FeatureCastOnlyRules {
  castingTime?: string
  duration?: string
  ignoresMaterial?: true
  ignoresComponents?: true
}
export interface HomebrewClassCasting {
  ability: 'int' | 'wis' | 'cha' | 'str' | 'dex' | 'con'
  mode: 'known' | 'daily' | 'spellbook'
  /** Uses known-spell acquisition while retaining preparation-at-level-up semantics. */
  preparedOnLevelUp?: true
  progression: 'full' | '1/2' | '1/3' | 'artificer' | 'pact'
  level: number
  slots: number[][]
  cantrips: number[]
  spells: number[]
  preparation?: number[]
  preparationFormula?: 'level' | 'halfDown' | 'halfUp'
  listBase?: { name: string; source: string }
  spellList?: string[]
}
