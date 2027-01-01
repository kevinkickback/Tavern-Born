import { useCallback, useMemo } from 'react'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { getEffectiveCarryCapacity } from '@/lib/calculations/carryingCapacity'
import { MAX_ATTUNEMENT_SLOTS } from '@/lib/calculations/gameRules'
import { getArmorEquipRestriction } from '@/lib/calculations/itemEquippable'
import {
  captureInventoryHistory,
  captureWalletHistory,
} from '@/lib/character/characterEquipmentHistory'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import {
  addManualEquipmentBatchCommand,
  removeManualEquipmentCommand,
  setEquipmentRestrictionsIgnoredCommand,
  updateEquipmentQuantityCommand,
} from '@/lib/character/commands/equipmentCommands'
import { setStartingCurrencyCommand } from '@/lib/character/startingEquipmentGrants'
import { emptyProvenance, useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { toast } from '@/store/notificationToast'
import type { Item5e } from '@/types/5etools'
import type { Character, Currency, Equipment } from '@/types/character'

const DEFAULT_CURRENCY: Currency = {
  cp: 0,
  sp: 0,
  ep: 0,
  gp: 0,
  pp: 0,
}

export interface EquipmentState {
  equipment: Equipment[]
  totalWeight: number
  carryCapacity: number
  isEncumbered: boolean
  attunedCount: number
  attunementLimit: number
  currency: Currency
  totalCurrencyCopper: number
  addManyFromGameData: (items: readonly Item5e[]) => void
  removeItem: (id: string) => void
  updateItem: (id: string, patch: Partial<Equipment>) => void
  toggleEquip: (id: string) => void
  setRestrictionsIgnored: (ignored: boolean) => void
  toggleAttune: (id: string) => void
  updateCurrency: (denomination: keyof Currency, amount: number) => void
}

export function useEquipment(): EquipmentState {
  const character = useCharacterStore((s) => s.activeCharacter)
  const editSession = useCharacterStore((s) => s.editSession)
  const updateCharacter = useCharacterStore((s) => s.updateCharacter)
  const calculationContext = useCharacterCalculationContext(character)
  const armorTraining = calculationContext?.effectiveCharacter.proficiencies.armor
  const itemLookup = useGameDataStore((s) => s.gameData?.lookups?.itemLookup)
  const sourceData = useGameDataStore((s) => s.gameData)
  const attunementLimit = calculationContext?.equipment.attunementLimit ?? MAX_ATTUNEMENT_SLOTS

  const equipment = character?.equipment ?? []
  const currency = character?.currency ?? DEFAULT_CURRENCY

  const totalWeight = useMemo(
    () => equipment.reduce((sum, e) => sum + (e.weight ?? 0) * e.quantity, 0),
    [equipment],
  )

  const carryCapacity = useMemo(
    () =>
      calculationContext
        ? getEffectiveCarryCapacity(
            calculationContext.abilityScores.total.strength,
            calculationContext.effects.declarations,
            calculationContext.effects.resolutionContext,
          )
        : 0,
    [calculationContext],
  )

  const attunedCount = useMemo(() => equipment.filter((e) => e.attuned).length, [equipment])

  const totalCurrencyCopper = useMemo(
    () =>
      currency.cp + currency.sp * 10 + currency.ep * 50 + currency.gp * 100 + currency.pp * 1000,
    [currency],
  )

  const readCurrent = useCallback(() => {
    const state = useCharacterStore.getState()
    if (!character || state.activeCharacterId !== character.id || state.editSession !== editSession)
      return null
    return state.activeCharacter
  }, [character, editSession])

  const patchEquipment = useCallback(
    (current: Character, updates: Partial<Character>, equipmentId?: string) => {
      if (Object.keys(updates).length)
        updateCharacter(
          current.id,
          updates,
          captureInventoryHistory(current, updates.equipment, equipmentId),
        )
    },
    [updateCharacter],
  )

  const addManyFromGameData = useCallback(
    (items: readonly Item5e[]) => {
      const current = readCurrent()
      if (
        !current ||
        items.length === 0 ||
        !hasCurrentCharacterSourceContext(
          current,
          character,
          useGameDataStore.getState().gameData,
          sourceData,
        )
      )
        return
      const result = addManualEquipmentBatchCommand(
        current,
        current.provenance ?? emptyProvenance(),
        items,
      )
      patchEquipment(current, {
        ...result.characterPatch,
        provenance: result.provenanceUpdate,
      })
    },
    [character, readCurrent, patchEquipment, sourceData],
  )

  const removeItem = useCallback(
    (id: string) => {
      const current = readCurrent()
      if (!current?.equipment.some((item) => item.id === id)) return
      const result = removeManualEquipmentCommand(
        current,
        current.provenance ?? emptyProvenance(),
        id,
      )
      patchEquipment(
        current,
        {
          ...result.characterPatch,
          provenance: result.provenanceUpdate,
        },
        id,
      )
    },
    [readCurrent, patchEquipment],
  )

  const updateItem = useCallback(
    (id: string, patch: Partial<Equipment>) => {
      const latest = readCurrent()
      if (!latest?.equipment.some((item) => item.id === id)) return
      if (patch.quantity !== undefined) {
        const result = updateEquipmentQuantityCommand(latest, latest.provenance, id, patch.quantity)
        patchEquipment(
          latest,
          {
            ...result.characterPatch,
            provenance: result.provenanceUpdate,
          },
          id,
        )
        return
      }
      patchEquipment(
        latest,
        {
          equipment: latest.equipment.map((item) =>
            item.id === id ? { ...item, ...patch } : item,
          ),
        },
        id,
      )
    },
    [readCurrent, patchEquipment],
  )

  const toggleEquip = useCallback(
    (id: string) => {
      const current = readCurrent()
      if (
        !current ||
        !hasCurrentCharacterSourceContext(
          current,
          character,
          useGameDataStore.getState().gameData,
          sourceData,
        )
      )
        return
      const item = current.equipment.find((e) => e.id === id)
      if (!item) return

      if (!item.equipped && !(current.variantRules?.ignoreEquipRestrictions ?? false)) {
        const restriction = getArmorEquipRestriction(
          item,
          current.equipment,
          armorTraining ?? current.proficiencies.armor,
          itemLookup,
        )
        if (restriction?.kind === 'slot-conflict') {
          toast.warning(
            `${restriction.conflictingItem.name} is already equipped. Unequip it first.`,
          )
          return
        }
        if (restriction?.kind === 'missing-proficiency') {
          const label =
            restriction.armorType === 'shield' ? 'shields' : `${restriction.armorType} armor`
          toast.warning(`${current.name} is not proficient with ${label}.`)
          return
        }
      }

      patchEquipment(
        current,
        {
          equipment: current.equipment.map((row) =>
            row.id === id ? { ...row, equipped: !row.equipped } : row,
          ),
        },
        id,
      )
    },
    [character, readCurrent, patchEquipment, armorTraining, itemLookup, sourceData],
  )

  const setRestrictionsIgnored = useCallback(
    (ignored: boolean) => {
      if (!character) return
      updateCharacter(
        character.id,
        setEquipmentRestrictionsIgnoredCommand(character, ignored, armorTraining, itemLookup),
      )
    },
    [character, updateCharacter, armorTraining, itemLookup],
  )

  const toggleAttune = useCallback(
    (id: string) => {
      if (!character) return
      const latest = readCurrent()
      if (
        latest?.id !== character.id ||
        latest.classProgression !== character.classProgression ||
        latest.allowedSources !== character.allowedSources
      )
        return
      const items = latest.equipment ?? []
      const item = items.find((e) => e.id === id)
      if (!item) return
      if (!item.attuned && items.filter((row) => row.attuned).length >= attunementLimit) return
      patchEquipment(
        latest,
        {
          equipment: items.map((row) => (row.id === id ? { ...row, attuned: !row.attuned } : row)),
        },
        id,
      )
    },
    [character, attunementLimit, readCurrent, patchEquipment],
  )

  const updateCurrency = useCallback(
    (denomination: keyof Currency, amount: number) => {
      const latest = readCurrent()
      if (!latest) return
      const safeAmount = Math.max(0, Math.trunc(amount))
      if (safeAmount === (latest.currency?.[denomination] ?? 0)) return
      const patch = setStartingCurrencyCommand(latest, denomination, safeAmount)
      updateCharacter(latest.id, patch, captureWalletHistory(latest, patch.currency, denomination))
    },
    [readCurrent, updateCharacter],
  )

  return {
    equipment,
    totalWeight,
    carryCapacity,
    isEncumbered: totalWeight > carryCapacity,
    attunedCount,
    attunementLimit,
    currency,
    totalCurrencyCopper,
    addManyFromGameData,
    removeItem,
    updateItem,
    toggleEquip,
    setRestrictionsIgnored,
    toggleAttune,
    updateCurrency,
  }
}
