export interface FeatOptionReplacement {
  className: string
  classSource: string
  classLevel: number
  from: string
  to: string
}

export type ArcaneWarriorCantripReplacement = FeatOptionReplacement

interface MagicInitiateSpellReplacement extends FeatOptionReplacement {
  spellLevel: 0 | 1
}

export interface FeatSpellReplacement extends FeatOptionReplacement {
  spellLevel: number
}

export interface OptionalFeatureFollowUpSelection {
  parent: string
  choices: string[]
  copiedRituals?: string[]
  ability?: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'
}

export interface OptionalFeatureReplacement extends FeatOptionReplacement {
  followUp?: OptionalFeatureFollowUpSelection
}

export interface FeatOptionSelections {
  /** Spellcaster class name chosen (e.g. "Wizard"), when the feat keys off a class list. */
  spellcastingClass?: string
  spellListOwner?: string
  /** Ability used to cast with the feat. This does not increase the ability score. */
  spellcastingAbility?: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'
  /** Player-selected named benefit inside a feat, distinct from the granting source's variant. */
  featVariant?: string
  /** Spell names granted by the feat (stored as `name|source` composite keys). */
  spells?: string[]
  featSpellReplacements?: FeatSpellReplacement[]
  /** Additional exact rituals copied into the classic Ritual Caster's book. */
  ritualBookSpells?: string[]
  /** Earned replacements for the original Arcane Warrior slots. */
  arcaneWarriorReplacements?: ArcaneWarriorCantripReplacement[]
  /** Optional swaps made at actual level gains for this revised Magic Initiate copy. */
  magicInitiateReplacements?: MagicInitiateSpellReplacement[]
  /** Skill names granted by the feat. */
  skills?: string[]
  /** Language names granted by the feat. */
  languages?: string[]
  /** Tool names granted by the feat. */
  tools?: string[]
  /** Source-qualified selections of named weapon kinds. */
  weapons?: string[]
  /** Exact base weapon kind whose mastery property the revised Weapon Master feat unlocks. */
  weaponMastery?: string
  /** Ability score key targeted by a single choice (e.g. "str"). */
  abilityScore?: string
  /** The chosen score requires the current standalone homebrew declaration to grant a bonus. */
  deriveAbilityFromHomebrew?: true
  /** Optional feature name chosen (e.g. a Fighting Style name). */
  optionalFeature?: string
  optionalFeatures?: string[]
  optionalFeatureFollowUps?: OptionalFeatureFollowUpSelection[]
  /** Exchanges granted by an authored level-up event for this feat's optional choices. */
  optionalFeatureReplacements?: OptionalFeatureReplacement[]
  maneuverAbility?: 'str' | 'dex'
  /** Chosen skill, or null when its authored Expertise choice is empty but sibling skills remain. */
  expertiseSkill?: string | null
}
