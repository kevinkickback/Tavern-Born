import type { ProvenanceLedger } from '@/lib/provenance/types'
import type { CompanionCoverAssignment } from '@/lib/schema/companionCoverIds'
import type { CompanionPresetId } from '@/lib/schema/companionPresetIds'
import type {
  CompanionPresetRuleEdits,
  EarnedCompanionOverrides,
  ManualCompanionStatistics,
  ManualCompanionType,
} from '@/lib/schema/customCompanionSchema'
import type { FeatOptionSelections, OptionalFeatureFollowUpSelection } from '@/types/feat'
import type { ItemPropertyReference } from './5etools'
import type { CharacterAction } from './actions'
import type { CharacterHistory } from './characterHistory'
import type { ManagedClassSpellChoice } from './classCasting'
import type { CharacterEffect } from './effects'

export type { FeatOptionSelections } from '@/types/feat'

export type OriginSystem = '2014' | '2024'
export type RaceAbilityDistributionIndex = 0 | 1 | 2

export type AbilityName =
  | 'strength'
  | 'dexterity'
  | 'constitution'
  | 'intelligence'
  | 'wisdom'
  | 'charisma'

export interface CharacterClassEntry {
  name: string
  source: string
  levels: number
  subclass?: string
  subclassSource?: string
}

export type HitDiceUsed = Record<string, number>

export type HitPointGainMethod = 'average' | 'rolled' | 'manual'

/** The raw hit-die result chosen for a level after character level 1. */
export interface HitPointGain {
  className: string
  classSource: string
  classLevel: number
  characterLevel: number
  hitDie: number
  dieResult: number
  method: HitPointGainMethod
}

/** An edited die result without an assertion about when the class level was earned. */
export interface HitPointLevelOverride extends Omit<HitPointGain, 'characterLevel' | 'method'> {
  method: 'rolled' | 'manual'
}

type HitPointAdjustmentMode = 'flat' | 'per-level'
type AdjustmentSource = 'manual' | 'item' | 'feat' | 'other'
type HitPointAdjustmentSource = AdjustmentSource

/** A permanent additive change applied after class and Constitution HP. */
export interface HitPointAdjustment {
  id: string
  label: string
  amount: number
  mode: HitPointAdjustmentMode
  sourceType: HitPointAdjustmentSource
  sourceRef?: string
  createdAt: string
}

/** A lasting additive change applied after equipment and Dexterity AC. */
export interface ArmorClassAdjustment {
  id: string
  label: string
  amount: number
  sourceType: AdjustmentSource
  sourceRef?: string
  createdAt: string
}

export type MovementMode = 'walk' | 'climb' | 'swim' | 'fly' | 'burrow'

export interface CharacterMovement {
  speeds: Partial<Record<MovementMode, number>>
  hover?: boolean
  /** Numeric or boolean movement keys not yet understood by Tavern-Born. */
  other?: Record<string, number | boolean>
  unresolvedInheritedModes?: MovementMode[]
  source: {
    kind: 'race' | 'manual'
    name: string
    source?: string
  }
}

export interface MovementAdjustment {
  id: string
  label: string
  mode: string
  amount: number
  sourceType: AdjustmentSource
  sourceRef?: string
  createdAt: string
}

type CharacterClassChoiceKind =
  | 'class-feature'
  | 'subclass-feature'
  | 'feat'
  | 'item'
  | 'optional-feature'
  | 'psionic'
  | 'creature'
  | 'feature-option'
  | 'proficiency'

export interface CharacterClassChoiceOption {
  entityType:
    | 'classFeature'
    | 'subclassFeature'
    | 'feat'
    | 'item'
    | 'optionalFeature'
    | 'psionic'
    | 'creature'
    | 'featureOption'
    | 'proficiency'
  name: string
  source?: string
  /** Exact class/subclass feature target; an unresolved intent never borrows named rules. */
  ref?: string
  /** A chosen known cantrip for one revised Eldritch Invocation occurrence. */
  invocationCantrip?: ManagedClassSpellChoice['target']
  optionalFeatureFollowUp?: OptionalFeatureFollowUpSelection
  /** Class level at which this selection occupied an available choice slot. */
  slotLevel: number
}

export interface CharacterClassChoiceSelection {
  choiceId: string
  label: string
  kind: CharacterClassChoiceKind
  /** Preserved while an alternate feature variant is active; inactive choices grant nothing. */
  inactive?: boolean
  className: string
  classSource: string
  subclassName?: string
  subclassSource?: string
  classLevel: number
  /** Explicit acquisition fact for source-defined historical proficiency fallback choices. */
  proficiencyAtGain?: { name: string; alreadyProficient: boolean }
  /** Explicit campaign assertions coupled to this earned enemy allocation; absence of language is pending. */
  favoredEnemy?: FavoredEnemySetup
  selected: CharacterClassChoiceOption[]
}

export interface CharacterCompanionDetails {
  name?: string
  notes?: string
  overrides?: EarnedCompanionOverrides
  isProfile?: true
  referenceOptions?: string[]
  familiarOptions?: import('@/lib/schema/customCompanionSchema').CompanionSpellSetup['familiarOptions']
  battleFamiliar?: import('@/lib/schema/customCompanionSchema').BattleFamiliarSetup
  drakeEssence?: typeof import('@/lib/schema/customCompanionSchema').DRAKE_ESSENCES[number]
  semblanceForm?: string
}

/** Manually authored creature. Its statistics and identity are independent of PC rules. */
export interface CharacterCustomCompanion {
  id: string
  name: string
  notes?: string
  size: RaceSize
  companionType?: ManualCompanionType
  /** Edition-qualified SRD starting statistics. Explicit fields take precedence. */
  preset?: CompanionPresetId
  bestiary?: import('@/lib/schema/customCompanionSchema').CompanionCreatureReference
  spellSetup?: import('@/lib/schema/customCompanionSchema').CompanionSpellSetup
  battleFamiliar?: import('@/lib/schema/customCompanionSchema').BattleFamiliarSetup
  snapshot?: import('@/lib/schema/customCompanionSchema').CompanionSnapshot
  snapshotCharacterId?: string
  rulesBasis?: OriginSystem
  formEdits?: Record<string, import('@/lib/schema/customCompanionSchema').ManualCompanionSheet>
  /** Creature description saved by the original manual companion editor. */
  creatureType?: string
  armorClass?: number
  maxHp?: number
  walkingSpeed?: number
  statistics?: ManualCompanionStatistics
  actions?: CompanionRuleEntry[]
  traits?: CompanionRuleEntry[]
  presetRuleEdits?: CompanionPresetRuleEdits
  rules?: EarnedCompanionOverrides['rules']
}

export interface CompanionRuleEntry {
  name: string
  description: string
  /** Only present on an inherited editor row. */
  sourceKey?: string
}

export interface MysticDisciplineReplacement {
  classLevel: number
  choiceId: string
  slotLevel: number
  from: { name: string; source: string }
  to: { name: string; source: string }
}

export interface FavoredEnemySetup {
  mode: 'type' | 'humanoid-races'
  humanoidsConfirmed?: true
  language?: { kind: 'spoken'; name: string } | { kind: 'none' }
}

export type OptionalClassFeatureOwner =
  | ['class', string, string]
  | ['subclass', string, string, string, string]

export interface OptionalClassFeatureAdoption {
  owner: OptionalClassFeatureOwner
  /** Complete canonical class-feature/subclass-feature identity, independent of the actual owner. */
  target: string
  earnedLevel: number
}

export type RaceSize = 'T' | 'S' | 'M' | 'L' | 'H' | 'G'

export interface Character {
  id: string
  schemaVersion: number
  name: string
  originSystem: OriginSystem
  race: string
  raceSource?: string
  subrace?: string
  subraceSource?: string
  raceSize?: RaceSize
  background: string
  backgroundSource?: string
  currency?: Currency
  experiencePoints: number
  classProgression: CharacterClassEntry[]

  abilityScores: AbilityScores

  proficiencies: Proficiencies
  features: Feature[]
  feats: Feat[]
  spells: SpellSelection
  equipment: Equipment[]
  pactWeapons?: PactWeaponSelection[]
  /** Vision types granted by race, class features, or magic items (e.g., darkvision, truesight). */
  visions?: Array<{ type: string; range?: number }>

  hitPoints: HitPoints
  /** Whether current HP has been deliberately initialized or edited. */
  hitPointsInitialized?: boolean
  /** Per-level hit-die results. Constitution is deliberately applied at calculation time. */
  hitPointGains?: HitPointGain[]
  hitPointLevelOverrides?: HitPointLevelOverride[]
  /** Permanent flat or per-character-level changes to maximum HP. */
  hitPointAdjustments?: HitPointAdjustment[]
  /** Exact maximum HP override. When set, derived HP and adjustments do not change the maximum. */
  maxHitPointsOverride?: number
  /** Optional manual override that takes precedence over calculated AC in UI reads. */
  armorClassOverride?: number
  /** Lasting bonuses or penalties applied to calculated AC. */
  armorClassAdjustments?: ArmorClassAdjustment[]
  /** Canonical structured base movement, normally supplied by the selected race/species. */
  movement: CharacterMovement
  /** Labeled additive changes applied to individual movement modes. */
  movementAdjustments?: MovementAdjustment[]
  /** Exact per-mode values applied after base movement and adjustments. */
  movementOverrides?: Record<string, number>

  /** Current fixed racial defenses and their exact owners; independent grants are typed effects. */
  racialDefenses?: RacialDefenseState

  details: CharacterDetails
  portrait?: string
  portraitTransform?: PortraitTransform
  pdfPortraitTransform?: PortraitTransform

  allowedSources?: string[]
  playtestSourceApprovals?: string[]
  variantRules?: VariantRules
  /** Per-block ability score increase choices for races with choosable bonuses (Tasha's variant). */
  raceAsiChoices?: string[][]

  /** Selected ASI block for lineage races (0 = +2/+1, 1 = +1/+1/+1). */
  raceAsiBlockIndex?: RaceAbilityDistributionIndex

  /**
   * Which weighted-choice block from the background's ability array the player chose.
   * 0 = +2/+1 method (default), 1 = +1/+1/+1 method.
   */
  backgroundAsiBlockIndex?: number

  /** Preferred background starting-equipment option keys per block. */
  backgroundEquipmentChoices?: string[]
  /** Concrete item references selected for generic background equipment choices. */
  backgroundEquipmentItemChoices?: StartingEquipmentItemChoices

  /** Explicit initial Class; progression order and viewed Class cannot change its ownership. */
  initialClass?: StartingItemReference
  startingEquipmentGrants?: Partial<Record<StartingEquipmentRole, StartingEquipmentGrant>>

  /** Equipment option choices for each class, keyed by "className|source". Per-block choice keys array. */
  classEquipmentChoices?: Record<string, string[]>
  /** Concrete item references selected for generic class equipment choices, keyed by class. */
  classEquipmentItemChoices?: Record<string, StartingEquipmentItemChoices>
  /**
   * Ordered ability selections for the chosen background ability block.
   * selections[i] receives weights[i] bonus from the selected block.
   */
  backgroundAsiChoices?: string[]

  /** Per-level ASI slot choices that were used for ability score increases (not feats). */
  asiChoices?: AsiChoice[]

  /** Feats selected via the "ignore selection limit" toggle — stored separately so they
   *  are never removed by normal feat-slot management (e.g. level-down, class change). */
  specialFeats?: Feat[]

  /** Feat selections owned by a specific class progression grant. */
  classFeatChoices?: ClassFeatChoice[]

  /** Structured choices owned by a source-qualified class feature or progression. */
  classChoiceSelections?: CharacterClassChoiceSelection[]
  /** Personalization keyed by the exact earned choice, owner and creature or form. */
  companionDetails?: Record<string, CharacterCompanionDetails>
  wildCompanionForms?: Partial<
    Record<'TCE' | 'XPHB', import('@/lib/schema/customCompanionSchema').CompanionCreatureReference>
  >
  customCompanions?: CharacterCustomCompanion[]
  /** Explicit roster cover choices keyed by the exact companion row. */
  companionCovers?: Record<string, CompanionCoverAssignment>

  /** One optional known-discipline replacement per recorded Mystic level gain. */
  mysticDisciplineReplacements?: MysticDisciplineReplacement[]

  /** Explicit optional class-feature intent. Permission and saved setup never imply adoption. */
  optionalClassFeatureAdoptions?: OptionalClassFeatureAdoption[]

  /** Exact level-earned class spell choices; source loss retains occupied reservations. */
  managedClassSpellChoices?: ManagedClassSpellChoice[]
  history?: CharacterHistory
  /** Monotonic allocation/earned-slot lifetime watermark; Clear retains it and slot removal advances it. */
  managedClassSpellRevision?: number

  /** Follow-up selections for fixed provenance feat grants, keyed by name|source|variant. */
  fixedFeatOptions?: Record<string, FeatOptionSelections>

  /** Provenance ledger tracking the origin of every granted option. */
  provenance: ProvenanceLedger

  // ── Session state ────────────────────────────────────────────────────────
  /** Whether the character currently has inspiration. */
  inspiration?: boolean
  /** Death save tally for the current unconscious episode. */
  deathSaves?: { successes: number; failures: number }
  /** Active conditions by name (e.g. "Poisoned", "Prone"). */
  conditions?: string[]
  /** Exhaustion level 0–6. */
  exhaustion?: number
  /** Expended hit dice keyed by source-qualified class pool. */
  hitDiceUsed?: HitDiceUsed
  /** Whether the character can cast spells as rituals (derived from class, may be manually set). */
  ritualCasting?: boolean
  /** Current usage counts for class resources, keyed by stable ID. Label/max are derived. */
  classResources?: Record<string, number>
  /** Whether this character has spent Ritual Caster's single Quick Ritual use. */
  quickRitualUsed?: true

  /** User-authored typed effects; source-derived effects are projected from game data at runtime. */
  manualEffects?: CharacterEffect[]
  /** Effect IDs deliberately disabled by the user without deleting their source declarations. */
  suppressedEffectIds?: string[]
  /** Explicit boolean switches used by typed effect activation requirements. */
  effectFlags?: Record<string, boolean>
  /** User-authored actions; source-derived actions are projected from game data at runtime. */
  manualActions?: CharacterAction[]

  createdAt: string
  lastModified: string
}

export interface PortraitTransform {
  zoom: number
  panX: number
  panY: number
  rotation: number
}

export interface VariantRules {
  optionalClassFeatures?: boolean
  averageHitPoints?: boolean
  abilityScoreMethod?: 'point-buy' | 'standard-array' | 'custom'
  anyRaceSubclasses?: boolean
  preferNewerPrintings?: boolean
  ignoreEquipRestrictions?: boolean
  ignoreHeavyWeaponRequirements?: boolean
  allowAbilityScoresAbove20?: boolean
}

export type AbilityScores = Record<AbilityName, number>

export interface Proficiencies {
  armor: string[]
  weapons: string[]
  tools: string[]
  skills: string[]
  expertise: string[]
  languages: string[]
  savingThrows: string[]
}

export interface Feature {
  id: string
  name: string
  source: string
  description: string
  level?: number
}

export interface Feat {
  id: string
  name: string
  source: string
  description: string
  prerequisites?: string
  /** Setup owned by this printing in its ordinary, bonus, or explicit class-choice collection. */
  options?: FeatOptionSelections
  /** Class ASI/feat slot that supplied this feat, when applicable. */
  className?: string
  classSource?: string
  classLevel?: number
  epicBoonTarget?: string
}

export interface ClassFeatChoice {
  /** Stable owner identity derived from class printing and progression metadata. */
  id: string
  className: string
  classSource: string
  subclassName?: string
  subclassSource?: string
  progressionName: string
  categories: string[]
  /** Routing intent on class-owned feats, verified against current declarations when granting. */
  feats: Array<Feat & { classSpellSetup?: true }>
}

export interface AsiChoice {
  id: string
  /** Class level at which this ASI is earned. */
  level: number
  /** Class name this ASI belongs to (for multiclass support). */
  className: string
  classSource: string
  epicBoonTarget?: string
  /** Ability key → bonus applied (e.g. { strength: 2 } or { strength: 1, dexterity: 1 }). */
  abilityChanges: Record<string, 1 | 2>
}

interface SpellSelection {
  spellProfiles: SpellProfile[]
  /** Shared Spellcasting slot usage. Maxima are reconciled from class data. */
  spellSlots: SpellSlots
  /** Pact Magic usage kept separate when both pools have slots of the same level. */
  pactSpellSlots?: SpellSlots
}

type SpellProfileType = 'class' | 'special' | 'racial'

export interface RaceSpellChoice {
  id: string
  /** Eligibility of this currently applied native descriptor, never a future schedule. */
  level?: number
  source?: 'known' | 'innate' | 'prepared'
  usage?: string
  dailyUses?: number | 'pb'
  count: number
  isCantrip: boolean
  filter?: { level: number; classes: string[] }
  pool?: string[]
  selected: string[]
}

export interface RacialSpellContext {
  parent: { name: string; source: string }
  child?: { name: string; source: string }
}

export interface RacialDefenseState {
  context: RacialSpellContext
  resist: { ownerType: 'race' | 'subrace'; values: string[] }
  immune: { ownerType: 'race' | 'subrace'; values: string[] }
  conditionImmune: { ownerType: 'race' | 'subrace'; values: string[] }
}

/** Only the currently applied suite is saved; alternative catalogs and future schedules stay live. */
interface RacialSpellState {
  context: RacialSpellContext
  ownerType: 'race' | 'subrace'
  mode: 'mandatory' | 'alternative'
  suite?: { id: string; name?: string }
  fixed: Array<{ reference: string; isCantrip: boolean; dailyUses?: number | 'pb' }>
}

export interface SpellProfile {
  /** Stable profile key: class profiles use `class:<name>|<source>`, special uses `special:unrestricted`, racial uses a structural identity encoding the complete selected context and actual owner. */
  id: string
  type: SpellProfileType
  label: string
  className?: string
  classSource?: string
  raceName?: string
  raceSource?: string
  racial?: RacialSpellState
  castingAbility?: string
  castingAbilityOptions?: string[]
  choices?: RaceSpellChoice[]
  fixedSpells?: string[]
  /** Per-spell always-prepared grants, such as subclass spell lists. */
  alwaysPreparedSpells?: string[]
  cantrips: string[]
  spellsKnown: string[]
  preparedSpells: string[]
  /** Exact declaration for retained daily intent from a catalog-derived casting owner. */
  dailyCastingTarget?: string
  /** Special unrestricted profile is always prepared. */
  alwaysPrepared?: boolean
}

interface SpellSlotState {
  max: number
  used: number
}

type SpellSlots = Partial<Record<number, SpellSlotState>>

export interface Equipment {
  id: string
  name: string
  /** 5etools type code: 'LA', 'MA', 'HA', 'S', 'M', 'R', 'G', 'P', 'WO', etc. */
  type: string
  quantity: number
  equipped: boolean
  attuned?: boolean
  description?: string
  weight?: number
  value?: number
  rarity?: string
  source?: string
  reqAttune?: boolean
  /** Base armour class for worn armour items. */
  ac?: number
  /** Resolved armour category (derived from type on import). */
  armorType?: 'light' | 'medium' | 'heavy' | 'shield'
  /** Weapon category from 5etools (for example: simple/martial). */
  weaponCategory?: string
  /** Primary weapon damage dice expression (for example: 1d8). */
  dmg1?: string
  /** Alternate weapon damage dice expression (for example versatile damage). */
  dmg2?: string
  /** Weapon damage type key (for example: slashing). */
  dmgType?: string
  /** 5etools weapon property references, including source and any item-specific note. */
  properties?: ItemPropertyReference[]
  /** Weapon range text. */
  range?: string
  /** True for wondrous items (rings, amulets, cloaks, belts, etc.) — used to show equip toggle. */
  wondrous?: boolean
  /** True for magical tattoo items — used to show equip toggle. */
  tattoo?: boolean
  /** Classes for which this item can serve as a spellcasting focus. */
  focus?: string[]
  /** True when a starting-equipment item reference could not be resolved from item data. */
  _unresolved?: boolean
  weaponInscriptions?: WeaponInscription[]
}

/** One current inscription for an exact earned subclass feature, attached to one inventory row. */
export interface WeaponInscription {
  owner: Extract<OptionalClassFeatureOwner, ['subclass', ...string[]]>
  target: string
  rune: string
}

export type PactWeaponSelection = {
  owner: string
  weapon: string
  usePactAbility?: true
  damageType?: string
} & ({ kind: 'conjured' } | { kind: 'bonded'; equipmentId: string; dismissed?: true })

export interface Currency {
  cp: number
  sp: number
  ep: number
  gp: number
  pp: number
}

export interface StartingItemReference {
  name: string
  source: string
}

export type StartingEquipmentItemChoices = Record<string, StartingItemReference[]>
export type StartingEquipmentRole = 'class' | 'background'
export type StartingEquipmentReference =
  | ({ kind: 'item' } & StartingItemReference)
  | { kind: 'special'; name: string }

interface StartingEquipmentLot {
  key: string
  reference: StartingEquipmentReference
  equipmentId: string
  issuedQuantity: number
  /** Owned copies consumed during this continuously retained lot's lifetime. */
  consumedQuantity: number
  remainingQuantity: number
}

export interface StartingEquipmentGrant {
  owner?: StartingItemReference
  items: StartingEquipmentLot[]
  declaredCurrency: Currency
  remainingCurrency: Currency
  /** Consumed starting value remains debited through package/owner changes and removal. */
  spentCopper: number
}

export interface HitPoints {
  current: number
  temporary: number
}

interface CharacterDetails {
  playerName?: string
  gender?: string
  alignment?: string
  faith?: string
  lifestyle?: string
  personalityTraits?: string
  personality?: string
  ideals?: string
  bonds?: string
  flaws?: string
  goals?: string
  fears?: string
  age?: number
  height?: string
  weight?: string
  eyes?: string
  skin?: string
  hair?: string
  distinguishingMarks?: string
  physicalDescription?: string
  appearance?: string
  clothingStyle?: string
  mannerisms?: string
  faction?: string
  rank?: string
  factionNotes?: string
  patron?: string
  patronDetails?: string
  nemesis?: string
  allies?: Ally[]
  origin?: string
  family?: string
  definingMoment?: string
  lifeEvents?: string
  backstory?: string
  organizationSelectionKey?: string
  organizationCustomName?: string
  organizationCustomDescription?: string
  organizationCustomImage?: string
  organizationCustomGradient?: string
}

interface Ally {
  id: string
  name: string
  relationship: string
  description: string
}
