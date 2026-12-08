import { ArrowRight, CheckCircle, Info, WarningCircle } from '@phosphor-icons/react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { buildChoiceDestination, needsBuildAttention } from '@/lib/character/buildChoices'
import { addReadinessFocus } from '@/lib/navigation/readinessFocus'
import type { CharacterReadinessResult } from '@/lib/readiness/types'
import { cn } from '@/lib/utils'

const MIN_PREVIEW_ROWS = 3

export function OverviewAttention({ readiness }: { readiness: CharacterReadinessResult }) {
  const [previewCount, setPreviewCount] = useState(MIN_PREVIEW_ROWS)
  const headingId = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const dialogTitle = useRef<HTMLHeadingElement>(null)
  const previewArea = useRef<HTMLDivElement>(null)
  const viewAll = useRef<HTMLButtonElement>(null)
  const backgroundEquipment = readiness.blockingIssues.find(
    ({ id }) => id === 'starting-equipment:background',
  )
  const blocking = backgroundEquipment
    ? [
        backgroundEquipment,
        ...readiness.blockingIssues.filter((issue) => issue !== backgroundEquipment),
      ]
    : readiness.blockingIssues
  const issues = [...blocking, ...readiness.recommendations]
  const needsAttention = readiness.blockingIssues.length > 0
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

  const renderIssues = (items: CharacterReadinessResult['issues'], preview = false) => (
    <ul aria-label="Setup items" className={cn('grid min-w-0', !preview && 'gap-1.5')}>
      {items.map((issue, index) => {
        const required = issue.severity === 'blocking'
        const classChoice = readiness.buildChoices?.find(
          (choice) =>
            choice.editor?.kind === 'class-choice' &&
            needsBuildAttention(choice) &&
            choice.destination === issue.navigationTarget &&
            choice.issueIds?.includes(issue.id),
        )
        const destination = classChoice
          ? buildChoiceDestination(classChoice)
          : addReadinessFocus(issue.navigationTarget, issue.id)
        const outsidePreview = preview && index >= previewCount
        const description = (
          <span className="min-w-0 flex-1 wrap-anywhere">
            <span
              className={cn('block font-medium', preview && 'truncate')}
              title={preview ? issue.title : undefined}
            >
              {issue.title}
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
          initialFocusRef={dialogTitle}
          onCloseAutoFocus={(event) => {
            if (issues.length <= MIN_PREVIEW_ROWS) {
              event.preventDefault()
              heading.current?.focus()
            }
          }}
        >
          <DialogHeader>
            <DialogTitle ref={dialogTitle} tabIndex={-1} className="outline-none">
              Character setup
            </DialogTitle>
            <DialogDescription>Review all outstanding choices and suggestions.</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto overscroll-contain">{renderIssues(issues)}</div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
