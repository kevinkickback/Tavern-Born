import { useMemo } from 'react'
import { AdditionalContentBadge } from '@/components/character/AdditionalContentBadge'
import { ManualAdjustments } from '@/components/character/ManualAdjustments'
import { Button } from '@/components/ui/button'
import { WorkspaceBody, WorkspacePage } from '@/components/workspace'
import { useArmorClass } from '@/hooks/character/useArmorClass'
import { useCharacterActions } from '@/hooks/character/useCharacterActions'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useCharacterReadiness } from '@/hooks/character/useCharacterReadiness'
import { useHitPoints } from '@/hooks/character/useHitPoints'
import {
  characterUsesContentOutsideCatalog,
  createGameDataAvailabilityIndex,
} from '@/lib/character/additionalContentAvailability'
import { getEffectiveSources } from '@/lib/sourceCompatibility'
import { getImplicitSource } from '@/lib/sourcePresets'
import { cn } from '@/lib/utils'
import { type OverviewLayout, useAppPreferencesStore } from '@/store/appPreferencesStore'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { CharacterOverview } from './CharacterOverview'
import { OverviewAttention } from './OverviewAttention'
import './overview.css'

const OVERVIEW_LAYOUTS = {
  current: 'Current',
  portrait: 'Portrait Dashboard',
  dossier: 'Field Dossier',
} satisfies Record<OverviewLayout, string>

export function BuildOverviewPage() {
  const character = useCharacterStore((state) => state.activeCharacter)
  const layout = useAppPreferencesStore((state) => state.overviewLayout)
  const setLayout = useAppPreferencesStore((state) => state.setOverviewLayout)
  const calculation = useCharacterCalculationContext(character)
  const readiness = useCharacterReadiness(character)
  const actions = useCharacterActions(character)
  const { effectiveAC } = useArmorClass()
  const { effectiveMaxHP, hitDicePools } = useHitPoints()
  const gameData = useGameDataStore((state) => state.gameData)
  const usingIncludedSrd = useGameDataStore(
    (state) => !!state.sessionBundledSource || state.dataSourceConfig?.type === 'bundled',
  )
  const availability = useMemo(
    () => gameData && createGameDataAvailabilityIndex(gameData),
    [gameData],
  )
  const hasUnavailableContent = useMemo(
    () =>
      !!character && !!availability && characterUsesContentOutsideCatalog(character, availability),
    [character, availability],
  )

  const sources = useMemo(() => {
    if (!character) return []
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

  if (!character || !calculation || !readiness) return null

  return (
    <WorkspacePage>
      <WorkspaceBody
        className={cn('bg-workspace-pane p-4', layout === 'portrait' && 'overview-stable-scroll')}
      >
        <div className="@container mx-auto flex w-full max-w-7xl flex-col gap-3">
          <fieldset
            aria-label="Overview layout"
            className="flex flex-wrap items-center justify-end gap-1"
          >
            <span className="mr-1 text-xs text-muted-foreground" aria-hidden="true">
              Layout
            </span>
            {(Object.keys(OVERVIEW_LAYOUTS) as OverviewLayout[]).map((option) => (
              <Button
                key={option}
                type="button"
                size="sm"
                variant={layout === option ? 'default' : 'ghost'}
                aria-pressed={layout === option}
                onClick={() => setLayout(option)}
              >
                {OVERVIEW_LAYOUTS[option]}
              </Button>
            ))}
          </fieldset>
          {hasUnavailableContent && (
            <aside
              aria-label="Unavailable saved content"
              className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2"
            >
              <AdditionalContentBadge showLabel />
              <p className="text-sm text-muted-foreground">
                Some choices are unavailable in the current game data. Your choices are still saved.
                Load their original source to use them fully.
              </p>
            </aside>
          )}
          <CharacterOverview
            key={character.id}
            layout={layout}
            calculation={calculation}
            actions={actions}
            effectiveAC={effectiveAC}
            effectiveMaxHP={effectiveMaxHP}
            hitDicePools={hitDicePools}
            sources={sources}
            manualAdjustments={
              <aside aria-label="Manual Adjustments" className="grid min-w-0 grid-rows-1">
                <ManualAdjustments
                  neutralNotes={layout === 'dossier'}
                  statTiles={layout === 'portrait'}
                />
              </aside>
            }
            attention={
              <OverviewAttention
                key={JSON.stringify([
                  character.background.trim(),
                  character.backgroundSource?.trim(),
                ])}
                character={character}
                background={calculation.background}
                readiness={readiness}
                compact={layout !== 'current'}
              />
            }
          />
        </div>
      </WorkspaceBody>
    </WorkspacePage>
  )
}
