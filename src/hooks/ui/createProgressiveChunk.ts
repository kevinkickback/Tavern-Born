import { startTransition, useEffect, useState } from 'react'

// Suspense retries can hold a quickly resolved import behind the fallback.
// Progressively reveal content as soon as each download finishes.
export function createProgressiveChunk<Module>(load: () => Promise<Module>) {
  type Loaded = { module: Module }
  let loaded: Loaded | undefined
  let pending: Promise<Loaded> | undefined

  function preload() {
    pending ??= load().then(
      (module) => (loaded = { module }),
      (error: unknown) => {
        pending = undefined
        throw error
      },
    )
    return pending
  }

  function useProgressiveChunk() {
    const [chunk, setChunk] = useState<Loaded | { error: unknown } | undefined>(() => loaded)
    useEffect(() => {
      if (chunk !== undefined) return
      let mounted = true
      void preload().then(
        (result) => {
          if (mounted) startTransition(() => setChunk(result))
        },
        (error: unknown) => {
          if (mounted) setChunk({ error })
        },
      )
      return () => {
        mounted = false
      }
    }, [chunk])
    return chunk
  }

  return Object.assign(useProgressiveChunk, { preload })
}
