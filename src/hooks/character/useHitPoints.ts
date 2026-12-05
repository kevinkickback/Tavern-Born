import { useMemo } from 'react'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useClassLookup } from '@/hooks/data/useGameData'
import { resolveClassReference } from '@/lib/5etools/entityResolvers'
import { buildClassLookup } from '@/lib/5etools/lookups'
import { type ResolvedNumericEffect, resolveNumericEffect } from '@/lib/calculations/effects'
import { getAbilityModifier, getHitDiceFromClass } from '@/lib/calculations/gameRules'
import { getHitDiePoolId } from '@/lib/calculations/hitDice'
import { type HitPointSettings, resolveHitPointSettings } from '@/lib/calculations/statSettings'
import {
  captureHitPointSettingsHistory,
  changeRuntimePools,
} from '@/lib/character/characterRuntimeHistory'
import {
  calculateHitPointAdjustmentTotal,
  getCharacterClassEntries,
  getHitPointLevelLog,
  getMaxHitPointsOverride,
  getTotalCharacterLevel,
} from '@/lib/characterUtils'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type {
  Character,
  CharacterClassEntry,
  HitPointLevelOverride,
  HitPoints,
} from '@/types/character'

interface HitDicePool {
  id: string
  key: string
  label: string
  owner: Pick<CharacterClassEntry, 'name' | 'source'>
  die?: number
  canEdit: boolean
  max: number
  used: number
}

export interface HitPointsState {
  hitPoints: HitPoints
  calculatedMaxHP: number
  effectiveMaxHP: number
  hitDicePools: HitDicePool[]
  updateHitDiceUsed: (id: string, used: number) => void
  resetHitDiceUsed: () => void
  getLevelLog: (overrides?: HitPointLevelOverride[]) => ReturnType<typeof getHitPointLevelLog>
  previewHitPointSettings: (settings: HitPointSettings) => ResolvedNumericEffect
  saveHitPointSettings: (
    settings: HitPointSettings,
    options?: { currentEdited: boolean },
  ) => boolean
}

export function useHitPoints(): HitPointsState {
  const character = useCharacterStore((s) => s.activeCharacter)
  const editSession = useCharacterStore((s) => s.editSession)
  const sourceData = useGameDataStore((state) => state.gameData)
  const updateCharacter = useCharacterStore((s) => s.updateCharacter)
  const calculationContext = useCharacterCalculationContext(character)
  const { classes } = useFilteredGameData()
  const rawClassLookup = useClassLookup()
  const filteredClassLookup = useMemo(() => buildClassLookup(classes), [classes])

  const resolvedProgression = useMemo(() => {
    return getCharacterClassEntries(character)
  }, [character])

  const hitDie = useMemo(() => {
    const primary = resolvedProgression[0]
    const name = primary?.name ?? ''
    const source = primary?.source
    const found = resolveClassReference(
      { name, source },
      { classesByKey: filteredClassLookup },
      { classesByKey: rawClassLookup },
    )
    return getHitDiceFromClass(found)
  }, [resolvedProgression, filteredClassLookup, rawClassLookup])

  const hitDicePools = useMemo(
    () =>
      resolvedProgression.map((entry, index) => {
        const classData = resolveClassReference(
          entry,
          { classesByKey: filteredClassLookup },
          { classesByKey: rawClassLookup },
        )
        const id = getHitDiePoolId(entry)
        const sameName = resolvedProgression.filter(
          ({ name }) => name.trim().toLowerCase() === entry.name.trim().toLowerCase(),
        )
        const unique = sameName.filter((row) => getHitDiePoolId(row) === id).length === 1
        const faces = classData?.hd?.faces
        const die = !classData?.sourceIdentityConflict && faces && faces > 0 ? faces : undefined
        return {
          id,
          key: unique ? id : JSON.stringify([id, index]),
          label: sameName.length > 1 ? `${entry.name} (${entry.source})` : entry.name,
          owner: { name: entry.name, source: entry.source },
          die,
          canEdit: unique && die !== undefined,
          max: entry.levels,
          used: Math.min(entry.levels, Math.max(0, character?.hitDiceUsed?.[id] ?? 0)),
        }
      }),
    [character?.hitDiceUsed, filteredClassLookup, rawClassLookup, resolvedProgression],
  )

  const conMod = useMemo(
    () => getAbilityModifier(calculationContext?.abilityScores.total.constitution ?? 10),
    [calculationContext?.abilityScores.total.constitution],
  )

  const useAverage = character?.variantRules?.averageHitPoints !== false
  const resolvedClasses = useMemo(
    () =>
      resolvedProgression.flatMap((entry) => {
        const resolved = resolveClassReference(
          entry,
          { classesByKey: filteredClassLookup },
          { classesByKey: rawClassLookup },
        )
        return resolved ? [resolved] : []
      }),
    [filteredClassLookup, rawClassLookup, resolvedProgression],
  )
  const getLevelLog = (overrides = character?.hitPointLevelOverrides) =>
    getHitPointLevelLog(resolvedProgression, conMod, {
      averageHp: useAverage,
      classesData: resolvedClasses,
      hitPointGains: character?.hitPointGains,
      hitPointLevelOverrides: overrides,
      initialClass: character?.initialClass,
    })
  const levels = getLevelLog()
  const calculatedMaxHP = levels.length
    ? levels.reduce((sum, { hp }) => sum + hp, 0)
    : Math.max(1, hitDie + conMod)
  const draftBase = (settings: HitPointSettings) =>
    settings.levelOverrides && levels.length
      ? getLevelLog(settings.levelOverrides).reduce((sum, row) => sum + row.hp, 0)
      : calculatedMaxHP

  const characterLevel = getTotalCharacterLevel(character)
  const adjustmentTotal = calculateHitPointAdjustmentTotal(
    character?.hitPointAdjustments,
    characterLevel,
  )
  const adjustedMaxHP = Math.max(1, calculatedMaxHP + adjustmentTotal)
  const overrideMaxHP = character ? getMaxHitPointsOverride(character) : undefined
  const resolution = useMemo(
    () =>
      resolveNumericEffect(
        calculatedMaxHP,
        { kind: 'hit-point-maximum' },
        calculationContext?.effects.declarations ?? [],
        calculationContext?.effects.resolutionContext,
      ),
    [calculatedMaxHP, calculationContext],
  )
  const effectiveMaxHP = calculationContext
    ? Math.max(1, Math.trunc(resolution.value))
    : (overrideMaxHP ?? adjustedMaxHP)

  const hitPoints = character?.hitPoints ?? { current: 0, temporary: 0 }

  const currentDraft = () => {
    const state = useCharacterStore.getState()
    return character &&
      state.activeCharacter === character &&
      state.activeCharacterId === character.id &&
      state.editSession === editSession &&
      useGameDataStore.getState().gameData === sourceData
      ? character
      : null
  }
  const updateDice = (pools: HitDicePool[], selectedUsed: (pool: HitDicePool) => number) => {
    const current = currentDraft()
    if (!current) return
    const result = changeRuntimePools(
      current,
      'hit-dice-used',
      pools
        .filter(({ canEdit }) => canEdit)
        .map((pool) => ({ ...pool, value: selectedUsed(pool) })),
    )
    if (result.events.length) updateCharacter(current.id, result.patch, result.events)
  }

  return {
    hitPoints,
    calculatedMaxHP,
    effectiveMaxHP,
    hitDicePools,
    updateHitDiceUsed: (id, used) =>
      updateDice(
        hitDicePools.filter((pool) => pool.id === id),
        () => used,
      ),
    resetHitDiceUsed: () => updateDice(hitDicePools, () => 0),
    getLevelLog,
    previewHitPointSettings: (settings) =>
      character
        ? resolveHitPointSettings(
            character,
            draftBase(settings),
            settings,
            calculationContext?.effects.sourceDeclarations,
          )
        : resolution,
    saveHitPointSettings: (settings, { currentEdited } = { currentEdited: true }) => {
      const current = currentDraft()
      if (!current) return false
      const nextOverride =
        typeof settings.maxOverride === 'number' && settings.maxOverride > 0
          ? Math.trunc(settings.maxOverride)
          : undefined
      const nextResolution = resolveHitPointSettings(
        current,
        draftBase(settings),
        { ...settings, maxOverride: nextOverride },
        calculationContext?.effects.sourceDeclarations,
      )
      const nextEffectiveMaxHP = Math.max(1, Math.trunc(nextResolution.value))
      const originalCurrent = current.hitPoints.current
      const uninitialized = !current.hitPointsInitialized && originalCurrent === 0
      const acceptedCurrentEdit =
        currentEdited && (settings.current !== originalCurrent || uninitialized)
      const preserveCurrent =
        !acceptedCurrentEdit && (uninitialized || nextEffectiveMaxHP === effectiveMaxHP)
      const nextCurrent = preserveCurrent
        ? originalCurrent
        : Math.max(0, Math.min(Math.trunc(settings.current), nextEffectiveMaxHP))
      const patch: Partial<Character> = {
        ...(settings.levelOverrides && {
          hitPointLevelOverrides: settings.levelOverrides.length
            ? settings.levelOverrides
            : undefined,
        }),
        hitPointAdjustments: settings.adjustments,
        hitPointsInitialized:
          acceptedCurrentEdit || nextCurrent !== originalCurrent
            ? true
            : current.hitPointsInitialized,
        maxHitPointsOverride: nextOverride,
        hitPoints: {
          current: nextCurrent,
          temporary: Math.max(0, Math.trunc(settings.temporary)),
        },
      }
      const events = captureHitPointSettingsHistory(current, patch)
      if (!events.length) return true
      updateCharacter(current.id, patch, events)
      return useCharacterStore.getState().activeCharacter !== current
    },
  }
}
