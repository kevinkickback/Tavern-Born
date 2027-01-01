import { expect, test } from 'vitest'
import {
  flushHomebrewWork,
  hasPendingHomebrewWork,
  reserveHomebrewWork,
  writeHomebrewWork,
} from '@/lib/storage/pendingHomebrewWork'

test('older local-write completion cannot acknowledge the latest generation and exit drains queued writes', async () => {
  let releaseFirst!: () => void
  let releaseLatest!: () => void
  let startedLatest!: () => void
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve
  })
  const latestGate = new Promise<void>((resolve) => {
    releaseLatest = resolve
  })
  const latestStarted = new Promise<void>((resolve) => {
    startedLatest = resolve
  })
  const first = writeHomebrewWork('entry', () => firstGate)
  const order: string[] = []
  const second = writeHomebrewWork('entry', () => {
    order.push('latest')
    startedLatest()
    return latestGate
  })
  let exit: ReturnType<typeof reserveHomebrewWork> | undefined
  try {
    expect(hasPendingHomebrewWork()).toBe(true)
    releaseFirst()
    await first
    await latestStarted
    exit = reserveHomebrewWork()
    let drained = false
    const draining = exit.drained.then(() => {
      drained = true
    })
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(hasPendingHomebrewWork()).toBe(true)
    expect(drained).toBe(false)
    await expect(writeHomebrewWork('late', async () => undefined)).rejects.toThrow('closing')
    releaseLatest()
    await draining
    await second
    expect(order).toEqual(['latest'])
    expect(hasPendingHomebrewWork()).toBe(false)
    await expect(writeHomebrewWork('late', async () => undefined)).rejects.toThrow('closing')
  } finally {
    releaseFirst()
    releaseLatest()
    await Promise.allSettled([first, second])
    exit?.release()
  }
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
