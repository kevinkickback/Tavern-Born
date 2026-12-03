import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { WorkspaceOriginOptions } from '@/components/workspace/WorkspaceOriginOptions'
import { CreatorEntityDetails } from '../DetailCards'

const OPTIONS_ROW_SPACE = 112

export function CreatorChoiceDetails({
  entity,
  kind,
  subtitle,
  description,
  choices,
  hasChoices = !!choices,
  layoutKey,
}: {
  entity?: { name: string; source: string; page?: number }
  kind: 'Race' | 'Class' | 'Background'
  subtitle?: string
  description: ReactNode
  choices?: ReactNode
  hasChoices?: boolean
  layoutKey?: string
}) {
  const detailsContent = useRef<HTMLDivElement>(null)
  const [detailsHeight, setDetailsHeight] = useState(0)

  useLayoutEffect(() => {
    const content = detailsContent.current
    if (!entity || !content) return
    const measure = () => setDetailsHeight(Math.ceil(content.getBoundingClientRect().height))
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(content)
    measure()
    return () => observer?.disconnect()
  }, [entity])
  return (
    <CreatorEntityDetails
      entity={entity}
      subtitle={subtitle}
      placeholder={`Select a ${kind.toLowerCase()} to view details`}
    >
      <div
        className="flex h-[clamp(18rem,65dvh,34rem)] min-w-0 flex-none flex-col overflow-hidden md:h-auto md:flex-1"
        style={{ minHeight: detailsHeight + (hasChoices ? OPTIONS_ROW_SPACE : 0) }}
      >
        <section
          aria-label={`${kind} Details`}
          className="@container min-h-0 min-w-0 flex-1 overflow-y-auto pr-2 md:overscroll-contain"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: Scrollable rules also need keyboard access.
          tabIndex={0}
        >
          <div ref={detailsContent} className="flow-root space-y-2 pb-2">
            {description}
          </div>
        </section>
        <WorkspaceOriginOptions
          title={`${kind} Options`}
          origin={kind === 'Race' ? 'race' : kind === 'Class' ? 'class' : 'background'}
          hasChoices={hasChoices}
          layoutKey={layoutKey}
          wizardDetailsHeight={detailsHeight}
          className="creator-options [&_[data-slot=choice-row]]:py-2"
        >
          {choices}
        </WorkspaceOriginOptions>
      </div>
    </CreatorEntityDetails>
  )
}
