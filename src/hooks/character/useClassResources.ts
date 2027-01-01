import { useCallback, useMemo } from 'react'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import { useClassLookup } from '@/hooks/data/useGameData'
import { getClassicArchdruidWildShapeRule } from '@/lib/5etools/archdruidSource'
import { resolveClassReference } from '@/lib/5etools/entityResolvers'
import { buildClassLookup } from '@/lib/5etools/lookups'
import { getCharacterClassResources } from '@/lib/calculations/classResources'
import { getHitDiePoolId } from '@/lib/calculations/hitDice'
import { changeRuntimePools } from '@/lib/character/characterRuntimeHistory'
import { getCharacterClassEntries } from '@/lib/characterUtils'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'

type EditableResource = ReturnType<typeof getCharacterClassResources>[number] & { canEdit: boolean }

export function useClassResources(): {
  resources: EditableResource[]
  unlimitedWildShape: boolean
  updateCurrent: (id: string, value: number) => void
  resetResource: (id: string) => void
  resetAll: () => void
} {
  const character = useCharacterStore((s) => s.activeCharacter)
  const editSession = useCharacterStore((s) => s.editSession)
  const sourceData = useGameDataStore((state) => state.gameData)
  const updateCharacter = useCharacterStore((s) => s.updateCharacter)
  const calculationContext = useCharacterCalculationContext(character)
  const { classes } = useFilteredGameData()
  const rawClassLookup = useClassLookup()
  const filteredClassLookup = useMemo(() => buildClassLookup(classes), [classes])

  const unlimitedWildShape = !!getClassicArchdruidWildShapeRule(
    character ? getCharacterClassEntries(character) : [],
    classes,
    calculationContext?.lookups.primary.classChoiceFeatureCatalogs,
  )

  const resources = useMemo(() => {
    if (!character) return []
    const resolveClass = (entry: { name: string; source: string }) =>
      resolveClassReference(
        entry,
        { classesByKey: filteredClassLookup },
        { classesByKey: rawClassLookup },
      )
    const resolved = getCharacterClassResources(character, resolveClass, {
      catalogs: calculationContext?.lookups.primary.classChoiceFeatureCatalogs,
      featCastings: calculationContext?.featCastings,
      charismaModifier: calculationContext?.abilityScores.modifiers.charisma ?? 0,
      abilityModifiers: calculationContext?.abilityScores.modifiers,
      effects: calculationContext?.effects.declarations,
      effectContext: calculationContext?.effects.resolutionContext,
      unlimitedWildShape,
    })
    const counts = new Map<string, number>()
    for (const { id } of resolved) counts.set(id, (counts.get(id) ?? 0) + 1)
    const owners = new Map<string, number>()
    for (const entry of character.classProgression) {
      const id = getHitDiePoolId(entry)
      owners.set(id, (owners.get(id) ?? 0) + 1)
    }
    return resolved.map((resource) => {
      const owner = { name: resource.className, source: resource.classSource }
      const cls = resolveClass(owner)
      return {
        ...resource,
        canEdit:
          counts.get(resource.id) === 1 &&
          ('featOwner' in resource ||
            (owners.get(getHitDiePoolId(owner)) === 1 && !!cls && !cls.sourceIdentityConflict)),
      }
    })
  }, [character, calculationContext, filteredClassLookup, rawClassLookup, unlimitedWildShape])

  const apply = useCallback(
    (targets: EditableResource[], value: (resource: EditableResource) => number) => {
      const state = useCharacterStore.getState()
      if (
        !character ||
        state.activeCharacter !== character ||
        state.activeCharacterId !== character.id ||
        state.editSession !== editSession ||
        useGameDataStore.getState().gameData !== sourceData
      )
        return
      const result = changeRuntimePools(
        character,
        'class-resource',
        targets
          .filter(({ canEdit }) => canEdit)
          .map((resource) => ({
            id: resource.id,
            owner: { name: resource.className, source: resource.classSource },
            label: resource.label,
            declarationTarget: resource.declarationTarget,
            max: resource.max,
            value: value(resource),
          })),
      )
      if (result.events.length) updateCharacter(character.id, result.patch, result.events)
    },
    [character, editSession, sourceData, updateCharacter],
  )

  return {
    resources,
    unlimitedWildShape,
    updateCurrent: (id, value) =>
      apply(
        resources.filter((resource) => resource.id === id),
        () => value,
      ),
    resetResource: (id) =>
      apply(
        resources.filter((resource) => resource.id === id),
        ({ max }) => max,
      ),
    resetAll: () => apply(resources, ({ max }) => max),
  }
}
