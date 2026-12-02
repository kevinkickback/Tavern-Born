import {
  type ReactNode,
  type Ref,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from 'react'
import { WorkspaceOriginOptions } from '@/components/workspace/WorkspaceOriginOptions'
import { cn } from '@/lib/utils'
import { CreatorEntityDetails } from '../DetailCards'

export interface CreatorChoiceReview {
  check: () => boolean
}

export interface CreatorChoiceReviewProps {
  onChoicesPendingChange?: (pending: boolean) => void
  choicesReviewRef?: Ref<CreatorChoiceReview>
}

function flashChoice(target: HTMLElement) {
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  target
    .getAnimations?.()
    .find((animation) => animation.id === 'race-choice-flash')
    ?.cancel()
  const flash = 'inset 0 0 0 2px var(--primary)'
  const animation = target.animate?.(
    reduced
      ? [{ boxShadow: flash }, { boxShadow: 'none' }]
      : [
          { transform: 'translateX(0)', boxShadow: flash },
          { transform: 'translateX(-4px)', boxShadow: flash },
          { transform: 'translateX(4px)' },
          { transform: 'translateX(-2px)' },
          { transform: 'translateX(0)', boxShadow: 'none' },
        ],
    { duration: 400, easing: 'ease-out' },
  )
  if (animation) animation.id = 'race-choice-flash'
}

export function CreatorChoiceDetails({
  entity,
  kind,
  subtitle,
  description,
  choices,
  hasChoices = !!choices,
  pending = false,
  onChoicesPendingChange,
  choicesReviewRef,
}: CreatorChoiceReviewProps & {
  entity?: { name: string; source: string; page?: number }
  kind: 'Race' | 'Class' | 'Background'
  subtitle?: string
  description: ReactNode
  choices?: ReactNode
  hasChoices?: boolean
  pending?: boolean
}) {
  const statusId = useId()
  const optionsRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => onChoicesPendingChange?.(pending), [onChoicesPendingChange, pending])
  useImperativeHandle(choicesReviewRef, () => ({
    check: () => {
      if (!pending) return true
      const options = optionsRef.current
      if (!options) return false
      const rows = options.querySelectorAll<HTMLElement>('[data-race-choice-pending]')
      rows.forEach(flashChoice)
      const first = rows[0]
      const control =
        first?.querySelector<HTMLElement>('[data-creator-choice-control]:not(:disabled)') ??
        first?.querySelector<HTMLElement>('[role="combobox"]:not(:disabled)') ??
        first?.querySelector<HTMLElement>('button:not(:disabled)')
      const target = control ?? options
      target.focus()
      return false
    },
  }))
  return (
    <CreatorEntityDetails
      entity={entity}
      subtitle={subtitle}
      placeholder={`Select a ${kind.toLowerCase()} to view details`}
    >
      <div
        className={cn(
          'grid min-h-0 flex-1 gap-3 md:overflow-hidden',
          hasChoices ? 'creator-choice-layout' : 'md:grid-rows-[minmax(0,1fr)_auto]',
        )}
      >
        <section
          aria-label={`${kind} Details`}
          className="@container min-h-0 min-w-0 space-y-2 px-0.5 md:overflow-y-auto md:overscroll-contain md:pr-2"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: Scrollable rules also need keyboard access.
          tabIndex={0}
        >
          {description}
        </section>
        <WorkspaceOriginOptions
          ref={optionsRef}
          title={`${kind} Options`}
          tabIndex={-1}
          aria-describedby={hasChoices ? statusId : undefined}
          className="creator-options h-auto max-h-none min-h-0 rounded-md border border-primary/30 [&>div:first-child]:min-h-9 [&>div]:px-3 [&_[data-slot=choice-row]]:py-2"
          headerAction={
            pending && <span className="text-xs font-medium text-primary">Choices remaining</span>
          }
        >
          {hasChoices && (
            <p id={statusId} className="sr-only" aria-live="polite">
              {pending
                ? `Complete the ${kind.toLowerCase()} choices to continue.`
                : `${kind} choices are ready.`}
            </p>
          )}
          <div hidden={!hasChoices}>{choices}</div>
          {!hasChoices && (
            <p className="py-2.5 text-xs text-muted-foreground">
              This {kind.toLowerCase()} has no options to configure.
            </p>
          )}
        </WorkspaceOriginOptions>
      </div>
    </CreatorEntityDetails>
  )
}
