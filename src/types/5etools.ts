import type { AdditionalSpellBlock, AdditionalSpellSchedule } from './additionalSpells'
import type { ClassCastingSourceProof, HomebrewClassCasting } from './classCasting'

/** Native numeric page or a textual section/date/range citation. */
export type SourcePage = number | string

export interface Race5e {
  name: string
  source: string
  page?: SourcePage
  fluffEntries?: unknown[]
  lineage?: string | boolean
  size?: string[]
  speed?:
    | number
    | {
        walk?: number
        fly?: number | boolean
        swim?: number | boolean
        climb?: number | boolean
        burrow?: number | boolean
      }
  ability?: AbilityBonus[]
  /** Only the homebrew origin adapter opts authored ability arrays into alternative semantics. */
  homebrewAbilityDistributions?: true
  entries?: unknown[]
  /** Entry sections left after ingestion marks sections represented by structured race fields. */
  presentationEntries?: unknown[]
  darkvision?: number
  languageProficiencies?: LanguageProficiency[]
  skillProficiencies?: SkillProficiency[]
  toolProficiencies?: ToolProficiency[]
  weaponProficiencies?: Record<string, unknown>[]
  armorProficiencies?: Record<string, unknown>[]
  feats?: unknown[]
  additionalSpells?: RaceAdditionalSpells[]
  resist?: string[]
  immune?: string[]
  conditionImmune?: string[]
  traitTags?: string[]
  subraces?: Race5e[]
  overwrite?: { ability?: boolean; skillProficiencies?: boolean }
  /** Complete copy-engine version, presented as a nested lineage selection. */
  _isVersion?: boolean
  [key: string]: unknown
}

interface MulticlassRequirements {
  or?: Array<Record<string, number>>
  [ability: string]: number | Array<Record<string, number>> | undefined
}

export interface Class5e {
  /** Admitted by the homebrew projector with direct features. */
  installedHomebrew?: true
  /** Derived from bounded native declarations by either import route, never raw input. */
  nativeClassCasting?: true
  homebrewCasting?: HomebrewClassCasting
  /** Winning source package has competing declarations; cannot authorize new dependencies. */
  sourceIdentityConflict?: true
  name: string
  source: string
  page?: SourcePage
  /** Primary ability scores for the class (XPHB format). Each array item is an
   *  alternative group (OR); within a group all listed abilities are required (AND).
   *  Used to derive multiclassing prerequisites when requirements are absent. */
  primaryAbility?: Array<Record<string, boolean>>
  fluffEntries?: unknown[]
  classFluffSections?: ClassFluffSection[]
  classFluffImages?: ClassFluffImage[]
  hd?: { faces: number; number?: number }
  multiclassing?: {
    requirements?: MulticlassRequirements
    proficienciesGained?: {
      armor?: string[]
      weapons?: string[]
      weaponProficiencies?: Record<string, unknown>[]
      tools?: string[]
      toolProficiencies?: Array<
        Record<string, boolean | number | { from?: string[]; count?: number }>
      >
      skills?: Array<string | Record<string, unknown>>
    }
  }
  proficiency?: string[]
  startingProficiencies?: {
    armor?: string[]
    weapons?: string[]
    weaponProficiencies?: Record<string, unknown>[]
    tools?: string[]
    toolProficiencies?: Array<
      Record<string, boolean | number | { from?: string[]; count?: number }>
    >
    skills?: Array<string | Record<string, unknown>>
  }
  startingEquipment?: unknown
  classTableGroups?: unknown[]
  classFeatures?: string[] | ClassFeature[]
  classFeatureRefs?: ClassFeatureReference[]
  normalizedRules?: import('./classRules').NormalizedClassRules
  subclasses?: Subclass5e[]
  isSidekick?: boolean
  spellcastingAbility?: string
  casterProgression?: string
  isSpellcaster?: boolean
  spellSlotProgression?: number[][]
  cantripProgression?: number[]
  spellsKnownProgression?: number[]
  spellsKnownProgressionFixed?: number[]
  preparedSpells?: string
  preparedSpellsProgression?: number[]
  preparedSpellsChange?: string
  edition?: string
  optionalfeatureProgression?: OptFeatureProg[]
  featProgression?: OptFeatureProg[]
  [key: string]: unknown
}

export interface ClassFeature {
  /** Raw winning-package multiplicity cannot be erased by a later lookup projection. */
  sourceIdentityConflict?: true
  name: string
  source: string
  page?: SourcePage
  level?: number
  entries?: unknown[]
  className?: string
  classSource?: string
  /** Derived uncertainty for audited literal choices; excluded from source/action identity. */
  featureOptionSourceConflict?: true
  [key: string]: unknown
}

interface ClassFluffSection {
  name: string
  entries: unknown[]
}

interface ClassFluffImage {
  type: 'image'
  href?: {
    url?: string
    path?: string
  }
  title?: string
}

export interface ClassFeatureReference {
  ref: string
  name: string
  source?: string
  className: string
  classSource?: string
  level?: number
  gainSubclassFeature?: boolean
  feature?: ClassFeature
}

export interface Subclass5e {
  /** Direct feature declarations admitted by the homebrew projector. */
  installedHomebrew?: true
  /** Parser/layer ambiguity remains explicit after identity Maps and copy materialization. */
  sourceIdentityConflict?: true
  /** This indexed document explicitly scoped its subclass-feature producers. */
  scopedSubclassFeatureDependencies?: true
  /** Exact ranked spell list inherited from the classic subclass source. */
  retainedExpandedSpellSourceDigest?: string
  /** Parser-derived source occurrence/copy certificate; never saved on a character. */
  subclassProficiencySourceAudit?: import('@/lib/5etools/subclassProficiencyCertificates').SubclassProficiencySourceAudit
  name: string
  shortName: string
  source: string
  className: string
  classSource?: string
  entries?: unknown[]
  subclassFeatures?: string[] | SubclassFeature[]
  subclassFeatureRefs?: SubclassFeatureReference[]
  introFeatureRef?: string
  levelFeatures?: Array<{ level: number; features: SubclassFeature[] }>
  normalizedRules?: import('./classRules').NormalizedClassRules
  optionalfeatureProgression?: OptFeatureProg[]
  featProgression?: OptFeatureProg[]
  spellcastingAbility?: string
  casterProgression?: string
  isSpellcaster?: boolean
  spellSlotProgression?: number[][]
  cantripProgression?: number[]
  spellsKnownProgression?: number[]
  spellsKnownProgressionFixed?: number[]
  preparedSpells?: string
  preparedSpellsProgression?: number[]
  preparedSpellsChange?: string
  edition?: string
  additionalSpells?: SubclassAdditionalSpells[]
  /** Exact numeric grants or ranked list entries verified by standalone homebrew import. */
  homebrewSubclassSpells?: HomebrewSubclassSpell[]
  /** Exact playtest prerequisites of a verified homebrew subclass copy. */
  homebrewSubclassCopySources?: string[]
  [key: string]: unknown
}

export interface HomebrewSubclassSpell {
  reference: string
  classLevel: number
  spellLevel: number
  mode: 'prepared' | 'known' | 'expanded'
}

export type RaceSpellSchedule = AdditionalSpellSchedule
export type RaceAdditionalSpells = AdditionalSpellBlock

export interface SubclassAdditionalSpells {
  prepared?: Record<string, string[]>
  expanded?: Record<string, string[]>
  innate?: Record<string, unknown>
  known?: Record<string, string[]>
  ability?: string | { choose: string[] }
  name?: string
}

export interface SubclassFeature {
  /** Preserved through parser/filter clones to distinguish enrichment from raw duplicates. */
  subclassProficiencySourceAudit?: import('@/lib/5etools/subclassProficiencyCertificates').SubclassProficiencySourceAudit
  name: string
  source: string
  page?: SourcePage
  level?: number
  entries?: unknown[]
  className?: string
  classSource?: string
  subclassShortName?: string
  subclassSource?: string
  /** Derived uncertainty for audited literal choices; excluded from source/action identity. */
  featureOptionSourceConflict?: true
  [key: string]: unknown
}

export interface SubclassFeatureReference {
  /** Exact target was ambiguous; attached details do not authorize dependency retention. */
  sourceIdentityConflict?: true
  ref: string
  name: string
  source?: string
  className: string
  classSource?: string
  subclassShortName: string
  subclassSource?: string
  level?: number
  feature?: SubclassFeature
}

export interface Creature5e {
  name: string
  source: string
  page?: SourcePage
  size?: string[]
  type?: string | { type?: string; swarmSize?: string; [key: string]: unknown }
  cr?: string | number | { cr?: string | number; [key: string]: unknown }
  ac?: unknown[]
  hp?: { average?: number; formula?: string; special?: string }
  speed?: Record<string, unknown>
  str?: number
  dex?: number
  con?: number
  int?: number
  wis?: number
  cha?: number
  alignment?: unknown[]
  save?: Record<string, unknown>
  skill?: Record<string, unknown>
  vulnerable?: unknown[]
  resist?: unknown[]
  immune?: unknown[]
  conditionImmune?: unknown[]
  senses?: unknown[]
  passive?: number | string
  languages?: unknown[]
  entries?: unknown[]
  trait?: Array<{ name?: string; entries?: unknown[] }>
  action?: Array<{ name?: string; entries?: unknown[] }>
  bonus?: Array<{ name?: string; entries?: unknown[] }>
  reaction?: Array<{ name?: string; entries?: unknown[] }>
  legendary?: Array<{ name?: string; entries?: unknown[] }>
  mythic?: Array<{ name?: string; entries?: unknown[] }>
  spellcasting?: unknown[]
  [key: string]: unknown
}

export interface OptFeatureProg {
  name: string
  featureType?: string[]
  category?: string[]
  progression: number[] | Record<string, number>
  required?: Record<string, string[]>
}

export interface OptionalFeatureLike {
  name: string
  source?: string
  featureType?: string | string[]
  optionalfeatureProgression?: unknown
  entries?: unknown[]
  additionalSpells?: AdditionalSpellBlock[]
  prerequisite?: Raw5ePrereq[]
  sourceIdentityConflict?: boolean
  /** Approved homebrew-only extension of one native choice pool. */
  homebrewChoice?: { id: string; minimumLevel: number; spell?: string; ignoresMaterial?: true }
  conditionalProficiencySourceAudit?: {
    version: 1
    certificate: string
    origin: string
    verified: boolean
  }
}

export interface ItemProperty5e {
  abbreviation: string
  source: string
  sourceIdentityConflict?: true
  entries?: Array<{ type?: string; name?: string; entries?: unknown[] }>
  [key: string]: unknown
}

export interface ItemType5e {
  abbreviation: string
  name: string
  source: string
  entries?: unknown[]
  itemTypeDiagnostics?: ItemEntryDiagnostic[]
  [key: string]: unknown
}

export interface GameDataLookups {
  psionicsByKey?: Record<string, Psionic5e>
  classesByKey: Record<string, Class5e>
  racesByKey: Record<string, Race5e>
  backgroundsByKey: Record<string, Background5e>
  featsByKey: Record<string, Feat5e>
  /** Full class-feature identity keys; incomplete records have opaque catalog-local keys. */
  classFeaturesByKey: Record<string, ClassFeature>
  spellsByKey: Record<string, Spell5e>
  optionalFeaturesByKey: Record<string, unknown>
  subclassesByKey: Record<string, Subclass5e>
  creaturesByKey?: Record<string, Creature5e>
  itemLookup: Map<string, Item5e>
  startingEquipmentItems?: readonly Item5e[]
  /** Maps source-qualified property UIDs and legacy abbreviations to display names. */
  itemPropertyByAbbr: Record<string, string>
  /** Parsed from data/items-base.json → .itemType[]. Maps abbreviation → display name. */
  itemTypeByAbbr: Record<string, string>
  /** Parsed from data/skills.json → .skill[]. Maps lowercase skill name → full ability name. */
  skillToAbilityMap: Record<string, string>
  /** Ordered list of lowercase skill names parsed from data/skills.json → .skill[]. */
  skillList: readonly string[]
  /** Sorted condition names from data/conditionsdiseases.json → .condition[] (excludes diseases). */
  conditionNames: readonly string[]
}

export interface Background5e {
  name: string
  source: string
  page?: SourcePage
  fluffEntries?: unknown[]
  /** Present on 2024 (XPHB/one-D&D) backgrounds; value is 'one'. */
  edition?: string
  ability?: unknown[]
  feats?: unknown[]
  normalizedOriginRules?: import('@/lib/5etools/backgroundRuleNormalization').NormalizedBackgroundOriginRules
  skillProficiencies?: SkillProficiency[]
  languageProficiencies?: LanguageProficiency[]
  toolProficiencies?: ToolProficiency[]
  startingEquipment?: unknown[]
  entries?: unknown[]
  [key: string]: unknown
}

export interface Spell5e {
  /** Catalog-only current approved entry ownership; never accepted from source JSON. */
  installedHomebrew?: true
  /** Inverse source associations describe discoverability, never spell grants. */
  feats?: Array<{ name: string; source: string }>
  backgrounds?: Array<{ name: string; source: string }>
  races?: Array<{ name: string; source: string; baseName?: string; baseSource?: string }>
  optionalfeatures?: Array<{ name: string; source: string; featureType?: string[] }>
  name: string
  source: string
  page?: SourcePage
  level: number
  school: string
  subschools?: string[]
  time: CastingTime[]
  range: SpellRange
  components?: SpellComponents
  duration: SpellDuration[]
  meta?: {
    ritual?: boolean
    [key: string]: unknown
  }
  entries?: unknown[]
  entriesHigherLevel?: unknown[]
  fluff?: { entries?: unknown[] }
  classes?: {
    fromClassList?: import('./spellRoutes').SpellClassAssociation[]
    fromClassListVariant?: import('./spellRoutes').SpellClassAssociation[]
    fromSubclass?: SubclassReference[]
  }
  classSpellRouteSource?: import('./spellRoutes').ClassSpellRouteAudit
  classSpellRoutes?: import('./spellRoutes').ClassSpellRoute[]
  classSpellRouteDiagnostics?: import('./spellRoutes').SpellRouteDiagnostic[]
  [key: string]: unknown
}

export interface Feat5e {
  sourceIdentityConflict?: true
  /** Catalog-only ownership assigned by the standalone homebrew importer. */
  installedHomebrew?: true
  /** Recomputed bounded declaration capability for normal Game Data. */
  declaredFeatMechanics?: true
  optionalfeatureProgression?: unknown
  name: string
  source: string
  page?: SourcePage
  category?: string
  prerequisite?: Raw5ePrereq[]
  ability?: AbilityBonus[]
  resist?: Array<string | Record<string, unknown>>
  immune?: Array<string | Record<string, unknown>>
  conditionImmune?: Array<string | Record<string, unknown>>
  entries?: unknown[]
  [key: string]: unknown
}

type Raw5eAbilityPrereq = Record<string, number>
type Raw5eRacePrereq = string | { name: string; source?: string; [key: string]: unknown }
type Raw5eClassPrereq = string | { name: string; source?: string; [key: string]: unknown }

export interface Raw5ePrereq {
  level?:
    | number
    | {
        level: number
        class?: { name: string; source?: string; [key: string]: unknown }
        subclass?: { name: string; source?: string; [key: string]: unknown }
      }
  ability?: Raw5eAbilityPrereq[]
  race?: Raw5eRacePrereq[]
  class?: Raw5eClassPrereq[]
  spellcasting?: boolean
  spell?: string | Array<string | { choose: string; entry: string; entrySummary?: string }>
  pact?: string
  patron?: string
  feature?: string[]
  feat?: string[]
  /** Preserve conditions the eligibility checker cannot yet evaluate. */
  [key: string]: unknown
}

export type ItemPropertyReference = string | { uid: string; note?: string }

export interface Item5e {
  name: string
  source: string
  /** Derived from a validated installed pack. */
  installedHomebrew?: true
  /** Catalog-only own input collection, adapted from upstream Renderer.item Basic classification. */
  startingEquipmentCategory?: 'Basic' | 'Other'
  /** Canonical template target behind a reference-only projection; never saved inventory. */
  magicVariantReference?: { name: string; source: string }
  /** Derived catalog lineage; never saved inventory or raw copy authority. */
  magicVariantGenerated?: {
    base: { name: string; source: string }
    template: { name: string; source: string }
    minimumSwimFromWalk?: true
  }
  page?: SourcePage
  srd?: boolean | string
  srd52?: boolean | string
  basicRules?: boolean
  basicRules2024?: boolean
  type: string
  tier?: string
  rarity?: string
  curse?: boolean
  weight?: number
  value?: number
  entries?: unknown[]
  /** Missing optional shared rules text; structured item mechanics remain usable. */
  itemEntryDiagnostics?: ItemEntryDiagnostic[]
  /** Source-qualified optional category prose, projected at each display boundary. */
  itemTypeText?: ItemTypeText5e[]
  /** Intrinsic rules of the exact primary type, independent of selected supplemental books. */
  primaryItemTypeText?: ItemTypeText5e
  primaryItemTypeDiagnostics?: ItemEntryDiagnostic[]
  weaponCategory?: string
  firearm?: boolean
  dmg1?: string
  dmg2?: string
  dmgType?: string
  property?: ItemPropertyReference[]
  range?: string
  mastery?: string[]
  ac?: number
  strength?: string | null
  stealth?: boolean
  /** True for wondrous items (rings, amulets, cloaks, belts, etc.). */
  wondrous?: boolean
  /** True for magical tattoo items. */
  tattoo?: boolean
  /** Classes for which this item can serve as a spellcasting focus. */
  focus?: string[]
  /** Whether the item requires attunement; may be a class restriction string. */
  reqAttune?: boolean | string
  bonusAc?: string | number
  /** Structured tags; only supported fixed own-weapon bonuses are projected. */
  bonusWeapon?: string | number
  bonusWeaponAttack?: string | number
  bonusWeaponDamage?: string | number
  bonusSpellAttack?: string | number
  bonusSpellSaveDc?: string | number
  bonusSavingThrow?: string | number
  bonusAbilityCheck?: string | number
  modifySpeed?: {
    static?: Record<string, number>
    multiply?: Record<string, number>
    bonus?: Record<string, number>
    equal?: Record<string, string>
  }
  resist?: string[]
  immune?: string[]
  conditionImmune?: string[]
  [key: string]: unknown
}

export interface ItemMastery5e {
  name: string
  source: string
  entries?: unknown[]
  sourceIdentityConflict?: true
}

export interface ItemEntry5e {
  name: string
  source: string
  entriesTemplate: unknown[]
}

export interface ItemEntryDiagnostic {
  path: string
  message: string
}

export interface ItemTypeText5e {
  source: string
  name: string
  entries: unknown[]
  diagnostics?: ItemEntryDiagnostic[]
}

type AbilityBonus = {
  max?: number
  choose?: {
    from: string[]
    count: number
    amount?: number
  }
  [ability: string]: number | { from: string[]; count: number; amount?: number } | undefined
}

type LanguageProficiency = {
  [lang: string]: boolean
} & {
  choose?: {
    from: string[]
    count: number
  }
  anyStandard?: number
}

export type SkillProficiency = {
  [skill: string]: boolean
} & {
  choose?: {
    from: string[]
    count: number
  }
}

type ToolProficiency = {
  [tool: string]: boolean
} & {
  choose?: {
    from: string[]
    count: number
  }
}

export interface CastingTime {
  number: number
  unit: string
  condition?: string
}

export interface SpellRange {
  type: string
  distance?: {
    type: string
    amount?: number
  }
}

export interface SpellComponents {
  v?: boolean
  s?: boolean
  m?: string | { text: string; cost?: number; consume?: boolean | 'optional' }
}

export interface SpellDuration {
  type: string
  ends?: string[]
  duration?: {
    type: string
    amount?: number
    upTo?: boolean
  }
  concentration?: boolean
}

interface SubclassReference {
  class: { name: string; source: string }
  subclass: { name: string; shortName?: string; source: string }
}

export interface SourceBook {
  /** Internal printing provenance or a user-selectable bundle. */
  homebrewSourceIds?: string[]
  bundleDescription?: string
  bundleEntryCount?: number
  legacyBundleSelector?: string
  homebrewInternal?: true
  abbreviation: string
  name: string
  group: string
  published?: string
  year?: number
  hasCharacterOptions?: boolean
  /** Present when character options from this source require the revised rules foundation. */
  minimumRuleset?: '2024'
}

export interface Language5e {
  name: string
  source?: string
  type?: string
  entries?: unknown[]
  [key: string]: unknown
}

export interface Organization5e {
  name: string
  source: string
  description: string
  imagePath?: string
}

export interface Condition5e {
  name: string
  source: string
  page?: SourcePage
  entries?: unknown[]
  _sourceType?: 'condition' | 'disease' | 'status'
  [key: string]: unknown
}

interface DataSourceConfigBase {
  path: string
  isValid: boolean
  lastLoaded?: string
}

type ExternalDataSourceConfig = DataSourceConfigBase & {
  type: 'local' | 'remote'
  /** Identifies the directory that Tauri authorized independently of its displayed path. */
  localRootId?: string
  /** Top-level resources confirmed during source validation. Missing unlisted families are absent. */
  availableResources?: string[]
  /** Inventory version used to check the source, including absent optional resources. */
  catalogInventoryVersion?: number
  acceptedRevision?: string
  /** GitHub revision whose accepted catalog passed a complete check without warnings. */
  verifiedRevision?: string
  /** Inputs observed while preparing the accepted catalog, including confirmed absences. */
  resourceProof?: CatalogResourceProof
}

export interface CatalogResourceProof {
  kind: 'local' | 'remote'
  entries: [path: string, stamp: string | null][]
}

export type BundledDataSourceConfig = DataSourceConfigBase & {
  type: 'bundled'
  packId: string
  packVersion: string
}

export type DataSourceConfig = ExternalDataSourceConfig | BundledDataSourceConfig

/**
 * Ordered sources used to build the effective catalog. The Included SRD is always the base when
 * it is available; an external 5etools library enriches or replaces matching entities above it.
 * Future add-on documents can extend this contract without changing the base/overlay boundary.
 */
export interface GameDataSourceStack {
  base: BundledDataSourceConfig
  additional?: ExternalDataSourceConfig
}

export interface GameData {
  homebrewActivation?: {
    owners: Record<string, string[]>
    bundles: Record<string, string[]>
    sourceIds: string[]
  }
  /** Raw official recovery plus only admitted Homebrew; separate from descriptive raw catalog. */
  homebrewMechanicalLookups?: GameDataLookups
  /** Compendium text excerpts kept outside every playable catalog collection and lookup. */
  homebrewReferences?: import('./homebrew').HomebrewReference[]
  /** Derived filtered Class-only dependencies; never ordinary source availability. */
  legacySubclassChoices?: readonly import('./classRules').LegacySubclassChoiceCatalog[]
  psionics?: Psionic5e[]
  races: Race5e[]
  classes: Class5e[]
  backgrounds: Background5e[]
  organizations: Organization5e[]
  spells: Spell5e[]
  feats: Feat5e[]
  items: Item5e[]
  itemsBase: Item5e[]
  /** Canonical raw templates, retained separately for copy resolution and future generation. */
  magicVariants?: unknown[]
  magicVariantDiagnostics?: ItemEntryDiagnostic[]
  /** Winning raw Shield bases, retaining malformed and duplicate generation inputs. */
  fixedShieldBases?: unknown[]
  fixedShieldDiagnostics?: ItemEntryDiagnostic[]
  /** Winning raw core item identities before ordinary base-item deduplication. */
  fixedEquipmentBases?: unknown[]
  fixedWeaponDiagnostics?: ItemEntryDiagnostic[]
  fixedArmorDiagnostics?: ItemEntryDiagnostic[]
  fixedAmmunitionDiagnostics?: ItemEntryDiagnostic[]
  resistanceArmorDiagnostics?: ItemEntryDiagnostic[]
  materialArmorDiagnostics?: ItemEntryDiagnostic[]
  /** Shared descriptive fragments from items-base.json; never inventory records. */
  itemEntries?: ItemEntry5e[]
  /** Raw optional support rows retain malformed overlays for bounded diagnostics. */
  itemTypeAdditionalEntries?: unknown[]
  itemTypeEntryDiagnostics?: ItemEntryDiagnostic[]
  /** Parsed from data/items-base.json → .itemProperty[]. */
  itemProperties: ItemProperty5e[]
  /** Parsed from data/items-base.json → .itemType[]. */
  itemTypes: ItemType5e[]
  itemTypeDiagnostics?: ItemEntryDiagnostic[]
  /** Parsed from data/items-base.json → .itemMastery[]. */
  itemMasteries?: ItemMastery5e[]
  classFeatures: ClassFeature[]
  /** Separate raw source evidence; never appended to independently audited feature bodies. */
  optionalClassFeatureSources?: OptionalClassFeatureSourceProof[]
  /** Independent declaration and actual parent/table-provider evidence for numeric casting. */
  classCastingSources?: ClassCastingSourceProof[]
  /** Compact current book-only optional sections, including exact unavailable identities. */
  optionalClassSections?: OptionalClassSectionSource[]
  companionFamilySources?: CompanionFamilySource[]
  creatures?: Creature5e[]
  actions: unknown[]
  conditions: unknown[]
  deities: unknown[]
  skills: unknown[]
  senses: unknown[]
  languages: Language5e[]
  optionalfeatures: unknown[]
  variantrules: unknown[]
  trapHazards: unknown[]
  rewards: unknown[]
  cultsBoons: unknown[]
  sources: SourceBook[]
  lookups?: GameDataLookups
}

export interface PsionicMode5e {
  name: string
  type?: string
  entries: unknown[]
  cost?: { min: number; max: number }
  concentration?: { duration: number; unit: string }
  submodes?: PsionicMode5e[]
}

/** Upstream psionics are a separate family from spells and optional features. */
export interface Psionic5e {
  name: string
  source: string
  type: string
  order?: string
  entries?: unknown[]
  focus?: string
  modes?: PsionicMode5e[]
  /** Same-layer duplicate identities remain unavailable after composition. */
  psionicSourceConflict?: boolean
}

export interface OptionalClassFeatureSourceProof {
  version: 1
  kind: 'class' | 'feature' | 'declaration'
  target: string
  certificate: string
  origin: string
  verified: boolean
}

export interface OptionalClassSectionSource {
  version: 1
  target: string
  origin: string
  input?: {
    document: Record<string, unknown>
    book: { id: unknown; source: unknown; name: unknown }
    chapter: Record<string, unknown>
    classSection: Record<string, unknown>
    parent: Record<string, unknown>
    leaf: Record<string, unknown>
  }
  diagnostic?: string
}

export interface CompanionFamilySource {
  name: string
  source: string
  families: Array<{
    name: string
    creatures: Array<{ name: string; source: string }>
    mastery: { name: string; source: string }
    specialization: 'Cunning' | 'Ferocity' | 'Tenacity'
    unusual?: true
  }>
}
