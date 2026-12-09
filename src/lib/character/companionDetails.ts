import { getEarnedDirectClassFeature } from '@/lib/5etools/earnedClassFeatureSource'
import { optionalDeclarationObject as record } from '@/lib/5etools/optionalClassDeclarationStructure'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getNumericCreatureArmorClass } from '@/lib/calculations/classicCompanion'
import { getProficiencyBonus } from '@/lib/calculations/gameRules'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import type { CompanionCoverAssignment } from '@/lib/schema/companionCoverIds'
import {
  type CompanionScaleInput,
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
import {
  getClassChoiceDeclaration,
  getClassChoiceOptionKey,
  getFeatureOwnerKey,
} from './classChoiceIdentity'
import { resolveCompanionCreature } from './companionBestiary'
import { getChoiceCompanionIds } from './companionIdentity'
import { getCompanionPreset } from './companionPresets'
import { applyManualCompanionRules } from './companionRules'
import { getCompanionSelectionStates, isRegisteredCompanionSelection } from './companionSelections'
import { resolveSpellCompanionSheet } from './companionSpellSheets'
import { getFeatureOptionSelectionStates } from './featureOptionSelections'
import { applyManualCompanionStats } from './manualCompanionStats'
import { createOptionalClassFeatureActivity } from './optionalClassFeatureActivity'
import { applyDrakeSheetRules, getRangerCompanion } from './rangerCompanion'
import { getSubclassCompanions } from './tceCompanions'

export function getCompanionRows(
  character: Character,
  classes: readonly Class5e[],
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  options?: { includeUnavailableAdoptions?: boolean },
) {
  return getCompanionSelectionStates(character, classes, catalogs, options).map((state) => {
    const { selection, family, creature, classicRangerLevel } = state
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
  const scaling = custom.statistics?.ownerScaling
  const level = calculation && getTotalCharacterLevel(calculation.character)
  function input(link: CompanionScaleInput | undefined) {
    if (!level || !calculation || link === undefined) return
    if (link === 'character-level') return level
    if (link === 'proficiency') return getProficiencyBonus(level)
    const owners = calculation.character.classProgression.filter(
      ({ name, source }) => name === link.name && source === link.source,
    )
    if (owners.length !== 1) return
    if (link.input === 'class-level') return owners[0].levels
    const casting = calculation.classCasting.details.find(
      ({ className, classSource }) => className === link.name && classSource === link.source,
    )
    if (link.input === 'spell-attack') return casting?.spellAttackBonus ?? undefined
    if (link.input === 'spell-save') return casting?.spellSaveDC ?? undefined
    return casting?.spellcastingAbility
      ? calculation.abilityScores.modifiers[casting.spellcastingAbility]
      : undefined
  }
  const hpBonus = input(scaling?.maxHp)
  const acBonus = input(scaling?.armorClass)
  const speedBonus = input(scaling?.walkingSpeed)
  const stats =
    (custom.bestiary || custom.spellSetup) && !base
      ? undefined
      : applyManualCompanionStats(
          {
            ...base,
            name: base?.name ?? custom.name,
            source: base?.source ?? 'Custom companion',
            ...(hpBonus !== undefined && {
              hp: { ...base?.hp, average: Math.max(0, (base?.hp?.average ?? 0) + hpBonus) },
            }),
            ...(acBonus !== undefined && {
              ac: [Math.max(0, (getNumericCreatureArmorClass(base?.ac?.[0]) ?? 0) + acBonus)],
            }),
            ...(speedBonus !== undefined && {
              speed: {
                ...base?.speed,
                walk: Math.max(
                  0,
                  (typeof base?.speed?.walk === 'number' ? base.speed.walk : 0) + speedBonus,
                ),
              },
            }),
          },
          custom,
        )
  const creature = stats && applyManualCompanionRules(stats, custom)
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
    spellLevelBond: spellSheet?.spellLevelBond,
    explicitSkillTotals: custom.statistics?.skills,
    currentHp: custom.statistics?.currentHp,
    temporaryHp: custom.statistics?.temporaryHp,
    ruleset: custom.rulesBasis ?? custom.statistics?.ruleset ?? originSystem,
    manualCompanionType: MANUAL_COMPANION_TYPES[custom.companionType ?? 'custom'],
  }
}

/** Project the current character once for management and for the printable supplements. */
export function getCharacterCompanionRoster(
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
          className: 'Background',
          classSource: 'PHB',
          subclassName: 'Noble Retainers',
          subclassSource: 'PHB',
          creature: {
            ...base,
            action: undefined,
            trait: [
              ...(base.trait ?? []),
              { name: 'Retainers', entries: retainers.entries as unknown[] },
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
              className: owner.name,
              classSource: owner.source,
              subclassName: 'Homunculus Servant Infusion',
              subclassSource: owner.source,
              creature: base && {
                ...base,
                trait: [
                  ...(base.trait ?? []),
                  { name: 'Infusion requirements', entries: infusion.entries },
                ],
              },
            },
          ]
        },
      )
    : []
  const druidChoices = character.classProgression.filter(
    ({ name, levels }) => name === 'Druid' && levels >= 2,
  )
  const wildCompanions = druidChoices.flatMap((entry) => {
    const edition = entry.source === 'XPHB' ? '2024' : '2014'
    const target =
      edition === '2024'
        ? 'class-feature|wild companion|druid|xphb|2|xphb'
        : 'class-feature|wild companion|druid|phb|2|tce'
    const feature =
      edition === '2024'
        ? getEarnedDirectClassFeature(character, entry, catalogs, target)?.feature
        : createOptionalClassFeatureActivity(character, catalogs).states.find(
            ({ root, state }) => state === 'active' && root.target === target,
          )?.current
    if (!feature?.entries?.length) return []
    const base = getCompanionPreset(`${edition}:owl`).creature
    return [
      {
        kind: 'reference' as const,
        target,
        name: 'Wild Companion (owl example)',
        source: feature.source ?? entry.source,
        className: entry.name,
        classSource: entry.source,
        subclassName: 'Wild Companion',
        subclassSource: feature.source,
        creature: {
          ...base,
          type: 'fey',
          action: undefined,
          trait: [...(base.trait ?? []), { name: 'Wild Companion', entries: feature.entries }],
        },
      },
    ]
  })
  const grants = [
    ...(drake ? [drake] : []),
    ...getSubclassCompanions(character, catalogs),
    ...retainerGrants,
    ...infusionGrants,
    ...wildCompanions,
  ].map(({ target, subclassName, subclassSource, ...row }) => {
    const id = JSON.stringify([
      'grant',
      getFeatureOwnerKey(row.className, row.classSource, subclassName, subclassSource),
      target,
      getClassChoiceOptionKey({ entityType: 'creature', name: row.name, source: row.source }),
    ])
    const details = row.kind === 'feature' ? character.companionDetails?.[id] : undefined
    const drakeSheet =
      row.creature && 'drakeRules' in row && row.drakeRules
        ? { base: row.creature, rules: row.drakeRules }
        : undefined
    return {
      ...row,
      creature: drakeSheet
        ? applyDrakeSheetRules(drakeSheet.base, drakeSheet.rules, details?.drakeEssence)
        : row.creature,
      drakeSheet,
      flyMatchesWalk: 'flyMatchesWalk' in row ? row.flyMatchesWalk === true : undefined,
      id,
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
  return {
    managed: rows.filter((row) => row.kind !== 'reference'),
    printable: rows.filter((row) => row.creature !== undefined),
  }
}

export type RosterCompanion = ReturnType<typeof getCharacterCompanionRoster>['managed'][number]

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

export function updateCompanionDetails(
  current: Character['companionDetails'],
  id: string,
  input: CharacterCompanionDetails,
): Character['companionDetails'] {
  const name = input.name?.trim()
  const notes = input.notes?.trim()
  const next = { ...current }
  const { overrides, drakeEssence, isProfile } = input
  if (name || notes || overrides || drakeEssence || isProfile) {
    next[id] = {
      ...(name && { name }),
      ...(notes && { notes }),
      ...(overrides && { overrides }),
      ...(drakeEssence && { drakeEssence }),
      ...(isProfile && { isProfile }),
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
