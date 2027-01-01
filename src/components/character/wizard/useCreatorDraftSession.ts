import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { useRetainedToolProficiencyPools } from '@/hooks/data/useGameData'
import type { useWizardGameData } from '@/hooks/data/useWizardGameData'
import type { ResolvedRaceReference } from '@/lib/5etools/entityResolvers'
import { getCachedCharacterCalculationContext } from '@/lib/calculations/cachedCharacterCalculationContext'
import { retainActiveChoiceHistory } from '@/lib/character/characterChoiceHistory'
import { retainCreatorEquipmentHistory } from '@/lib/character/characterEquipmentHistory'
import { captureSpellHistory, groupPlayerHistory } from '@/lib/character/characterSpellHistory'
import {
  applyBackgroundAbilityChoicesCommand,
  applyBackgroundSelectionCommand,
} from '@/lib/character/commands/backgroundCommands'
import { applyClassSelectionCommand } from '@/lib/character/commands/classCommands'
import {
  applyCreatorRaceAsi,
  synchronizeCreatorRaceChoices,
} from '@/lib/character/commands/creatorRaceChoices'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  buildInitialCharacter,
  getInitialEquipmentPolicy,
} from '@/lib/character/commands/originSelectionCommand'
import {
  applySubraceSelectionCommand,
  type ResolveRaceChoiceOptions,
} from '@/lib/character/commands/raceCommands'
import { buildToolSubtypeOptionsByKind } from '@/lib/character/toolProficiencyChoices'
import { createCharacterEditingDraft } from '@/store/characterEditingContext'
import type { Background5e, Class5e, GameData, Race5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import type { PendingPlayerHistoryEntry } from '@/types/characterHistory'
import type { CharacterWizardData, WizardStepId } from './types'
import { sameWizardValue } from './wizardState'

const EMPTY_BOOSTS: string[] = []

type DraftStore = ReturnType<typeof createCharacterEditingDraft>
export type CreatorRaceView = { store?: DraftStore; error?: string }

interface RaceCheckpoint {
  parentKey: string
  childKey: string
  inputs: string
  subrace?: Race5e
  nested: boolean
  store: DraftStore
}

interface OriginCheckpoint {
  raceKey: string
  rulesKey: string
  openingRace: Character
  raceEvents: ReadonlySet<string>
  store: DraftStore
}

interface DraftSession {
  race?: RaceCheckpoint
  origin?: OriginCheckpoint
  raceError?: string
  originError?: string
}

type AcceptedChoices = { character: Character; events: readonly PendingPlayerHistoryEntry[] }

export function useCreatorDraftSession({
  open,
  step,
  data,
  resolution,
  rules,
  lookups,
  resolveOptions,
  classEntity,
  background,
  backgroundAsi,
  hasBackgroundAsi,
}: {
  open: boolean
  step: WizardStepId | undefined
  data: CharacterWizardData
  resolution: ResolvedRaceReference
  rules: ReturnType<typeof useWizardGameData>
  lookups: GameData['lookups']
  resolveOptions: ResolveRaceChoiceOptions
  classEntity?: Class5e
  background?: Background5e
  backgroundAsi?: CharacterWizardData['backgroundAsi']
  hasBackgroundAsi: boolean
}) {
  const [session, setSession] = useState<DraftSession>({})
  const retainedToolPools = useRetainedToolProficiencyPools()
  const { parentRace, subraceData, subraceIsNested } = resolution
  const sources = [...data.allowedSources].sort()
  const parentKey = JSON.stringify([
    data.race,
    data.raceSource,
    data.originSystem,
    sources,
    data.variantRules.preferNewerPrintings,
  ])
  const childKey = JSON.stringify([data.subrace, data.subraceSource])
  const raceKey = JSON.stringify([parentKey, childKey])
  const rulesKey = JSON.stringify(data.variantRules)
  const inputs = JSON.stringify([
    data.name,
    data.abilityScores,
    data.variantRules,
    data.raceAsiBlockIndex,
    data.raceAsiChoices,
    data.raceSize,
  ])
  const race =
    session.race?.parentKey === parentKey && session.race.childKey === childKey
      ? session.race
      : undefined
  const raceSnapshot = race?.store.getState().activeCharacter
  const origin = session.origin
  const canReuseOrigin =
    !!raceSnapshot && origin?.raceKey === raceKey && origin.rulesKey === rulesKey
  const originCharacter = origin?.store.getState().activeCharacter
  const blockIndex = backgroundAsi?.blockIndex ?? 0
  const choices = backgroundAsi?.choices ?? EMPTY_BOOSTS
  const boostsReady =
    !hasBackgroundAsi ||
    (originCharacter?.backgroundAsiBlockIndex === blockIndex &&
      sameWizardValue(originCharacter.backgroundAsiChoices, choices))
  const originStore =
    canReuseOrigin &&
    !session.originError &&
    origin.openingRace === raceSnapshot &&
    originCharacter?.classProgression[0]?.name === classEntity?.name &&
    originCharacter?.classProgression[0]?.source === classEntity?.source &&
    (step !== 'background' ||
      (originCharacter?.background === background?.name &&
        originCharacter?.backgroundSource === background?.source))
      ? origin.store
      : undefined

  useLayoutEffect(() => {
    if (!open || !parentRace) return
    // The race-only workbench has its own view so Class and Background cannot consume its picks.
    // Both views are checkpointed and advanced by this session.
    const build = (raceDraft?: Character, selectedClass?: Class5e) =>
      buildInitialCharacter(
        {
          initial: {
            name: data.name,
            originSystem: data.originSystem,
            allowedSources: data.allowedSources,
            playtestSourceApprovals: data.playtestSourceApprovals,
            abilityScores: data.abilityScores,
            variantRules: data.variantRules,
          },
          race: parentRace,
          subrace: subraceData,
          subraceIsNested,
          raceDraft,
          classEntity: selectedClass,
          raceAsiChoices: data.raceAsiChoices,
          raceAsiBlockIndex: data.raceAsiBlockIndex,
        },
        rules.itemLookup,
        resolveOptions,
        rules.creationLookups,
      )

    if (step === 'race') {
      if (
        race?.inputs === inputs ||
        (data.subrace && !subraceData) ||
        !rules.races.some(
          ({ sourceIdentityConflict, name, source }) =>
            !sourceIdentityConflict && name === data.race && source === data.raceSource,
        )
      )
        return
      try {
        let store = race?.store
        if (!store) {
          const prior = session.race?.parentKey === parentKey ? session.race : undefined
          const previous = prior?.store.getState()
          const previousCharacter = previous?.activeCharacter
          const character =
            previousCharacter && prior
              ? applyCharacterCommandResult(
                  previousCharacter,
                  applySubraceSelectionCommand(
                    previousCharacter,
                    previousCharacter.provenance,
                    parentRace,
                    subraceData,
                    resolveOptions,
                    {
                      ...rules.creationLookups,
                      subraceIsNested,
                      previousSubrace: prior.subrace,
                      previousSubraceIsNested: prior.nested,
                    },
                  ),
                )
              : build()
          store = createCharacterEditingDraft(character, {
            creating: true,
            initialHistory: retainActiveChoiceHistory(
              previous?.pendingHistory ?? [],
              character,
              previousCharacter ?? undefined,
            ),
          })
        }
        const current = store.getState()
        const character = current.activeCharacter
        if (!character) return
        const resolved = applyCreatorRaceAsi(
          character,
          resolution,
          data.raceAsiBlockIndex,
          data.raceAsiChoices,
        )
        current.updateCharacter(character.id, {
          ...resolved,
          name: data.name,
          abilityScores: data.abilityScores,
          variantRules: data.variantRules,
          raceSize: data.raceSize,
        })
        setSession({
          ...session,
          race: {
            parentKey,
            childKey,
            inputs,
            subrace: subraceData,
            nested: subraceIsNested,
            store,
          },
          raceError: undefined,
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Could not prepare race choices.'
        if (session.raceError !== message) setSession({ ...session, raceError: message })
      }
      return
    }

    if ((step !== 'class' && step !== 'background') || !race || !raceSnapshot || !classEntity)
      return
    if (
      originStore &&
      sameWizardValue(originCharacter?.abilityScores, data.abilityScores) &&
      (step !== 'background' || boostsReady)
    )
      return
    const previous = canReuseOrigin ? origin?.store.getState() : undefined
    const before = previous?.activeCharacter
    try {
      let character = before ?? build(raceSnapshot, classEntity)
      if (before && origin && origin.openingRace !== raceSnapshot) {
        character = synchronizeCreatorRaceChoices(
          character,
          raceSnapshot,
          origin.openingRace,
          resolution,
          {
            feats: rules.feats,
            spells: rules.spells,
            lookups: rules.creationLookups,
            languageRules: rules,
            toolPools: buildToolSubtypeOptionsByKind(rules),
            retainedToolPools,
            effectiveCharacter: (draft) =>
              getCachedCharacterCalculationContext(draft, rules, lookups).character,
            effectiveAbilityScores: (draft) =>
              getCachedCharacterCalculationContext(draft, rules, lookups).abilityScores.total,
          },
        )
      }
      if (!sameWizardValue(character.abilityScores, data.abilityScores))
        character = { ...character, abilityScores: data.abilityScores }

      const raced = retainActiveChoiceHistory(race.store.getState().pendingHistory, raceSnapshot)
      const raceEvents = new Set(raced.map(({ id }) => id))
      const previousHistory = (previous?.pendingHistory ?? []).filter(
        ({ id }) => !origin?.raceEvents.has(id) || raceEvents.has(id),
      )
      const retained = new Set(previousHistory.map(({ id }) => id))
      let pendingHistory: readonly PendingPlayerHistoryEntry[] = [
        ...previousHistory,
        ...raced.filter(({ id }) => !retained.has(id)),
      ]

      const equipmentPolicy = (owner: Class5e | Background5e, kind: 'class' | 'background') =>
        getInitialEquipmentPolicy(character, owner, kind, rules.creationLookups?.startingEquipment)
      const primary = character.classProgression[0]
      if (primary?.name !== classEntity.name || primary.source !== classEntity.source) {
        const opening = character
        character = applyCharacterCommandResult(
          character,
          applyClassSelectionCommand(
            character,
            character.provenance,
            classEntity,
            undefined,
            rules.itemLookup,
            {
              ...rules.creationLookups,
              raceResolution: resolution,
              startingEquipmentPolicy: equipmentPolicy(classEntity, 'class'),
            },
          ),
        )
        if (opening.managedClassSpellChoices?.length) {
          pendingHistory = groupPlayerHistory(
            pendingHistory,
            captureSpellHistory(
              opening,
              character,
              opening.managedClassSpellChoices.map(({ slot }) => slot),
            ),
          )
        }
      }
      if (step === 'background' && background) {
        if (
          character.background !== background.name ||
          character.backgroundSource !== background.source
        ) {
          character = applyCharacterCommandResult(
            character,
            applyBackgroundSelectionCommand(
              character,
              character.provenance,
              background,
              [],
              rules.itemLookup,
              {},
              equipmentPolicy(background, 'background'),
              true,
              rules.feats,
            ),
          )
        }
        if (
          hasBackgroundAsi &&
          (character.backgroundAsiBlockIndex !== blockIndex ||
            !sameWizardValue(character.backgroundAsiChoices, choices))
        ) {
          character = applyCharacterCommandResult(
            character,
            applyBackgroundAbilityChoicesCommand(
              character,
              character.provenance,
              background,
              blockIndex,
              choices,
            ),
          )
        }
      }

      if (before !== character || origin?.openingRace !== raceSnapshot) {
        const history = retainCreatorEquipmentHistory(
          retainActiveChoiceHistory(pendingHistory, character),
          character,
        )
        const store =
          previous && origin
            ? origin.store
            : createCharacterEditingDraft(character, { creating: true, initialHistory: history })
        if (previous)
          store.setState({
            activeCharacter: character,
            pendingHistory: history,
            editSession: Symbol(),
          })
        setSession({
          ...session,
          origin: { raceKey, rulesKey, openingRace: raceSnapshot, raceEvents, store },
          originError: undefined,
        })
      } else if (session.originError) {
        setSession({ ...session, originError: undefined })
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Could not prepare character choices.'
      if (session.originError !== message) setSession({ ...session, originError: message })
    }
  }, [
    open,
    step,
    session,
    data,
    resolution,
    rules,
    retainedToolPools,
    lookups,
    resolveOptions,
    classEntity,
    background,
    blockIndex,
    choices,
    hasBackgroundAsi,
    originCharacter,
    originStore,
    boostsReady,
    parentRace,
    subraceData,
    subraceIsNested,
    parentKey,
    childKey,
    inputs,
    raceKey,
    rulesKey,
    race,
    raceSnapshot,
    origin,
    canReuseOrigin,
  ])

  const visible = step === 'race' ? race?.store : originStore
  useSyncExternalStore(
    useCallback((notify) => visible?.subscribe(notify) ?? (() => {}), [visible]),
    () => visible?.getState().activeCharacter,
  )

  return {
    race: { store: race?.store, error: session.raceError } satisfies CreatorRaceView,
    originStore,
    laterOrigin: canReuseOrigin ? (originCharacter ?? undefined) : undefined,
    shouldResetOrigin: !!origin && !canReuseOrigin,
    error: session.originError,
    reset: () => setSession({}),
    discardOrigin: () =>
      setSession((current) => ({ ...current, origin: undefined, originError: undefined })),
    commitOverlap: (store: DraftStore, next: AcceptedChoices, mirror?: AcceptedChoices) => {
      if (mirror && race) {
        race.store.setState({ activeCharacter: mirror.character, pendingHistory: mirror.events })
        setSession((current) =>
          current.origin
            ? {
                ...current,
                origin: {
                  ...current.origin,
                  openingRace: mirror.character,
                  raceEvents: new Set(mirror.events.map(({ id }) => id)),
                },
              }
            : current,
        )
      }
      store.setState(({ pendingHistory }) => ({
        activeCharacter: next.character,
        pendingHistory: [...pendingHistory, ...next.events],
      }))
    },
  }
}
