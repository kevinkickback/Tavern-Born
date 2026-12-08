import type { ExternalToast } from 'sonner'
import { beforeEach, expect, test, vi } from 'vitest'
import { useNotificationStore } from '@/store/notificationStore'
import { toast } from '@/store/notificationToast'

const sonner = vi.hoisted(() => ({
  error: vi.fn(() => 'error-id'),
  info: vi.fn(() => 'info-id'),
  success: vi.fn((_title: string, options?: ExternalToast) => options?.id ?? 'success-id'),
  dismiss: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: sonner }))

beforeEach(() => {
  vi.clearAllMocks()
  useNotificationStore.getState().clear()
})

test('preserves immediate toast options and retains only explicitly safe failure text', () => {
  const retry = vi.fn()
  const raw = 'Could not write the private character file'
  const options = { action: { label: 'Retry', onClick: retry }, description: 'Local diagnostic' }
  const id = toast.error(raw, { ...options, history: { title: 'Could not save character' } })
  expect(id).toBe('error-id')
  expect(sonner.error).toHaveBeenCalledWith(raw, expect.objectContaining(options))
  toast.dismiss(id)
  expect(sonner.dismiss).toHaveBeenCalledWith(id)
  expect(useNotificationStore.getState().entries).toMatchObject([
    { kind: 'toast', severity: 'error', title: 'Could not save character', description: undefined },
  ])
  expect(retry).not.toHaveBeenCalled()
})

test('retains completed outcomes once per delivery while preserving separate actions and report ownership', () => {
  toast.success('Character saved')
  toast.success('Character saved')
  toast.info('An update is available', { history: { key: 'update-v2' } })
  toast.info('An update is available', { history: { key: 'update-v2' } })
  toast.info('Update ready', {
    history: { key: 'update-v2', includeDescription: true },
    description: 'Restart to install.',
  })
  toast.success('Character imported successfully', { history: false })

  expect(sonner.success).toHaveBeenLastCalledWith(
    'Character imported successfully',
    expect.objectContaining({ duration: Infinity }),
  )
  expect(useNotificationStore.getState().entries).toMatchObject([
    { kind: 'toast', title: 'Update ready', description: 'Restart to install.' },
    { kind: 'toast', title: 'Character saved' },
    { kind: 'toast', title: 'Character saved' },
  ])
  const [, ...saves] = useNotificationStore.getState().entries
  for (const saved of saves) expect(saved).toMatchObject({ groupId: saved.id })
})

test('updates one live toast per character and opens a fresh toast as soon as the old one exits', () => {
  const hero = { key: 'class-level-up:hero', title: 'Class level gains' }
  const other = { ...hero, key: 'class-level-up:other' }
  const onAutoClose = vi.fn()
  const onDismiss = vi.fn()
  const gain = (level: number) =>
    toast.success(`Fighter level ${level}`, { history: { group: hero }, onAutoClose, onDismiss })

  const first = gain(2)
  const firstOptions = sonner.success.mock.lastCall?.[1]
  expect(gain(3)).toBe(first)
  expect(sonner.success.mock.lastCall?.[1]?.id).toBe(first)
  const updateOptions = sonner.success.mock.lastCall?.[1]

  sonner.success.mockReturnValueOnce('other-id')
  toast.success('Another Fighter level 2', { history: { group: other } })
  expect(sonner.success.mock.lastCall?.[1]?.id).toBeUndefined()

  updateOptions?.onAutoClose?.({ id: first })
  expect(onAutoClose).toHaveBeenCalledWith({ id: first })
  sonner.success.mockReturnValueOnce('fresh-id')
  expect(gain(4)).toBe('fresh-id')
  expect(sonner.success.mock.lastCall?.[1]?.id).toBeUndefined()

  firstOptions?.onDismiss?.({ id: first })
  expect(onDismiss).toHaveBeenCalledWith({ id: first })
  expect(gain(5)).toBe('fresh-id')
  expect(sonner.success.mock.lastCall?.[1]?.id).toBe('fresh-id')

  toast.dismiss('fresh-id')
  expect(gain(6)).toBe('success-id')
  expect(sonner.success.mock.lastCall?.[1]?.id).toBeUndefined()
  toast.dismiss()
  expect(
    useNotificationStore.getState().entries.map((entry) => entry.kind === 'toast' && entry.title),
  ).toEqual([
    'Fighter level 6',
    'Fighter level 5',
    'Fighter level 4',
    'Another Fighter level 2',
    'Fighter level 3',
    'Fighter level 2',
  ])
})

test('keeps the newest result when expiration wins the race with a queued update', () => {
  const options = { history: { group: { key: 'class-level-up:hero', title: 'Class level gains' } } }
  const exitingId = toast.success('Fighter level 2', options)
  const oldToast = sonner.success.mock.lastCall?.[1]
  toast.success('Fighter level 3', options)
  expect(sonner.success.mock.lastCall?.[1]?.id).toBe(exitingId)

  sonner.success.mockReturnValueOnce('fresh-id')
  oldToast?.onAutoClose?.({ id: exitingId })
  expect(sonner.success).toHaveBeenLastCalledWith(
    'Fighter level 3',
    expect.objectContaining({
      id: undefined,
    }),
  )
  expect(
    useNotificationStore.getState().entries.map((entry) => entry.kind === 'toast' && entry.title),
  ).toEqual(['Fighter level 3', 'Fighter level 2'])
  toast.dismiss()
})

test('brings a later gain to the front after an unrelated toast', () => {
  const options = { history: { group: { key: 'class-level-up:hero', title: 'Class level gains' } } }
  const olderLevel = toast.success('Fighter level 2', options)
  toast.info('An update is available')

  sonner.success.mockReturnValueOnce('fresh-id')
  expect(toast.success('Fighter level 3', options)).toBe('fresh-id')
  expect(sonner.success).toHaveBeenLastCalledWith(
    'Fighter level 3',
    expect.objectContaining({
      id: undefined,
    }),
  )
  expect(sonner.dismiss.mock.calls).toEqual([[olderLevel]])
  expect(toast.success('Fighter level 4', options)).toBe('fresh-id')
  toast.dismiss()
})
