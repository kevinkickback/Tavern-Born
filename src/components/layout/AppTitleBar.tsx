import { useEffect } from 'react'
import { getTitleBarOverlayHeight } from '@/lib/overlayPosition'
import { invokeTitleBarWindow } from '@/lib/tauriTitleBar'
import { useAppPreferencesStore } from '@/store/appPreferencesStore'
import { LinuxWindowControls } from './LinuxWindowControls'

export function AppTitleBar() {
  const appearance = useAppPreferencesStore((state) => state.themeAppearance)
  const uiScale = useAppPreferencesStore((state) => state.uiScale)

  useEffect(() => {
    if (import.meta.env.TAURI_DESKTOP) return
    // Electron's native title-bar overlay accepts hex colors. Computed Radix colors may
    // serialize as display-p3, which the main-process validation intentionally rejects.
    const shellColor = appearance === 'dark' ? '#111113' : '#cdced6'
    const symbolColor = appearance === 'dark' ? '#fafafa' : '#1c2024'
    const height = getTitleBarOverlayHeight(uiScale)
    window.electronAPI?.setTitleBarOverlay?.(shellColor, symbolColor, height)
  }, [appearance, uiScale])

  useEffect(() => {
    if (
      !import.meta.env.TAURI_DESKTOP ||
      document.documentElement.dataset.tauriTitleBar !== 'windows'
    ) {
      return
    }
    void invokeTitleBarWindow('set_theme', appearance).catch(() => {})
  }, [appearance])

  if (import.meta.env.TAURI_DESKTOP) {
    return (
      <div className="app-title-bar flex h-(--workspace-titlebar-height) bg-app-shell">
        <div className="app-title-drag min-w-0 flex-1" data-tauri-drag-region aria-hidden="true" />
        {document.documentElement.dataset.tauriTitleBar === 'linux' && <LinuxWindowControls />}
      </div>
    )
  }

  return (
    <div
      className="app-drag col-[2/4] row-start-1 h-(--workspace-titlebar-height) shrink-0 bg-app-shell"
      aria-hidden="true"
    />
  )
}
