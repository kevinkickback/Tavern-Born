import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import type { CompanionCoverAssignment } from '@/lib/schema/companionCoverIds'
import {
  battleFamiliarSetupSchema,
  type CompanionCreatureReference,
  type CompanionSnapshot,
  type CompanionSpellSetup,
  customCompanionSchema,
  type EarnedCompanionOverrides,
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
  canEmpowerFamiliar,
  getBattleFamiliarSetup,
  getCalculatedCompanionRoster,
  getEmpoweredFamiliarRow,
  getManualCompanionRow,
  getVestigeSemblanceRow,
  getWildFamiliarSetup,
  type RosterCompanion,
  updateCompanionCover,
  updateCompanionDetails,
} from '../companionDetails'
import { clearChoiceCompanionFields } from '../companionIdentity'
import { isRegisteredCompanionSelection } from '../companionSelections'
import {
  captureCompanionSnapshot,
  companionSpellBondKind,
  getCompanionFamiliarOptions,
  resolveSpellCompanionSheet,
} from '../companionSpellSheets'
import { getFamiliarBenefits, getFamiliarCastingChoices } from '../familiarCompanionRules'
import { getOptionalPoolSelectionHandle } from '../optionalClassPoolSelections'
import { setWildCompanionForm } from '../wildCompanion'
import {
  applyClassChoiceSelectionWithGrantsCommand,
  retainSavedFeatureOptionsCommand,
} from './classChoiceCommands'
import type { CharacterCommandResult } from './commandResult'

type CompanionDraft =
  | { kind: 'manual'; record: CharacterCustomCompanion }
  | { kind: 'battle'; overrides?: EarnedCompanionOverrides }
  | {
      kind: 'earned'
      details?: CharacterCompanionDetails
      wildForm?: { reference?: CompanionCreatureReference }
      battleFamiliarChanged?: boolean
      familiarOptionsChanged?: boolean
    }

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
  function isOtherBattleFamiliar(row: RosterCompanion, currentId: string | undefined) {
    return (
      row.id !== currentId &&
      (getBattleFamiliarSetup(row) ||
        (row.kind === 'manual' &&
          row.custom.spellSetup &&
          companionSpellBondKind(row.custom.spellSetup.spell) === 'battleFamiliar'))
    )
  }
  function validateEmpowered(row: RosterCompanion, setup: CompanionSpellSetup) {
    if (
      !battleFamiliarSetupSchema.safeParse(setup).success ||
      !getEmpoweredFamiliarRow(row, setup, calculation)
    )
      throw new RangeError('Choose an available Battle Familiar casting source, level, and form.')
    if (
      getCalculatedCompanionRoster(calculation, character).managed.some(
        (other) => other.id !== row.id && !!getBattleFamiliarSetup(other),
      )
    )
      throw new RangeError(
        'Clear the existing Battle Familiar setup before choosing another familiar.',
      )
  }
  if (draft.kind === 'battle') {
    const base = getCalculatedCompanionRoster(calculation, character).managed.find(
      (row) => row.id === id,
    )
    const setup = base && getBattleFamiliarSetup(base)
    const result =
      setup && battleFamiliarSetupSchema.safeParse({ ...setup, overrides: draft.overrides })
    if (!base || !result?.success)
      throw new RangeError('The Battle Familiar setup changed. Reopen the editor and try again.')
    validateEmpowered(base, result.data)
    revalidatesSource = true
    if (base.kind === 'manual')
      characterPatch.customCompanions = character.customCompanions?.map((row) =>
        row.id === base.custom.id ? { ...row, battleFamiliar: result.data } : row,
      )
    else
      characterPatch.companionDetails = updateCompanionDetails(
        character.companionDetails,
        base.id,
        {
          ...character.companionDetails?.[base.id],
          battleFamiliar: result.data,
        },
      )
  } else if (draft.kind === 'manual') {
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
      if (!knownSetup && spell.familiarOptions) {
        const options = getCompanionFamiliarOptions(spell, calculation)
        const keys = ['elemental', 'otherworldly', 'chainMovement'] as const
        const available = (key: (typeof keys)[number]): readonly string[] => options?.[key] ?? []
        if (
          keys.some((key) => {
            const value = spell.familiarOptions?.[key]
            return (
              value &&
              value !== previousRecord?.spellSetup?.familiarOptions?.[key] &&
              !available(key).includes(value)
            )
          })
        )
          throw new RangeError('Choose familiar options granted by the selected source.')
      }
      if (
        !knownSetup &&
        companionSpellBondKind(spell.spell) === 'battleFamiliar' &&
        getCalculatedCompanionRoster(calculation, character).managed.some(
          (other) =>
            isOtherBattleFamiliar(other, id) ||
            (other.id !== id && other.creature && canEmpowerFamiliar(other)),
        )
      )
        throw new RangeError('Open the saved familiar to set its Battle Familiar PDF presentation.')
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
        !['animateDead', 'summon'].includes(companionSpellBondKind(spell.spell) ?? '') &&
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
    if (
      JSON.stringify(previousRecord?.battleFamiliar) !== JSON.stringify(result.data.battleFamiliar)
    ) {
      revalidatesSource = true
      if (result.data.battleFamiliar)
        validateEmpowered(
          getManualCompanionRow(
            result.data,
            character.originSystem,
            calculation.lookups.primary.classChoiceFeatureCatalogs?.creatures,
            calculation,
          ),
          result.data.battleFamiliar,
        )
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
    if (!row || row.kind === 'manual')
      throw new RangeError('The companion’s source changed. Reopen this dialog and try again.')
    revalidatesSource = row.kind === 'reference'
    let target = row
    if (draft.wildForm) {
      if (row.kind !== 'reference' || !row.wildForm)
        throw new RangeError('This companion does not have a Wild Companion form.')
      const wildCompanionForms = setWildCompanionForm(
        character,
        calculation.lookups.primary.classChoiceFeatureCatalogs,
        row.wildForm.source,
        draft.wildForm.reference,
      )
      const candidate = getCalculatedCompanionRoster(calculation, {
        ...character,
        wildCompanionForms,
      }).managed.find((item) => item.id === row.id && item.kind === 'reference')
      if (!candidate || candidate.kind !== 'reference')
        throw new RangeError('The Wild Companion form is unavailable.')
      target = candidate
      if (JSON.stringify(wildCompanionForms) !== JSON.stringify(character.wildCompanionForms))
        characterPatch.wildCompanionForms = wildCompanionForms
    }
    if (!target.creature && (draft.details || target.kind === 'reference'))
      throw new RangeError('The companion’s source changed. Reopen this dialog and try again.')
    profileId = row.kind === 'choice' ? row.profileId : undefined
    if (draft.details) {
      const { overrides, referenceOptions, semblanceForm } = draft.details
      if (semblanceForm && semblanceForm !== row.details?.semblanceForm) {
        if (!getVestigeSemblanceRow(row, semblanceForm, calculation))
          throw new RangeError('Choose a Semblance of Life form granted by this Vestige.')
        revalidatesSource = true
      }
      const battleFamiliar = draft.battleFamiliarChanged
        ? draft.details.battleFamiliar
        : getBattleFamiliarSetup(target)
      if (draft.battleFamiliarChanged && battleFamiliar) validateEmpowered(target, battleFamiliar)
      const familiarOptions = draft.familiarOptionsChanged
        ? draft.details.familiarOptions
        : target.details?.familiarOptions
      if (draft.familiarOptionsChanged && familiarOptions) {
        const choices = getFamiliarCastingChoices(
          getFamiliarBenefits(character, calculation.lookups.primary),
          getWildFamiliarSetup().spell,
        )
        if (
          target.kind !== 'reference' ||
          target.wildForm?.source !== 'XPHB' ||
          !target.wildForm.declaration ||
          familiarOptions.chainMovement ||
          (familiarOptions.elemental &&
            familiarOptions.elemental !== target.details?.familiarOptions?.elemental &&
            !choices.elemental?.includes(familiarOptions.elemental)) ||
          (familiarOptions.otherworldly &&
            familiarOptions.otherworldly !== target.details?.familiarOptions?.otherworldly &&
            !choices.otherworldly?.includes(familiarOptions.otherworldly))
        )
          throw new RangeError(
            'Choose familiar options granted by the revised Wild Companion and its active feats.',
          )
      }
      if (referenceOptions !== undefined) {
        if (target.kind !== 'reference' || !target.reanimation)
          throw new RangeError('This companion does not support creation options.')
        const old = target.details?.referenceOptions ?? []
        const { options, max } = target.reanimation.rules
        const available = options.map(({ name }) => name)
        const selected = referenceOptions.filter((name) => available.includes(name))
        if (
          JSON.stringify(old) !== JSON.stringify(referenceOptions) &&
          (selected.length > max ||
            referenceOptions.some((name) => !available.includes(name) && !old.includes(name)))
        )
          throw new RangeError(
            'Choose creation options granted by the character’s Reanimator features.',
          )
      }
      const result = overrides ? earnedCompanionOverridesSchema.safeParse(overrides) : undefined
      if (result && !result.success)
        throw new RangeError('Check the companion’s statistics and rules.')
      const next = profileId
        ? updateCompanionDetails(
            updateCompanionDetails(character.companionDetails, row.id, { overrides: result?.data }),
            profileId,
            { name: draft.details.name, notes: draft.details.notes, isProfile: true },
          )
        : target.kind === 'reference' && target.wildForm
          ? updateCompanionDetails(
              updateCompanionDetails(character.companionDetails, target.formId, {
                overrides: result?.data,
              }),
              target.id,
              {
                name: draft.details.name,
                notes: draft.details.notes,
                battleFamiliar,
                familiarOptions,
              },
            )
          : updateCompanionDetails(character.companionDetails, row.id, {
              ...draft.details,
              overrides: result?.data,
              battleFamiliar,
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

export type RemovableCompanion = Exclude<RosterCompanion, { kind: 'feature' }>

export function canRemoveCompanion(companion: RosterCompanion): companion is RemovableCompanion {
  return (
    companion.kind === 'manual' ||
    (companion.kind === 'reference' && companion.hasReferenceSetup) ||
    (companion.kind === 'choice' &&
      (!!companion.choice || isRegisteredCompanionSelection(companion.selection)))
  )
}

export function removeCompanionCommand(
  character: Character,
  calculation: CharacterCalculationContext,
  id: string,
): CharacterCommandResult & { kind: 'manual' | 'choice' | 'reference' } {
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
  if (original.kind === 'reference' && original.hasReferenceSetup) {
    const prefix = original.referenceDetailsPrefix
    const details = Object.fromEntries(
      Object.entries(character.companionDetails ?? {}).filter(
        ([key]) => key !== id && !(prefix && key.startsWith(prefix)),
      ),
    )
    return {
      kind: 'reference',
      characterPatch: {
        companionDetails: Object.keys(details).length ? details : undefined,
        companionCovers,
      },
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
