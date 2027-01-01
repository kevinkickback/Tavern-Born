// @vitest-environment jsdom
import { expect, test, vi } from 'vitest'
import { commitTauriExit, saveDraftForExit } from '@/hooks/saveDraftForExit'
import {
  flushHomebrewWork,
  hasPendingHomebrewWork,
  writeHomebrewWork,
} from '@/lib/storage/pendingHomebrewWork'

test('native exit refuses failed Homebrew work, restores interaction, and releases its reservation for retry', async () => {
  let writable = false
  const save = () =>
    writable ? Promise.resolve() : Promise.reject(new Error('Storage unavailable'))
  await expect(writeHomebrewWork('native-homebrew', save)).rejects.toThrow('Storage unavailable')
  await expect(saveDraftForExit()).rejects.toThrow('could not be saved')
  const exit = vi.fn(() => Promise.resolve())
  await expect(commitTauriExit(() => true, exit)).rejects.toThrow('could not be saved')
  expect(exit).not.toHaveBeenCalled()
  expect(document.body.inert).not.toBe(true)
  writable = true
  await flushHomebrewWork()
  expect(hasPendingHomebrewWork()).toBe(false)
  const failedExit = () => Promise.reject(new Error('Native close failed'))
  await expect(commitTauriExit(() => true, failedExit)).rejects.toThrow('Native close failed')
  await expect(
    writeHomebrewWork('after-native-retry', () => Promise.resolve()),
  ).resolves.toBeUndefined()
})
