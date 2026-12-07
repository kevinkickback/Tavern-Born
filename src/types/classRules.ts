import type { Item5e, OptionalFeatureLike } from './5etools'
import type { ManagedClassSpellChoice } from './classCasting'
import type { OptionalFeatureFollowUpSelection } from './feat'

/** Character-choice-only targets; these never expand ordinary item or optional-feature catalogs. */
export interface LegacySubclassChoiceCatalog {
  ownerKey: string
  items: readonly Item5e[]
  optionalFeatures: readonly OptionalFeatureLike[]
  itemPropertyByAbbr: Readonly<Record<string, string>>
  itemTypeByAbbr: Readonly<Record<string, string>>
}

export type NormalizedCharacterChoiceKind =
  | 'class-feature'
  | 'subclass-feature'
  | 'feat'
  | 'item'
  | 'optional-feature'
  | 'psionic'
  | 'creature'
  | 'feature-option'
  | 'proficiency'

export type ChoiceOptionEntityType =
  | 'classFeature'
  | 'subclassFeature'
  | 'feat'
  | 'item'
  | 'optionalFeature'
  | 'psionic'
  | 'creature'
  | 'featureOption'
  | 'proficiency'

export type ClassProficiencyDomain = 'expertise' | 'languages' | 'tools' | 'skills' | 'savingThrows'
export type ClassProficiencyChoiceDomain = ClassProficiencyDomain | 'skill-or-language'

export interface NormalizedChoiceOptionReference {
  entityType: ChoiceOptionEntityType
  name: string
  source?: string
  /** Complete 5etools UID for class/subclass feature options, including gain and printing. */
  ref?: string
  invocationCantrip?: ManagedClassSpellChoice['target']
  optionalFeatureFollowUp?: OptionalFeatureFollowUpSelection
  minimumClassLevel?: number
}

export interface NormalizedChoiceOptionFilter {
  entityType: ChoiceOptionEntityType
  categories?: string[]
  mundane?: boolean
  featureTypes?: string[]
  psionicTypes?: string[]
  psionicOrders?: string[]
  itemTypes?: string[]
  excludedItemTypes?: string[]
  excludedItemProperties?: string[]
  rarities?: string[]
  creatureTypes?: string[]
  sizes?: string[]
  challengeRatingMaximum?: number
  excludeSwarms?: boolean
  excludeCursed?: boolean
  weaponRanges?: Array<'melee' | 'ranged'>
  source?: string
  /** Intersect this filter with the choice's exact listed references. */
  restrictToListedOptions?: true
  requiresProficiency?: boolean
  requiresMastery?: boolean
  minimumClassLevel?: number
  anyOf?: NormalizedChoiceOptionFilter[]
}

export interface NormalizedCharacterChoice {
  id: string
  label: string
  kind: NormalizedCharacterChoiceKind
  /** Named proficiency semantics; the granting feature remains a separate qualified target. */
  proficiencyDomain?: ClassProficiencyChoiceDomain
  /** Populated only from current class proficiency source authority. */
  currentProficiencySkillPool?: readonly string[]
  owner: {
    type: 'class' | 'subclass'
    name: string
    source: string
    subclassName?: string
    subclassSource?: string
    subclassShortName?: string
    featureName?: string
    featureSource?: string
  }
  level: number
  minimumSelections: number
  maximumSelections: number
  selectionCountByLevel: readonly number[]
  options: NormalizedChoiceOptionReference[]
  fixedOptions?: readonly { level: number; option: NormalizedChoiceOptionReference }[]
  optionFilter?: NormalizedChoiceOptionFilter
  repeatable: boolean
  replacement: {
    cadence: 'never' | 'class-level' | 'asi-level' | 'choice-gain' | 'long-rest'
    maximumPerEvent?: number | 'all'
  }
  featureVariant?: {
    replacesFeatureName?: string
  }
  source: {
    kind: 'class-feature-options' | 'class-table' | 'optional-feature-progression'
    field: string
  }
}

export interface ClassChoiceDiagnostic {
  code:
    | 'invalid-count'
    | 'unresolved-options'
    | 'unsupported-required-choice'
    | 'unverified-required-choice'
  className: string
  classSource: string
  subclassName?: string
  subclassSource?: string
  featureName: string
  requiredChoice?: {
    target: NormalizedChoiceOptionReference
    replacedBy?: string
    replaces?: string
  }
  level?: number
  message: string
  featureVariant?: {
    replacesFeatureName?: string
  }
}

type ClassResourceMaxFormula = 'cha-mod'
type ClassResourceRecoveryAmount = number | 'all'

export interface ClassResourceRecovery {
  shortRest?: ClassResourceRecoveryAmount
  longRest?: ClassResourceRecoveryAmount
  unit?: 'points' | 'dice'
  shortRestOncePerLongRest?: true
}

export interface ClassResourceDef {
  inheritedFeature?: true
  /** Exact source declaration required for a catalog-derived table resource. */
  declarationTarget?: string
  id: string
  label: string
  maxPerLevel: readonly number[]
  restType: 'short' | 'long'
  restTypeByLevel?: readonly ('short' | 'long')[]
  recovery?: ClassResourceRecovery
  recoveryByLevel?: readonly ClassResourceRecovery[]
  maxFormula?: ClassResourceMaxFormula
  usageText?: string
  /** Entries from a verified current feature, for rules previews. */
  previewEntries?: readonly unknown[]
}

export interface NormalizedClassRules {
  resources: ClassResourceDef[]
  asiLevels: number[]
  ritualCasting: boolean
  choices: NormalizedCharacterChoice[]
  choiceDiagnostics: ClassChoiceDiagnostic[]
}
