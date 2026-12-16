import { useEffect, useState } from 'react'

export function useDesktopAppVersion() {
  const [version, setVersion] = useState('')

  useEffect(() => {
    const installedVersion = import.meta.env.TAURI_DESKTOP
      ? import('@tauri-apps/api/app').then(({ getVersion }) => getVersion())
      : window.electronAPI?.getAppVersion()
    void installedVersion?.then(setVersion).catch(() => {})
  }, [])

  return version
}
