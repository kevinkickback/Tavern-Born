import { toast as sonnerToast } from 'sonner'
import { type ToastGroup, type ToastSeverity, useNotificationStore } from './notificationStore'

type SonnerOptions = NonNullable<Parameters<typeof sonnerToast.info>[1]>
type ToastOptions = SonnerOptions & {
  history?:
    | false
    | { title?: string; includeDescription?: boolean; key?: string; group?: ToastGroup }
}

function completedToast(severity: ToastSeverity) {
  return (...args: [title: string, options?: ToastOptions]) => {
    const [title, options] = args
    const history = options?.history
    if (history !== false) {
      useNotificationStore.getState().recordToast({
        severity,
        title: history?.title ?? title,
        description:
          history?.includeDescription && typeof options?.description === 'string'
            ? options.description
            : undefined,
        key: history?.key ?? options?.id,
        group: history?.group,
      })
    }

    if (!options || !('history' in options)) return sonnerToast[severity](...args)
    const { history: _history, ...visibleOptions } = options
    if (Object.keys(visibleOptions).length === 0) return sonnerToast[severity](title)
    return sonnerToast[severity](title, visibleOptions)
  }
}

// A progress indicator stays transient. Record the settled outcome when it is known.
export const toast = {
  error: completedToast('error'),
  info: completedToast('info'),
  success: completedToast('success'),
  warning: completedToast('warning'),
  dismiss: (...args: Parameters<typeof sonnerToast.dismiss>) => sonnerToast.dismiss(...args),
}
