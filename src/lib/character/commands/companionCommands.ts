import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import type { CompanionCoverAssignment } from '@/lib/schema/companionCoverIds'
import {
  type CompanionSnapshot,
  customCompanionSchema,
  earnedCompanionOverridesSchema,
  MAX_CUSTOM_COMPANIONS,
} from '@/lib/schema/customCompanionSchema'
import type {
  Character,
  CharacterCompanionDetails,
  CharacterCustomCompanion,
} from '@/types/character'
import { companionCreatureKey, resolveCompanionCreature } from '../companionBestiary'
import {
  getCalculatedCompanionRoster,
  type RosterCompanion,
  updateCompanionCover,
  updateCompanionDetails,
} from '../companionDetails'
import { clearChoiceCompanionFields } from '../companionIdentity'
import { isRegisteredCompanionSelection } from '../companionSelections'
import {
  captureCompanionSnapshot,
  companionSpellBondKind,
  resolveSpellCompanionSheet,
} from '../companionSpellSheets'
import { getOptionalPoolSelectionHandle } from '../optionalClassPoolSelections'
import {
  applyClassChoiceSelectionWithGrantsCommand,
  retainSavedFeatureOptionsCommand,
} from './classChoiceCommands'
import type { CharacterCommandResult } from './commandResult'

type CompanionDraft =
  | { kind: 'manual'; record: CharacterCustomCompanion }
  | { kind: 'earned'; details?: CharacterCompanionDetails }

export function saveCompanionCommand(
  character: Character,
  calculation: CharacterCalculationContext,
  {
    id,
    draft,
    cover,
    resolveCharacterSubject,
  }: {
    id?: string
    draft: CompanionDraft
    cover?: { assignment?: CompanionCoverAssignment }
    resolveCharacterSubject?: (id: string, source: string) => CompanionSnapshot | undefined
  },
) {
  const characterPatch: Partial<Character> = {}
  let createdId: string | undefined
  let profileId: string | undefined
  let revalidatesSource = false
  if (draft.kind === 'manual') {
    const records = character.customCompanions ?? []
    if (!id && records.length >= MAX_CUSTOM_COMPANIONS)
      throw new RangeError(`A character can have up to ${MAX_CUSTOM_COMPANIONS} custom companions.`)
    const result = customCompanionSchema.safeParse(draft.record)
    if (!result.success)
      throw new RangeError('Check the companion’s profile, statistics, actions, and traits.')
    const index = records.findIndex((record) => record.id === result.data.id)
    const previousRecord = records[index]
    const { snapshot, snapshotCharacterId, spellSetup: spell } = result.data
    const sameSnapshot =
      previousRecord?.snapshotCharacterId === snapshotCharacterId &&
      JSON.stringify(previousRecord?.snapshot) === JSON.stringify(snapshot)
    if (
      snapshot &&
      (!sameSnapshot || previousRecord?.spellSetup?.spell.source !== spell?.spell.source)
    ) {
      const subject = snapshotCharacterId
        ? spell && resolveCharacterSubject?.(snapshotCharacterId, spell.spell.source)
        : resolveCompanionCreature(
            result.data.bestiary,
            calculation.lookups.primary.classChoiceFeatureCatalogs?.creatures,
          )
      const expected = snapshotCharacterId ? subject : subject && captureCompanionSnapshot(subject)
      if (JSON.stringify(expected) !== JSON.stringify(snapshot))
        throw new RangeError(
          'The snapshot does not match the selected creature. Choose the subject again.',
        )
    }
    if (spell) {
      const knownSetup =
        JSON.stringify(previousRecord?.spellSetup) === JSON.stringify(spell) &&
        JSON.stringify(previousRecord?.bestiary) === JSON.stringify(result.data.bestiary) &&
        sameSnapshot
      revalidatesSource = !knownSetup
      if (
        !knownSetup &&
        !resolveSpellCompanionSheet(
          result.data,
          calculation,
          calculation.lookups.primary.classChoiceFeatureCatalogs?.creatures,
        )
      ) {
        throw new RangeError('Choose a legal form for the companion spell and its source.')
      }
      if (
        companionSpellBondKind(spell.spell) !== 'animateDead' &&
        records.some(
          (record, i) =>
            i !== index &&
            record.spellSetup &&
            companionSpellBondKind(record.spellSetup.spell) === companionSpellBondKind(spell.spell),
        )
      ) {
        throw new RangeError('Edit the existing companion from this spell instead.')
      }
    }
    const previous = records[index]?.bestiary
    const requested = result.data.bestiary
    if (
      requested &&
      (!previous || companionCreatureKey(previous) !== companionCreatureKey(requested)) &&
      !resolveCompanionCreature(
        requested,
        calculation.lookups.primary.classChoiceFeatureCatalogs?.creatures,
      )
    ) {
      throw new RangeError('This creature’s exact source is unavailable.')
    }
    if (id) {
      if (index < 0 || id !== `custom:${result.data.id}`)
        throw new RangeError('This companion changed. Reopen the editor and try again.')
      if (JSON.stringify(result.data) !== JSON.stringify(records[index]))
        characterPatch.customCompanions = records.map((record, i) =>
          i === index ? result.data : record,
        )
    } else {
      if (index >= 0) throw new RangeError('This companion already exists.')
      characterPatch.customCompanions = [...records, result.data]
      createdId = `custom:${result.data.id}`
    }
  } else {
    const row = getCalculatedCompanionRoster(calculation, character).managed.find(
      (row) => row.id === id,
    )
    if (!row || row.kind === 'manual' || (draft.details && !row.creature))
      throw new RangeError('The companion’s source changed. Reopen this dialog and try again.')
    profileId = row.kind === 'choice' ? row.profileId : undefined
    if (draft.details) {
      const { overrides } = draft.details
      const result = overrides ? earnedCompanionOverridesSchema.safeParse(overrides) : undefined
      if (result && !result.success)
        throw new RangeError('Check the companion’s statistics and rules.')
      const next = profileId
        ? updateCompanionDetails(
            updateCompanionDetails(character.companionDetails, row.id, { overrides: result?.data }),
            profileId,
            { name: draft.details.name, notes: draft.details.notes, isProfile: true },
          )
        : updateCompanionDetails(character.companionDetails, row.id, {
            ...draft.details,
            overrides: result?.data,
          })
      if (JSON.stringify(next) !== JSON.stringify(character.companionDetails))
        characterPatch.companionDetails = next
    }
  }
  const coverOwner = profileId ?? id ?? createdId
  if (cover && coverOwner)
    characterPatch.companionCovers = updateCompanionCover(
      character.companionCovers,
      coverOwner,
      cover.assignment,
    )
  return { characterPatch, createdId, revalidatesSource }
}

export function canRemoveCompanion(
  companion: RosterCompanion,
): companion is Extract<RosterCompanion, { kind: 'choice' | 'manual' }> {
  return (
    companion.kind === 'manual' ||
    (companion.kind === 'choice' &&
      (!!companion.choice || isRegisteredCompanionSelection(companion.selection)))
  )
}

export function removeCompanionCommand(
  character: Character,
  calculation: CharacterCalculationContext,
  id: string,
): CharacterCommandResult & { kind: 'manual' | 'choice' } {
  const original = getCalculatedCompanionRoster(calculation, character).managed.find(
    (row) => row.id === id,
  )
  if (!original) throw new RangeError('This companion changed. Close this dialog and try again.')
  const companionCovers = updateCompanionCover(character.companionCovers, id)
  if (original.kind === 'manual') {
    const records = character.customCompanions?.filter(({ id }) => id !== original.custom.id)
    return {
      kind: 'manual',
      characterPatch: { customCompanions: records?.length ? records : undefined, companionCovers },
      provenanceUpdate: character.provenance,
    }
  }
  if (original.kind !== 'choice')
    throw new RangeError('This companion is granted by its class feature.')
  const result = isRegisteredCompanionSelection(original.selection)
    ? retainSavedFeatureOptionsCommand(
        character,
        character.provenance,
        original.selection.choiceId,
        [],
        calculation.classChoices,
        getOptionalPoolSelectionHandle(original.selection),
      )
    : original.choice &&
      applyClassChoiceSelectionWithGrantsCommand(
        character,
        character.provenance,
        original.choice,
        [],
        calculation.classChoices,
      )
  if (
    !result ||
    result.characterPatch.classChoiceSelections?.some(
      ({ choiceId }) => choiceId === original.selection.choiceId,
    )
  )
    throw new RangeError('This class companion selection could not be cleared.')
  return {
    ...result,
    kind: 'choice',
    characterPatch: {
      ...result.characterPatch,
      ...clearChoiceCompanionFields(character, original.selection),
    },
  }
}
