import { startTransition, useEffect, useState } from 'react'

// Suspense retries can hold a quickly resolved import behind the fallback.
// Overview reveals the summary and sections as soon as each download finishes.
export function createOverviewChunk<Module extends object>(load: () => Promise<Module>) {
  let loaded: Module | undefined
  let pending: Promise<Module> | undefined

  return function useOverviewChunk() {
    const [chunk, setChunk] = useState<Module | 'unavailable' | undefined>(() => loaded)
    useEffect(() => {
      if (chunk !== undefined) return
      let mounted = true
      pending ??= load().then(
        (module) => {
          loaded = module
          return module
        },
        (error: unknown) => {
          pending = undefined
          throw error
        },
      )
      void pending.then(
        (module) => {
          if (mounted) startTransition(() => setChunk(() => module))
        },
        () => {
          if (mounted) setChunk('unavailable')
        },
      )
      return () => {
        mounted = false
      }
    }, [chunk])
    return chunk
  }
}
