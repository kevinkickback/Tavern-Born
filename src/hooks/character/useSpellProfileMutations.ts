import { useCallback } from 'react'
import { useStore } from 'zustand'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import {
  type CharacterCalculationContext,
  createCharacterCalculationContext,
} from '@/lib/calculations/characterCalculationContext'
import { refreshNativeRacialSpellState } from '@/lib/calculations/nativeRacialSpells'
import {
  getSpellNameKey,
  getSpellReferenceKey,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import { isFixedProfileSpell } from '@/lib/calculations/spellOwnership'
import {
  SPECIAL_SPELL_PROFILE_ID,
  SPECIAL_SPELL_PROFILE_LABEL,
} from '@/lib/calculations/spellProfiles.constants'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import { setDailyClassSpellPreparedCommand } from '@/lib/character/commands/dailyClassSpellCommands'
import type { SpellCommandResult } from '@/lib/character/commands/spellCommands'
import {
  removeSpellFromCharacter,
  setProfileSpells as setProfileSpellsCommand,
  setRacialCastingAbility as setRacialCastingAbilityCommand,
  setRacialSpellChoice as setRacialSpellChoiceCommand,
  setRacialSpellSuite as setRacialSpellSuiteCommand,
} from '@/lib/character/commands/spellCommands'
import { captureIndependentSpellHistory } from '@/lib/character/independentSpellHistory'
import {
  isManagedClassSpellProfile,
  managedClassSpellId,
} from '@/lib/character/managedClassSpellIdentity'
import { getSavedSpellbookInscriptionPreparation } from '@/lib/character/necromancerFamiliarIdentity'
import { useCharacterEditingStore } from '@/store/characterEditingContext'
import { useGameDataStore } from '@/store/gameDataStore'
import { toast } from '@/store/notificationToast'
import type { Character, SpellProfile } from '@/types/character'
import type { ManagedClassSpellChoice } from '@/types/classCasting'
import { useSpellProvenanceMutations } from './useSpellProvenanceMutations'

/** Mutations start from latest saved intent, never a filtered display array. */
export function useSpellProfileMutations(spellProfiles: SpellProfile[]) {
  const editingStore = useCharacterEditingStore()
  const character = useStore(editingStore, (state) => state.activeCharacter)
  const sourceData = useGameDataStore((state) => state.gameData)
  const calculation = useCharacterCalculationContext(character)
  const { finishClassSpellChoices, spellConfirmation } = useSpellProvenanceMutations()
  const run = useCallback(
    (
      command: (base: Character, current?: CharacterCalculationContext) => SpellCommandResult,
      requiresCurrent = false,
    ) => {
      const latest = editingStore.getState().activeCharacter
      if (!latest || !character || latest.id !== character.id) return
      try {
        const fresh =
          calculation &&
          hasCurrentCharacterSourceContext(
            latest,
            character,
            useGameDataStore.getState().gameData,
            sourceData,
          )
        if (requiresCurrent && !fresh)
          throw new RangeError('The spell sources changed. Reopen the selection.')
        const current = fresh
          ? createCharacterCalculationContext(
              latest,
              calculation.lookups.primary,
              calculation.lookups.raw,
            )
          : undefined
        let base = current
          ? refreshNativeRacialSpellState(latest, current.raceResolution, {
              spellsByKey: current.lookups.primary.spellsByKey,
              rawSpellsByKey: current.lookups.raw.spellsByKey,
            })
          : latest
        if (!base.spells.spellProfiles.some((profile) => profile.id === SPECIAL_SPELL_PROFILE_ID))
          base = {
            ...base,
            spells: {
              ...base.spells,
              spellProfiles: [
                ...base.spells.spellProfiles,
                {
                  id: SPECIAL_SPELL_PROFILE_ID,
                  type: 'special',
                  label: SPECIAL_SPELL_PROFILE_LABEL,
                  cantrips: [],
                  spellsKnown: [],
                  preparedSpells: [],
                  alwaysPrepared: true,
                },
              ],
            },
          }
        const result = command(base, current)
        if (Object.keys(result.characterPatch).length)
          editingStore
            .getState()
            .updateCharacter(
              latest.id,
              { ...result.characterPatch, provenance: result.provenanceUpdate },
              captureIndependentSpellHistory(result.spellHistoryChanges),
            )
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : 'The spell change could not be saved.',
          { history: { title: 'The spell change could not be saved.' } },
        )
      }
    },
    [character, calculation, editingStore, sourceData],
  )
  const choiceFor = (profileId: string, reference: string) => {
    if (reference.includes('|') && !isSourceQualifiedSpellReference(reference)) return undefined
    const profile =
      character?.spells.spellProfiles.find((row) => row.id === profileId) ??
      spellProfiles.find((row) => row.id === profileId)
    return (
      profile &&
      character?.managedClassSpellChoices?.find(
        (choice) =>
          choice.slot[1] !== 'class-spellbook-specialty' &&
          (choice.slot[1] !== 'subclass-spell-replacement' ||
            calculation?.character.provenance.spells[getSpellNameKey(reference)]?.some(
              (tag) => tag.grantVariant === managedClassSpellId(choice.slot),
            )) &&
          isManagedClassSpellProfile(choice.slot, profile) &&
          getSpellReferenceKey(choice.target.name, choice.target.source) ===
            getSpellReferenceKey(reference),
      )
    )
  }
  const clearClassSpellChoice = (choice: ManagedClassSpellChoice) => {
    try {
      finishClassSpellChoices([{ slot: choice.slot, expected: choice }])
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The spell change could not be saved.', {
        history: { title: 'The spell change could not be saved.' },
      })
    }
  }
  const togglePrepared = (profileId: string, reference: string) => {
    const profile = spellProfiles.find((row) => row.id === profileId)
    if (
      !profile ||
      profile.alwaysPrepared ||
      profile.alwaysPreparedSpells?.some(
        (row) => getSpellReferenceKey(row) === getSpellReferenceKey(reference),
      )
    )
      return
    const raw = character?.spells.spellProfiles.find((row) => row.id === profileId)
    const choice = choiceFor(profileId, reference)
    const inscription = character && raw && getSavedSpellbookInscriptionPreparation(character, raw)
    if (
      choice &&
      (!inscription || getSpellReferenceKey(inscription) !== getSpellReferenceKey(reference))
    ) {
      try {
        finishClassSpellChoices([
          {
            slot: choice.slot,
            expected: choice,
            target: choice.target,
            policy: choice.policy,
            prepare: !choice.prepare,
          },
        ])
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : 'The spell change could not be saved.',
          { history: { title: 'The spell change could not be saved.' } },
        )
      }
      return
    }
    const prepared = !raw?.preparedSpells.some(
      (row) => getSpellReferenceKey(row) === getSpellReferenceKey(reference),
    )
    run(
      (base, current) =>
        setDailyClassSpellPreparedCommand(
          base,
          base.provenance,
          profileId,
          reference,
          prepared,
          current
            ? { ...current.classChoices.spellContext, abilityScores: current.abilityScores.total }
            : undefined,
        ),
      prepared,
    )
  }
  const removeSpellFromProfile = (
    profileId: string,
    reference: string,
    kind: 'cantrip' | 'spell',
  ) => {
    const choice = choiceFor(profileId, reference)
    if (choice) {
      try {
        finishClassSpellChoices([{ slot: choice.slot, expected: choice }])
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : 'The spell change could not be saved.',
          { history: { title: 'The spell change could not be saved.' } },
        )
      }
      return
    }
    run((base, current) => {
      const profile = base.spells.spellProfiles.find((row) => row.id === profileId)
      if (profile && isFixedProfileSpell(profile, base.provenance, reference)) {
        const visible = current?.character.spells.spellProfiles.find((row) => row.id === profileId)
        // A separate manual row can remain after its co-owned feat spell moves to a casting view.
        if (
          !visible ||
          !current ||
          isFixedProfileSpell(visible, current.character.provenance, reference) ||
          !base.provenance.spells[getSpellNameKey(reference)]?.some(
            (tag) =>
              tag.sourceType === 'manual' &&
              getSpellReferenceKey(reference, tag.grantSource ?? '') ===
                getSpellReferenceKey(reference),
          )
        )
          return { characterPatch: {}, provenanceUpdate: base.provenance }
      }
      return removeSpellFromCharacter(base, base.provenance, reference, {
        spellKind: kind,
        profileId,
      })
    })
  }
  return {
    spellConfirmation,
    clearClassSpellChoice,
    setProfileSpells: (profileId: string, cantrips: string[], known: string[]) =>
      run((base, current) =>
        setProfileSpellsCommand(
          base,
          base.provenance,
          profileId,
          cantrips,
          known,
          current?.lookups.primary.spellsByKey,
        ),
      ),
    removeSpellFromProfile,
    togglePrepared,
    setRacialSpellChoice: (profileId: string, choiceId: string, selected: string[]) =>
      run(
        (base, current) =>
          setRacialSpellChoiceCommand(
            base,
            base.provenance,
            profileId,
            choiceId,
            selected,
            current?.raceResolution,
            current?.lookups.primary.spellsByKey,
          ),
        selected.some(
          (target) =>
            !character?.spells.spellProfiles
              .find((row) => row.id === profileId)
              ?.choices?.find((row) => row.id === choiceId)
              ?.selected.some((row) => getSpellReferenceKey(row) === getSpellReferenceKey(target)),
        ),
      ),
    setRacialSpellSuite: (profileId: string, suiteId: string | undefined) =>
      run(
        (base, current) =>
          setRacialSpellSuiteCommand(
            base,
            base.provenance,
            profileId,
            suiteId,
            current?.raceResolution,
            current?.lookups.primary.spellsByKey,
          ),
        suiteId !== undefined,
      ),
    setRacialCastingAbility: (profileId: string, ability: string) =>
      run(
        (base, current) =>
          setRacialCastingAbilityCommand(
            base,
            base.provenance,
            profileId,
            ability,
            current?.raceResolution,
            current?.lookups.primary.spellsByKey,
          ),
        !!ability.trim(),
      ),
  }
}
