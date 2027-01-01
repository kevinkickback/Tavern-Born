import { getFeatureTypes } from '@/lib/5etools/classData'
import { getClassicBackgroundSetupRule } from '@/lib/5etools/classicBackgroundSetupRules'
import { decodeProficiencyOption } from '@/lib/5etools/classProficiencyIdentity'
import { getCoreFeatSpellRule } from '@/lib/5etools/coreFeatSpellRules'
import { type EntityLookupSet, resolveRaceReference } from '@/lib/5etools/entityResolvers'
import { hasExpertiseChoice } from '@/lib/5etools/featExpertiseRules'
import { getFeatOptionalFeatureKind } from '@/lib/5etools/featOptionalFeatureRules'
import { hasAuditedFeatProficiencyTarget } from '@/lib/5etools/featProficiencyRules'
import { isSkilledFeatTarget } from '@/lib/5etools/featSkillRules'
import { filterCharacterGameData } from '@/lib/5etools/filterGameData'
import { getDeclaredFeatOptionGroups } from '@/lib/5etools/homebrewChoiceRules'
import { buildBackgroundLookup, buildRaceLookup, buildSpellLookup } from '@/lib/5etools/lookups'
import {
  deriveClassicBackgroundSetupSteps,
  deriveFeatOptionSteps,
  deriveSpellStepsForClass,
  deriveStrixhavenFeatSteps,
  type FeatOptionStep,
  hasFeatOptions,
} from '@/lib/5etools/parsers/featOptions'
import { isRevisedWeaponMaster } from '@/lib/5etools/revisedWeaponMasterRules'
import { isStrixhavenInitiate } from '@/lib/5etools/strixhavenSpellRules'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import { resolveCurrentOriginFeatChoicePool } from '@/lib/calculations/featChoices'
import { getNormalizedItemTraits } from '@/lib/calculations/itemClassification'
import { hasArmorProficiency } from '@/lib/calculations/itemEquippable'
import { is2024OriginLanguageChoice, isCommonLanguage } from '@/lib/calculations/languageOrigin'
import { normalizeRaceSelectionForOriginSystem } from '@/lib/calculations/originSystem'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import { formatSpellReference, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { isSpellOnClassList } from '@/lib/calculations/spellProfiles'
import {
  getCurrentWeaponProficiencies,
  isProficientWithWeapon,
} from '@/lib/calculations/weaponProficiency'
import {
  isArcanaFeatCastingTarget,
  isArcanaFeatSpellListOption,
} from '@/lib/character/arcanaFeatCasting'
import type { ClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import { hasClassFeatSpellSetup } from '@/lib/character/classFeatChoices'
import {
  getClassicRuneCount,
  isAuthoredFeatSpellSetupTarget,
  isClassicBackgroundSpellOption,
} from '@/lib/character/classicBackgroundFeatSpells'
import { getClassProficiencyWorkflow } from '@/lib/character/classProficiencyWorkflow'
import type { ClassChoiceAuthority } from '@/lib/character/commands/classChoiceCommands'
import type { CreatorProficiencyReplacement } from '@/lib/character/commands/creatorProficiencyChoices'
import {
  type FeatOptionTarget,
  getFeatOptionSourceTag,
  isSameGrantSource,
} from '@/lib/character/commands/featCommandIdentity'
import { getFeatChoiceSelectedRefs } from '@/lib/character/commands/featCommandSupport'
import {
  getAlignmentFeatSpellList,
  getCoreFeatSpellListAuthority,
  getInheritedFeatSpellListSources,
  isCoreFeatSpellListOption,
  isCoreFeatSpellSetupTarget,
} from '@/lib/character/coreFeatCasting'
import { getFeatExpertiseSkillPool } from '@/lib/character/featExpertiseSelections'
import { getFeatOptionalFeaturePool } from '@/lib/character/featOptionalFeatureSetup'
import { getFeatProficiencyPickerPools } from '@/lib/character/featProficiencyChoices'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import { getFeatSetupStatus } from '@/lib/character/featSetupProgress'
import {
  getSkilledSkillAuthority,
  getSkilledSkillPool,
  getSkilledToolPool,
} from '@/lib/character/featSkillSelections'
import { assignSavedFeatSpells, createFeatSpellMatcher } from '@/lib/character/featSpellChoices'
import { getLanguageChoiceOptions } from '@/lib/character/languageChoices'
import { getRevisedWeaponMasterPool } from '@/lib/character/revisedWeaponMaster'
import {
  buildToolChoiceSlots,
  buildToolSubtypeOptionsByKind,
  canChooseConcreteTool,
  type ToolProficiencyPools,
} from '@/lib/character/toolProficiencyChoices'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import { getFixedFeatOptionKey, getFixedSpellcastingClass } from '@/lib/featGrants'
import type { ProficiencyBlockDomain } from '@/lib/provenance/applyProficiencyBlocks'
import { applyRaceGrants } from '@/lib/provenance/applyRaceGrants'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import { emptyProvenance } from '@/lib/provenance/ledger'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { resolveRaceGrantFilterOptions } from '@/lib/provenance/raceGrantFilterOptions'
import { isSelectedRaceOwner } from '@/lib/provenance/raceOwnership'
import type { ChoiceRecord, SourceTag } from '@/lib/provenance/types'
import type { Feat5e, GameData, Item5e, OptionalFeatureLike, Spell5e } from '@/types/5etools'
import type { AbilityScores, Character, RaceSpellChoice } from '@/types/character'

export type CreatorChoiceCatalog = Pick<
  GameData,
  | 'backgrounds'
  | 'classes'
  | 'feats'
  | 'items'
  | 'itemsBase'
  | 'languages'
  | 'optionalfeatures'
  | 'races'
  | 'spells'
>
export type CreatorChoiceScope = 'race' | 'class' | 'background'

export interface CreatorProficiencyOverlap
  extends Omit<CreatorProficiencyReplacement, 'replacement'> {
  id: string
  scope: CreatorChoiceScope
  owner: string
  grant: SourceTag
  options: string[]
  tools?: {
    choice: ChoiceRecord
    pools: ToolProficiencyPools
    retainedPools?: ToolProficiencyPools
  }
}

export function getCreatorProficiencyOverlaps(
  character: Character,
  rules: CreatorChoiceCatalog,
  scope: CreatorChoiceScope,
  effective: Character,
  classAuthority?: ClassChoiceAuthority,
  retainedToolPools?: ToolProficiencyPools,
  authority?: GameData,
): CreatorProficiencyOverlap[] {
  const { choices, conflictingProficiencies, toolPools, featOverlaps } = getCreatorChoiceGroups(
    character,
    rules,
    scope,
    { effective, retainedToolPools, authority },
  )
  return [
    ...choices.flatMap(({ id, sourceTag }) => {
      const conflict = conflictingProficiencies.get(id)
      if (!conflict) return []
      return [...conflict.grants].map(([previous, grant]) => ({
        id: JSON.stringify([id, conflict.domain, previous]),
        scope,
        choiceId: id,
        domain: conflict.domain,
        owner: sourceTag.sourceName,
        previous,
        grant,
        options: conflict.options,
        ...(conflict.toolChoice && {
          tools: {
            choice: conflict.toolChoice,
            pools: toolPools,
            retainedPools: retainedToolPools,
          },
        }),
      }))
    }),
    ...featOverlaps,
    ...(scope === 'class' && classAuthority
      ? getCreatorClassProficiencyOverlaps(character, effective, classAuthority)
      : []),
  ]
}

function getCreatorClassProficiencyOverlaps(
  character: Character,
  effective: Character,
  authority: ClassChoiceAuthority,
): CreatorProficiencyOverlap[] {
  if (!character.classChoiceSelections?.length) return []
  return getClassProficiencyWorkflow(character, authority.classes, authority.catalogs).flatMap(
    ({ choice, selection, options, label }) => {
      if (!choice || !selection || selection.inactive) return []
      return selection.selected.flatMap((option) => {
        const target = decodeProficiencyOption(option)
        if (!target || !['skills', 'languages', 'tools'].includes(target.domain)) return []
        const domain = target.domain as 'skills' | 'languages' | 'tools'
        const tags = effective.provenance.proficiencies[domain][normalizeKey(target.name)] ?? []
        const grant = tags.find(({ grantType }) => grantType === 'fixed')
        if (!grant || !tags.some(({ grantVariant }) => grantVariant === choice.id)) return []
        const owned = new Set(effective.proficiencies[domain].map(normalizeKey))
        const available = options.flatMap(({ availability, reference }) =>
          availability === 'eligible' &&
          decodeProficiencyOption(reference)?.domain === domain &&
          !owned.has(normalizeKey(reference.name))
            ? [reference]
            : [],
        )
        return [
          {
            id: JSON.stringify([choice.id, domain, target.name]),
            choiceId: choice.id,
            scope: 'class',
            domain,
            owner: label,
            previous: target.name,
            grant,
            options: available.map(({ name }) => name),
            guided: { choice, selected: selection.selected, previous: option, available },
          },
        ]
      })
    },
  )
}

export function getAvailableCreatorReplacements(
  overlap: CreatorProficiencyOverlap,
  overlaps: CreatorProficiencyOverlap[],
  picks: Record<string, string>,
) {
  const otherPicks = overlaps.filter(
    (other) => other.id !== overlap.id && other.domain === overlap.domain && picks[other.id],
  )
  const taken = new Set(otherPicks.map((other) => normalizeKey(picks[other.id])))
  const { tools } = overlap
  const toolChoice = tools && {
    ...tools.choice,
    selected: [
      ...tools.choice.selected,
      ...otherPicks
        .filter((other) => other.choiceId === overlap.choiceId)
        .map((other) => picks[other.id]),
    ],
  }
  return overlap.options.filter(
    (name) =>
      !taken.has(normalizeKey(name)) &&
      (!tools ||
        !toolChoice ||
        canChooseConcreteTool(toolChoice, name, tools.pools, tools.retainedPools)),
  )
}

export function areCreatorReplacementsAvailable(
  overlaps: CreatorProficiencyOverlap[],
  picks: Record<string, string>,
) {
  const retained = { ...picks }
  for (const overlap of overlaps) {
    if (overlap.tools && !picks[overlap.id]) retained[overlap.id] = overlap.previous
  }
  return overlaps.every(
    (row) =>
      !picks[row.id] ||
      getAvailableCreatorReplacements(row, overlaps, retained).includes(picks[row.id]),
  )
}

export function getCreatorReplacementCount(overlaps: CreatorProficiencyOverlap[]) {
  const domains = new Set(overlaps.map(({ domain }) => domain))
  let count = 0
  for (const domain of domains) {
    const rows = overlaps
      .filter((row) => row.domain === domain && row.options.length > 0)
      .sort((a, b) => a.options.length - b.options.length)
    if (domain !== 'tools') {
      const assigned = new Map<string, CreatorProficiencyOverlap>()
      const assign = (row: CreatorProficiencyOverlap, visited: Set<string>): boolean =>
        row.options.some((option) => {
          const key = normalizeKey(option)
          if (visited.has(key)) return false
          visited.add(key)
          const previous = assigned.get(key)
          if (previous && !assign(previous, visited)) return false
          assigned.set(key, row)
          return true
        })
      count += rows.filter((row) => assign(row, new Set())).length
      continue
    }
    // Tool branches can additionally limit which picks can share the same choice.
    const limit = Math.min(
      rows.length,
      new Set(rows.flatMap(({ options }) => options.map(normalizeKey))).size,
    )
    const picks: Record<string, string> = {}
    let best = 0
    const domainOverlaps = overlaps.filter((row) => row.domain === domain)
    function assign(index: number, assigned: number) {
      if (best === limit || assigned + rows.length - index <= best) return
      if (index === rows.length) {
        if (areCreatorReplacementsAvailable(domainOverlaps, picks)) best = assigned
        return
      }
      const row = rows[index]
      for (const name of getAvailableCreatorReplacements(row, rows, picks)) {
        picks[row.id] = name
        assign(index + 1, assigned + 1)
        delete picks[row.id]
        if (best === limit) return
      }
      assign(index + 1, assigned)
    }
    assign(0, 0)
    count += best
  }
  return count
}

function isCreatorChoiceOwner(tag: SourceTag, character: Character, scope: CreatorChoiceScope) {
  if (scope === 'race') return isSelectedRaceOwner(tag, character)
  const matches = (name?: string, source?: string) =>
    !!name &&
    normalizeOwnerIdentity(tag.sourceName) === normalizeOwnerIdentity(name) &&
    normalizeOwnerIdentity(tag.sourceRef) === normalizeOwnerIdentity(source)
  if (scope === 'background')
    return (
      tag.sourceType === 'background' && matches(character.background, character.backgroundSource)
    )
  const entry = character.classProgression[0]
  return (
    !!entry &&
    ((tag.sourceType === 'class' && matches(entry.name, entry.source)) ||
      (tag.sourceType === 'subclass' && matches(entry.subclass, entry.subclassSource)))
  )
}

function isCreatorFeatOwner(
  { provider, target }: ReturnType<typeof getFeatSetupOwners>[number],
  character: Character,
  scope: CreatorChoiceScope,
) {
  const source =
    provider ??
    character.provenance.choices.find(({ id }) => id === target.provenanceChoiceId)?.sourceTag
  return source
    ? isCreatorChoiceOwner(source, character, scope)
    : scope === 'class' &&
        !!character.classFeatChoices?.some(({ id }) => id === target.classFeatChoiceId)
}

function getCreatorFeatOverlaps(
  owners: ReturnType<typeof getFeatSetupOwners>,
  character: Character,
  effective: Character,
  rules: CreatorChoiceCatalog,
  scope: CreatorChoiceScope,
  currentProficiencies: (domain: ProficiencyBlockDomain) => string[],
): CreatorProficiencyOverlap[] {
  const fixedOptions = new Set<string>()
  return owners.flatMap((owner) => {
    const { data, options, target, focusKey } = owner
    if (!data || !options || !isCreatorFeatOwner(owner, character, scope)) return []
    if (target.fixedGrant) {
      const key = getFixedFeatOptionKey(target.name, target.source, target.grantVariant)
      if (fixedOptions.has(key)) return []
      fixedOptions.add(key)
    }
    const tag = getFeatOptionSourceTag(target)
    const steps = deriveFeatOptionSteps(data)
    return (['skills', 'languages', 'tools'] as const).flatMap((domain) => {
      const proficiencySteps = steps.filter(
        (step): step is Extract<FeatOptionStep, { kind: 'proficiency' }> =>
          step.kind === 'proficiency' &&
          (step.domain === domain || (step.includesTools === true && domain === 'tools')),
      )
      const selected = options[domain]
      if (!selected?.length || proficiencySteps.length !== 1) return []
      const current = currentProficiencies(domain)
      const featTools =
        domain === 'tools' && hasAuditedFeatProficiencyTarget(target)
          ? getFeatProficiencyPickerPools(
              data,
              effective,
              target,
              options,
              undefined,
              buildToolSubtypeOptionsByKind(rules),
            ).tools
          : undefined
      const pool =
        featTools ??
        proficiencySteps[0].optionPool ??
        (domain === 'skills'
          ? isSkilledFeatTarget(target)
            ? getSkilledSkillPool(
                character,
                { ...effective, proficiencies: { ...effective.proficiencies, skills: current } },
                target,
                rules.feats,
              )
            : ALL_SKILLS
          : domain === 'languages'
            ? rules.languages.map(({ name }) => name)
            : proficiencySteps[0].includesTools
              ? getSkilledToolPool(target.source, buildToolSubtypeOptionsByKind(rules).tool)
              : [])
      const owned = new Set([...current, ...selected].map(normalizeKey))
      return selected.flatMap((previous) => {
        const tags = effective.provenance.proficiencies[domain][normalizeKey(previous)] ?? []
        const grant = tags.find((row) => row.grantType === 'fixed')
        const choiceTags = character.provenance.proficiencies[domain][normalizeKey(previous)] ?? []
        if (!grant || !choiceTags.some((row) => isSameGrantSource(row, tag))) return []
        return [
          {
            id: JSON.stringify([focusKey, domain, previous]),
            choiceId: focusKey,
            scope,
            domain,
            owner: target.name,
            previous,
            grant,
            options: pool.filter(
              (name) =>
                !owned.has(normalizeKey(name)) &&
                (domain !== 'languages' || !isCommonLanguage(name)),
            ),
            feat: { target, options },
          },
        ]
      })
    })
  })
}

function canChooseFeatSpells(
  steps: readonly Extract<FeatOptionStep, { kind: 'spells' }>[],
  spells: readonly Spell5e[],
  matchesClass?: (spell: Spell5e, name: string) => boolean,
) {
  if (!steps.length) return true
  const matches = steps.map((step) =>
    createFeatSpellMatcher(step.chooseFilter, matchesClass, step.pool, step.requireUniquePrinting),
  )
  const candidates = spells.filter((spell) => matches.some((match) => match(spell)))
  const { selections } = assignSavedFeatSpells(
    steps,
    candidates.map(({ name, source }) => formatSpellReference(name, source)),
    buildSpellLookup(candidates),
    matchesClass,
  )
  return steps.every((step, index) => (selections[index]?.length ?? 0) >= step.count)
}

export function getCreatorFeatSetupStatus(
  character: Character,
  effective: Character,
  target: FeatOptionTarget,
  feat: Feat5e,
  feats: readonly Feat5e[],
  catalogs?: ClassChoiceFeatureCatalogs,
  lookups?: EntityLookupSet,
  effectiveAbilityScores?: AbilityScores,
) {
  const setup = getFeatSetupStatus(
    character,
    effective,
    target,
    feats,
    catalogs,
    lookups,
    effectiveAbilityScores,
  )
  if (
    !setup.complete ||
    !setup.options ||
    isAuthoredFeatSpellSetupTarget(character, target) ||
    isCoreFeatSpellSetupTarget(character, target, feat) ||
    isArcanaFeatCastingTarget(target) ||
    (target.classFeatChoiceId &&
      hasClassFeatSpellSetup(character, target.classFeatChoiceId, target.name, target.source))
  )
    return setup

  const steps = deriveFeatOptionSteps(feat)
  const spellSteps =
    setup.options.spellcastingClass && steps.some((step) => step.kind === 'spellcastingClass')
      ? deriveSpellStepsForClass(feat, setup.options.spellcastingClass)
      : steps.filter((step) => step.kind === 'spells')
  const count = spellSteps.reduce((total, step) => total + step.count, 0)
  return { ...setup, complete: (setup.options.spells?.length ?? 0) >= count }
}

export function hasReachableFeatSetup(
  character: Character,
  effective: Character,
  target: FeatOptionTarget,
  feat: Feat5e,
  rules: CreatorChoiceCatalog,
  lookups?: EntityLookupSet,
  effectiveAbilityScores?: AbilityScores,
) {
  const catalogs = lookups?.classChoiceFeatureCatalogs ?? {
    classFeatures: [],
    subclassFeatures: [],
    featOriginLookups: {
      racesByKey: buildRaceLookup(rules.races),
      backgroundsByKey: buildBackgroundLookup(rules.backgrounds),
    },
  }
  const fixedBackgroundSpells = isAuthoredFeatSpellSetupTarget(character, target)
  const arcanaCasting = isArcanaFeatCastingTarget(target)
  const coreSpellSetup = isCoreFeatSpellSetupTarget(character, target, feat)
  const setup = getCreatorFeatSetupStatus(
    character,
    effective,
    target,
    feat,
    rules.feats,
    catalogs,
    fixedBackgroundSpells ||
      arcanaCasting ||
      coreSpellSetup ||
      isRevisedWeaponMaster(target) ||
      getFeatOptionalFeatureKind(target) ||
      getDeclaredFeatOptionGroups(feat).length
      ? (lookups ?? {
          ...catalogs.featOriginLookups,
          classChoiceFeatureCatalogs: catalogs,
          spellsByKey: buildSpellLookup(rules.spells),
        })
      : undefined,
    effectiveAbilityScores,
  )
  if (!setup.sourceAvailable || setup.complete) return false
  const proficiency = hasAuditedFeatProficiencyTarget(target)
    ? getFeatProficiencyPickerPools(
        feat,
        effective,
        target,
        setup.options,
        {
          startingEquipmentItems: [...rules.items, ...rules.itemsBase],
        },
        buildToolSubtypeOptionsByKind(rules),
      )
    : undefined
  const additionalClassic = fixedBackgroundSpells && getClassicBackgroundSetupRule(feat)
  const coreRule = coreSpellSetup ? getCoreFeatSpellRule(feat) : undefined
  const inheritedList = coreRule?.kind === 'inherited-list' ? coreRule : undefined
  const alignmentList =
    coreRule?.kind === 'alignment-list' ? getAlignmentFeatSpellList(character, coreRule) : undefined
  if (coreRule?.kind === 'alignment-list' && !alignmentList) return false
  const steps = additionalClassic
    ? deriveClassicBackgroundSetupSteps(
        feat,
        getClassicRuneCount(character),
        additionalClassic.kind === 'moon' ? undefined : setup.options?.featVariant,
      )
    : fixedBackgroundSpells && target.grantVariant && isStrixhavenInitiate(feat.name, feat.source)
      ? deriveStrixhavenFeatSteps(feat, target.grantVariant)
      : deriveFeatOptionSteps(feat, getTotalCharacterLevel(character))
  const matchesClass = fixedBackgroundSpells
    ? (spell: Spell5e, name: string) => isClassicBackgroundSpellOption(character, spell, name)
    : arcanaCasting
      ? (spell: Spell5e, name: string) => isArcanaFeatSpellListOption(character, spell, name)
      : coreSpellSetup
        ? (spell: Spell5e, name: string) =>
            isCoreFeatSpellListOption(
              character,
              getCoreFeatSpellListAuthority(character, feat, coreRule),
              spell,
              name,
            )
        : undefined
  const fixedList =
    alignmentList?.label ??
    (target.fixedGrant ? getFixedSpellcastingClass(feat, target.grantVariant) : undefined)
  const skillPool = isSkilledFeatTarget(target)
    ? getSkilledSkillPool(character, effective, target, rules.feats)
    : ALL_SKILLS
  const skilledAuthority = isSkilledFeatTarget(target)
    ? getSkilledSkillAuthority(
        character,
        effective,
        target,
        rules.feats,
        undefined,
        getSkilledToolPool(target.source, buildToolSubtypeOptionsByKind(rules).tool),
      )
    : undefined
  const expertiseSkills = hasExpertiseChoice(feat)
    ? getFeatExpertiseSkillPool(
        character,
        effective,
        target,
        setup.options ?? {},
        rules.feats,
        catalogs,
      )
    : []
  const canGainExpertiseSkill = steps.some(
    (step) => step.kind === 'proficiency' && step.domain === 'skills' && step.count > 0,
  )
  return (
    canChooseFeatSpells(
      steps.filter((step) => step.kind === 'spells'),
      rules.spells,
      matchesClass,
    ) &&
    steps.every((step) => {
      switch (step.kind) {
        case 'spellListOwner':
          return (
            !!inheritedList &&
            getInheritedFeatSpellListSources(
              effective,
              inheritedList,
              lookups ?? {
                ...catalogs.featOriginLookups,
                classChoiceFeatureCatalogs: catalogs,
                featExpertiseFeats: rules.feats,
                spellsByKey: buildSpellLookup(rules.spells),
              },
              target,
            ).some(({ list }) =>
              canChooseFeatSpells(
                deriveSpellStepsForClass(feat, list.label).map((pick) => ({
                  ...pick,
                  kind: 'spells',
                })),
                rules.spells,
                matchesClass,
              ),
            )
          )
        case 'spellcastingClass':
          return step.classOptions.some(
            ({ name }) =>
              (!fixedBackgroundSpells || name === 'Cleric Spells') &&
              (!fixedList || name === fixedList) &&
              canChooseFeatSpells(
                deriveSpellStepsForClass(feat, name).map((pick) => ({ ...pick, kind: 'spells' })),
                rules.spells,
                matchesClass,
              ),
          )
        case 'proficiency': {
          if (step.includesTools)
            return (
              !!skilledAuthority &&
              skilledAuthority.pool.length + skilledAuthority.toolPool.length >= step.count
            )
          const pool =
            (step.domain === 'tools'
              ? proficiency?.tools
              : step.domain === 'weapons'
                ? proficiency?.weapons
                : undefined) ??
            step.optionPool ??
            (step.domain === 'languages'
              ? rules.languages.map(({ name }) => name)
              : step.domain === 'skills'
                ? skillPool
                : [])
          return (
            new Set(
              pool
                .map(normalizeKey)
                .filter(
                  (name) =>
                    (step.domain !== 'languages' || !isCommonLanguage(name)) &&
                    (step.domain !== 'skills' || skillPool.includes(name)),
                ),
            ).size >= step.count
          )
        }
        case 'optionalFeature':
          return (rules.optionalfeatures as OptionalFeatureLike[]).some((feature) =>
            getFeatureTypes(feature).includes(step.featureType),
          )
        case 'weaponMastery':
          return getRevisedWeaponMasterPool(effective, catalogs).length > 0
        case 'optionalFeatures':
          return (
            new Set(
              getFeatOptionalFeaturePool(effective, feat, catalogs, effectiveAbilityScores).map(
                ({ name }) => normalizeKey(name),
              ),
            ).size >= step.count
          )
        case 'maneuverAbility':
          return step.from.length > 0
        case 'featVariant':
          return step.options.some((variant) =>
            canChooseFeatSpells(
              deriveClassicBackgroundSetupSteps(
                feat,
                getClassicRuneCount(character),
                variant,
              ).filter((row) => row.kind === 'spells'),
              rules.spells,
              matchesClass,
            ),
          )
        case 'expertise':
          return expertiseSkills.length > 0 || canGainExpertiseSkill
        case 'abilityScore':
          return (proficiency?.abilities ?? step.from).length > 0
        default:
          return true
      }
    })
  )
}

export function getCreatorRacialSpellOptions(choice: RaceSpellChoice, spells: Spell5e[]): string[] {
  if (choice.pool) {
    const available = new Set(spells.map((spell) => getSpellReferenceKey(spell.name, spell.source)))
    return choice.pool.filter((reference) => available.has(getSpellReferenceKey(reference)))
  }
  return spells
    .filter(
      (spell) =>
        !choice.filter ||
        (spell.level === choice.filter.level &&
          (!choice.filter.classes.length ||
            choice.filter.classes.some((name) => isSpellOnClassList(spell, name)))),
    )
    .map((spell) => formatSpellReference(spell.name, spell.source))
}

function currentCreatorContext(draft: Character, authority: GameData) {
  return getCachedCharacterCalculationContext(
    draft,
    filterCharacterGameData(authority, {
      allowedSources: draft.allowedSources,
      originSystem: draft.originSystem,
      preferNewerPrintings: draft.variantRules?.preferNewerPrintings,
    }),
    authority.lookups,
  )
}

export function getCreatorRaceProficiencyReader(
  character: Character,
  laterOrigin: Character,
  feats: readonly Feat5e[],
  authority?: GameData | null,
) {
  if (authority === null) return (_domain: ProficiencyBlockDomain) => []
  if (authority) {
    const sameDraft = laterOrigin === character
    character = currentCreatorContext(character, authority).effectiveCharacter
    laterOrigin = sameDraft
      ? character
      : currentCreatorContext(laterOrigin, authority).effectiveCharacter
  }
  if (laterOrigin === character)
    return (domain: ProficiencyBlockDomain) => character.proficiencies[domain]
  const previousRaceFeatTags = getFeatSetupOwners(laterOrigin, feats)
    .filter((owner) => isCreatorFeatOwner(owner, laterOrigin, 'race'))
    .map(({ target }) => getFeatOptionSourceTag(target))
  return (domain: ProficiencyBlockDomain) => {
    const otherGrants = laterOrigin.proficiencies[domain].filter((name) => {
      const owners = laterOrigin.provenance.proficiencies[domain]?.[normalizeKey(name)]
      return (
        !owners?.length ||
        owners.some(
          (tag) =>
            !isSelectedRaceOwner(tag, character) &&
            !previousRaceFeatTags.some((feat) => isSameGrantSource(tag, feat)),
        )
      )
    })
    return [...character.proficiencies[domain], ...otherGrants]
  }
}

function getCurrentRaceEquipmentChoices(character: Character, rules: CreatorChoiceCatalog) {
  const { parentRace, subraceData } = resolveRaceReference(
    {
      name: character.race,
      source: character.raceSource,
      subraceName: character.subrace,
      subraceSource: character.subraceSource,
    },
    { racesByKey: buildRaceLookup(rules.races) },
  )
  if (!parentRace || parentRace.sourceIdentityConflict || subraceData?.sourceIdentityConflict)
    return []
  if (character.subrace && !subraceData) return []
  const { race, subrace } = normalizeRaceSelectionForOriginSystem(
    parentRace,
    subraceData,
    character.originSystem,
  )
  if (!race) return []
  return applyRaceGrants(
    race,
    subrace,
    emptyProvenance(),
    (domain, fromFilter) => resolveRaceGrantFilterOptions(domain, fromFilter, rules),
    0,
    { suppressAbilityGrants: true, suppressLanguageGrants: true },
  ).choices.filter(({ domain }) => domain === 'armor' || domain === 'weapons')
}

export function getCreatorChoiceGroups(
  character: Character,
  rules: CreatorChoiceCatalog,
  scope: CreatorChoiceScope,
  {
    effective = character,
    exactChoiceId,
    retainedToolPools,
    authority,
    lookups,
    effectiveAbilityScores,
  }: {
    effective?: Character
    lookups?: EntityLookupSet
    effectiveAbilityScores?: AbilityScores
    exactChoiceId?: string
    retainedToolPools?: ToolProficiencyPools
    authority?: GameData
  } = {},
) {
  const currentContext = authority ? currentCreatorContext(character, authority) : undefined
  const effectiveContext = authority
    ? effective === character
      ? currentContext
      : currentCreatorContext(effective, authority)
    : undefined
  const currentEffective = currentContext?.effectiveCharacter ?? character
  effective = effectiveContext?.effectiveCharacter ?? effective
  const isRace = scope === 'race'
  const setupContext = isRace ? currentContext : effectiveContext
  const setupLookups = setupContext?.lookups.primary ?? lookups
  const setupAbilityScores = setupContext?.abilityScores.total ?? effectiveAbilityScores
  const scopedChoices = character.provenance.choices.filter(
    (choice) =>
      (exactChoiceId === undefined
        ? isCreatorChoiceOwner(choice.sourceTag, character, scope) ||
          (scope === 'background' && is2024OriginLanguageChoice(choice))
        : choice.id === exactChoiceId) &&
      choice.chooseCount > 0 &&
      ['feats', 'skills', 'languages', 'tools', 'armor', 'weapons'].includes(choice.domain),
  )
  const toolPools = buildToolSubtypeOptionsByKind(rules)
  const currentProficiencies = isRace
    ? getCreatorRaceProficiencyReader(currentEffective, effective, rules.feats)
    : (domain: ProficiencyBlockDomain) => effective.proficiencies[domain]
  const tools = buildToolChoiceSlots({
    choices: scopedChoices,
    selectedTools: currentProficiencies('tools'),
    toolSubtypeOptionsByKind: toolPools,
    retainedToolSubtypeOptionsByKind: retainedToolPools,
  })
  const toolOptionsForReplacement = (choice: ChoiceRecord, previous: string) =>
    buildToolChoiceSlots({
      choices: [{ ...choice, selected: choice.selected.filter((name) => name !== previous) }],
      selectedTools: currentProficiencies('tools'),
      toolSubtypeOptionsByKind: toolPools,
      retainedToolSubtypeOptionsByKind: retainedToolPools,
    })[0]?.options ?? []
  const proficiencyOptions = new Map<string, string[]>()
  const conflictingProficiencies = new Map<
    string,
    {
      domain: ProficiencyBlockDomain
      grants: Map<string, SourceTag>
      options: string[]
      toolChoice?: ChoiceRecord
    }
  >()
  const currentWeapons = scopedChoices.some(({ domain }) => domain === 'weapons')
    ? new Set(getCurrentWeaponProficiencies(effective, rules.classes).map(normalizeKey))
    : undefined
  const equipment = new Map<string, Item5e[]>()
  const equipmentChoices =
    isRace && scopedChoices.some(({ domain }) => domain === 'weapons' || domain === 'armor')
      ? new Map(
          getCurrentRaceEquipmentChoices(character, rules).map((choice) => [choice.id, choice]),
        )
      : undefined
  if (currentWeapons || scopedChoices.some(({ domain }) => domain === 'armor')) {
    for (const item of [...rules.itemsBase, ...rules.items]) {
      const key = normalizeKey(item.name)
      const printings = equipment.get(key)
      if (printings) printings.push(item)
      else equipment.set(key, [item])
    }
  }
  const choices = scopedChoices.filter((choice) => {
    const { id, domain } = choice
    if (domain === 'feats') {
      return (
        choice.selected.length > 0 ||
        resolveCurrentOriginFeatChoicePool(
          rules.feats,
          choice,
          character,
          rules.backgrounds,
          rules.races,
        ).eligibleFeats.length > 0
      )
    }
    if (
      domain !== 'skills' &&
      domain !== 'languages' &&
      domain !== 'tools' &&
      domain !== 'armor' &&
      domain !== 'weapons'
    )
      return false
    const pool =
      domain === 'tools'
        ? (tools.find((slot) => slot.id === id)?.options ?? [])
        : equipmentChoices && (domain === 'armor' || domain === 'weapons')
          ? (equipmentChoices.get(id)?.optionPool ?? [])
          : choice.optionPool.length
            ? choice.optionPool
            : domain === 'skills'
              ? ALL_SKILLS
              : []
    const current = currentProficiencies(domain)
    const owned = new Set([...current, ...choice.selected].map(normalizeKey))
    const covers = (proficiencies: string[], name: string) => {
      if (domain !== 'armor' && domain !== 'weapons') return false
      const printings = equipment.get(normalizeKey(name))
      return (
        printings?.every((item) => {
          if (item.sourceIdentityConflict) return false
          if (domain === 'weapons')
            return isProficientWithWeapon(
              proficiencies.filter((value) => currentWeapons?.has(normalizeKey(value))),
              item,
            )
          const category = getNormalizedItemTraits(item).armorCategory
          return category !== 'none' && hasArmorProficiency(proficiencies, category)
        }) ?? false
      )
    }
    const options =
      domain === 'languages'
        ? getLanguageChoiceOptions(character, choice, rules, current)
        : [...new Set(pool)].filter(
            (name) => !owned.has(normalizeKey(name)) && !covers(current, name),
          )
    proficiencyOptions.set(id, options)
    const grants = new Map<string, SourceTag>()
    const ledger = effective.provenance.proficiencies[domain]
    const independentFixedGrant = (tag: SourceTag) =>
      tag.grantType === 'fixed' && !isSameGrantSource(tag, choice.sourceTag)
    for (const name of choice.selected) {
      const grant =
        ledger[normalizeKey(name)]?.find(independentFixedGrant) ??
        Object.entries(ledger)
          .find(([key, tags]) => tags.some(independentFixedGrant) && covers([key], name))?.[1]
          .find(independentFixedGrant)
      if (grant) grants.set(name, grant)
    }
    if (grants.size) {
      const toolChoice =
        domain === 'tools'
          ? { ...choice, selected: choice.selected.filter((name) => !grants.has(name)) }
          : undefined
      const replacements = toolChoice
        ? (buildToolChoiceSlots({
            choices: [toolChoice],
            selectedTools: currentProficiencies('tools'),
            toolSubtypeOptionsByKind: toolPools,
            retainedToolSubtypeOptionsByKind: retainedToolPools,
          })[0]?.options ?? [])
        : options
      conflictingProficiencies.set(id, { domain, grants, options: replacements, toolChoice })
    }
    return choice.selected.length > 0 || options.length > 0
  })
  const racialProfiles =
    isRace && exactChoiceId === undefined
      ? character.spells.spellProfiles.filter(
          (profile) =>
            profile.type === 'racial' &&
            (profile.racial?.mode === 'alternative' ||
              profile.choices?.some(
                (choice) =>
                  choice.selected.length > 0 ||
                  getCreatorRacialSpellOptions(choice, rules.spells).length > 0,
              ) ||
              (!!profile.racial?.suite && !!profile.castingAbilityOptions?.length)),
        )
      : []
  const featOwners = exactChoiceId === undefined ? getFeatSetupOwners(character, rules.feats) : []
  const featOverlaps = getCreatorFeatOverlaps(
    featOwners,
    character,
    effective,
    rules,
    scope,
    currentProficiencies,
  )
  const fixedFeatOwners = featOwners.filter(
    ({ target, data, provider }) =>
      target.fixedGrant &&
      data &&
      hasFeatOptions(data, isAuthoredFeatSpellSetupTarget(character, target)) &&
      !!provider &&
      isCreatorChoiceOwner(provider, character, scope),
  )
  const pendingChoices = new Set<string>()
  const pendingFixedFeats = new Set<string>()
  for (const choice of choices) {
    if (choice.domain !== 'feats') {
      if (
        conflictingProficiencies.get(choice.id)?.options.length ||
        (choice.selected.length < choice.chooseCount && proficiencyOptions.get(choice.id)?.length)
      )
        pendingChoices.add(choice.id)
      continue
    }
    const selected = getFeatChoiceSelectedRefs(choice)
    if (selected.length === 0) {
      pendingChoices.add(choice.id)
      continue
    }
    if (
      selected.some((feat) => {
        const data = rules.feats.find(
          (row) => getFeatSelectionKey(row) === getFeatSelectionKey(feat),
        )
        if (!data || !hasFeatOptions(data)) return false
        return hasReachableFeatSetup(
          character,
          isRace ? currentEffective : effective,
          { ...feat, provenanceChoiceId: choice.id },
          data,
          rules,
          setupLookups,
          setupAbilityScores,
        )
      })
    )
      pendingChoices.add(choice.id)
  }
  for (const owner of fixedFeatOwners) {
    if (
      owner.data &&
      hasReachableFeatSetup(
        character,
        isRace ? currentEffective : effective,
        owner.target,
        owner.data,
        rules,
        setupLookups,
        setupAbilityScores,
      )
    )
      pendingFixedFeats.add(owner.focusKey)
  }
  return {
    choices,
    racialProfiles,
    fixedFeatOwners,
    proficiencyOptions,
    toolOptionsForReplacement,
    conflictingProficiencies,
    featOverlaps,
    toolPools,
    pendingChoices,
    pendingFixedFeats,
  }
}
