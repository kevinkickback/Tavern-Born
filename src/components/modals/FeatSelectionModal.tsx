import { Warning } from '@phosphor-icons/react'
import { memo, type RefObject, useCallback, useMemo } from 'react'
import { RenderedEntryWithTooltip } from '@/components/editor/RenderedEntryWithTooltip'
import {
  type ActiveFilters,
  type CategoryLimit,
  type FilterSection,
  SelectionModal,
} from '@/components/modals/SelectionModal'
import { Badge } from '@/components/ui/badge'
import { useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { featCategoryToFull } from '@/lib/5etools/classData'
import { extractUniqueFeatCategories } from '@/lib/5etools/filters'
import {
  checkAllPrerequisites,
  type PrereqCharacterSnapshot,
} from '@/lib/calculations/prerequisites'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import type { RecursiveLookup } from '@/lib/renderer/recursiveTooltip'
import { cn } from '@/lib/utils'
import type { Feat5e } from '@/types/5etools'

interface FeatCardProps {
  feat: Feat5e
  isSelected: boolean
  prereqMet: boolean
  prereqReasons: string[]
  recursiveLookup: RecursiveLookup
}

const FeatCard = memo(function FeatCard({
  feat,
  isSelected,
  prereqMet,
  prereqReasons,
  recursiveLookup,
}: FeatCardProps) {
  const descriptionEntries = feat.entries ?? []
  const categoryLabel =
    typeof feat.category === 'string' && feat.category.length > 0
      ? featCategoryToFull(feat.category)
      : null

  return (
    <div className="p-3.5">
      <div className="flex items-start justify-between gap-2 mb-1">
        <span
          className={cn(
            'font-semibold text-sm leading-tight',
            !prereqMet && !isSelected && 'text-muted-foreground',
          )}
        >
          {feat.name}
        </span>
        <div className="flex gap-1 flex-shrink-0">
          {feat.source && (
            <Badge variant="outline" className="text-xs px-1.5 py-0 h-5 text-muted-foreground">
              {feat.source}
            </Badge>
          )}
          {categoryLabel && (
            <Badge variant="outline" className="text-xs px-1.5 py-0 h-5 text-muted-foreground">
              {categoryLabel}
            </Badge>
          )}
          {isSelected && (
            <Badge className="text-xs px-1.5 py-0 h-5 bg-accent text-accent-foreground">✓</Badge>
          )}
        </div>
      </div>

      {!prereqMet && prereqReasons.length > 0 && (
        <div className="flex items-start gap-1.5 mb-1.5 px-2 py-1.5 rounded bg-warning/10 border border-warning/20">
          <Warning className="h-3.5 w-3.5 text-warning flex-shrink-0 mt-0.5" weight="fill" />
          <p className="text-xs leading-snug text-warning-foreground">
            {prereqReasons.join(' · ')}
          </p>
        </div>
      )}

      {descriptionEntries.length > 0 && (
        <RenderedEntryWithTooltip
          entry={descriptionEntries}
          className={cn(
            'text-sm text-muted-foreground line-clamp-5 leading-snug',
            !prereqMet && !isSelected && 'opacity-70',
          )}
          recursiveLookup={recursiveLookup}
        />
      )}
    </div>
  )
})

export interface FeatSelectionModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  fallbackFocusRef?: RefObject<HTMLElement | null>
  feats: Feat5e[]
  maxSelections: number
  minSelections?: number
  title?: string
  initialSelectedIds?: string[]
  characterSnapshot: PrereqCharacterSnapshot
  prerequisiteSnapshotForFeat?: (feat: Feat5e) => PrereqCharacterSnapshot
  requirePrerequisites?: boolean | ((feat: Feat5e) => boolean)
  initialFilters?: ActiveFilters
  swapOnLimit?: boolean
  onConfirm: (selectedFeats: Feat5e[]) => void
}

export function FeatSelectionModal({
  open,
  onOpenChange,
  fallbackFocusRef,
  feats,
  maxSelections,
  minSelections = 0,
  title,
  initialSelectedIds = [],
  characterSnapshot,
  prerequisiteSnapshotForFeat,
  requirePrerequisites = false,
  initialFilters,
  swapOnLimit = true,
  onConfirm,
}: FeatSelectionModalProps) {
  const recursiveLookup = useRecursiveLookup()

  const featCategoryOptions = useMemo(() => {
    return extractUniqueFeatCategories(feats)
      .map((code) => ({
        value: code,
        label: featCategoryToFull(code),
      }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [feats])

  const { prereqMap, hasUnmetPrerequisites } = useMemo(() => {
    const map = new Map<string, { met: boolean; reasons: string[]; required: boolean }>()
    let hasUnmet = false
    for (const f of feats) {
      const result = checkAllPrerequisites(f, prerequisiteSnapshotForFeat?.(f) ?? characterSnapshot)
      map.set(getFeatSelectionKey(f), {
        met: result.met,
        reasons: result.failures,
        required:
          typeof requirePrerequisites === 'function'
            ? requirePrerequisites(f)
            : requirePrerequisites,
      })
      if (!result.met) hasUnmet = true
    }
    return { prereqMap: map, hasUnmetPrerequisites: hasUnmet }
  }, [feats, characterSnapshot, prerequisiteSnapshotForFeat, requirePrerequisites])

  const filterSections: FilterSection[] = useMemo(
    () => [
      ...(featCategoryOptions.length > 1
        ? [
            {
              key: 'featCategory',
              label: 'Categories',
              type: 'checkboxes' as const,
              options: featCategoryOptions,
              columns: 1 as const,
            },
          ]
        : []),
      ...(hasUnmetPrerequisites
        ? [
            {
              key: 'prereq',
              label: 'Prerequisites',
              type: 'switches' as const,
              options: [
                {
                  value: 'showUnmet',
                  label: 'Show feats with unmet or unverified prerequisites',
                },
              ],
            },
          ]
        : []),
    ],
    [featCategoryOptions, hasUnmetPrerequisites],
  )

  const categories: CategoryLimit<Feat5e>[] = useMemo(
    () => [
      {
        key: 'all',
        label: maxSelections === 1 ? 'feat' : 'feats',
        max: maxSelections,
        test: () => true,
      },
    ],
    [maxSelections],
  )

  const matchItem = useCallback(
    (item: Feat5e, search: string, activeFilters: ActiveFilters) => {
      if (search && !item.name.toLowerCase().includes(search.toLowerCase())) return false
      const selectedCategories = activeFilters.featCategory
      if (selectedCategories && selectedCategories.size > 0) {
        if (!item.category || !selectedCategories.has(item.category)) {
          return false
        }
      }
      const showUnmet = activeFilters.prereq?.has('showUnmet') ?? false
      if (!showUnmet) {
        const prereq = prereqMap.get(getFeatSelectionKey(item))
        if (prereq && !prereq.met) return false
      }
      return true
    },
    [prereqMap],
  )

  const renderCard = useCallback(
    (item: Feat5e, isSelected: boolean) => {
      const prereq = prereqMap.get(getFeatSelectionKey(item)) ?? {
        met: true,
        reasons: [],
      }
      return (
        <FeatCard
          feat={item}
          isSelected={isSelected}
          prereqMet={prereq.met}
          prereqReasons={prereq.reasons}
          recursiveLookup={recursiveLookup}
        />
      )
    },
    [prereqMap, recursiveLookup],
  )

  return (
    <SelectionModal
      open={open}
      onOpenChange={onOpenChange}
      fallbackFocusRef={fallbackFocusRef}
      title={title ?? (initialSelectedIds.length ? 'Change feat' : 'Choose a feat')}
      items={feats}
      getItemId={getFeatSelectionKey}
      renderCard={renderCard}
      matchItem={matchItem}
      filterSections={filterSections}
      categories={categories}
      isItemEligible={
        requirePrerequisites
          ? (feat) => {
              const rule = prereqMap.get(getFeatSelectionKey(feat))
              return !!rule && (!rule.required || rule.met)
            }
          : undefined
      }
      getConfirmationError={
        minSelections > 0 || requirePrerequisites
          ? (ids) => {
              if (ids.size < minSelections)
                return `Choose ${minSelections} feat${minSelections === 1 ? '' : 's'}.`
              if (
                requirePrerequisites &&
                [...ids].some(
                  (id) =>
                    !prereqMap.has(id) ||
                    (!initialSelectedIds.includes(id) &&
                      prereqMap.get(id)?.required &&
                      !prereqMap.get(id)?.met),
                )
              )
                return 'A selected feat is unavailable or no longer meets its prerequisites.'
            }
          : undefined
      }
      swapOnLimit={swapOnLimit}
      initialSelectedIds={initialSelectedIds}
      initialFilters={initialFilters}
      onConfirm={(_ids, items) => onConfirm(items)}
    />
  )
}
