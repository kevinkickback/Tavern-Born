import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { createOverviewChunk } from '@/pages/build/overview/createOverviewChunk'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

test('an unavailable Overview chunk can retry and reuse its successful result', async () => {
  const logError = vi.spyOn(console, 'error')
  const load = vi.fn(async () => ({ default: () => <p>Character details</p> }))
  load.mockRejectedValueOnce(new Error('Chunk unavailable'))
  const useChunk = createOverviewChunk(load)

  function Route() {
    const chunk = useChunk()
    if (chunk === 'unavailable') return <p role="alert">Unavailable</p>
    return chunk ? <chunk.default /> : <p>Loading</p>
  }

  const failed = render(<Route />)
  expect(screen.getByText('Loading')).toBeTruthy()
  expect((await screen.findByRole('alert')).textContent).toBe('Unavailable')
  failed.unmount()

  const retried = render(<Route />)
  await screen.findByText('Character details')
  retried.unmount()

  render(<Route />)
  expect(screen.getByText('Character details')).toBeTruthy()
  expect(load).toHaveBeenCalledTimes(2)
  expect(logError).not.toHaveBeenCalled()
})
