import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { CompanionCoverAssignment } from '@/lib/schema/companionCoverIds'
import { MANUAL_COMPANION_TYPES } from '@/lib/schema/customCompanionSchema'
import type { Class5e } from '@/types/5etools'
import type {
  Character,
  CharacterCompanionDetails,
  CharacterCustomCompanion,
  OriginSystem,
} from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getClassChoiceOptionKey, getFeatureOwnerKey } from './classChoiceIdentity'
import { getCompanionPreset } from './companionPresets'
import { applyManualCompanionRules } from './companionRules'
import { getCompanionSelectionStates, isRegisteredCompanionSelection } from './companionSelections'
import { applyManualCompanionStats } from './manualCompanionStats'
import { getRangerCompanion } from './rangerCompanion'
import { getTceCompanions } from './tceCompanions'

export function getCompanionRows(
  character: Character,
  classes: readonly Class5e[],
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  options?: { includeUnavailableAdoptions?: boolean },
) {
  return getCompanionSelectionStates(character, classes, catalogs, options).map((state) => {
    const { selection, family, creature, classicRangerLevel } = state
    const option = selection.selected[0]
    const id = JSON.stringify([
      selection.choiceId,
      [
        selection.className,
        selection.classSource,
        selection.subclassName,
        selection.subclassSource,
      ].map(normalizeOwnerIdentity),
      getClassChoiceOptionKey(option),
    ])
    const beastMaster =
      selection.subclassName?.trim().toLowerCase() === 'beast master' &&
      isRegisteredCompanionSelection(selection)
    const details = character.companionDetails?.[id]
    const baseName = family?.family.name ?? creature?.name ?? option.name
    return {
      kind: 'choice' as const,
      id,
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
) {
  const preset = custom.preset ? getCompanionPreset(custom.preset) : undefined
  const base = preset?.creature
  const stats = applyManualCompanionStats(
    {
      ...base,
      name: base?.name ?? custom.name,
      source: base?.source ?? 'Custom companion',
    },
    custom,
  )
  const creature = applyManualCompanionRules(stats, custom)
  return {
    kind: 'manual' as const,
    id: `custom:${custom.id}`,
    name: custom.name,
    notes: custom.notes,
    baseName: creature.name,
    source: preset?.sourceLabel ?? creature.source,
    creature,
    custom,
    currentHp: custom.statistics?.currentHp ?? creature.hp?.average,
    temporaryHp: custom.statistics?.temporaryHp ?? 0,
    ruleset:
      custom.statistics?.ruleset ??
      (preset ? (preset.id.startsWith('2014:') ? '2014' : '2024') : originSystem),
    manualCompanionType: MANUAL_COMPANION_TYPES[custom.companionType ?? 'custom'],
  }
}

/** Project the current character once for management and for the printable supplements. */
export function getCharacterCompanionRoster(
  character: Character,
  classes: readonly Class5e[],
  catalogs: ClassChoiceFeatureCatalogs | undefined,
) {
  const drake = getRangerCompanion(character, catalogs)
  const grants = [...(drake ? [drake] : []), ...getTceCompanions(character, catalogs)].map(
    ({ target, subclassName, subclassSource, ...row }) => {
      const id = JSON.stringify([
        'grant',
        getFeatureOwnerKey(row.className, row.classSource, subclassName, subclassSource),
        target,
        getClassChoiceOptionKey({ entityType: 'creature', name: row.name, source: row.source }),
      ])
      const details = row.kind === 'feature' ? character.companionDetails?.[id] : undefined
      return {
        ...row,
        id,
        label: subclassName,
        baseName: row.name,
        name: details?.name ?? row.name,
        notes: details?.notes,
        details,
        overrides: details?.overrides,
      }
    },
  )
  const rows = [
    ...getCompanionRows(character, classes, catalogs, { includeUnavailableAdoptions: true }),
    ...grants,
    ...(character.customCompanions ?? []).map((custom) =>
      getManualCompanionRow(custom, character.originSystem),
    ),
  ]
  return {
    managed: rows.filter((row) => row.kind !== 'reference'),
    printable: rows.filter((row) => row.creature !== undefined),
  }
}

export type RosterCompanion = ReturnType<typeof getCharacterCompanionRoster>['managed'][number]

export function getCalculatedCompanionRoster(
  calculation: CharacterCalculationContext,
  character = calculation.character,
) {
  const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
  return getCharacterCompanionRoster(
    character,
    catalogs?.classes ?? calculation.classChoices.classes,
    catalogs,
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
  const { overrides } = input
  if (name || notes || overrides) {
    next[id] = { ...(name && { name }), ...(notes && { notes }), ...(overrides && { overrides }) }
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
