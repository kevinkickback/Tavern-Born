import { CopySimple, Minus, Square, X } from '@phosphor-icons/react'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useState } from 'react'
import { invokeTitleBarWindow } from '@/lib/tauriTitleBar'

export function LinuxWindowControls() {
  const [ready, setReady] = useState(false)
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    let mounted = true
    let unlisten: (() => void) | undefined
    const refresh = () => {
      void invokeTitleBarWindow<boolean>('is_maximized')
        .then((value) => {
          if (mounted) setMaximized(value)
        })
        .catch(() => {})
    }

    void listen('tauri://resize', refresh, { target: { kind: 'Window', label: 'main' } })
      .then(async (stop) => {
        if (!mounted) {
          stop()
          return
        }
        unlisten = stop
        await invokeTitleBarWindow('set_decorations', false)
        if (mounted) {
          refresh()
          setReady(true)
        }
      })
      .catch(() => {})

    return () => {
      mounted = false
      unlisten?.()
    }
  }, [])

  if (!ready) return null

  return (
    <fieldset className="app-caption-controls" aria-label="Window controls">
      <button
        type="button"
        aria-label="Minimize window"
        onClick={() => void invokeTitleBarWindow('minimize').catch(() => {})}
      >
        <Minus size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={maximized ? 'Restore window' : 'Maximize window'}
        onClick={() => void invokeTitleBarWindow('toggle_maximize').catch(() => {})}
      >
        {maximized ? (
          <CopySimple size={14} aria-hidden="true" />
        ) : (
          <Square size={13} aria-hidden="true" />
        )}
      </button>
      <button
        type="button"
        className="app-caption-close"
        aria-label="Close window"
        onClick={() => void invokeTitleBarWindow('close').catch(() => {})}
      >
        <X size={15} aria-hidden="true" />
      </button>
    </fieldset>
  )
}
