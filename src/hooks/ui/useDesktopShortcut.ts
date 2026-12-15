import { useEffect, useEffectEvent } from 'react'

type DesktopShortcutKey = 'n' | 'p' | 's'

export function desktopShortcutModifier() {
  const electronPlatform = window.electronAPI?.platform
  if (electronPlatform) return electronPlatform === 'darwin' ? 'Meta' : 'Control'

  const tauriPlatform = document.documentElement.dataset.tauriTitleBar
  if (tauriPlatform === 'macos') return 'Meta'
  if (tauriPlatform === 'windows' || tauriPlatform === 'linux') return 'Control'
}

export function desktopShortcutAriaKey(key: DesktopShortcutKey) {
  const modifier = desktopShortcutModifier()
  if (modifier) return `${modifier}+${key.toUpperCase()}`
}

export function useDesktopShortcut(key: DesktopShortcutKey, enabled: boolean, run: () => void) {
  const modifier = desktopShortcutModifier()
  const runShortcut = useEffectEvent(run)

  useEffect(() => {
    if (!modifier || !enabled) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        event.ctrlKey !== (modifier === 'Control') ||
        event.metaKey !== (modifier === 'Meta') ||
        event.key.toLowerCase() !== key
      )
        return

      // App-level commands stay out of modal dialogs and focused auxiliary surfaces.
      if (
        document.querySelector(
          '[data-state="open"]:is([data-slot="dialog-overlay"], [data-slot="alert-dialog-overlay"]), [aria-modal="true"]',
        ) ||
        (event.target instanceof Element &&
          event.target.closest(
            '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
          ))
      )
        return

      event.preventDefault()
      runShortcut()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [key, enabled, modifier])
}
