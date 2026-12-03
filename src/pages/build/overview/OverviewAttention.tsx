import { ArrowRight, CheckCircle, Info, WarningCircle } from '@phosphor-icons/react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { StartingEquipmentBlocks } from '@/components/character/StartingEquipmentBlocks'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { useBackgroundProvenanceMutations } from '@/hooks/character/useBackgroundProvenanceMutations'
import { getEquipmentBlockSelection } from '@/lib/5etools/startingEquipment'
import {
  buildChoiceDestination,
  findBuildChoice,
  needsBuildAttention,
} from '@/lib/character/buildChoices'
import { addReadinessFocus } from '@/lib/navigation/readinessFocus'
import type { CharacterReadinessResult } from '@/lib/readiness/types'
import { cn } from '@/lib/utils'
import { useBackgroundStartingEquipment } from '@/pages/build/background/model/useBackgroundStartingEquipment'
import type { Background5e } from '@/types/5etools'
import type { Character } from '@/types/character'

const MIN_PREVIEW_ROWS = 3

export function OverviewAttention({
  character,
  background,
  readiness,
}: {
  character: Character
  background: Background5e | undefined
  readiness: CharacterReadinessResult
}) {
  const [editing, setEditing] = useState(false)
  const [previewCount, setPreviewCount] = useState(MIN_PREVIEW_ROWS)
  const headingId = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const previewArea = useRef<HTMLDivElement>(null)
  const viewAll = useRef<HTMLButtonElement>(null)
  const fullListHeading = useRef<HTMLHeadingElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const { applyBackgroundSelection } = useBackgroundProvenanceMutations()
  const { picker, ownerAvailable, resetDraft } = useBackgroundStartingEquipment(
    character,
    background,
    applyBackgroundSelection,
  )
  const equipmentIssue = 'starting-equipment:background'
  const equipmentPending = readiness.blockingIssues.find((issue) => issue.id === equipmentIssue)
  const canEditEquipment =
    ownerAvailable &&
    (picker.needsApplication ||
      picker.blocks.some(
        (block) =>
          (!block.isFixed &&
            (block.choiceKeys.length > 1 ||
              getEquipmentBlockSelection(block, picker.choices).needsReselection)) ||
          Object.values(block.options).some((option) =>
            option.genericChoices?.some((choice) => choice.candidates.length > 0),
          ),
      ))
  const blockingIssues =
    equipmentPending && canEditEquipment
      ? [
          equipmentPending,
          ...readiness.blockingIssues.filter((issue) => issue !== equipmentPending),
        ]
      : readiness.blockingIssues
  const issues = [...blockingIssues, ...readiness.recommendations]
  const needsAttention = blockingIssues.length > 0
  const hasSuggestions = readiness.recommendations.length > 0
  const issueCount = issues.length
  const isCaughtUp = issueCount === 0
  const canExpandPreview = issueCount > MIN_PREVIEW_ROWS && typeof ResizeObserver !== 'undefined'

  useLayoutEffect(() => {
    const area = previewArea.current
    const list = area?.firstElementChild
    if (!canExpandPreview || !area || !list) return

    const measure = () => {
      const bounds = list.getBoundingClientRect()
      if (bounds.width === 0) return
      const rows = Array.from(list.children)
      const rowEnd = (index: number) => rows[index].getBoundingClientRect().bottom - bounds.top
      // Only the first three rows contribute to the shared panel's intrinsic height.
      const minimum = `${Math.ceil(rowEnd(MIN_PREVIEW_ROWS - 1))}px`
      if (area.style.minBlockSize !== minimum) area.style.minBlockSize = minimum

      const available = area.getBoundingClientRect().height
      let count = MIN_PREVIEW_ROWS
      while (count < issueCount && rowEnd(count) <= available) count++

      const focusedRow = document.activeElement?.closest('li')
      if (focusedRow && rows.indexOf(focusedRow) >= count) viewAll.current?.focus()
      setPreviewCount(count)
    }

    measure()
    let frame: number | undefined
    const observer = new ResizeObserver(() => {
      if (frame !== undefined) return
      // Updating the minimum can resize the observed panel again.
      frame = requestAnimationFrame(() => {
        frame = undefined
        measure()
      })
    })
    observer.observe(area)
    observer.observe(list)
    return () => {
      observer.disconnect()
      if (frame !== undefined) cancelAnimationFrame(frame)
      area.style.removeProperty('min-block-size')
    }
  }, [canExpandPreview, issueCount])

  const setEquipmentDialogOpen = (open: boolean) => {
    if (!open) resetDraft()
    setEditing(open)
  }

  const renderIssues = (items: CharacterReadinessResult['issues'], preview = false) => (
    <ul aria-label="Setup items" className={cn('grid min-w-0', !preview && 'gap-1.5')}>
      {items.map((issue, index) => {
        const inlineEquipment = issue.id === equipmentIssue && canEditEquipment
        const required = issue.severity === 'blocking'
        const choice = findBuildChoice(readiness.buildChoices ?? [], issue.id)
        const destination =
          choice?.editor && needsBuildAttention(choice)
            ? buildChoiceDestination(choice)
            : addReadinessFocus(issue.navigationTarget, issue.id)
        const outsidePreview = preview && index >= previewCount
        const description = (
          <span
            className={cn(
              'min-w-0 flex-1 wrap-anywhere',
              inlineEquipment && 'overview-equipment-description',
            )}
          >
            <span
              className={cn('block font-medium', preview && 'truncate')}
              title={preview ? issue.title : undefined}
            >
              {issue.title}
              {inlineEquipment && (
                <span className="text-muted-foreground"> · {background?.name}</span>
              )}
            </span>
            {!preview && !required && (
              <span className="block text-xs font-medium text-info-foreground">Suggestion</span>
            )}
            <span
              className={cn('block text-xs text-muted-foreground', preview && 'truncate')}
              title={preview ? issue.explanation : undefined}
            >
              {preview && needsAttention && !required && (
                <span className="text-info-foreground">Suggestion · </span>
              )}
              {issue.explanation}
            </span>
          </span>
        )
        return (
          <li
            key={issue.id}
            className={cn(
              'overview-action min-w-0',
              preview ? 'overview-action-preview border-b border-border' : 'rounded-md border',
            )}
            data-required={required || undefined}
            aria-hidden={outsidePreview || undefined}
            inert={outsidePreview || undefined}
          >
            {inlineEquipment ? (
              <div
                className={cn(
                  'flex flex-wrap items-center gap-x-3 gap-y-1 px-2 transition-colors hover:bg-warning/10',
                  preview ? 'py-1' : 'rounded-md py-1.5',
                )}
              >
                {description}
                <div className="overview-equipment-actions flex max-w-full flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="overview-choose-equipment h-auto min-h-8 whitespace-normal hover:bg-warning/10"
                    aria-haspopup="dialog"
                    onClick={(event) => {
                      trigger.current = event.currentTarget
                      setEditing(true)
                    }}
                  >
                    Choose equipment here
                  </Button>
                  <Button asChild size="sm" variant="ghost" className="hover:bg-warning/10">
                    <Link to={destination} aria-label="Open Background" title="Open Background">
                      <span className={cn(preview && 'overview-background-label')}>
                        Open Background
                      </span>
                      <ArrowRight aria-hidden />
                    </Link>
                  </Button>
                </div>
              </div>
            ) : (
              <Link
                to={destination}
                className={cn(
                  'flex min-w-0 items-center gap-3 px-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary',
                  required ? 'hover:bg-warning/10' : 'overview-suggestion-action',
                  preview ? 'min-h-9 py-2' : 'rounded-md py-1.5',
                )}
              >
                {description}
                <ArrowRight className="overview-action-arrow size-4 shrink-0" aria-hidden="true" />
              </Link>
            )}
          </li>
        )
      })}
    </ul>
  )

  return (
    <section
      data-testid="overview-attention"
      aria-labelledby={headingId}
      className="overview-attention @container/attention flex min-w-0 flex-col"
      data-tone={needsAttention ? 'required' : hasSuggestions ? 'suggestions' : 'clear'}
    >
      <div className="overview-attention-header flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2.5">
        <h2
          id={headingId}
          ref={heading}
          tabIndex={-1}
          className="flex items-center gap-2 text-base font-semibold"
        >
          {needsAttention ? (
            <WarningCircle className="size-5 shrink-0 text-warning" weight="fill" aria-hidden />
          ) : hasSuggestions ? (
            <Info className="size-5 shrink-0 text-info" aria-hidden />
          ) : (
            <CheckCircle className="size-5 shrink-0 text-success" aria-hidden />
          )}
          {needsAttention
            ? 'Needs attention'
            : hasSuggestions
              ? 'Recommendations'
              : 'All caught up'}
        </h2>
        <p
          className={cn(
            'text-sm font-semibold tabular-nums text-info-foreground',
            !hasSuggestions && 'sr-only',
          )}
          aria-live="polite"
        >
          {hasSuggestions &&
            `${readiness.recommendations.length} ${readiness.recommendations.length === 1 ? 'suggestion' : 'suggestions'}`}
        </p>
      </div>
      {isCaughtUp && (
        <p className="grid flex-1 place-items-center px-3 py-4 text-center text-sm text-muted-foreground">
          Your character has no pending choices at their current level.
        </p>
      )}
      {issues.length > 0 && (
        <div
          ref={previewArea}
          className={cn('mt-1', canExpandPreview && 'overview-adaptive-preview')}
        >
          {renderIssues(canExpandPreview ? issues : issues.slice(0, MIN_PREVIEW_ROWS), true)}
        </div>
      )}
      <Dialog>
        {issues.length > MIN_PREVIEW_ROWS && (
          <DialogTrigger asChild>
            <Button
              ref={viewAll}
              size="sm"
              variant="ghost"
              className={cn(
                'overview-view-all flex',
                needsAttention
                  ? 'text-warning-foreground hover:bg-warning/10'
                  : 'overview-suggestion-action text-info-foreground',
              )}
            >
              View all {issues.length} actions <ArrowRight aria-hidden />
            </Button>
          </DialogTrigger>
        )}
        <DialogContent
          className="overview-list-dialog min-h-0"
          onCloseAutoFocus={(event) => {
            if (issues.length <= MIN_PREVIEW_ROWS) {
              event.preventDefault()
              heading.current?.focus()
            }
          }}
        >
          <DialogHeader>
            <DialogTitle ref={fullListHeading} tabIndex={-1}>
              Character setup
            </DialogTitle>
            <DialogDescription>Review all outstanding choices and suggestions.</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto overscroll-contain">{renderIssues(issues)}</div>
        </DialogContent>
      </Dialog>
      <Dialog open={editing} onOpenChange={setEquipmentDialogOpen}>
        <DialogContent
          className="max-h-[85vh] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            const target = trigger.current?.isConnected
              ? trigger.current
              : (fullListHeading.current ?? heading.current)
            target?.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle>Background starting equipment</DialogTitle>
            <DialogDescription>
              {background?.name} · Choices apply to the current character.
            </DialogDescription>
          </DialogHeader>
          {canEditEquipment && <StartingEquipmentBlocks {...picker} />}
          {!ownerAvailable && (
            <p className="text-sm text-muted-foreground">
              The starting equipment rules are unavailable.
            </p>
          )}
          {ownerAvailable && equipmentPending && !canEditEquipment && (
            <p className="text-sm text-muted-foreground">
              Review this choice on the Background page.
            </p>
          )}
          {!equipmentPending && ownerAvailable && (
            <p role="status" className="text-sm text-success">
              Equipment choice resolved.
            </p>
          )}
          <DialogFooter>
            <Button type="button" size="sm" onClick={() => setEquipmentDialogOpen(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
