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
  const id = sonnerToast[severity](title, {
    ...options,
    id: updateId,
    onAutoClose: (closed) => {
      const active = forget(closed)
      // Sonner applies same-ID updates asynchronously. An older timeout can start
      // exiting before the latest update renders, so move that result to a fresh toast.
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
    const id = Object.keys(visibleOptions).length
      ? sonnerToast[severity](title, visibleOptions)
      : sonnerToast[severity](title)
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
