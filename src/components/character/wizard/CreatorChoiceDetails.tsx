import type { ReactNode } from 'react'
import { WorkspaceOriginOptions } from '@/components/workspace/WorkspaceOriginOptions'
import { cn } from '@/lib/utils'
import { CreatorEntityDetails } from '../DetailCards'

export function CreatorChoiceDetails({
  entity,
  kind,
  subtitle,
  description,
  choices,
  hasChoices = !!choices,
}: {
  entity?: { name: string; source: string; page?: number }
  kind: 'Race' | 'Class' | 'Background'
  subtitle?: string
  description: ReactNode
  choices?: ReactNode
  hasChoices?: boolean
}) {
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
          title={`${kind} Options`}
          className="creator-options h-auto max-h-none min-h-0 rounded-md border border-primary/30 [&>div:first-child]:min-h-9 [&>div]:px-3 [&_[data-slot=choice-row]]:py-2"
        >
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
