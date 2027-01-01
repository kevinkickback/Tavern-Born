import { useCallback, useMemo } from 'react'
import {
  type EntityReference,
  type RaceReference,
  resolveBackgroundReference,
  resolveClassReference,
  resolveRaceReference,
} from '@/lib/5etools/entityResolvers'
import {
  buildBackgroundLookup,
  buildClassLookup,
  buildItemTypeLookup,
  buildRaceLookup,
  buildSpellLookup,
} from '@/lib/5etools/lookups'
import { buildSuppressedKeys } from '@/lib/5etools/reprints'
import { XPHB_LEGACY_RACE_KEYS } from '@/lib/5etools/rulesetMetadata'
import { buildItemLookup } from '@/lib/5etools/startingEquipment'
import { buildClassChoiceFeatureCatalogs } from '@/lib/character/classChoiceFeatureCatalogs'
import { buildRecursiveLookup } from '@/lib/renderer/recursiveTooltip'
import { getEffectiveSources } from '@/lib/sourceCompatibility'
import { useGameDataStore } from '@/store/gameDataStore'
import { useFilteredGameDataParams } from './useFilteredGameData'
import { useBackgroundLookup, useClassLookup, useRaceLookup, useSpellLookup } from './useGameData'

interface WizardGameDataParams {
  allowedSources?: string[]
  originSystem?: '2014' | '2024'
  preferNewerPrintings?: boolean
}

export function useWizardGameData({
  allowedSources,
  originSystem,
  preferNewerPrintings = false,
}: WizardGameDataParams) {
  const effectiveSources = useMemo(() => {
    if (!allowedSources) return undefined
    return getEffectiveSources(allowedSources, originSystem || '2014')
  }, [allowedSources, originSystem])
  const filteredData = useFilteredGameDataParams({
    allowedSources: effectiveSources,
    preferNewerPrintings,
    originSystem: originSystem || '2014',
  })
  const rawClassLookup = useClassLookup()
  const rawRaceLookup = useRaceLookup()
  const rawBackgroundLookup = useBackgroundLookup()
  const rawSpellLookup = useSpellLookup()
  const rawData = useGameDataStore((state) => state.gameData)

  const races = useMemo(() => {
    if (!effectiveSources || effectiveSources.length === 0) return filteredData.races
    const allowed = new Set(
      getEffectiveSources(effectiveSources, originSystem || '2014', filteredData.sources),
    )
    const entities = filteredData.races.flatMap((race) => [race, ...(race.subraces ?? [])])
    const suppressed =
      preferNewerPrintings || originSystem === '2024'
        ? buildSuppressedKeys(entities, new Set(effectiveSources), filteredData.sources)
        : undefined
    return filteredData.races.map((race) => ({
      ...race,
      subraces: (race.subraces ?? []).filter((subrace) => {
        const source = subrace.source ?? race.source
        return (
          (allowed.has(source.toUpperCase()) ||
            (originSystem === '2024' &&
              XPHB_LEGACY_RACE_KEYS.has(`${race.name}|${race.source}`))) &&
          !(suppressed?.has(`${subrace.name}|${source}`) ?? false)
        )
      }),
    }))
  }, [
    effectiveSources,
    filteredData.races,
    filteredData.sources,
    originSystem,
    preferNewerPrintings,
  ])
  const classes = useMemo(
    () => filteredData.classes.filter((classEntity) => !classEntity.isSidekick),
    [filteredData.classes],
  )
  const itemLookup = useMemo(
    () => buildItemLookup([...filteredData.items, ...filteredData.itemsBase]),
    [filteredData.items, filteredData.itemsBase],
  )
  const filteredLookups = useMemo(
    () => ({
      classesByKey: buildClassLookup(classes),
      racesByKey: buildRaceLookup(races),
      backgroundsByKey: buildBackgroundLookup(filteredData.backgrounds),
    }),
    [classes, races, filteredData.backgrounds],
  )
  const rawLookups = useMemo(
    () => ({
      classesByKey: filteredData.homebrewMechanicalLookups?.classesByKey ?? rawClassLookup,
      racesByKey: filteredData.homebrewMechanicalLookups?.racesByKey ?? rawRaceLookup,
      backgroundsByKey:
        filteredData.homebrewMechanicalLookups?.backgroundsByKey ?? rawBackgroundLookup,
    }),
    [rawClassLookup, rawRaceLookup, rawBackgroundLookup, filteredData.homebrewMechanicalLookups],
  )

  const resolveRace = useCallback(
    (reference: RaceReference) => resolveRaceReference(reference, filteredLookups, rawLookups),
    [filteredLookups, rawLookups],
  )
  const resolveClass = useCallback(
    (reference: EntityReference) => resolveClassReference(reference, filteredLookups, rawLookups),
    [filteredLookups, rawLookups],
  )
  const resolveBackground = useCallback(
    (reference: EntityReference) =>
      resolveBackgroundReference(reference, filteredLookups, rawLookups),
    [filteredLookups, rawLookups],
  )
  const spellLookups = useMemo(
    () => ({
      spellsByKey: buildSpellLookup(filteredData.spells),
      rawSpellsByKey: filteredData.homebrewMechanicalLookups?.spellsByKey ?? rawSpellLookup,
    }),
    [filteredData.spells, filteredData.homebrewMechanicalLookups, rawSpellLookup],
  )
  const creationLookups = useMemo(
    () => ({
      ...spellLookups,
      classChoiceFeatureCatalogs: buildClassChoiceFeatureCatalogs(filteredData),
      startingEquipment: {
        rawItems: filteredData.homebrewMechanicalLookups?.startingEquipmentItems ?? [
          ...(rawData?.items ?? []),
          ...(rawData?.itemsBase ?? []),
        ],
        availableItems: [...filteredData.items, ...filteredData.itemsBase],
        classes,
        backgrounds: filteredData.backgrounds,
        itemTypes: buildItemTypeLookup(rawData?.itemTypes ?? []),
      },
    }),
    [spellLookups, rawData, filteredData, classes],
  )

  const recursiveLookup = useMemo(
    () =>
      buildRecursiveLookup(
        { ...filteredData, races, classes },
        {
          allowedSources,
          originSystem: originSystem || '2014',
          sourceCatalog: filteredData.sources,
        },
      ),
    [filteredData, races, classes, allowedSources, originSystem],
  )
  return {
    recursiveLookup,
    ...filteredData,
    races,
    classes,
    itemLookup,
    creationLookups,
    resolveRace,
    resolveClass,
    resolveBackground,
  }
}
