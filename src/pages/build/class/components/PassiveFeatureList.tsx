import { CaretRight } from '@phosphor-icons/react'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { resolveSubclassFeatureRefs } from '@/lib/5etools/classData'
import { cn } from '@/lib/utils'
import type { Subclass5e } from '@/types/5etools'
import type { ClassFeatureDisplay, SelectedFeatureState } from './DetailsPanel'

interface BuildClassPassiveFeatureListProps {
  passiveFeatures: Array<ClassFeatureDisplay & { level?: number }>
  focusLevel?: number
  selectedFeature: SelectedFeatureState | null
  viewingSubclassData?: Subclass5e
  detailCollapsed: boolean
  onSelectFeature: (feature: SelectedFeatureState) => void
  onExpandDetails: () => void
}

export function BuildClassPassiveFeatureList({
  passiveFeatures,
  focusLevel,
  selectedFeature,
  viewingSubclassData,
  detailCollapsed,
  onSelectFeature,
  onExpandDetails,
}: BuildClassPassiveFeatureListProps) {
  const focusIndex =
    focusLevel === undefined ? -1 : passiveFeatures.findIndex(({ level }) => level === focusLevel)
  const focus = useRouteFocusTarget<HTMLButtonElement>(focusIndex >= 0)
  return (
    <div className="grid gap-x-2 gap-y-0.5 @sm:grid-cols-2 @2xl:grid-cols-3">
      {passiveFeatures.map((feature, index) => {
        const selected =
          feature.origin || selectedFeature?.origin
            ? JSON.stringify(feature.origin) === JSON.stringify(selectedFeature?.origin)
            : selectedFeature?.name === feature.name && selectedFeature?.source === feature.source
        return (
          <button
            key={
              feature.origin
                ? JSON.stringify(feature.origin)
                : `${feature.name}|${feature.source ?? ''}`
            }
            type="button"
            ref={index === focusIndex ? focus.ref : undefined}
            aria-label={feature.name}
            aria-description={feature.level === undefined ? undefined : `Level ${feature.level}`}
            aria-pressed={selected}
            onClick={() => {
              onSelectFeature({
                origin: feature.origin,
                name: feature.name,
                source: feature.source,
                entries: resolveSubclassFeatureRefs(
                  feature.entries ?? [],
                  viewingSubclassData?.shortName,
                ),
              })
              if (detailCollapsed) onExpandDetails()
            }}
            className={cn(
              'w-full min-w-0 gap-2 text-left px-2 py-1.5 rounded-md hover:bg-accent/10 hover:text-accent transition-colors group flex items-center justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2',
              selected && 'bg-accent/10 text-accent',
              index === focusIndex && focus.highlighted && 'animate-route-focus',
            )}
          >
            {feature.level !== undefined && (
              <span
                aria-hidden="true"
                className="shrink-0 rounded-sm bg-muted/60 px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
              >
                Lvl {feature.level}
              </span>
            )}
            <span className="min-w-0 flex-1 text-sm font-medium">{feature.name}</span>
            {(feature.entries ?? []).length > 0 && (
              <CaretRight className="h-3 w-3 text-muted-foreground group-hover:text-accent flex-shrink-0" />
            )}
          </button>
        )
      })}
    </div>
  )
}
