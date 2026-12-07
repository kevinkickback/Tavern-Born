import {
  ArrowsClockwise,
  PencilSimple,
  SlidersHorizontal,
  Trash,
  WarningCircle,
} from '@phosphor-icons/react'
import { memo, useMemo } from 'react'
import { GameContent } from '@/components/editor/GameContent'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { WorkspaceDetailContent, WorkspacePaneHeader } from '@/components/workspace'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { featCategoryToFull } from '@/lib/5etools/classData'
import { exactStartingItemUid } from '@/lib/5etools/startingEquipmentIdentity'
import {
  checkAllPrerequisites,
  type PrereqCharacterSnapshot,
} from '@/lib/calculations/prerequisites'
import { cn } from '@/lib/utils'
import type { Feat5e, Raw5ePrereq } from '@/types/5etools'
import type { Feat } from '@/types/character'

interface FeatDetailCardProps {
  feat: Pick<Feat, 'id' | 'name' | 'source' | 'options'>
  featData: Feat5e | undefined
  characterSnapshot: PrereqCharacterSnapshot
  onRemove?: (name: string, source: string) => void
  onReplace?: () => void
  onCompleteSetup?: (
    name: string,
    source: string,
    grantVariant?: string,
    provenanceChoiceId?: string,
    classFeatChoiceId?: string,
    fixedGrant?: boolean,
  ) => void
  onEditSetup?: (
    name: string,
    source: string,
    grantVariant?: string,
    provenanceChoiceId?: string,
    classFeatChoiceId?: string,
    fixedGrant?: boolean,
  ) => void
  isBonus?: boolean
  isOrigin?: boolean
  grantedBy?: string
  grantVariant?: string
  fixedGrant?: boolean
  grantVariantLabel?: string
  provenanceChoiceId?: string
  classFeatChoiceId?: string
  optionsPending?: boolean
  optionsConfigured?: boolean
  selected?: boolean
  highlighted?: boolean
  onSelect?: (name: string, source: string) => void
}

export const FeatDetailCard = memo(function FeatDetailCard({
  feat,
  featData,
  characterSnapshot,
  onRemove,
  onReplace,
  onCompleteSetup,
  onEditSetup,
  isBonus,
  isOrigin,
  grantedBy,
  grantVariant,
  fixedGrant,
  grantVariantLabel,
  provenanceChoiceId,
  classFeatChoiceId,
  optionsPending,
  optionsConfigured,
  selected,
  highlighted,
  onSelect,
}: FeatDetailCardProps) {
  const { ref: routeFocusRef, highlighted: routeFocusHighlighted } =
    useRouteFocusTarget<HTMLDivElement>(!!highlighted)
  const prerequisiteResult = useMemo(
    () =>
      featData
        ? checkAllPrerequisites(featData as { prerequisite?: Raw5ePrereq[] }, characterSnapshot)
        : undefined,
    [featData, characterSnapshot],
  )
  const originLabel = isOrigin
    ? grantedBy
      ? `Origin · ${grantedBy.split(': ').slice(1).join(': ') || grantedBy}`
      : 'Origin feat'
    : (grantedBy ?? (isBonus ? 'Bonus' : 'Manual'))
  const mastered =
    optionsConfigured &&
    feat.options?.weaponMastery &&
    exactStartingItemUid(feat.options.weaponMastery)
  const provenance = [originLabel, grantVariantLabel, mastered && `Mastered ${mastered.name}`]
    .filter(Boolean)
    .join(' · ')
  const issue = !featData
    ? 'Feat data unavailable'
    : prerequisiteResult && !prerequisiteResult.met
      ? prerequisiteResult.status === 'unsupported'
        ? 'Prereqs need review'
        : 'Prereqs unmet'
      : undefined
  const needsSetup = optionsPending && !!featData
  const setup = needsSetup ? onCompleteSetup : optionsConfigured ? onEditSetup : undefined
  const setupLabel = needsSetup ? 'Complete setup' : 'Edit feat options'

  return (
    <div
      ref={routeFocusRef}
      data-slot="feat-tile"
      className={cn(
        'relative w-full min-w-0 max-w-[22rem] rounded-lg border border-border bg-workspace-pane px-3 py-2.5 transition-colors hover:bg-surface-hover',
        selected && 'bg-surface-selected ring-1 ring-inset ring-primary/45',
        routeFocusHighlighted && 'animate-route-focus',
      )}
    >
      <button
        type="button"
        aria-label={`Select ${feat.name}`}
        aria-pressed={selected}
        title={[feat.name, provenance, issue].filter(Boolean).join(' · ')}
        className="absolute inset-0 z-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        onClick={() => onSelect?.(feat.name, feat.source)}
      />
      <div className="pointer-events-none relative z-10">
        <div className="flex h-7 items-center gap-2">
          <h3 className="min-w-0 flex-1 truncate text-sm font-semibold leading-5">{feat.name}</h3>
          <div className="flex shrink-0 items-center gap-1">
            {setup && (
              <Button
                size="sm"
                variant={needsSetup ? 'outline' : 'accentOutline'}
                aria-label={setupLabel}
                title={setupLabel}
                data-feat-edit-setup-btn={needsSetup ? undefined : 'true'}
                className={cn(
                  'pointer-events-auto h-7 gap-1 px-1.5 text-xs',
                  needsSetup
                    ? 'border-warning/40 text-warning-foreground hover:border-warning/60 hover:bg-warning/10'
                    : 'size-7 p-0',
                )}
                onClick={() =>
                  setup(
                    feat.name,
                    feat.source,
                    grantVariant,
                    provenanceChoiceId,
                    classFeatChoiceId,
                    fixedGrant,
                  )
                }
              >
                {needsSetup ? (
                  <>
                    <SlidersHorizontal aria-hidden />
                    {setupLabel}
                  </>
                ) : (
                  <PencilSimple aria-hidden />
                )}
              </Button>
            )}
            {onReplace && (
              <Button
                variant="ghost"
                size="icon"
                className="pointer-events-auto size-7 text-muted-foreground hover:text-primary"
                onClick={onReplace}
                title="Change feat"
                aria-label={`Change ${feat.name}`}
              >
                <ArrowsClockwise aria-hidden />
              </Button>
            )}
            {onRemove && (
              <Button
                variant="ghost"
                size="icon"
                className="pointer-events-auto size-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                onClick={() => onRemove(feat.name, feat.source)}
                title="Remove feat"
                aria-label={`Remove ${feat.name}`}
              >
                <Trash aria-hidden />
              </Button>
            )}
          </div>
        </div>
        <div className="mt-1 flex h-5 min-w-0 items-center gap-2 text-xs">
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-muted-foreground',
              isOrigin ? 'text-amber-600 dark:text-amber-400' : grantedBy && 'text-primary',
            )}
          >
            {provenance}
          </span>
          {issue && (
            <span className="shrink-0 text-warning-foreground">
              <WarningCircle className="size-3.5" aria-hidden />
              <span className="sr-only">{issue}</span>
            </span>
          )}
          {feat.source && (
            <Badge variant="outline" className="h-5 shrink-0 px-1.5 text-[11px]">
              {feat.source}
            </Badge>
          )}
        </div>
      </div>
    </div>
  )
})

interface FeatDetailsInspectorProps {
  featName: string | null
  featData: Feat5e | undefined
  characterSnapshot: PrereqCharacterSnapshot
}

export function FeatDetailsInspector({
  featName,
  featData,
  characterSnapshot,
}: FeatDetailsInspectorProps) {
  const categoryLabel =
    typeof featData?.category === 'string' && featData.category.length > 0
      ? featCategoryToFull(featData.category)
      : null
  const prerequisiteResult = featData
    ? checkAllPrerequisites(featData as { prerequisite?: Raw5ePrereq[] }, characterSnapshot)
    : undefined
  const descriptionEntries = featData?.entries ?? []

  return (
    <>
      <WorkspacePaneHeader title="Feat details" className="pr-20" />
      <ScrollArea className="flex-1 overflow-hidden">
        <WorkspaceDetailContent className="space-y-4">
          {!featName ? (
            <div className="flex h-32 items-center justify-center text-center text-sm text-muted-foreground">
              Select a feat to inspect its rules.
            </div>
          ) : (
            <>
              <div>
                <h2 className="font-display text-xl font-bold">{featName}</h2>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {featData?.source && <Badge variant="outline">{featData.source}</Badge>}
                  {categoryLabel && <Badge variant="secondary">{categoryLabel}</Badge>}
                  <Badge
                    variant="outline"
                    className={cn(
                      prerequisiteResult?.met
                        ? 'border-success/40 text-success'
                        : 'border-warning/50 text-warning-foreground',
                    )}
                  >
                    {!prerequisiteResult
                      ? 'Feat data unavailable'
                      : prerequisiteResult.met
                        ? 'Prerequisites met'
                        : prerequisiteResult.status === 'unsupported'
                          ? 'Prerequisites need review'
                          : 'Prerequisites unmet'}
                  </Badge>
                </div>
              </div>
              <Separator />
              {prerequisiteResult &&
                !prerequisiteResult.met &&
                prerequisiteResult.failures.length > 0 && (
                  <div className="border-warning border-l-2 bg-warning/5 px-3 py-2 text-sm text-warning-foreground">
                    {prerequisiteResult.failures.join(' · ')}
                  </div>
                )}
              {descriptionEntries.length > 0 ? (
                <GameContent
                  entry={descriptionEntries}
                  className="space-y-2 text-sm leading-relaxed [&_li]:my-1 [&_ol]:ml-4 [&_ol]:list-decimal [&_p]:my-2 [&_ul]:ml-4 [&_ul]:list-disc"
                />
              ) : (
                <p className="text-sm italic text-muted-foreground">No description available.</p>
              )}
            </>
          )}
        </WorkspaceDetailContent>
      </ScrollArea>
    </>
  )
}
