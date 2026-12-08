import { useEffect, useState } from 'react'
import { Toaster } from 'sonner'

const toastOffset = { bottom: 'var(--app-toast-bottom)', right: 'var(--app-toast-right)' }

export function AppToaster() {
  const [hidden, setHidden] = useState(() => document.hidden)
  useEffect(() => {
    const updateVisibility = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', updateVisibility)
    return () => document.removeEventListener('visibilitychange', updateVisibility)
  }, [])

  return (
    <div data-app-toaster="" data-document-hidden={hidden}>
      <Toaster
        closeButton
        position="bottom-right"
        offset={toastOffset}
        mobileOffset={toastOffset}
      />
    </div>
  )
}
