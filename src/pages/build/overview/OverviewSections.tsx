import { useMemo } from 'react'
import { AdditionalContentBadge } from '@/components/character/AdditionalContentBadge'
import { ManualAdjustments } from '@/components/character/ManualAdjustments'
import { useCharacterActions } from '@/hooks/character/useCharacterActions'
import { useCharacterReadiness } from '@/hooks/character/useCharacterReadiness'
import type { HitPointsState } from '@/hooks/character/useHitPoints'
import type { SkillsState } from '@/hooks/character/useSkills'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import {
  characterUsesContentOutsideCatalog,
  createGameDataAvailabilityIndex,
} from '@/lib/character/additionalContentAvailability'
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
  const actions = useCharacterActions(character, calculation)
  const gameData = useGameDataStore((state) => state.gameData)
  const usingIncludedSrd = useGameDataStore(
    (state) => !!state.sessionBundledSource || state.dataSourceConfig?.type === 'bundled',
  )
  const availability = useMemo(
    () => gameData && createGameDataAvailabilityIndex(gameData),
    [gameData],
  )
  const hasUnavailableContent = useMemo(
    () => !!availability && characterUsesContentOutsideCatalog(character, availability),
    [character, availability],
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
        {readiness && (
          <OverviewAttention
            key={JSON.stringify([character.background.trim(), character.backgroundSource?.trim()])}
            character={character}
            background={calculation.background}
            readiness={readiness}
          />
        )}
        <ManualAdjustments />
      </div>
      <CharacterOverviewDetails
        calculation={calculation}
        actions={actions}
        hitDicePools={hitDicePools}
        skillChecks={skillChecks}
        sources={sources}
      />
    </>
  )
}
