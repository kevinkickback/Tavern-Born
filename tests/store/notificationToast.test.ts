import { beforeEach, expect, test, vi } from 'vitest'
import { useNotificationStore } from '@/store/notificationStore'
import { toast } from '@/store/notificationToast'

const sonner = vi.hoisted(() => ({
  error: vi.fn(() => 'error-id'),
  info: vi.fn(() => 'info-id'),
  success: vi.fn(() => 'success-id'),
  dismiss: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: sonner }))

beforeEach(() => {
  vi.clearAllMocks()
  useNotificationStore.setState({ entries: [] })
})

test('preserves immediate toast options and retains only explicitly safe failure text', () => {
  const retry = vi.fn()
  const raw = 'Could not write the private character file'
  const options = { action: { label: 'Retry', onClick: retry }, description: 'Local diagnostic' }
  const id = toast.error(raw, { ...options, history: { title: 'Could not save character' } })
  expect(id).toBe('error-id')
  expect(sonner.error).toHaveBeenCalledWith(raw, options)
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

  expect(sonner.success).toHaveBeenLastCalledWith('Character imported successfully')
  expect(useNotificationStore.getState().entries).toMatchObject([
    { kind: 'toast', title: 'Update ready', description: 'Restart to install.' },
    { kind: 'toast', title: 'Character saved' },
    { kind: 'toast', title: 'Character saved' },
  ])
})
