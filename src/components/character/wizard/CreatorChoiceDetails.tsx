import type { ReactNode } from 'react'
import { WorkspaceOriginOptions } from '@/components/workspace/WorkspaceOriginOptions'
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
      <div className="flex h-[clamp(18rem,65dvh,34rem)] min-h-0 min-w-0 flex-none flex-col overflow-hidden md:h-auto md:flex-1">
        <section
          aria-label={`${kind} Details`}
          className="@container min-h-0 min-w-0 flex-1 space-y-2 overflow-y-auto pb-2 pr-2 md:overscroll-contain"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: Scrollable rules also need keyboard access.
          tabIndex={0}
        >
          {description}
        </section>
        <WorkspaceOriginOptions
          title={`${kind} Options`}
          wizard
          className="creator-options [&_[data-slot=choice-row]]:py-2"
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
