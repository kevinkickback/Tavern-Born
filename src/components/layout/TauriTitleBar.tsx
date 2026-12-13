import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { invokeTitleBarWindow } from '@/lib/tauriTitleBar'
import { useAppPreferencesStore } from '@/store/appPreferencesStore'
import { LinuxWindowControls } from './LinuxWindowControls'

function TauriTitleBar() {
  const appearance = useAppPreferencesStore((state) => state.themeAppearance)
  const platform = document.documentElement.dataset.tauriTitleBar
  useEffect(() => {
    if (platform === 'windows') {
      void invokeTitleBarWindow('set_theme', appearance).catch(() => {})
    }
  }, [appearance, platform])

  return (
    <div className="app-title-bar">
      <div className="app-title-drag" data-tauri-drag-region aria-hidden="true" />
      {platform === 'linux' && <LinuxWindowControls />}
    </div>
  )
}

export function mountTauriTitleBar() {
  // Window controls stay available if the workspace is blocked or shows its error fallback.
  createRoot(document.body.appendChild(document.createElement('div'))).render(<TauriTitleBar />)
}
