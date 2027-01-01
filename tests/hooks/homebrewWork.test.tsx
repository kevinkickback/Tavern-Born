import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { useHomebrewWork } from '@/hooks/useHomebrewWork'
import {
  type EditorDraft,
  newEditorDraft,
  readEditorDrafts,
  saveEditorDraft,
  writeEditorRow,
} from '@/lib/homebrew/editorDraft'

vi.mock('@/lib/homebrew/editorDraft', async (original) => ({
  ...(await original<typeof import('@/lib/homebrew/editorDraft')>()),
  saveEditorDraft: vi.fn(),
  readEditorDrafts: vi.fn(async () => []),
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
const cleanDraft = () => newEditorDraft('Work', 'WK', 'WorkHB', '1', 'classic')
const edited = (draft: EditorDraft, name: string) =>
  writeEditorRow(draft, 'spell', 0, { name, source: 'WorkHB' })

test('a clean render retains a failure until the exact durable replacement is acknowledged', async () => {
  vi.mocked(saveEditorDraft).mockRejectedValue(new Error('Storage unavailable'))
  const clean = cleanDraft()
  const dirty = edited(clean, 'First')
  const { result, rerender } = renderHook(({ draft }) => useHomebrewWork(draft, () => {}), {
    initialProps: { draft: dirty },
  })
  await waitFor(() => expect(result.current.status).toBe('error'))
  rerender({ draft: clean })
  expect(result.current.status).toBe('error')
  act(() => result.current.acknowledgeReplacement(dirty, clean))
  expect(result.current.status).toBe('saved')
})

test('an old completion or replacement cannot acknowledge a newer failed edit', async () => {
  let failOld!: (error: Error) => void
  vi.mocked(saveEditorDraft)
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failOld = reject
        }),
    )
    .mockRejectedValue(new Error('New write failed'))
  const clean = cleanDraft()
  const first = edited(clean, 'First')
  const newest = edited(clean, 'Newest')
  const onSaved = vi.fn()
  const { result, rerender } = renderHook(({ draft }) => useHomebrewWork(draft, onSaved), {
    initialProps: { draft: first },
  })
  rerender({ draft: newest })
  await waitFor(() => expect(result.current.status).toBe('error'))
  act(() => result.current.acknowledgeReplacement(first, clean))
  expect(result.current.status).toBe('error')
  const calls = vi.mocked(readEditorDrafts).mock.calls.length
  await act(async () => {
    failOld(new Error('Old write failed'))
    await Promise.resolve()
  })
  expect(result.current.status).toBe('error')
  expect(vi.mocked(readEditorDrafts).mock.calls).toHaveLength(calls)
})
