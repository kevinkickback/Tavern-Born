import { getClassicArchdruidWildShapeRule } from '@/lib/5etools/archdruidSource'
import { getClassSpellProfilePolicy } from '@/lib/5etools/classCastingRules'
import { getSelectedSubclassData, resolveClassProgressionRules } from '@/lib/5etools/classData'
import { DAMAGE_TYPE_LABELS } from '@/lib/5etools/constants'
import {
  type EntityLookupSet,
  resolveClassReference,
  resolveFeatReference,
} from '@/lib/5etools/entityResolvers'
import { getFeatOptionalFeatureKind } from '@/lib/5etools/featOptionalFeatureRules'
import { resolveItemReferences } from '@/lib/5etools/itemResolvers'
import { getItemRulesEntries } from '@/lib/5etools/itemTypeEntries'
import { isRevisedWeaponMaster } from '@/lib/5etools/revisedWeaponMasterRules'
import { getSavantSpellbookLabel } from '@/lib/5etools/savantSpellbookRules'
import { decodeSelectedFeatureSpellAddress } from '@/lib/5etools/selectedFeatureSpellIdentity'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { exactStartingItemUid } from '@/lib/5etools/startingEquipmentIdentity'
import { getNativeWarlockPatronFeatureOwner } from '@/lib/5etools/warlockPatronFeatureSource'
import { toAbilityAbbrev } from '@/lib/calculations/abilityNames'
import { type AbilityName, formatModifier } from '@/lib/calculations/abilityScores'
import { getEffectiveCarryCapacity } from '@/lib/calculations/carryingCapacity'
import { projectCharacterActions } from '@/lib/calculations/characterActionProjection'
import {
  type CharacterCalculationContext,
  createCharacterCalculationContext,
} from '@/lib/calculations/characterCalculationContext'
import { getCharacterClassResources } from '@/lib/calculations/classResources'
import { getEffectiveDefensiveTraits } from '@/lib/calculations/defensiveTraits'
import { type EffectResolutionContext, isCharacterEffectActive } from '@/lib/calculations/effects'
import { resolveCurrentOriginFeatChoicePool } from '@/lib/calculations/featChoices'
import { getHitDiceUsedTotal, getHitDiePoolId } from '@/lib/calculations/hitDice'
import {
  type EffectiveMovement,
  formatEffectiveMovement,
  getAdditionalMovementSummary,
  getWalkingSpeed,
} from '@/lib/calculations/movement'
import {
  getProficiencyCheckNoteRows,
  type ProficiencyCheckNoteRow,
} from '@/lib/calculations/proficiencyCheckNotes'
import { getRaceDisplayName } from '@/lib/calculations/raceDisplay'
import { getRaceTraits } from '@/lib/calculations/raceUtils'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { SpellcastingClassDetail } from '@/lib/calculations/spellProfiles.casting'
import { toClassProfileId } from '@/lib/calculations/spellProfiles.constants'
import type { CharacterSpellSlotsBreakdown } from '@/lib/calculations/spellProfiles.slots'
import { getEffectiveCasterProgression } from '@/lib/calculations/spellSlots'
import { formatRange } from '@/lib/calculations/spellUtils'
import { isStoneGiantKeenness } from '@/lib/calculations/stoneGiantFeat'
import { projectCharacterCombatStats } from '@/lib/character/characterCombatProjection'
import {
  buildSpellRows,
  type CharacterSheetSpellcastingSource,
  type CharacterSheetSpellRow,
  projectCharacterSpellcasting,
  spellProfileReferences,
} from '@/lib/character/characterSpellProjection'
import {
  getClassChoiceFeatureId,
  getClassChoiceOptionKey,
  getFeatureOwnerKey,
} from '@/lib/character/classChoiceIdentity'
import type { ClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceOptions'
import { effectiveDeclaredEntries } from '@/lib/character/classFeatureActivityView'
import {
  isClassicBackgroundFeatGrant,
  resolveCurrentClassicBackgroundFeat,
} from '@/lib/character/classicBackgroundFeatAuthority'
import {
  getFeatOptionOwnerKey,
  getFeatOptionSourceTag,
  isSameFeatOptionSource,
  isSameGrantSource,
} from '@/lib/character/commands/featCommandIdentity'
import {
  canEmpowerFamiliar,
  getCalculatedCompanionRoster,
  getCompanionExportCandidates,
} from '@/lib/character/companionDetails'
import { isDeclaredRevisedInvocationOption } from '@/lib/character/declaredInvocationPrerequisites'
import { getEffectiveClassChoiceFeatureRoutes } from '@/lib/character/effectiveClassChoiceFeatures'
import { getCurrentEldritchAdepts } from '@/lib/character/eldritchAdept'
import { hasCurrentFeatCastingOwner } from '@/lib/character/featCastingOwner'
import { getCurrentOriginFeatGrants } from '@/lib/character/featPrerequisiteEvidence'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import {
  getFeatureOptionSelectionStates,
  summarizeFeatureOptionSelectionGroups,
} from '@/lib/character/featureOptionSelections'
import { getCurrentFightingInitiates } from '@/lib/character/fightingInitiate'
import { getManagedClassSpellFeatureLabel } from '@/lib/character/managedClassSpellIdentity'
import type { ManagedClassSpellStatus } from '@/lib/character/managedClassSpells'
import { getManeuverGrants } from '@/lib/character/maneuverGrants'
import { getCurrentMartialAdepts } from '@/lib/character/martialAdept'
import { getCurrentMetamagicAdepts } from '@/lib/character/metamagicAdept'
import {
  createOptionalClassFeatureActivity,
  getActiveOptionalClassFeatureDeclarations,
} from '@/lib/character/optionalClassFeatureActivity'
import { CUSTOM_ORGANIZATION_KEY, getOrganizationKey } from '@/lib/character/organizationConstants'
import {
  getPactOfTheBladeSheetRules,
  withPactOfTheBladeSheetActions,
} from '@/lib/character/pactOfTheBladeProjection'
import { getRevisedFeatWeaponMasteries } from '@/lib/character/revisedWeaponMaster'
import { isBladeDependentInvocation } from '@/lib/character/warlockInvocationSource'
import { getCharacterClassEntries } from '@/lib/characterUtils'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import { renderEntriesToText } from '@/lib/entryText'
import { getFixedSpellcastingClass, resolveFixedFeatGrant } from '@/lib/featGrants'
import {
  getFeatSelectionKey,
  isExactOriginFeatChoice,
  isRevisedMagicInitiate,
} from '@/lib/provenance/featSelectionIdentity'
import { normalizeKey, normalizeOwnerIdentity, toDisplayName } from '@/lib/provenance/normalization'
import { getSelectedRaceAbilityChoices, isSelectedRaceOwner } from '@/lib/provenance/raceOwnership'
import { resolveRaceAsiChoicesInLedger } from '@/lib/provenance/resolveRaceAsiChoices'
import type { SourceTag } from '@/lib/provenance/types'
import type { EarnedCompanionOverrides } from '@/lib/schema/customCompanionSchema'
import type {
  Background5e,
  Class5e,
  ClassFeature,
  Creature5e,
  Organization5e,
  Race5e,
  SourceBook,
  Spell5e,
} from '@/types/5etools'
import type { CharacterAction } from '@/types/actions'
import type { AbilityScores, Character, Equipment, Feat } from '@/types/character'
import type { NormalizedChoiceOptionReference } from '@/types/classRules'
import type { CharacterEffect } from '@/types/effects'
import { HOMEBREW_SPELL_ORIGIN_PREFIX } from '@/types/homebrew'
import { getClassicInvocationDescriptions } from './classicInvocationSheetRules'
import {
  type ClassStaticFeatureSummary,
  getClassStaticFeatureSummaries,
} from './classStaticFeatureSummaries'
import { getMetamagicDescriptions } from './sorcererSheetRules'

export type { CharacterSheetSpellRow } from '@/lib/character/characterSpellProjection'

type ModifierResult = { modifier: number; proficient: boolean }

export interface CharacterSheetLookupSet extends EntityLookupSet {
  sourceCatalog?: readonly SourceBook[]
  /** Complete filtered choice targets; raw lookups remain available for retained details. */
  classChoiceFeatureCatalogs?: ClassChoiceFeatureCatalogs
  spellsByKey?: Readonly<Record<string, Spell5e>>
  classFeaturesByKey?: Readonly<Record<string, ClassFeature>>
  optionalFeaturesByKey?: Readonly<Record<string, unknown>>
  itemPropertyByAbbr?: Readonly<Record<string, string>>
  organizations?: readonly Organization5e[]
}

interface CharacterSheetWeaponRow {
  id?: string
  active?: boolean
  cantripCaster?: string
  name: string
  attackBonus: string
  damage: string
  damageType: string
  range: string
  notes: string
  compactNotes?: string
  description: string
}

interface CharacterSheetClassResourceRow {
  id: string
  label: string
  max: number
  used: number
  recovery: string
  usageText?: string
  restType: 'short' | 'long'
  owner?: { name: string; source: string }
  inherited?: boolean
  featOwner?: true
}

interface CharacterSheetHitDieRow {
  level: number
  die: string
  used: number | null
}

export interface CharacterSheetViewModel {
  /** Export-only selection; never written back to the character. */
  spellRowsForSheet?: CharacterSheetSpellRow[]
  combinedSpellLayout?: boolean
  equipmentForSheet?: Equipment[]
  character: Character
  feats: Array<Feat & { selectedBenefit?: string }>
  featChoiceSummaries?: readonly string[]
  level: number
  classSummary: string
  subclassSummary: string
  classLevelSummary: string
  raceSummary: string
  proficiencyBonus: number
  effectiveAbilityScores: AbilityScores
  abilityModifiers: Record<AbilityName, number>
  initiativeModifier: number
  skillByName: ReadonlyMap<string, ModifierResult>
  savingThrowByAbility: ReadonlyMap<AbilityName, ModifierResult>
  effectiveArmorClass: number
  maxHP: number
  movement: EffectiveMovement
  movementSummary: string
  additionalMovementSummary: string
  walkingSpeed: number
  remainingHitDice: number
  hitDiceRows: CharacterSheetHitDieRow[]
  classResourceRows: CharacterSheetClassResourceRow[]
  classResourceSummary?: string
  managedFeatureDescriptions?: ReadonlyMap<string, string>
  weaponRows: CharacterSheetWeaponRow[]
  damageCantripRows?: CharacterSheetWeaponRow[]
  actions: CharacterAction[]
  spellRows: CharacterSheetSpellRow[]
  spellcastingPages: Array<{
    detail: CharacterSheetSpellcastingSource
    spellRows: CharacterSheetSpellRow[]
  }>
  spellSlots: CharacterSpellSlotsBreakdown
  magicItems: Equipment[]
  companions: Array<{
    name: string
    baseName?: string
    notes?: string
    source?: string
    className?: string
    classSource?: string
    creature?: Creature5e
    classicRangerLevel?: number
    flyMatchesWalk?: boolean
    manualCompanionType?: string
    currentHp?: number
    id?: string
    referenceOnly?: boolean
    referenceOf?: string
    excludedFromAutomaticPdf?: boolean
    revisedFamiliar?: boolean
    battleFamiliar?: boolean
    summonReference?: boolean
    startingTemporaryHp?: number
    featureSource?: string
    casting?: { spellAttackBonus: number | null; spellSaveDC: number | null }
    spellLevelBond?: number
    explicitSkillTotals?: Readonly<Record<string, number | null | undefined>>
    temporaryHp?: number
    overrides?: EarnedCompanionOverrides
  }>
  unavailableCompanions?: string[]
  resolvedClasses: readonly Class5e[]
  mergedRace: Race5e | undefined
  background: Background5e | undefined
  spellcastingDetails: SpellcastingClassDetail[]
  unearnedClassSpellProfiles: readonly string[]
  noncastingClassSpellProfiles: readonly string[]
  spellcastingSources: CharacterSheetSpellcastingSource[]
  visionSummary: string
  racialTraitsSummary: string
  backgroundFeature: { name: string; description: string }
  classFeaturesSummary2014: string
  featuresSummary: string
  featureOptionSummaries?: Array<{ text: string; compactText: string }>
  optionalClassFeatureSummaries?: Array<{ text: string; compactText: string }>
  declaredClassFeatureSummaries?: ClassStaticFeatureSummary[]
  managedSpellCastingSummaries?: string[]
  proficiencyCheckNotes?: ProficiencyCheckNoteRow[]
  equipmentSummary: string
  proficienciesSummary: string
  toolProficiencies: string[]
  toolExpertiseSummary: string
  languageLabels: string[]
  languagesSummary: string
  featsSummary: string
  customOrganizationName: string
  carriedWeight: string
  carryingCapacity: number
  sizeSummary: string
  appearanceSummary: string
  backstorySummary: string
  historyAndPersonalitySummary: string
  alliesAndOrganizationsSummary: string
  organizationDetailsSummary: string
  organizationImage?: string
  defensiveTraits: string[]
}

function getClassSummary(character: Character): string {
  const entries = getCharacterClassEntries(character)
  return entries
    .map((entry) => (entries.length > 1 ? `${entry.name} ${entry.levels}` : entry.name))
    .join(' / ')
}

function getSubclassSummary(character: Character): string {
  return getCharacterClassEntries(character)
    .map((entry) => entry.subclass)
    .filter((subclass): subclass is string => !!subclass)
    .join(' / ')
}

function getClassLevelSummary(character: Character): string {
  return character.classProgression
    .filter((entry) => entry.name)
    .map((entry) => {
      const subclass = entry.subclass ? ` (${entry.subclass})` : ''
      return `${entry.name} ${entry.levels}${subclass}`
    })
    .join(' / ')
}

function getRaceSummary(character: Character): string {
  return getRaceDisplayName(character.race, character.subrace)
}

function extractBackgroundFeatureBlock(
  entries: unknown[],
): { name: string; entries: unknown[] } | null {
  const featureBlock = entries.find((entry) => {
    if (!entry || typeof entry !== 'object') return false
    const record = entry as { name?: unknown; entries?: unknown[] }
    return (
      typeof record.name === 'string' &&
      /^feature\b/i.test(record.name) &&
      Array.isArray(record.entries)
    )
  })
  if (!featureBlock || typeof featureBlock !== 'object') return null
  const featureName = (featureBlock as { name?: unknown }).name
  const featureEntries = (featureBlock as { entries?: unknown[] }).entries
  return {
    name:
      typeof featureName === 'string' && featureName.trim().length > 0
        ? featureName.replace(/^feature\s*:?\s*/i, '').trim()
        : 'Unnamed Feature',
    entries: Array.isArray(featureEntries) ? featureEntries : [],
  }
}

function getSheetProficiencyChoices(character: Character, owns: (tag: SourceTag) => boolean) {
  return (['skills', 'tools', 'languages'] as const).flatMap((domain) => {
    const selected = character.proficiencies[domain].filter((name) =>
      character.provenance.proficiencies[domain][normalizeKey(name)]?.some(
        (tag) => tag.grantType === 'choice' && owns(tag),
      ),
    )
    const label = { skills: 'Skill', tools: 'Tool', languages: 'Language' }[domain]
    return selected.length
      ? [`${label} choices: ${selected.map(formatProficiencyLabel).join(', ')}`]
      : []
  })
}

function buildRacialTraitsSummary(
  character: Character,
  mergedRace?: Race5e,
  descriptions = true,
): string {
  const choices =
    mergedRace && !mergedRace.sourceIdentityConflict
      ? getSheetProficiencyChoices(character, (tag) => isSelectedRaceOwner(tag, character))
      : []
  if (mergedRace && !mergedRace.sourceIdentityConflict && character.originSystem !== '2024') {
    const ledger = resolveRaceAsiChoicesInLedger(
      character,
      character.provenance,
      character.raceAsiChoices ?? [],
    )
    const abilities = getSelectedRaceAbilityChoices(ledger, character).flatMap(
      ({ selected, amount }) =>
        amount
          ? selected.map((name) => `${formatProficiencyLabel(name)} ${formatModifier(amount)}`)
          : [],
    )
    if (abilities.length) choices.push(`Ability score choices: ${abilities.join(', ')}`)
  }
  const provenanceFeatures = character.provenance?.features ?? {}
  const racialFeatureNames = new Set(
    Object.entries(provenanceFeatures)
      .filter(([, tags]) =>
        tags.some((tag) => tag.sourceType === 'race' || tag.sourceType === 'subrace'),
      )
      .map(([name]) => name),
  )
  const racialFeatures = character.features.filter((feature) =>
    racialFeatureNames.has(feature.name),
  )
  if (racialFeatures.length > 0) {
    const traits = racialFeatures
      .map((feature) => {
        const body = descriptions ? feature.description?.trim() : ''
        return body ? `${feature.name}: ${body}` : feature.name
      })
      .join('\n\n')
    return [...choices, traits].filter(Boolean).join('\n\n')
  }
  if (mergedRace) {
    const traits = getRaceTraits(mergedRace)
    if (traits.length > 0) {
      const details = traits
        .map((trait) => {
          const text = descriptions ? renderEntriesToText(trait.entries) : ''
          return text ? `${trait.name}: ${text}` : trait.name
        })
        .join('\n\n')
      return [...choices, details].filter(Boolean).join('\n\n')
    }
  }
  return [...choices, character.race].filter(Boolean).join('\n\n')
}

function getSheetBackgroundChoices(
  character: Character,
  background: Background5e | undefined,
  bonuses: CharacterCalculationContext['abilityScores']['backgroundBonuses'],
) {
  if (!background || background.sourceIdentityConflict) return []
  const choices = getSheetProficiencyChoices(
    character,
    (tag) =>
      tag.sourceType === 'background' &&
      normalizeOwnerIdentity(tag.sourceName) === normalizeOwnerIdentity(background.name) &&
      normalizeOwnerIdentity(tag.sourceRef) === normalizeOwnerIdentity(background.source),
  )
  const abilities = Object.entries(bonuses).map(
    ([name, amount]) => `${formatProficiencyLabel(name)} ${formatModifier(amount)}`,
  )
  if (abilities.length) choices.push(`Ability score choices: ${abilities.join(', ')}`)
  return choices.map((choice) => {
    const text = `${background.name} — ${choice}`
    return { text, compactText: text }
  })
}

function getBackgroundFeature(
  character: Character,
  background?: Background5e,
): { name: string; description: string } {
  const provenanceFeatures = character.provenance?.features ?? {}
  const provenanceName =
    Object.entries(provenanceFeatures).find(([, tags]) =>
      tags.some((tag) => tag.sourceType === 'background'),
    )?.[0] ?? ''
  if (provenanceName) {
    const feature = character.features.find((entry) => entry.name === provenanceName)
    return { name: provenanceName, description: feature?.description?.trim() ?? '' }
  }
  if (!background?.entries) return { name: '', description: '' }
  const featureBlock = extractBackgroundFeatureBlock(background.entries)
  if (!featureBlock) return { name: '', description: '' }
  return {
    name: featureBlock.name,
    description: renderEntriesToText(featureBlock.entries),
  }
}

function buildFeatureSummaries(
  vm: Pick<
    CharacterSheetViewModel,
    | 'character'
    | 'classResourceSummary'
    | 'managedFeatureDescriptions'
    | 'declaredClassFeatureSummaries'
    | 'optionalClassFeatureSummaries'
    | 'featureOptionSummaries'
    | 'proficiencyCheckNotes'
    | 'managedSpellCastingSummaries'
  >,
  descriptions = true,
  actionsInNotes?: ReadonlySet<string>,
) {
  const declared = vm.declaredClassFeatureSummaries ?? []
  const saved = vm.character.features.filter(
    (row) => !declared.some((feature) => feature.replaces === row),
  )
  const provenance = vm.character.provenance?.features ?? {}
  const knownNames = new Set(Object.keys(provenance))
  const classRows = saved.filter(({ name }) => {
    const tags = knownNames.has(name) ? provenance[name] : undefined
    return (
      !tags ||
      tags.some(
        ({ sourceType }) =>
          sourceType === 'class' || sourceType === 'subclass' || sourceType === 'optionalFeature',
      )
    )
  })
  const format = (row: { text: string; compactText: string }) =>
    descriptions ? row.text : row.compactText
  const trailing = [
    ...(vm.optionalClassFeatureSummaries ?? []).map(format),
    ...(vm.proficiencyCheckNotes ?? []).map((row) => row.text),
    ...(vm.managedSpellCastingSummaries ?? []),
  ]
  const render = (rows: typeof saved) =>
    [
      vm.classResourceSummary,
      ...(vm.featureOptionSummaries ?? []).map(format),
      ...declared.map((row) =>
        row.actionId && actionsInNotes?.has(row.actionId) ? row.compactText : format(row),
      ),
      rows
        .map((row) => {
          const body = descriptions
            ? (vm.managedFeatureDescriptions?.get(row.id) ?? row.description)?.trim()
            : ''
          return body ? `${row.name}: ${body}` : row.name
        })
        .join('\n\n'),
      ...trailing,
    ]
      .filter(Boolean)
      .join('\n\n')
  return { classFeaturesSummary2014: render(classRows), featuresSummary: render(saved) }
}

/** Keep the feature label when its exact rules already appear in action Notes. */
export function withFeatureLabelsForActionNotes(
  vm: CharacterSheetViewModel,
  actionIds: ReadonlySet<string>,
): CharacterSheetViewModel {
  if (!vm.declaredClassFeatureSummaries?.some((row) => row.actionId && actionIds.has(row.actionId)))
    return vm
  return { ...vm, ...buildFeatureSummaries(vm, true, actionIds) }
}

/** Print-only projection: preserve names and combat numbers without changing source rules. */
export function withoutSheetDescriptions(vm: CharacterSheetViewModel): CharacterSheetViewModel {
  return {
    ...vm,
    racialTraitsSummary: buildRacialTraitsSummary(vm.character, vm.mergedRace, false),
    ...buildFeatureSummaries(vm, false),
    featsSummary: buildSheetFeatSummary(vm.feats, vm.featChoiceSummaries, false),
    feats: vm.feats.map((feat) => ({ ...feat, description: '' })),
    magicItems: vm.magicItems.map((item) => ({ ...item, description: '' })),
    equipmentForSheet: (vm.equipmentForSheet ?? vm.character.equipment).map((item) => ({
      ...item,
      description: '',
    })),
    backgroundFeature: { ...vm.backgroundFeature, description: '' },
    weaponRows: vm.weaponRows.map((row) => ({ ...row, description: '' })),
    actions: vm.actions.map((action) => ({ ...action, description: '' })),
  }
}

function buildProficienciesSummary(character: Character, languagesSummary: string): string {
  const rows: string[] = []
  if (character.proficiencies.armor.length)
    rows.push(`Armor: ${character.proficiencies.armor.join(', ')}`)
  if (character.proficiencies.weapons.length)
    rows.push(`Weapons: ${character.proficiencies.weapons.join(', ')}`)
  if (character.proficiencies.tools.length)
    rows.push(`Tools: ${toolProficiencyLabels(character).join(', ')}`)
  if (languagesSummary) rows.push(`Languages: ${languagesSummary}`)
  return rows.join('\n')
}

function toolProficiencyLabels(character: Character): string[] {
  const expertise = new Set(character.proficiencies.expertise.map((name) => name.toLowerCase()))
  return character.proficiencies.tools.map((name) =>
    expertise.has(name.toLowerCase()) ? `${name} (Expertise)` : name,
  )
}

function buildLabeledSummary(
  rows: Array<[label: string, value: string | number | undefined]>,
): string {
  return rows
    .filter(([, value]) => value !== undefined && String(value).trim().length > 0)
    .map(([label, value]) => `${label}: ${value}`)
    .join('\n\n')
}

function buildAppearanceSummary(character: Character): string {
  const details = character.details
  const description = details.appearance || details.physicalDescription
  return [
    description,
    buildLabeledSummary([
      ['Distinguishing marks', details.distinguishingMarks],
      ['Clothing', details.clothingStyle],
      ['Mannerisms', details.mannerisms],
    ]),
  ]
    .filter(Boolean)
    .join('\n\n')
}

function buildBackstorySummary(character: Character): string {
  const details = character.details
  return buildLabeledSummary([
    ['Backstory', details.backstory],
    ['Origin', details.origin],
    ['Family', details.family],
    ['Defining moment', details.definingMoment],
    ['Life events', details.lifeEvents],
    ['Goals', details.goals],
    ['Fears', details.fears],
  ])
}

function toPdfPlainText(value: string | undefined): string {
  return value ? renderEntriesToText([value]) : ''
}

function buildAlliesAndOrganizationsSummary(
  character: Character,
  organizations: readonly Organization5e[],
): string {
  const allies = character.details.allies ?? []
  const allySummary = allies
    .map((ally) => {
      const relationship = ally.relationship ? ` (${toPdfPlainText(ally.relationship)})` : ''
      const description = ally.description ? `: ${toPdfPlainText(ally.description)}` : ''
      return `${toPdfPlainText(ally.name)}${relationship}${description}`
    })
    .join('\n')
  const selectionKey = character.details.organizationSelectionKey
  const organizationDescription =
    selectionKey === CUSTOM_ORGANIZATION_KEY
      ? character.details.organizationCustomDescription
      : organizations.find(
          (organization) =>
            getOrganizationKey(organization.name, organization.source) === selectionKey,
        )?.description
  return [toPdfPlainText(organizationDescription), allySummary].filter(Boolean).join('\n\n')
}

function buildOrganizationDetailsSummary(character: Character): string {
  const details = character.details
  return buildLabeledSummary([
    ['Faction', toPdfPlainText(details.faction)],
    ['Rank', toPdfPlainText(details.rank)],
    ['Faction notes', toPdfPlainText(details.factionNotes)],
    ['Patron', toPdfPlainText(details.patron)],
    ['Patron details', toPdfPlainText(details.patronDetails)],
  ])
}

function resolveOrganizationImage(
  character: Character,
  organizations: readonly Organization5e[],
): string | undefined {
  const selectionKey = character.details.organizationSelectionKey
  if (selectionKey === CUSTOM_ORGANIZATION_KEY) {
    return character.details.organizationCustomImage?.trim() || undefined
  }
  return organizations.find(
    (organization) => getOrganizationKey(organization.name, organization.source) === selectionKey,
  )?.imagePath
}

const COMPACT_WEAPON_PROPERTIES = new Map([
  ['Heavy', ''],
  ['H', ''],
  ['Ammunition', 'A'],
  ['Loading', 'L'],
  ['Two-Handed', '2H'],
])

function buildWeaponRows(actions: readonly CharacterAction[]): CharacterSheetWeaponRow[] {
  return actions
    .filter((action) => action.kind === 'attack')
    .map((action) => {
      const damage = action.damage?.[0]
      const damageBonus = damage?.bonus ?? 0
      const formattedDamageBonus =
        damageBonus > 0 ? ` + ${damageBonus}` : damageBonus < 0 ? ` - ${Math.abs(damageBonus)}` : ''
      const masteryLabels = (action.mastery ?? []).map((mastery) => mastery.name)
      const properties = action.properties ?? []
      const compactNotes = action.compactAttackDisadvantage
        ? [
            action.compactAttackDisadvantage,
            [
              ...properties.map((property) => COMPACT_WEAPON_PROPERTIES.get(property) ?? property),
              ...masteryLabels,
            ]
              .filter(Boolean)
              .join('/'),
          ]
            .filter(Boolean)
            .join('; ')
        : undefined
      return {
        id: action.id,
        active: action.active,
        name: action.name,
        attackBonus: action.attackBonus == null ? '' : formatModifier(action.attackBonus),
        damage: damage?.dice ? `${damage.dice}${formattedDamageBonus}` : '',
        damageType: damage?.damageType
          ? (DAMAGE_TYPE_LABELS[damage.damageType.toUpperCase()] ?? damage.damageType)
          : '',
        range: action.range ?? '',
        notes: [action.attackDisadvantage, ...properties, ...masteryLabels]
          .filter(Boolean)
          .join(', '),
        compactNotes,
        description: action.description,
      }
    })
}

function getDamageCantripDice(spell: Spell5e, level: number, damageType: string) {
  const dice = spell.scalingLevelDice
  if (!dice || typeof dice !== 'object' || !('label' in dice) || !('scaling' in dice)) return
  if (typeof dice.label !== 'string' || normalizeKey(dice.label) !== `${damageType} damage`) return
  if (!dice.scaling || typeof dice.scaling !== 'object' || Array.isArray(dice.scaling)) return
  const scaling = Object.entries(dice.scaling)
  if (
    !scaling.some(([threshold]) => threshold === '1') ||
    scaling.some(
      ([threshold, value]) =>
        !/^\d+$/.test(threshold) || typeof value !== 'string' || !/^[1-9]\d*d[1-9]\d*$/.test(value),
    )
  )
    return
  const tier = scaling
    .filter(([threshold]) => Number(threshold) <= level)
    .sort(([a], [b]) => Number(b) - Number(a))[0]
  return typeof tier?.[1] === 'string' ? tier[1] : undefined
}

function buildDamageCantripRows(
  profiles: Character['spells']['spellProfiles'],
  sources: readonly CharacterSheetSpellcastingSource[],
  spellsByKey: Readonly<Record<string, Spell5e>>,
  level: number,
): CharacterSheetWeaponRow[] {
  const byReference = new Map<
    string,
    Map<string, { row: CharacterSheetWeaponRow; caster: string; source: string }>
  >()
  const referencesByName = new Map<string, Set<string>>()
  for (const profile of profiles) {
    const caster = sources.find(({ profileId }) => profileId === profile.id)
    if (!caster) continue
    for (const reference of profile.cantrips) {
      const spell = resolveSpellReference(reference, spellsByKey)
      if (!spell || spell.level !== 0 || spell.sourceIdentityConflict) continue
      // Imported dice can describe triggered or repeated effects rather than a single attack.
      const origin = spell.classSpellRouteSource?.input?.origin
      if (typeof origin === 'string' && origin.startsWith(HOMEBREW_SPELL_ORIGIN_PREFIX)) continue
      const types = spell.damageInflict
      const type = Array.isArray(types) && types.length === 1 ? types[0] : undefined
      if (typeof type !== 'string') continue
      const damageType = Object.values(DAMAGE_TYPE_LABELS).find(
        (label) => normalizeKey(label) === normalizeKey(type),
      )
      if (!damageType) continue
      const attacks = spell.spellAttack
      const saves = spell.savingThrow
      const attack = Array.isArray(attacks) && attacks.length === 1 ? attacks[0] : undefined
      const save =
        Array.isArray(saves) && saves.length === 1 && typeof saves[0] === 'string'
          ? toAbilityAbbrev(saves[0])
          : null
      const attackBonus = caster.spellAttackBonus
      const dc = caster.spellSaveDC
      const isAttack = (attack === 'M' || attack === 'R') && !saves && attackBonus != null
      const isSave = save && !attacks && dc != null
      const damage = getDamageCantripDice(spell, level, normalizeKey(damageType))
      if (!damage || (!isAttack && !isSave)) continue
      const check = isAttack ? formatModifier(attackBonus) : `DC ${dc}`
      const range = formatRange(spell.range)
      const mode = isSave ? `${save.toUpperCase()} save` : ''
      const key = getSpellReferenceKey(reference)
      const variants = byReference.get(key) ?? new Map()
      const name = normalizeKey(spell.name)
      const printings = referencesByName.get(name) ?? new Set()
      printings.add(key)
      referencesByName.set(name, printings)
      if (!variants.has(profile.id)) {
        variants.set(profile.id, {
          caster: caster.sourceName,
          source: spell.source,
          row: {
            id: `cantrip:${key}:${profile.id}`,
            name: spell.name,
            active: true,
            cantripCaster: caster.sourceName,
            attackBonus: check,
            damage,
            damageType,
            range: '',
            notes: [mode, range].filter(Boolean).join(', '),
            description: '',
          },
        })
      }
      byReference.set(key, variants)
    }
  }
  return [...byReference.values()].flatMap((variants) =>
    [...variants.values()].map(({ row, caster, source }) => {
      const multiplePrintings = (referencesByName.get(normalizeKey(row.name))?.size ?? 0) > 1
      const name = multiplePrintings ? `${row.name} (${source})` : row.name
      return variants.size === 1
        ? { ...row, name }
        : {
            ...row,
            name,
            notes: [caster, row.notes].filter(Boolean).join(', '),
          }
    }),
  )
}

function buildHitDiceRows(
  character: Character,
  rawLookups: CharacterSheetLookupSet,
): CharacterSheetHitDieRow[] {
  const entries = getCharacterClassEntries(character)
  return entries.map((entry) => {
    const classData = resolveClassReference(entry, rawLookups)
    return {
      level: entry.levels,
      die: classData?.hd?.faces ? `d${classData.hd.faces}` : '',
      used: Math.min(
        entry.levels,
        Math.max(0, character.hitDiceUsed?.[getHitDiePoolId(entry)] ?? 0),
      ),
    }
  })
}

function buildDefensiveTraits(
  effects: readonly CharacterEffect[],
  effectContext: EffectResolutionContext,
): string[] {
  const traits = getEffectiveDefensiveTraits(effects, effectContext)
  return [
    ...traits.damageResistances.map((value) => `${value} resistance`),
    ...traits.damageImmunities.map((value) => `${value} immunity`),
    ...traits.conditionImmunities.map((value) => `${value} condition immunity`),
  ]
}

const ORIGIN_FEAT_OWNERS = new Set(['race', 'subrace', 'background'])

export function formatSheetFeatName(feat: CharacterSheetViewModel['feats'][number]) {
  return feat.selectedBenefit ? `${feat.name} (${feat.selectedBenefit})` : feat.name
}

function buildSheetFeatSummary(
  feats: CharacterSheetViewModel['feats'],
  choices: readonly string[] = [],
  descriptions = true,
): string {
  const rules = feats.map((feat) => {
    const body = descriptions && feat.description?.trim()
    const name = formatSheetFeatName(feat)
    return body ? `${name}: ${body}` : name
  })
  return [...choices, ...rules].join(descriptions ? '\n\n' : '\n')
}

function getSheetFeatChoiceSummaries(
  character: Character,
  lookups: EntityLookupSet,
  castings: CharacterCalculationContext['featCastings'],
): string[] {
  const proficiencyChoices = getFeatSetupOwners(
    character,
    lookups.featExpertiseFeats ?? Object.values(lookups.featsByKey ?? {}),
  ).flatMap((owner) => {
    const { options, target } = owner
    if (!options || (!options.skills?.length && !options.tools?.length)) return []
    if (!hasCurrentFeatCastingOwner(character, owner, lookups)) return []
    const expected = getFeatOptionSourceTag(target)
    const applied = (['skills', 'tools'] as const).flatMap((domain) =>
      (options[domain] ?? []).filter((name) =>
        character.provenance.proficiencies[domain][normalizeKey(name)]?.some(
          (tag) => tag.grantType === 'choice' && isSameFeatOptionSource(tag, expected),
        ),
      ),
    )
    const origin = owner.provider?.sourceName ?? (target.provenanceChoiceId ? owner.label : '')
    const label = origin ? `${target.name} (${origin})` : target.name
    return applied.length
      ? [`${label} proficiencies: ${applied.map(formatProficiencyLabel).join(', ')}`]
      : []
  })
  return [
    ...proficiencyChoices,
    ...castings.flatMap(({ profile, detail }) => {
      const spells = [...new Set(spellProfileReferences(profile))].map((reference) =>
        formatProficiencyLabel(reference.split('|')[0]),
      )
      const ability = detail.spellcastingAbility
        ? ` (${formatProficiencyLabel(detail.spellcastingAbility)})`
        : ''
      return spells.length ? [`${profile.label} spells${ability}: ${spells.join(', ')}`] : []
    }),
  ]
}

function getSheetFeatureSpellChoices(statuses: readonly ManagedClassSpellStatus[]) {
  const groups = new Map<string, { label: string; spells: Set<string> }>()
  for (const { active, choice, supersededAt } of statuses) {
    if (!active || supersededAt !== undefined) continue
    const { slot, target } = choice
    const label =
      slot[1] === 'feature-cantrip'
        ? (getManagedClassSpellFeatureLabel(slot) ??
          decodeSelectedFeatureSpellAddress(slot[2])?.[2])
        : getSavantSpellbookLabel(slot)
    if (!label) continue
    const group = groups.get(slot[2]) ?? { label: formatProficiencyLabel(label), spells: new Set() }
    group.spells.add(target.name)
    groups.set(slot[2], group)
  }
  return [...groups.values()].map(({ label, spells }) => {
    const text = `${label} spell choices: ${[...spells].join(', ')}`
    return { text, compactText: text }
  })
}

function getSheetFeats(
  character: Character,
  sheetLookups: EntityLookupSet,
  currentLookups: EntityLookupSet,
  {
    giantStrike,
    planarInfusion,
    stoneThrow,
    quickRitual,
    senses,
    effects,
  }: Pick<
    CharacterCalculationContext,
    'giantStrike' | 'planarInfusion' | 'stoneThrow' | 'quickRitual' | 'senses' | 'effects'
  >,
): CharacterSheetViewModel['feats'] {
  const cavernousSight = effects.declarations.find(
    (effect) =>
      effect.target.kind === 'sense' &&
      effect.target.sense === 'darkvision' &&
      effect.source.kind === 'feat' &&
      isStoneGiantKeenness(effect.source) &&
      isCharacterEffectActive(effect, effects.resolutionContext),
  )
  const totalDarkvision = senses.find(({ type }) => type.toLowerCase() === 'darkvision')?.range
  const cavernousSummary =
    cavernousSight &&
    (cavernousSight.operation.kind === 'add' || cavernousSight.operation.kind === 'base')
      ? [
          `Cavernous Sight: ${cavernousSight.operation.kind === 'add' ? '+' : ''}${cavernousSight.operation.value} ft. darkvision.`,
          totalDarkvision ? `Effective darkvision ${totalDarkvision} ft.` : '',
        ]
          .filter(Boolean)
          .join(' ')
      : ''
  const throwDamage = stoneThrow?.damage?.[0]
  const throwSummary =
    stoneThrow?.attackBonus != null && stoneThrow.save && throwDamage
      ? `Stone Throw: ${formatModifier(stoneThrow.attackBonus)} to hit, ${stoneThrow.range}, ${throwDamage.dice} ${throwDamage.damageType}, DC ${stoneThrow.save.dc} Strength on hit, ${stoneThrow.recharge?.note} per long rest.`
      : ''
  const isRepeatInitiate = (feat: { name: string; source?: string }) =>
    character.originSystem === '2024' && isRevisedMagicInitiate(feat)
  const masteredWeapons = getRevisedFeatWeaponMasteries(
    character,
    currentLookups.classChoiceFeatureCatalogs,
  )
  const optionalFeatBenefits = new Map(
    [
      ...getCurrentMartialAdepts(character, currentLookups.classChoiceFeatureCatalogs),
      ...getCurrentMetamagicAdepts(character, currentLookups.classChoiceFeatureCatalogs),
      ...getCurrentFightingInitiates(character, currentLookups.classChoiceFeatureCatalogs),
      ...getCurrentEldritchAdepts(character, currentLookups.classChoiceFeatureCatalogs),
    ].map(({ owner, setup }) => [owner.options, setup?.picks.map(({ name }) => name).join(', ')]),
  )
  const selected: CharacterSheetViewModel['feats'] = [
    ...(character.feats ?? []),
    ...(character.specialFeats ?? []),
    ...(character.classFeatChoices ?? []).flatMap((choice) => choice.feats),
  ]
    .filter((feat) => !isRepeatInitiate(feat))
    .map((feat) => {
      const rules =
        feat.description?.trim() ||
        renderEntriesToText(resolveFeatReference(feat, sheetLookups)?.entries)
      const summary =
        isStoneGiantKeenness(feat) && [cavernousSummary, throwSummary].filter(Boolean).join(' ')
      const weapon =
        isRevisedWeaponMaster(feat) &&
        feat.options?.weaponMastery &&
        exactStartingItemUid(feat.options.weaponMastery)
      const selectedBenefit = getFeatOptionalFeatureKind(feat)
        ? optionalFeatBenefits.get(feat.options)
        : weapon && masteredWeapons.has(getClassChoiceOptionKey({ entityType: 'item', ...weapon }))
          ? weapon.name
          : undefined
      return { ...feat, description: summary ? `${summary}\n\n${rules}` : rules, selectedBenefit }
    })
  const seen = new Set(selected.map(getFeatSelectionKey))
  const catalog = Object.values(sheetLookups.featsByKey ?? {})
  const currentFeats = Object.values(currentLookups.featsByKey ?? {})
  const liveStrikeKey =
    giantStrike && getFeatSelectionKey({ name: giantStrike.feat, source: giantStrike.source })
  const liveInfusionKey =
    planarInfusion &&
    getFeatSelectionKey({ name: planarInfusion.feat, source: planarInfusion.source })
  const unavailableOriginFeats = new Map<string, number>()
  let currentOriginGrants: ReturnType<typeof getCurrentOriginFeatGrants> | undefined
  const addOriginFeat = (
    key: string,
    row: CharacterSheetViewModel['feats'][number],
    available: boolean,
  ) => {
    if (seen.has(key)) {
      if (row.selectedBenefit) {
        const index = selected.findIndex((feat) => getFeatSelectionKey(feat) === key)
        if (index >= 0) {
          selected[index] = {
            ...selected[index],
            selectedBenefit: row.selectedBenefit,
            description: row.description,
          }
        }
      }
      return
    }
    const previous = unavailableOriginFeats.get(key)
    if (available) {
      seen.add(key)
      if (previous === undefined) selected.push(row)
      else selected[previous] = row
    } else if (previous === undefined) {
      unavailableOriginFeats.set(key, selected.length)
      selected.push(row)
    }
  }
  // Origin feats live in provenance. Project them without creating saved feat selections.
  for (const [name, tags] of Object.entries(character.provenance?.feats ?? {})) {
    for (const tag of tags) {
      const { sourceType, grantType, grantSource } = tag
      if (grantType !== 'fixed' || !grantSource?.trim()) continue
      if (!ORIGIN_FEAT_OWNERS.has(sourceType)) continue
      if (isRepeatInitiate({ name, source: grantSource })) continue
      const key = getFeatSelectionKey({ name, source: grantSource })
      if (seen.has(key) && key !== liveStrikeKey && key !== liveInfusionKey) continue
      const { feat, source } = resolveFixedFeatGrant(catalog, name, tag)
      const scoped = isClassicBackgroundFeatGrant(character, name, tag)
      const active = scoped
        ? resolveCurrentClassicBackgroundFeat(
            character,
            name,
            tag,
            currentLookups.featExpertiseFeats ?? currentFeats,
            currentLookups,
          )
        : feat
      const strike =
        active && giantStrike?.feat === active.name && giantStrike.source === active.source
          ? giantStrike
          : undefined
      const plane =
        active && planarInfusion?.feat === active.name && planarInfusion.source === active.source
          ? planarInfusion
          : undefined
      addOriginFeat(
        key,
        {
          id: `origin-feat:${key}`,
          name: feat?.name ?? toDisplayName(name),
          source,
          selectedBenefit: strike?.name ?? plane?.name,
          description: strike
            ? renderEntriesToText(strike.entries)
            : [
                plane ? `You have ${plane.resistance} resistance.` : '',
                renderEntriesToText(active?.entries),
              ]
                .filter(Boolean)
                .join('\n\n'),
        },
        !scoped || !!active,
      )
    }
  }
  for (const choice of character.provenance?.choices ?? []) {
    if (choice.domain !== 'feats' || !ORIGIN_FEAT_OWNERS.has(choice.sourceTag.sourceType)) continue
    let currentChoice: typeof choice | undefined = choice
    if (!isExactOriginFeatChoice(choice)) {
      currentOriginGrants ??= getCurrentOriginFeatGrants(character, currentLookups)
      const current = currentOriginGrants.choices.filter(
        ({ domain, id, sourceTag }) =>
          domain === 'feats' && id === choice.id && isSameGrantSource(sourceTag, choice.sourceTag),
      )
      currentChoice =
        current.length === 1 && choice.chooseCount === current[0].chooseCount
          ? current[0]
          : undefined
    }
    const eligible = currentChoice
      ? resolveCurrentOriginFeatChoicePool(
          currentFeats,
          currentChoice,
          character,
          Object.values(currentLookups.backgroundsByKey ?? {}),
          Object.values(currentLookups.racesByKey ?? {}),
        ).eligibleFeats
      : []
    for (const reference of choice.selectedRefs ?? []) {
      if (!reference.name.trim() || !reference.source?.trim()) continue
      if (isRepeatInitiate(reference)) continue
      const key = getFeatSelectionKey(reference)
      if (seen.has(key)) continue
      const matches = eligible.filter((feat) => getFeatSelectionKey(feat) === key)
      const feat =
        matches.length === 1 && !matches[0].sourceIdentityConflict ? matches[0] : undefined
      addOriginFeat(
        key,
        {
          id: `origin-feat:${key}`,
          name: feat?.name ?? reference.name.trim(),
          source: feat?.source ?? reference.source.trim(),
          description: renderEntriesToText(feat?.entries),
        },
        !!feat,
      )
    }
  }
  const initiateOwners = new Set<string>()
  let initiateRules = ''
  for (const { target, options, data } of getFeatSetupOwners(character, currentFeats)) {
    if (!isRepeatInitiate(target)) continue
    const key = getFeatOptionOwnerKey(target)
    if (!key || initiateOwners.has(key)) continue
    initiateOwners.add(key)
    const list =
      options?.spellcastingClass ??
      (target.fixedGrant && data ? getFixedSpellcastingClass(data, target.grantVariant) : undefined)
    initiateRules ||= renderEntriesToText(data?.entries)
    selected.push({
      id: `feat:magic-initiate:${key}`,
      name: 'Magic Initiate',
      source: target.source,
      selectedBenefit: list?.replace(/ Spells$/, ''),
      description: '',
    })
  }
  if (initiateOwners.size && initiateRules)
    selected[selected.length - 1].description = initiateRules
  if (quickRitual) {
    const key = getFeatSelectionKey({ name: 'Ritual Caster', source: 'XPHB' })
    const caster = selected.find((feat) => getFeatSelectionKey(feat) === key)
    if (caster) {
      const status = quickRitual.used ? 'Use spent.' : '1 use available.'
      caster.description = `Quick Ritual: ${status}\n\n${caster.description}`
    }
  }
  return selected
}

function isMagicItem(item: Equipment): boolean {
  return (
    !!item.attuned ||
    !!item.reqAttune ||
    !!item.wondrous ||
    !!item.tattoo ||
    (!!item.rarity && item.rarity.toLowerCase() !== 'none')
  )
}

export function createCharacterSheetViewModel(
  savedCharacter: Character,
  rawLookups: CharacterSheetLookupSet,
  primaryLookups: EntityLookupSet,
): CharacterSheetViewModel {
  return projectCharacterSheetViewModel(
    createCharacterCalculationContext(savedCharacter, primaryLookups, rawLookups),
    rawLookups,
  )
}

export function projectCharacterSheetViewModel(
  calculationContext: CharacterCalculationContext,
  rawLookups: CharacterSheetLookupSet,
): CharacterSheetViewModel {
  const primaryLookups = calculationContext.lookups.primary
  const character = calculationContext.effectiveCharacter
  const unlimitedWildShape = getClassicArchdruidWildShapeRule(
    getCharacterClassEntries(character),
    calculationContext.classChoices.classes,
    primaryLookups.classChoiceFeatureCatalogs,
  )
  const classResourceSummary = unlimitedWildShape
    ? 'Wild Shape (Archdruid): Unlimited uses.'
    : undefined
  const feats = getSheetFeats(character, rawLookups, primaryLookups, calculationContext)
  const magicEquipment = character.equipment.filter(isMagicItem)
  const needsDescription = magicEquipment.filter((item) => !item.description?.trim() && item.source)
  const itemRules = resolveItemReferences(needsDescription, rawLookups.itemLookup)
  const descriptions = new Map(
    needsDescription.map((item, index) => [
      item,
      renderEntriesToText(
        getItemRulesEntries(itemRules[index], {
          allowedSources: character.allowedSources,
          originSystem: character.originSystem,
          sourceCatalog: rawLookups.sourceCatalog,
        }),
      ),
    ]),
  )
  const magicItems = magicEquipment.map((item) => ({
    ...item,
    description: item.description?.trim() || descriptions.get(item) || '',
  }))
  const roster = getCalculatedCompanionRoster(calculationContext)
  const companions: CharacterSheetViewModel['companions'] = getCompanionExportCandidates(
    roster,
    calculationContext,
  ).map((row) => {
    const { name, source, creature } = row
    return {
      name,
      source,
      creature,
      id: row.id,
      referenceOnly:
        row.kind === 'reference' || (row.kind === 'manual' && row.referenceOnly) || undefined,
      referenceOf: 'referenceOf' in row ? row.referenceOf : undefined,
      excludedFromAutomaticPdf:
        'excludedFromAutomaticPdf' in row && row.excludedFromAutomaticPdf === true,
      revisedFamiliar: canEmpowerFamiliar(row),
      battleFamiliar:
        row.kind === 'manual' &&
        row.custom.spellSetup?.spell.name === 'Battle Familiar' &&
        row.custom.spellSetup.spell.source === 'AU',
      ...(row.kind === 'manual'
        ? {
            baseName: row.baseName,
            notes: row.notes,
            manualCompanionType: row.manualCompanionType,
            currentHp: row.currentHp,
            casting: row.casting,
            spellLevelBond: row.spellLevelBond,
            explicitSkillTotals: row.explicitSkillTotals,
            temporaryHp: row.temporaryHp,
            startingTemporaryHp: 'startingTemporaryHp' in row ? row.startingTemporaryHp : undefined,
            summonReference: !!row.custom.spellSetup?.summonForm,
            overrides: 'overrides' in row ? row.overrides : undefined,
          }
        : {
            className: row.className,
            classSource: row.classSource,
            featureSource: row.featureSource,
            baseName: row.baseName,
            notes: row.notes,
            overrides: row.overrides,
            ...('flyMatchesWalk' in row && { flyMatchesWalk: row.flyMatchesWalk }),
            currentHp:
              row.overrides?.statistics?.currentHp ??
              ('currentHp' in row && typeof row.currentHp === 'number' ? row.currentHp : undefined),
            temporaryHp:
              row.overrides?.statistics?.temporaryHp ??
              ('startingTemporaryHp' in row && typeof row.startingTemporaryHp === 'number'
                ? row.startingTemporaryHp
                : undefined),
          }),
      ...(row.kind === 'choice' && {
        baseName: row.baseName,
        notes: row.notes,
        classicRangerLevel: row.classicRangerLevel,
      }),
    }
  })
  const combatStats = projectCharacterCombatStats(calculationContext)
  const { effectiveAbilityScores, level, languageLabels } = combatStats
  const resolvedClasses = calculationContext.classes
  const raceResolution = calculationContext.raceResolution
  const background = calculationContext.background
  const spellcastingDetails = calculationContext.classCasting.details
  const { featCastings } = calculationContext
  const { spellProfiles, spellcastingSources, spellcastingPages } = projectCharacterSpellcasting(
    calculationContext,
    rawLookups.spellsByKey ?? {},
  )
  const currentClasses =
    primaryLookups.classChoiceClasses ?? Object.values(primaryLookups.classesByKey ?? {})
  const noncastingClassSpellProfiles = character.classProgression.flatMap((entry) => {
    const currentClass = resolveClassProgressionRules(entry, currentClasses)
    const subclass = getSelectedSubclassData(currentClass, entry)
    const { rule } = getClassSpellProfilePolicy(
      entry,
      primaryLookups.classChoiceFeatureCatalogs?.classCastingSources,
    )
    if (
      !currentClass ||
      (entry.subclass && !subclass) ||
      rule ||
      getEffectiveCasterProgression(currentClass, subclass) !== 'none'
    )
      return []
    return [toClassProfileId(entry.name, entry.source)]
  })
  const pactBladeRules = getPactOfTheBladeSheetRules(
    character,
    primaryLookups.classChoiceFeatureCatalogs,
    calculationContext.classChoices.prerequisites,
  )
  const staticFeatureSummaries = getClassStaticFeatureSummaries(
    character,
    primaryLookups.classChoiceFeatureCatalogs,
    !!unlimitedWildShape,
  )
  const patronActionIds = new Set(
    staticFeatureSummaries.flatMap((row) =>
      row.actionNotesSource === 'subclass' && row.actionId ? [row.actionId] : [],
    ),
  )
  const derivedActions = projectCharacterActions(
    calculationContext,
    {
      itemLookup: rawLookups.itemLookup,
      propertyLookup: rawLookups.itemPropertyByAbbr,
      spellsByKey: rawLookups.spellsByKey,
      optionalFeaturesByKey: rawLookups.optionalFeaturesByKey,
    },
    (target, id, owner) => {
      const patron = getNativeWarlockPatronFeatureOwner(target)
      return (
        !patron ||
        patron.shortName === 'fiend' ||
        owner !== getFeatureOwnerKey(patron.className, patron.source, patron.name, patron.source) ||
        patronActionIds.has(id)
      )
    },
  )
  const actions = withPactOfTheBladeSheetActions(derivedActions, pactBladeRules)

  const optionStates = getFeatureOptionSelectionStates(
    character,
    calculationContext.classChoices.classes,
    primaryLookups.classChoiceFeatureCatalogs,
    calculationContext.classChoices.prerequisites.knownWarlockCantrips,
  )
  const featureOptionSummaries = summarizeFeatureOptionSelectionGroups(
    optionStates.filter((state) => !state.revisedInvocations),
  )
  featureOptionSummaries.push(
    ...getSheetBackgroundChoices(
      character,
      background,
      calculationContext.abilityScores.backgroundBonuses,
    ),
    ...getSheetFeatureSpellChoices(calculationContext.managedClassSpellStatuses),
  )
  const proficiencyCheckNotes = getProficiencyCheckNoteRows(
    calculationContext.effects.sourceDeclarations,
    calculationContext.effects.resolutionContext,
  )
  const optionalActivity = createOptionalClassFeatureActivity(
    character,
    primaryLookups.classChoiceFeatureCatalogs,
  )
  const declarations = getActiveOptionalClassFeatureDeclarations(optionalActivity)
  const optionalClassFeatureSummaries = declarations.map(
    ({ owner, target, level: gainedLevel, feature }) => {
      const repeatedName =
        declarations.filter((row) => row.feature.name === feature.name).length > 1
      const name = repeatedName ? `${feature.name} (Level ${gainedLevel})` : feature.name
      const description = renderEntriesToText(
        effectiveDeclaredEntries(feature.entries ?? [], optionalActivity, owner, target),
      )
      return { text: description ? `${name}: ${description}` : name, compactText: name }
    },
  )
  for (const { picks, source } of getManeuverGrants(
    character,
    primaryLookups.classChoiceFeatureCatalogs,
  )) {
    if (!picks.length || source.kind !== 'class') continue
    const text = `${source.name}: ${picks.map(({ name }) => name).join(', ')}`
    optionalClassFeatureSummaries.push({ text, compactText: text })
  }
  const isDetailedInvocation = (choiceId: string, option: NormalizedChoiceOptionReference) =>
    isBladeDependentInvocation(choiceId, option) ||
    isDeclaredRevisedInvocationOption(choiceId, option, primaryLookups.classChoiceFeatureCatalogs)
  const invocationRoutes = character.classChoiceSelections?.some((row) =>
    row.selected.some((option) => isDetailedInvocation(row.choiceId, option)),
  )
    ? getEffectiveClassChoiceFeatureRoutes(
        character,
        primaryLookups.classChoiceFeatureCatalogs,
        calculationContext.classChoices.prerequisites,
      )
    : undefined
  const invocationIds =
    invocationRoutes &&
    new Map(
      invocationRoutes.selectedOptions.flatMap(({ selection, option }) =>
        isDetailedInvocation(selection.choiceId, option)
          ? [[getClassChoiceFeatureId(selection, option), selection.choiceId] as const]
          : [],
      ),
    )
  const detailedInvocations =
    invocationRoutes?.contributions.filter(
      ({ id, choiceId }) => invocationIds?.get(id) === choiceId,
    ) ?? []
  const declaredClassFeatureSummaries = [
    ...staticFeatureSummaries,
    ...pactBladeRules.flatMap(({ body, featureId, actionId, name }) =>
      body
        ? [
            {
              text: `${name}: ${body}`,
              compactText: name,
              replaces: character.features.find((feature) => feature.id === featureId),
              actionId,
              actionNotesSource: 'class' as const,
            },
          ]
        : [],
    ),
    ...detailedInvocations.map(({ name, entries, id }) => ({
      text: `${name}: ${renderEntriesToText(entries)}`,
      compactText: name,
      replaces: character.features.find((feature) => feature.id === id),
    })),
    ...optionStates
      .filter((state) => state.revisedInvocations)
      .flatMap((state) =>
        state.selection.selected.flatMap((option, index) => {
          const row = state.details[index]
          if (!option.invocationCantrip || !row?.available) return []
          const featureId = getClassChoiceFeatureId(state.selection, option)
          return [
            {
              text: `${row.name}: ${renderEntriesToText(row.entries)}`,
              compactText: row.name,
              replaces: character.features.find((feature) => feature.id === featureId),
              actionId: `feature:${featureId}`,
            },
          ]
        }),
      ),
  ]
  const invocationSpells = calculationContext.atWillInvocationSpellStatuses.filter(
    (row) => row.spell,
  )
  const fixedSpells = calculationContext.fixedClassSpellStatuses
  const targeting = calculationContext.featSpellTargetingNotes
  const targetingReferences = new Map(
    targeting.size
      ? spellProfiles
          .flatMap(spellProfileReferences)
          .map((reference) => [getSpellReferenceKey(reference), reference] as const)
      : [],
  )
  const managedSpellCastingSummaries = [
    ...featCastings.flatMap(({ profile, spellUses }) =>
      spellUses.map(
        ({ reference, note }) => `${reference.replace('|', ' · ')} — ${profile.label}: ${note}`,
      ),
    ),
    ...calculationContext.managedClassSpellStatuses.flatMap((status) =>
      status.active && status.supersededAt === undefined && status.castingNote
        ? [`${status.choice.target.name} (${status.choice.target.source}): ${status.castingNote}`]
        : [],
    ),
    ...fixedSpells.flatMap(({ active, castingNote, reference }) => {
      if (!active || !castingNote) return []
      const [name, source] = reference.split('|')
      return [`${name} (${source}) — ${castingNote}`]
    }),
    ...invocationSpells.map(({ featureName, reference, rules }) => {
      const [name, source] = reference.split('|')
      return `${name} (${source}) — ${featureName}: ${rules}`
    }),
    ...[...targetingReferences].flatMap(([key, reference]) =>
      (targeting.get(key) ?? []).map((note) => `${reference.replace('|', ' · ')} — ${note}`),
    ),
  ]

  const managedFeatureDescriptions = getMetamagicDescriptions(
    character,
    primaryLookups.classChoiceFeatureCatalogs,
    calculationContext.classChoices.prerequisites,
  )
  getClassicInvocationDescriptions(
    character,
    primaryLookups.classChoiceFeatureCatalogs,
    calculationContext.classChoices.prerequisites,
  )?.forEach((description, id) => {
    managedFeatureDescriptions.set(id, description)
  })
  const featureSummaryModel = {
    character,
    classResourceSummary,
    managedFeatureDescriptions,
    featureOptionSummaries,
    optionalClassFeatureSummaries,
    declaredClassFeatureSummaries,
    managedSpellCastingSummaries,
    proficiencyCheckNotes,
  }
  const backstorySummary = buildBackstorySummary(character)
  const featChoiceSummaries = getSheetFeatChoiceSummaries(character, primaryLookups, featCastings)
  const languagesSummary = languageLabels.join(', ')
  const personalitySummary = buildLabeledSummary([
    ['Personality', character.details.personalityTraits || character.details.personality],
    ['Ideals', character.details.ideals],
    ['Bonds', character.details.bonds],
    ['Flaws', character.details.flaws],
  ])

  return {
    ...featureSummaryModel,
    ...buildFeatureSummaries(featureSummaryModel),
    feats,
    featChoiceSummaries,
    classSummary: getClassSummary(character),
    subclassSummary: getSubclassSummary(character),
    classLevelSummary: getClassLevelSummary(character),
    raceSummary: getRaceSummary(character),
    ...combatStats,
    initiativeModifier: calculationContext.initiativeModifier,
    movementSummary: formatEffectiveMovement(calculationContext.movement),
    additionalMovementSummary: getAdditionalMovementSummary(calculationContext.movement),
    walkingSpeed: getWalkingSpeed(calculationContext.movement),
    remainingHitDice: Math.max(0, level - getHitDiceUsedTotal(character.hitDiceUsed)),
    hitDiceRows: buildHitDiceRows(character, rawLookups),
    classResourceRows: getCharacterClassResources(
      character,
      (entry) => resolveClassReference(entry, rawLookups),
      {
        catalogs: primaryLookups.classChoiceFeatureCatalogs,
        featCastings: calculationContext.featCastings,
        charismaModifier: calculationContext.abilityScores.modifiers.charisma,
        abilityModifiers: calculationContext.abilityScores.modifiers,
        effects: calculationContext.effects.declarations,
        effectContext: calculationContext.effects.resolutionContext,
        unlimitedWildShape: !!unlimitedWildShape,
      },
    ).map((resource) => {
      const {
        id,
        label,
        max,
        current,
        recoveryText,
        restType,
        usageText,
        className,
        classSource,
        inherited,
      } = resource
      return {
        id,
        label,
        max,
        used: max - current,
        recovery: recoveryText,
        restType,
        owner: { name: className, source: classSource },
        inherited,
        ...('featOwner' in resource && { featOwner: true as const }),
        ...(usageText && { usageText }),
      }
    }),
    weaponRows: buildWeaponRows(actions),
    damageCantripRows: buildDamageCantripRows(
      spellProfiles,
      spellcastingSources,
      primaryLookups.spellsByKey ?? {},
      level,
    ),
    actions,
    spellRows: buildSpellRows(
      spellProfiles,
      rawLookups.spellsByKey ?? {},
      spellcastingDetails,
      calculationContext.managedClassSpellStatuses,
      fixedSpells,
      invocationSpells,
      featCastings,
      calculationContext.featSpellTargetingNotes,
    ),
    spellcastingPages,
    spellSlots: calculationContext.classCasting.slots,
    magicItems,
    companions,
    unavailableCompanions: roster.unavailable,
    resolvedClasses,
    mergedRace: raceResolution.mergedRace,
    background,
    spellcastingDetails,
    unearnedClassSpellProfiles: calculationContext.classCasting.unearnedProfiles,
    noncastingClassSpellProfiles,
    spellcastingSources,
    racialTraitsSummary: buildRacialTraitsSummary(character, raceResolution.mergedRace),
    backgroundFeature: getBackgroundFeature(character, background),
    equipmentSummary: character.equipment
      .map((item) => `${item.name}${item.quantity > 1 ? ` x${item.quantity}` : ''}`)
      .join('\n'),
    proficienciesSummary: buildProficienciesSummary(character, languagesSummary),
    toolProficiencies: toolProficiencyLabels(character),
    toolExpertiseSummary: (() => {
      const expertise = new Set(character.proficiencies.expertise.map((name) => name.toLowerCase()))
      const tools = character.proficiencies.tools.filter((name) =>
        expertise.has(name.toLowerCase()),
      )
      return tools.length
        ? `Tool Expertise: ${tools.join(', ')}. Double your proficiency bonus for ability checks using ${tools.length === 1 ? 'this proficient tool' : 'these proficient tools'}.`
        : ''
    })(),
    languagesSummary,
    featsSummary: buildSheetFeatSummary(feats, featChoiceSummaries),
    customOrganizationName:
      character.details.organizationSelectionKey === CUSTOM_ORGANIZATION_KEY
        ? toPdfPlainText(character.details.organizationCustomName).trim()
        : '',
    carriedWeight: character.equipment
      .reduce((sum, item) => sum + (item.weight ?? 0) * (item.quantity ?? 1), 0)
      .toFixed(1),
    carryingCapacity: getEffectiveCarryCapacity(
      effectiveAbilityScores.strength,
      calculationContext.effects.declarations,
      calculationContext.effects.resolutionContext,
    ),
    appearanceSummary: buildAppearanceSummary(character),
    backstorySummary,
    historyAndPersonalitySummary: [personalitySummary, backstorySummary]
      .filter(Boolean)
      .join('\n\n'),
    alliesAndOrganizationsSummary: buildAlliesAndOrganizationsSummary(
      character,
      rawLookups.organizations ?? [],
    ),
    organizationDetailsSummary: buildOrganizationDetailsSummary(character),
    organizationImage: resolveOrganizationImage(character, rawLookups.organizations ?? []),
    defensiveTraits: buildDefensiveTraits(
      calculationContext.effects.declarations,
      calculationContext.effects.resolutionContext,
    ),
  }
}

export function formatViewModelModifier(value: number): string {
  return formatModifier(value)
}
