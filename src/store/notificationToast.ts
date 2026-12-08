import { CheckCircle, Info, WarningCircle, XCircle } from '@phosphor-icons/react'
import { type AnimationEvent, createElement, Fragment } from 'react'
import { toast as sonnerToast, type ToastT } from 'sonner'
import { type ToastGroup, type ToastSeverity, useNotificationStore } from './notificationStore'

type SonnerOptions = NonNullable<Parameters<typeof sonnerToast.info>[1]>
type ToastOptions = SonnerOptions & {
  history?:
    | false
    | { title?: string; includeDescription?: boolean; key?: string; group?: ToastGroup }
}

const groupedToasts = new Map<string, { id: string | number; reopen: () => void }>()
let latestToastId: string | number | undefined
let nextCountdownId = 1
const toastIcons = { error: XCircle, info: Info, success: CheckCircle, warning: WarningCircle }
const DEFAULT_TOAST_DURATION = 4_000

function showToast(severity: ToastSeverity, title: string, options: SonnerOptions) {
  if (options.duration === Infinity) return sonnerToast[severity](title, options)

  const duration = Math.max(0, options.duration || DEFAULT_TOAST_DURATION)
  let expired = false
  const countdown = createElement('span', {
    key: nextCountdownId++,
    'aria-hidden': true,
    'data-app-toast-countdown': '',
    style: { animationDuration: `${duration}ms` },
    onAnimationEnd: (event: AnimationEvent<HTMLSpanElement>) => {
      if (event.animationName !== 'app-toast-countdown' || expired) return
      const surface = event.currentTarget.closest('[data-sonner-toast]')
      if (surface?.getAttribute('data-removed') !== 'false') return
      expired = true
      try {
        options.onAutoClose?.({ ...options, id, title, type: severity })
      } finally {
        sonnerToast.dismiss(id)
      }
    },
  })
  const id: ToastT['id'] = sonnerToast[severity](title, {
    ...options,
    // The visual countdown owns expiry so the bar and dismissal use one clock.
    duration: Infinity,
    icon: createElement(
      Fragment,
      null,
      options.icon ?? createElement(toastIcons[severity], { 'aria-hidden': true }),
      countdown,
    ),
    onDismiss: (dismissed) => {
      if (!expired) options.onDismiss?.(dismissed)
    },
  })
  return id
}

function showGroupedToast(
  severity: ToastSeverity,
  title: string,
  group: ToastGroup,
  options: SonnerOptions,
) {
  const key = `${severity}:${group.key}`
  const previous = groupedToasts.get(key)
  // Sonner leaves same-ID updates in place. Replace an older toast so this gain is readable.
  const updateId = previous && previous.id === latestToastId ? previous.id : undefined
  if (previous && updateId === undefined) sonnerToast.dismiss(previous.id)

  const forget = ({ id }: ToastT) => {
    const active = groupedToasts.get(key)
    if (active?.id !== id) return
    groupedToasts.delete(key)
    return active
  }
  const id = showToast(severity, title, {
    ...options,
    id: updateId,
    onAutoClose: (closed) => {
      const active = forget(closed)
      // Sonner applies same-ID updates asynchronously. Move the pending result to
      // a fresh toast if the older countdown expires before that update renders.
      if (active && active !== current) active.reopen()
      options.onAutoClose?.(closed)
    },
    onDismiss: (dismissed) => {
      forget(dismissed)
      options.onDismiss?.(dismissed)
    },
  })
  const current = {
    id,
    reopen: () => {
      showGroupedToast(severity, title, group, options)
    },
  }
  groupedToasts.set(key, current)
  latestToastId = id
  return id
}

function completedToast(severity: ToastSeverity) {
  return (title: string, options?: ToastOptions) => {
    const { history, ...visibleOptions } = options ?? {}
    const group = history && history.key === undefined ? history.group : undefined
    if (history !== false) {
      useNotificationStore.getState().recordToast({
        severity,
        title: history?.title ?? title,
        description:
          history?.includeDescription && typeof visibleOptions.description === 'string'
            ? visibleOptions.description
            : undefined,
        key: history?.key ?? (group ? undefined : visibleOptions.id),
        group,
      })
    }

    if (group) return showGroupedToast(severity, title, group, visibleOptions)
    const id = showToast(severity, title, visibleOptions)
    latestToastId = id
    return id
  }
}

// A progress indicator stays transient. Record the settled outcome when it is known.
export const toast = {
  error: completedToast('error'),
  info: completedToast('info'),
  success: completedToast('success'),
  warning: completedToast('warning'),
  dismiss: (id?: string | number) => {
    if (id === undefined || id === latestToastId) latestToastId = undefined
    for (const [key, active] of groupedToasts) {
      if (id === undefined || active.id === id) groupedToasts.delete(key)
    }
    return sonnerToast.dismiss(id)
  },
}
