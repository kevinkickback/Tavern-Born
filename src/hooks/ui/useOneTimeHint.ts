import { useCallback, useEffect, useState } from 'react'
import { useAnchoredHintPosition } from '@/hooks/ui/useAnchoredHintPosition'
import { isHintDismissed, setHintDismissed, subscribeToHintReset } from '@/lib/storage/hints'

export function useOneTimeHint(id: string, selector: string, enabled: boolean) {
  const [dismissed, setDismissed] = useState(() => isHintDismissed(id))
  const position = useAnchoredHintPosition({
    enabled: enabled && !dismissed,
    selector,
    horizontalAlign: 'end',
  })

  useEffect(() => subscribeToHintReset(() => setDismissed(false)), [])

  const dismiss = useCallback(() => {
    setHintDismissed(id, true)
    setDismissed(true)
  }, [id])

  return { position: enabled && !dismissed ? position : null, dismiss }
}
