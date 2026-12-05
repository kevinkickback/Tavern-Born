import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { createProgressiveChunk } from '@/hooks/ui/createProgressiveChunk'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

test('an unavailable page chunk reports its error, retries, and reuses its successful result', async () => {
  const logError = vi.spyOn(console, 'error')
  const load = vi.fn(async () => ({ default: () => <p>Character details</p> }))
  load.mockRejectedValueOnce(new Error('Chunk unavailable'))
  const useChunk = createProgressiveChunk(load)

  function Route() {
    const chunk = useChunk()
    if (!chunk) return <p>Loading</p>
    if ('error' in chunk) return <p role="alert">{String(chunk.error)}</p>
    return <chunk.module.default />
  }

  const failed = render(<Route />)
  expect(screen.getByText('Loading')).toBeTruthy()
  expect((await screen.findByRole('alert')).textContent).toBe('Error: Chunk unavailable')
  failed.unmount()

  const warming = useChunk.preload()
  const retried = render(<Route />)
  await warming
  await screen.findByText('Character details')
  retried.unmount()

  render(<Route />)
  expect(screen.getByText('Character details')).toBeTruthy()
  expect(load).toHaveBeenCalledTimes(2)
  expect(logError).not.toHaveBeenCalled()
})
