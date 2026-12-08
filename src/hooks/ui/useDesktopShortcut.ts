import { useEffect, useEffectEvent } from 'react'

type DesktopShortcutKey = 'n' | 'p' | 's'

export function desktopShortcutAriaKey(key: DesktopShortcutKey) {
  const platform = window.electronAPI?.platform
  if (!platform) return undefined
  return `${platform === 'darwin' ? 'Meta' : 'Control'}+${key.toUpperCase()}`
}

export function useDesktopShortcut(key: DesktopShortcutKey, enabled: boolean, run: () => void) {
  const platform = window.electronAPI?.platform
  const runShortcut = useEffectEvent(run)

  useEffect(() => {
    if (!platform || !enabled) return

    const onKeyDown = (event: KeyboardEvent) => {
      const mac = platform === 'darwin'
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        event.ctrlKey !== !mac ||
        event.metaKey !== mac ||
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
  }, [key, enabled, platform])
}
