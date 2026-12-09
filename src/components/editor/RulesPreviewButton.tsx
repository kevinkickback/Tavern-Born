import { type ReactNode, useEffect } from 'react'
import { useRulesPreview } from '@/components/editor/RulesPreviewManager'
import type { RulesPreviewDescriptor } from '@/components/editor/rulesPreviewState'

/** A focusable root trigger; all preview state and nested interaction stay in the manager. */
export function RulesPreviewButton({
  children,
  className,
  descriptor,
  dismissWithTrigger,
  label,
  description,
}: {
  children: ReactNode
  className?: string
  descriptor: RulesPreviewDescriptor
  dismissWithTrigger?: boolean
  label?: string
  description?: string
}) {
  const { cancelClose, dismissPreview, openPreview, pinPreview, scheduleClose } = useRulesPreview()

  useEffect(() => {
    if (dismissWithTrigger) return () => dismissPreview(descriptor)
  }, [descriptor, dismissPreview, dismissWithTrigger])

  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={false}
      aria-label={label}
      aria-description={description}
      className={className}
      onMouseEnter={(event) => openPreview(descriptor, event.currentTarget)}
      onMouseMove={cancelClose}
      onMouseLeave={scheduleClose}
      onFocus={(event) => openPreview(descriptor, event.currentTarget)}
      onBlur={(event) => {
        const destination = event.relatedTarget
        if (
          destination instanceof HTMLElement &&
          destination.closest('[data-rules-preview-layer]')
        ) {
          cancelClose()
          return
        }
        scheduleClose()
      }}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        pinPreview(descriptor, event.currentTarget)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        event.stopPropagation()
        pinPreview(descriptor, event.currentTarget, true)
      }}
    >
      {children}
    </button>
  )
}
