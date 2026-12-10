import { optionalDeclarationObject as record } from '@/lib/5etools/optionalClassDeclarationStructure'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { toClassProfileId } from '@/lib/calculations/spellProfiles.constants'
import type { CompanionCoverAssignment } from '@/lib/schema/companionCoverIds'
import {
  type BattleFamiliarSetup,
  type CompanionSpellSetup,
  MANUAL_COMPANION_TYPES,
} from '@/lib/schema/customCompanionSchema'
import type { Class5e, Creature5e } from '@/types/5etools'
import type {
  Character,
  CharacterCompanionDetails,
  CharacterCustomCompanion,
  OriginSystem,
} from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getClassChoiceDeclaration } from './classChoiceIdentity'
import { resolveCompanionCreature } from './companionBestiary'
import { companionGrantId, companionGrantKey, getChoiceCompanionIds } from './companionIdentity'
import { getCompanionPreset } from './companionPresets'
import { applyManualCompanionRules, companionSourceRule } from './companionRules'
import { getCompanionSelectionStates, isRegisteredCompanionSelection } from './companionSelections'
import {
  companionSpellBondKind,
  getCompanionSpellSheetRoutes,
  resolveSpellCompanionSheet,
  uniqueCompanionSpellBond,
} from './companionSpellSheets'
import { getCharacterCompanionStats } from './companionStats'
import {
  applyFamiliarBenefits,
  getFamiliarBenefits,
  getFamiliarResistanceValues,
  withFamiliarAttackRule,
} from './familiarCompanionRules'
import { getFeatureOptionSelectionStates } from './featureOptionSelections'
import { applyManualCompanionStats, getCompanionFixedSkillTotals } from './manualCompanionStats'
import { applyDrakeSheetRules, getRangerCompanion } from './rangerCompanion'
import {
  applyReanimatedCompanionRules,
  getCompanionModificationProgress,
} from './reanimatedCompanion'
import { projectCompanionSummon } from './summonCompanionForms'
import { getSubclassCompanions } from './tceCompanions'
import {
  getWildCompanionFormId,
  getWildCompanionReferences,
  setWildCompanionForm,
} from './wildCompanion'

export function getCompanionRows(
  character: Character,
  classes: readonly Class5e[],
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  options?: { includeUnavailableAdoptions?: boolean },
) {
  return getCompanionSelectionStates(character, classes, catalogs, options).map((state) => {
    const { selection, family, creature, classicRangerLevel, featureName } = state
    const option = selection.selected[0]
    const { id, profileId } = getChoiceCompanionIds(selection)
    const beastMaster =
      selection.subclassName?.trim().toLowerCase() === 'beast master' &&
      isRegisteredCompanionSelection(selection)
    const form = character.companionDetails?.[id]
    const profile = character.companionDetails?.[profileId]
    const details = profile ? { ...profile, overrides: form?.overrides } : form
    const baseName = family?.family.name ?? creature?.name ?? option.name
    return {
      kind: 'choice' as const,
      id,
      profileId,
      beastMaster,
      label: selection.subclassName ?? selection.label,
      featureName,
      baseName,
      name: details?.name ?? baseName,
      notes: details?.notes,
      details,
      overrides: details?.overrides,
      selection,
      choice: state.choice,
      source: family?.source.source ?? creature?.source ?? option.source,
      featureSource:
        (state.choice &&
          getClassChoiceDeclaration(state.choice)?.target?.split('|').pop()?.toUpperCase()) ??
        state.choice?.owner.featureSource ??
        (classicRangerLevel ? 'PHB' : undefined),
      className: selection.className,
      classSource: selection.classSource,
      creature,
      classicRangerLevel,
    }
  })
}

function getManualCompanionRuleset(origin: OriginSystem, override?: OriginSystem) {
  return origin === '2014' ? '2014' : (override ?? origin)
}

/** A manual entry is independent of player-character class rules. */
export function getManualCompanionRow(
  custom: CharacterCustomCompanion,
  originSystem: OriginSystem,
  creatures?: readonly Creature5e[],
  calculation?: CharacterCalculationContext,
) {
  const preset = custom.preset ? getCompanionPreset(custom.preset) : undefined
  const spellSheet = resolveSpellCompanionSheet(custom, calculation, creatures)
  const base = custom.spellSetup
    ? spellSheet?.creature
    : (preset?.creature ?? resolveCompanionCreature(custom.bestiary, creatures))
  const stats =
    (custom.bestiary || custom.spellSetup) && !base
      ? undefined
      : applyManualCompanionStats(
          {
            ...base,
            name: base?.name ?? custom.name,
            source: base?.source ?? 'Custom companion',
          },
          custom,
        )
  const creature = stats && applyManualCompanionRules(stats, custom)
  const rulesBasis = custom.rulesBasis ?? custom.statistics?.ruleset
  return {
    kind: 'manual' as const,
    id: `custom:${custom.id}`,
    name: custom.name,
    notes: custom.notes,
    baseName: base?.name ?? custom.bestiary?.name ?? custom.name,
    source: preset?.sourceLabel ?? custom.bestiary?.source ?? creature?.source,
    creature,
    custom,
    casting: spellSheet?.casting,
    sourceLinks: spellSheet?.creature.trait?.flatMap((rule) =>
      'companionSource' in rule && typeof rule.companionSource === 'string'
        ? [rule.companionSource]
        : [],
    ),
    representedCreatures: spellSheet?.representedCreatures,
    referenceOnly:
      custom.spellSetup &&
      ['battleFamiliar', 'summon', 'createUndead', 'createMagen'].includes(
        companionSpellBondKind(custom.spellSetup.spell) ?? '',
      ),
    startingTemporaryHp: spellSheet?.startingTemporaryHp,
    spellLevelBond: spellSheet?.spellLevelBond,
    explicitSkillTotals: getCompanionFixedSkillTotals(custom.statistics),
    currentHp: custom.statistics?.currentHp,
    temporaryHp: custom.statistics?.temporaryHp,
    ruleset: custom.spellSetup
      ? (rulesBasis ?? originSystem)
      : getManualCompanionRuleset(originSystem, rulesBasis),
    manualCompanionType: MANUAL_COMPANION_TYPES[custom.companionType ?? 'custom'],
  }
}

/** Project the current character once for management and for the printable supplements. */
function getRosterRows(
  character: Character,
  classes: readonly Class5e[],
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  calculation?: CharacterCalculationContext,
) {
  const drake = getRangerCompanion(character, catalogs)
  const background = calculation?.background
  const retainers =
    background?.source === 'PHB' &&
    background.name === 'Variant Noble (Retainers)' &&
    background.entries
      ?.map(record)
      .find((feature) => feature.name === 'Feature: Retainers' && Array.isArray(feature.entries))
  const retainerGrants = retainers
    ? Array.from({ length: 3 }, (_, index) => {
        const base = getCompanionPreset('2014:commoner').creature
        return {
          kind: 'feature' as const,
          target: `background|variant noble (retainers)|phb|${index + 1}`,
          name: `Retainer ${index + 1}`,
          source: 'PHB',
          featureName: 'Retainers',
          className: 'Background',
          classSource: 'PHB',
          subclassName: 'Noble Retainers',
          subclassSource: 'PHB',
          creature: {
            ...base,
            action: undefined,
            trait: [
              ...(base.trait ?? []),
              companionSourceRule('Retainers', retainers.entries as unknown[]),
            ],
          },
        }
      })
    : []
  const infusionGrants = character.classProgression.some(
    ({ name, source }) => name === 'Artificer' && source === 'TCE',
  )
    ? getFeatureOptionSelectionStates(character, classes, catalogs).flatMap(
        ({ owner, choice, details }) => {
          if (
            owner?.name !== 'Artificer' ||
            owner.source !== 'TCE' ||
            !choice?.optionFilter?.featureTypes?.includes('AI')
          )
            return []
          const infusion = details.find(
            ({ available, name, source }) =>
              available && name === 'Homunculus Servant' && source === 'TCE',
          )
          if (!infusion) return []
          const base = resolveCompanionCreature(
            { name: infusion.name, source: 'TCE' },
            catalogs?.creatures,
          )
          return [
            {
              kind: 'feature' as const,
              target: 'infusion|artificer|tce|homunculus servant',
              name: infusion.name,
              source: 'TCE',
              featureName: infusion.name,
              className: owner.name,
              classSource: owner.source,
              subclassName: 'Homunculus Servant Infusion',
              subclassSource: owner.source,
              creature: base && {
                ...base,
                trait: [
                  ...(base.trait ?? []),
                  companionSourceRule('Infusion requirements', infusion.entries),
                ],
              },
            },
          ]
        },
      )
    : []
  const wildCompanions = getWildCompanionReferences(character, catalogs).map((wildForm) => ({
    kind: 'reference' as const,
    target: wildForm.target,
    name: `Wild Companion (${wildForm.reference?.name ?? wildForm.defaultCreature.name})`,
    source: wildForm.reference?.source ?? wildForm.defaultCreature.source,
    featureName: 'Wild Companion',
    className: 'Druid',
    classSource: wildForm.classSource,
    subclassName: 'Wild Companion',
    subclassSource: wildForm.source,
    creature: wildForm.creature,
    wildForm,
  }))
  const familiar =
    calculation &&
    wildCompanions.some(({ wildForm }) => wildForm.source === 'XPHB' && wildForm.declaration)
      ? getFamiliarBenefits(character, calculation.lookups.primary)
      : undefined
  const grants = [
    ...(drake ? [drake] : []),
    ...getSubclassCompanions(character, catalogs),
    ...retainerGrants,
    ...infusionGrants,
    ...wildCompanions,
  ].map((grant) => {
    const { target: _target, subclassName, subclassSource, ...row } = grant
    const grantKey = companionGrantKey(grant)
    const wildForm = 'wildForm' in row ? row.wildForm : undefined
    const id = companionGrantId(grantKey, row, wildForm ? 'wild-companion-profile' : undefined)
    const formId = wildForm
      ? JSON.stringify([...grantKey, getWildCompanionFormId(wildForm.reference)])
      : id
    const profileDetails = character.companionDetails?.[id]
    const formOverrides = character.companionDetails?.[formId]?.overrides
    const details =
      profileDetails || formOverrides ? { ...profileDetails, overrides: formOverrides } : undefined
    const referenceDetailsPrefix = wildForm
      ? `${JSON.stringify(grantKey).slice(0, -1)},`
      : undefined
    const hasReferenceSetup =
      row.kind === 'reference' &&
      (Boolean(character.companionCovers?.[id]) ||
        Object.keys(character.companionDetails ?? {}).some(
          (key) => key === id || (referenceDetailsPrefix && key.startsWith(referenceDetailsPrefix)),
        ))
    const reanimation =
      'reanimation' in row && row.reanimation && row.creature
        ? { base: row.creature, rules: row.reanimation }
        : undefined
    const drakeSheet =
      row.creature && 'drakeRules' in row && row.drakeRules
        ? { base: row.creature, rules: row.drakeRules }
        : undefined
    const wildSpell =
      wildForm?.source === 'XPHB' && wildForm.declaration
        ? getWildFamiliarSetup(details?.familiarOptions)
        : undefined
    const wildCasting = calculation?.classCasting.details.find(
      ({ className, classSource }) =>
        className === 'Druid' && classSource === wildForm?.classSource,
    )
    return {
      ...row,
      creature: drakeSheet
        ? applyDrakeSheetRules(drakeSheet.base, drakeSheet.rules, details?.drakeEssence)
        : reanimation
          ? applyReanimatedCompanionRules(
              reanimation.base,
              reanimation.rules,
              details?.referenceOptions ?? [],
            )
          : wildSpell && row.creature && familiar
            ? applyFamiliarBenefits(
                row.creature,
                wildSpell,
                character,
                familiar,
                wildCasting?.spellSaveDC,
              )
            : row.creature,
      drakeSheet,
      reanimation,
      flyMatchesWalk: 'flyMatchesWalk' in row ? row.flyMatchesWalk === true : undefined,
      id,
      wildForm,
      formId,
      referenceDetailsPrefix,
      hasReferenceSetup,
      label: subclassName,
      featureSource:
        'featureSource' in row && typeof row.featureSource === 'string'
          ? row.featureSource
          : subclassSource,
      baseName: row.name,
      name: details?.name ?? row.name,
      notes: details?.notes,
      details,
      overrides: details?.overrides,
    }
  })
  const rows = [
    ...getCompanionRows(character, classes, catalogs, { includeUnavailableAdoptions: true }),
    ...grants,
    ...(character.customCompanions ?? []).map((custom) =>
      getManualCompanionRow(custom, character.originSystem, catalogs?.creatures, calculation),
    ),
  ]
  return { managed: rows, unavailable: rows.filter((row) => !row.creature).map((row) => row.name) }
}

type CompanionRosterRows = ReturnType<typeof getRosterRows>

export const getCharacterCompanionRoster = getRosterRows

export function getCompanionExportCandidates(
  roster: CompanionRosterRows,
  calculation?: CharacterCalculationContext,
) {
  return roster.managed.flatMap((row) => {
    if (!row.creature) return []
    const setup = getBattleFamiliarSetup(row)
    const empowered = calculation && setup && getEmpoweredFamiliarRow(row, setup, calculation)
    const semblance =
      calculation &&
      row.kind !== 'manual' &&
      getVestigeSemblanceRow(row, row.details?.semblanceForm, calculation)
    const alternate = empowered
      ? { ...empowered, excludedFromAutomaticPdf: setup?.printInPdf === false }
      : semblance
    return alternate ? [row, alternate] : [row]
  })
}

export type RosterCompanion = CompanionRosterRows['managed'][number]

export function needsCompanionSetup(companion: RosterCompanion) {
  if (companion.kind !== 'reference' || !companion.reanimation) return false
  const { selected, required } = getCompanionModificationProgress(
    companion.reanimation.rules,
    companion.details?.referenceOptions,
  )
  return selected.length < required
}

export function getWildFamiliarSetup(
  familiarOptions?: CompanionSpellSetup['familiarOptions'],
): CompanionSpellSetup {
  return {
    spell: { name: 'Find Familiar', source: 'XPHB' },
    profileId: toClassProfileId('Druid', 'XPHB'),
    level: 1,
    spirit: 'fey',
    familiarOptions,
  }
}

export function canEmpowerFamiliar(row: RosterCompanion) {
  return row.kind === 'manual'
    ? row.custom.spellSetup?.spell.name === 'Find Familiar' &&
        row.custom.spellSetup.spell.source === 'XPHB'
    : row.kind === 'reference' && row.wildForm?.source === 'XPHB' && !!row.wildForm.declaration
}

export function getNewCompanionSpellSheetRoutes(
  calculation: CharacterCalculationContext,
  companions: readonly RosterCompanion[] = getCalculatedCompanionRoster(calculation).managed,
  routes: Readonly<ReturnType<typeof getCompanionSpellSheetRoutes>> = getCompanionSpellSheetRoutes(
    calculation,
  ),
) {
  const configured = new Set<string>()
  for (const row of companions) {
    if (row.kind === 'manual' && row.custom.spellSetup) {
      const bond = uniqueCompanionSpellBond(row.custom.spellSetup.spell)
      if (bond) configured.add(bond)
    }
    if ((row.creature && canEmpowerFamiliar(row)) || getBattleFamiliarSetup(row))
      configured.add('battleFamiliar')
  }
  return routes.filter(({ spell }) => {
    const bond = uniqueCompanionSpellBond(spell)
    return !bond || !configured.has(bond)
  })
}

export function getBattleFamiliarSetup(row: RosterCompanion) {
  return row.kind === 'manual' ? row.custom.battleFamiliar : row.details?.battleFamiliar
}

export function getEmpoweredFamiliarRow(
  base: RosterCompanion,
  setup: BattleFamiliarSetup,
  calculation: CharacterCalculationContext,
) {
  if (!canEmpowerFamiliar(base) || !base.creature) return
  const creatureCatalog = calculation.lookups.primary.classChoiceFeatureCatalogs?.creatures
  const spell = {
    id: 'empowered',
    name: base.name,
    notes: base.notes,
    size: 'M' as const,
    companionType: 'familiar' as const,
    spellSetup: setup,
  }
  if (companionSpellBondKind(setup.spell) !== 'battleFamiliar') return
  const battle = getManualCompanionRow(
    spell,
    calculation.character.originSystem,
    creatureCatalog,
    calculation,
  )
  const battleCreature = battle.creature
  if (!battleCreature) return
  const baseStats = getCharacterCompanionStats(base, calculation)
  const baseCreature = baseStats.creature
  if (!baseCreature) return
  const retainedNames = new Set([
    'Find Familiar · XPHB',
    'Wild Companion',
    'Undead Familiar',
    'Pact of the Chain',
    'Investment of the Chain Master',
    'Fortified Familiar',
    'Helpful Friend',
    'Phase Walk',
    'Energy Pulse',
    'Elemental Resistance',
    'Energy Resistance',
    'Healing Beacon',
    'Intercept Attack',
  ])
  const sourceFamiliar =
    base.kind === 'manual'
      ? resolveSpellCompanionSheet(base.custom, calculation, creatureCatalog)?.creature
      : base.creature
  const retained =
    sourceFamiliar?.trait
      ?.filter(({ name }) => !!name && retainedNames.has(name))
      .map((rule) => ({
        ...rule,
        entries: rule.entries?.map((entry) => withFamiliarAttackRule(entry, true)),
      })) ?? []
  const baseSpell =
    base.kind === 'manual'
      ? base.custom.spellSetup
      : getWildFamiliarSetup(base.details?.familiarOptions)
  const resistance = baseSpell
    ? getFamiliarResistanceValues(
        baseSpell,
        getFamiliarBenefits(calculation.character, calculation.lookups.primary),
      )
    : []
  return {
    ...battle,
    id: `battle:${base.id}`,
    referenceOf: base.id,
    referenceOnly: true,
    overrides: setup.overrides,
    name: base.name,
    currentHp:
      typeof baseStats.sheetHp.currentHp === 'number'
        ? baseStats.sheetHp.currentHp
        : Number(baseStats.sheetHp.currentHp) || undefined,
    temporaryHp: battleCreature.hp?.average,
    creature: {
      ...battleCreature,
      type: baseCreature.type,
      alignment: baseCreature.alignment,
      ...(resistance.length && {
        resist: [
          ...(battleCreature.resist ?? []),
          ...new Set(resistance.filter((damage) => !battleCreature.resist?.includes(damage))),
        ],
      }),
      hp: { ...baseCreature.hp, formula: baseStats.hitDice || baseCreature.hp?.formula },
      trait: [
        ...retained.filter(
          ({ name }) => !battleCreature.trait?.some((trait) => trait.name === name),
        ),
        ...(battleCreature.trait ?? []),
      ],
    },
  }
}

export function getVestigeSemblanceRow(
  base: RosterCompanion,
  selection: string | undefined,
  calculation: CharacterCalculationContext,
) {
  if (base.kind !== 'feature' || !base.creature || !('semblance' in base) || !base.semblance) return
  const form = base.semblance.forms.find(({ label }) => label === selection)
  if (!form) return
  const baseStats = getCharacterCompanionStats(base, calculation)
  const source = baseStats.creature
  if (!source) return
  const spirit = projectCompanionSummon(form, base.semblance.level)
  const divinePower = source.bonus?.filter(({ name }) => name?.startsWith('Divine Power'))
  return {
    ...base,
    kind: 'reference' as const,
    id: `semblance:${base.id}`,
    referenceOf: base.id,
    featureName: 'Semblance of Life',
    overrides: undefined,
    startingTemporaryHp: spirit.hp?.average,
    currentHp:
      typeof baseStats.sheetHp.currentHp === 'number' ? baseStats.sheetHp.currentHp : undefined,
    creature: {
      ...spirit,
      hp: {
        ...source.hp,
        average: Number(baseStats.maxHp) || source.hp?.average,
        formula: baseStats.hitDice || source.hp?.formula,
      },
      bonus: [...(spirit.bonus ?? []), ...(divinePower ?? [])],
      trait: [...(spirit.trait ?? []), ...base.semblance.rules],
    },
  }
}

export function getCompanionCoverAssignment(character: Character, companion: RosterCompanion) {
  if (companion.kind !== 'choice') return character.companionCovers?.[companion.id]
  return (
    character.companionCovers?.[companion.profileId] ??
    (character.companionDetails?.[companion.profileId]?.isProfile
      ? undefined
      : character.companionCovers?.[companion.id])
  )
}

export function getCalculatedCompanionRoster(
  calculation: CharacterCalculationContext,
  character = calculation.character,
) {
  const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
  return getCharacterCompanionRoster(
    character,
    catalogs?.classes ?? calculation.classChoices.classes,
    catalogs,
    calculation,
  )
}

export function resolveWildCompanionChange(
  calculation: CharacterCalculationContext,
  character: Character,
  id: string,
  source: 'TCE' | 'XPHB',
  reference: Parameters<typeof setWildCompanionForm>[3],
) {
  const wildCompanionForms = setWildCompanionForm(
    character,
    calculation.lookups.primary.classChoiceFeatureCatalogs,
    source,
    reference,
  )
  const row = getCalculatedCompanionRoster(calculation, {
    ...character,
    wildCompanionForms,
  }).managed.find((item) => item.id === id && item.kind === 'reference')
  if (row?.kind !== 'reference' || !row.creature)
    throw new RangeError('The Wild Companion form is unavailable.')
  return { row, wildCompanionForms }
}

export function updateCompanionDetails(
  current: Character['companionDetails'],
  id: string,
  input: CharacterCompanionDetails,
): Character['companionDetails'] {
  const name = input.name?.trim()
  const notes = input.notes?.trim()
  const next = { ...current }
  const {
    overrides,
    drakeEssence,
    isProfile,
    referenceOptions,
    battleFamiliar,
    familiarOptions,
    semblanceForm,
  } = input
  if (
    name ||
    notes ||
    overrides ||
    drakeEssence ||
    isProfile ||
    referenceOptions?.length ||
    battleFamiliar ||
    familiarOptions ||
    semblanceForm
  ) {
    next[id] = {
      ...(name && { name }),
      ...(notes && { notes }),
      ...(overrides && { overrides }),
      ...(drakeEssence && { drakeEssence }),
      ...(isProfile && { isProfile }),
      ...(referenceOptions?.length && { referenceOptions }),
      ...(battleFamiliar && { battleFamiliar }),
      ...(familiarOptions && { familiarOptions }),
      ...(semblanceForm && { semblanceForm }),
    }
  } else delete next[id]
  return Object.keys(next).length ? next : undefined
}

export function updateCompanionCover(
  current: Character['companionCovers'],
  id: string,
  cover?: CompanionCoverAssignment,
): Character['companionCovers'] {
  if (current?.[id] === cover) return current

  const next = { ...current }
  if (cover) next[id] = cover
  else delete next[id]
  return Object.keys(next).length ? next : undefined
}
