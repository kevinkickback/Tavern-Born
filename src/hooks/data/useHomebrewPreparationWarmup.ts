import { useEffect } from 'react'
import { warmHomebrewPreparation } from '@/lib/5etools/catalogClient'

/** Load the shared worker code while browsing, before an explicit edit needs it. */
export function useHomebrewPreparationWarmup() {
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)])
    void warmHomebrewPreparation(signal).catch(() => {})
    return () => controller.abort()
  }, [])
}
