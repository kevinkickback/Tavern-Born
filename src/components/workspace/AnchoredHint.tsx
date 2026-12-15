import {
  arrow,
  autoUpdate,
  detectOverflow,
  flip,
  offset,
  shift,
  useFloating,
} from '@floating-ui/react-dom'
import { X } from '@phosphor-icons/react'
import { type CSSProperties, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AnchoredHintPosition } from '@/hooks/ui/useAnchoredHintPosition'
import { getTitleBarSafeTop } from '@/lib/overlayPosition'
import { cn } from '@/lib/utils'
import { useAppPreferencesStore } from '@/store/appPreferencesStore'

const HINT_BOUNCE_DISTANCE = 20

interface AnchoredHintProps {
  position: AnchoredHintPosition | null
  width: number
  onDismiss: () => void
  children: ReactNode
  dismissLabel?: string
  dismissOnReferenceAction?: boolean
  className?: string
}

export function AnchoredHint({
  position,
  width,
  onDismiss,
  children,
  dismissLabel = 'Dismiss hint',
  dismissOnReferenceAction = false,
  className,
}: AnchoredHintProps) {
  const hasShownRef = useRef(false)
  const markShown = useCallback(() => {
    hasShownRef.current = true
  }, [])
  const actionReference = position?.reference ?? null
  useEffect(() => {
    if (!dismissOnReferenceAction || !actionReference) return
    actionReference.addEventListener('click', onDismiss)
    return () => actionReference.removeEventListener('click', onDismiss)
  }, [actionReference, dismissOnReferenceAction, onDismiss])

  if (!position || typeof document === 'undefined') return null
  return createPortal(
    <AnchoredHintContent
      position={position}
      width={width}
      onDismiss={onDismiss}
      dismissLabel={dismissLabel}
      className={className}
      animateOnMount={!hasShownRef.current}
      onShown={markShown}
    >
      {children}
    </AnchoredHintContent>,
    document.body,
  )
}

function AnchoredHintContent({
  position,
  width,
  onDismiss,
  children,
  dismissLabel,
  className,
  animateOnMount,
  onShown,
}: Omit<AnchoredHintProps, 'position'> & {
  position: AnchoredHintPosition
  animateOnMount: boolean
  onShown: () => void
}) {
  const [animate] = useState(animateOnMount)
  const uiScale = useAppPreferencesStore((state) => state.uiScale)
  const padding = {
    top: getTitleBarSafeTop(uiScale),
    right: 16,
    bottom: 16,
    left: 16,
  }
  const arrowRef = useRef<HTMLDivElement>(null)
  const { refs, floatingStyles, isPositioned, middlewareData, placement } = useFloating({
    placement: position.placement,
    strategy: 'fixed',
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(position.gap),
      flip({ padding }),
      shift({ padding }),
      arrow({ element: arrowRef, padding: 14 }),
      {
        name: 'bounce',
        async fn(state) {
          // Narrow the animation at the viewport edge without changing where the hint rests.
          const above = state.placement.startsWith('top')
          const overflow = await detectOverflow(state, { padding })
          const space = above ? -overflow.top : -overflow.bottom
          const distance = Math.max(0, Math.min(HINT_BOUNCE_DISTANCE, space))
          return { data: { y: above ? -distance : distance } }
        },
      },
    ],
  })

  useEffect(() => {
    refs.setReference(position.reference)
  }, [position.reference, refs])
  useEffect(() => {
    if (isPositioned) onShown()
  }, [isPositioned, onShown])

  const arrowX = middlewareData.arrow?.x
  const side = placement.split('-')[0]
  const placeAbove = side === 'top'

  return (
    <div
      ref={refs.setFloating}
      className={cn('pointer-events-none z-[70]', !isPositioned && 'invisible')}
      style={{ ...floatingStyles, width: `${width / 16}rem` }}
      role="status"
    >
      <div
        className={cn(
          'pointer-events-none relative rounded-lg border border-primary bg-surface-raised px-3 py-2 text-sm text-foreground shadow-2xl',
          animate && isPositioned && 'motion-safe:animate-hint-bounce',
          className,
        )}
        style={
          {
            '--hint-bounce-y': `${middlewareData.bounce?.y ?? 0}px`,
          } as CSSProperties
        }
      >
        <div
          ref={arrowRef}
          className={cn(
            'absolute size-3.5 rotate-45 border-primary bg-surface-raised',
            placeAbove ? '-bottom-[7px] border-r border-b' : '-top-[7px] border-l border-t',
          )}
          style={{ left: arrowX ?? 18 }}
        />
        <button
          type="button"
          className="pointer-events-auto absolute top-1.5 right-1.5 inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          onClick={onDismiss}
          aria-label={dismissLabel}
        >
          <X className="size-3.5" />
        </button>
        <div className="pr-8 leading-snug">{children}</div>
      </div>
    </div>
  )
}
