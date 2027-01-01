import { expect, test } from 'vitest'
import {
  flushHomebrewWork,
  hasPendingHomebrewWork,
  reserveHomebrewWork,
  writeHomebrewWork,
} from '@/lib/storage/pendingHomebrewWork'

test('older local-write completion cannot acknowledge the latest generation and exit drains queued writes', async () => {
  let release!: () => void
  const first = writeHomebrewWork(
    'entry',
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      }),
  )
  const order: string[] = []
  const second = writeHomebrewWork('entry', () => {
    order.push('latest')
    return Promise.resolve()
  })
  await Promise.resolve()
  expect(hasPendingHomebrewWork()).toBe(true)
  release()
  await first
  const exit = reserveHomebrewWork()
  await exit.drained
  await second
  expect(order).toEqual(['latest'])
  expect(hasPendingHomebrewWork()).toBe(false)
  await expect(writeHomebrewWork('late', async () => undefined)).rejects.toThrow('closing')
  exit.release()
})

test('failed local work blocks exit until the retained operation can be retried durably', async () => {
  let writable = false
  const save = () => (writable ? Promise.resolve() : Promise.reject(new Error('Disk unavailable')))
  await expect(writeHomebrewWork('failed', save)).rejects.toThrow('Disk unavailable')
  await expect(flushHomebrewWork()).rejects.toThrow('could not be saved')
  expect(hasPendingHomebrewWork()).toBe(true)
  writable = true
  await flushHomebrewWork()
  expect(hasPendingHomebrewWork()).toBe(false)
})
