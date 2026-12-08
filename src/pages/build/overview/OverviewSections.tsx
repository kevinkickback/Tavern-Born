import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { AdditionalContentBadge } from '@/components/character/AdditionalContentBadge'
import { ManualAdjustments } from '@/components/character/ManualAdjustments'
import { useCharacterReadiness } from '@/hooks/character/useCharacterReadiness'
import type { HitPointsState } from '@/hooks/character/useHitPoints'
import type { SkillsState } from '@/hooks/character/useSkills'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import {
  characterUsesContentOutsideCatalog,
  getCachedGameDataAvailabilityIndex,
} from '@/lib/character/additionalContentAvailability'
import { getCharacterCompanionRoster } from '@/lib/character/companionDetails'
import { companionDetailsPath } from '@/lib/navigation/companionNavigation'
import { getEffectiveSources } from '@/lib/sourceCompatibility'
import { getImplicitSource } from '@/lib/sourcePresets'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Character } from '@/types/character'
import { CharacterOverviewDetails } from './CharacterOverview'
import { OverviewAttention } from './OverviewAttention'

export function OverviewSections({
  character,
  calculation,
  hitDicePools,
  skillChecks,
}: {
  character: Character
  calculation: CharacterCalculationContext
  hitDicePools: HitPointsState['hitDicePools']
  skillChecks: SkillsState
}) {
  const readiness = useCharacterReadiness(character, true)
  const companions = useMemo(() => {
    const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
    return getCharacterCompanionRoster(
      character,
      catalogs?.classes ?? calculation.classChoices.classes,
      catalogs,
    ).managed
  }, [character, calculation])
  const companionNameCounts = new Map<string, number>()
  for (const companion of companions) {
    const name = companion.name.toLowerCase()
    companionNameCounts.set(name, (companionNameCounts.get(name) ?? 0) + 1)
  }
  const gameData = useGameDataStore((state) => state.gameData)
  const usingIncludedSrd = useGameDataStore(
    (state) => !!state.sessionBundledSource || state.dataSourceConfig?.type === 'bundled',
  )
  const hasUnavailableContent = useMemo(
    () =>
      !!gameData &&
      characterUsesContentOutsideCatalog(character, getCachedGameDataAvailabilityIndex(gameData)),
    [character, gameData],
  )

  const sources = useMemo(() => {
    const catalog = gameData?.sources ?? []
    const names = new Map(
      catalog.map((source) => [source.abbreviation.trim().toUpperCase(), source.name]),
    )
    return getEffectiveSources(character.allowedSources ?? [], character.originSystem, catalog).map(
      (id) => ({
        id,
        name:
          usingIncludedSrd && id === getImplicitSource(character.originSystem)
            ? 'Included SRD'
            : (names.get(id) ?? id),
        unavailable: !!gameData && !names.has(id),
      }),
    )
  }, [character, gameData, usingIncludedSrd])

  return (
    <>
      {hasUnavailableContent && (
        <aside
          aria-label="Unavailable saved content"
          className="overview-content-notice flex shrink-0 flex-wrap items-center gap-2 bg-primary/5 px-3 py-2"
        >
          <AdditionalContentBadge showLabel />
          <p className="text-sm text-muted-foreground">
            Some choices are unavailable in the current game data. Your choices are still saved.
            Load their original source to use them fully.
          </p>
        </aside>
      )}
      <div className="overview-panels overview-section-surface rounded-xl border border-border">
        {readiness && <OverviewAttention readiness={readiness} />}
        <ManualAdjustments />
        {companions.length > 0 && (
          <section aria-label="Companions" className="space-y-2 border-t border-border p-3">
            <h2 className="font-display text-lg font-semibold">Companions</h2>
            <ul className="flex flex-wrap gap-x-4 gap-y-2">
              {companions.map((companion) => (
                <li key={companion.id} className="min-w-0">
                  <Link
                    to={companionDetailsPath(character.id, companion.id)}
                    className="wrap-anywhere font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {companion.name}
                    {(companionNameCounts.get(companion.name.toLowerCase()) ?? 0) > 1 && (
                      <span className="ml-1 text-sm text-muted-foreground">
                        {companion.kind === 'manual'
                          ? `(Manual · ${companion.manualCompanionType})`
                          : `(${[companion.label, companion.source].filter(Boolean).join(' · ')})`}
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <CharacterOverviewDetails
        calculation={calculation}
        hitDicePools={hitDicePools}
        skillChecks={skillChecks}
        sources={sources}
      />
    </>
  )
}
