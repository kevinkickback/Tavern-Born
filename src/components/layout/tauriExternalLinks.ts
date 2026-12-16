import { invoke } from '@tauri-apps/api/core'
import { toast } from '@/store/notificationToast'

export function openTauriExternalLink(event: MouseEvent) {
  if (event.defaultPrevented || (event.button !== 0 && event.button !== 1)) return
  if (!(event.target instanceof Element)) return

  const link = event.target.closest<HTMLAnchorElement>('a[href][target="_blank"]')
  if (!link || link.protocol !== 'https:' || link.hasAttribute('download')) return

  // WebKit can reject the external navigation before it requests a new window.
  event.preventDefault()
  void invoke('open_external_link', { url: link.href }).catch(() => {
    toast.error('The link could not be opened in your browser.')
  })
}
