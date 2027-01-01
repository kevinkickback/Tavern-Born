import { type ReactNode, useEffect, useMemo } from 'react'
import { useRulesPreview } from '@/components/editor/RulesPreviewManager'
import type { RulesPreviewDescriptor } from '@/components/editor/rulesPreviewState'
import { cn } from '@/lib/utils'

/** A focusable root trigger; all preview state and nested interaction stay in the manager. */
export function RulesPreviewButton({
  children,
  className,
  descriptor,
  dismissWithTrigger,
  label,
  description,
  onSelect,
}: {
  children: ReactNode
  className?: string
  descriptor: RulesPreviewDescriptor | (() => RulesPreviewDescriptor)
  dismissWithTrigger?: boolean
  label?: string
  description?: string
  onSelect?: () => void
}) {
  const { cancelClose, dismissPreview, openPreview, pinPreview, scheduleClose } = useRulesPreview()

  const resolved = useMemo<{ value?: RulesPreviewDescriptor }>(
    () => ({ value: typeof descriptor === 'function' ? undefined : descriptor }),
    [descriptor],
  )
  const resolveDescriptor = () => {
    resolved.value ??= typeof descriptor === 'function' ? descriptor() : descriptor
    return resolved.value
  }

  useEffect(() => {
    if (dismissWithTrigger)
      return () => {
        if (resolved.value) dismissPreview(resolved.value)
      }
  }, [resolved, dismissPreview, dismissWithTrigger])

  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={false}
      aria-label={label}
      aria-description={description}
      className={cn('rules-reference-link', className)}
      onMouseEnter={(event) => openPreview(resolveDescriptor(), event.currentTarget)}
      onMouseMove={cancelClose}
      onMouseLeave={scheduleClose}
      onFocus={(event) => openPreview(resolveDescriptor(), event.currentTarget)}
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
        onSelect?.()
        pinPreview(resolveDescriptor(), event.currentTarget)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        event.stopPropagation()
        onSelect?.()
        pinPreview(resolveDescriptor(), event.currentTarget, true)
      }}
    >
      {children}
    </button>
  )
}
