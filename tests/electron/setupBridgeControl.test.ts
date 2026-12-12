import { PassThrough, Readable } from 'node:stream'
import { expect, test } from 'vitest'
import { isSetupControlPipe, waitForSetupRelease } from '../../electron/setupBridgeControl'

test('holds until Setup sends the full release response over a live pipe', async () => {
  const pipe = new PassThrough()
  let released = false
  const pending = waitForSetupRelease(pipe).then(() => {
    released = true
  })
  pipe.write('TAVERN_BORN_RELEASE_')
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(released).toBe(false)
  pipe.write('SOURCE_V1\n')
  await pending
  expect(released).toBe(true)
})

test('only accepts the local named pipe reserved for Setup control', () => {
  expect(
    isSetupControlPipe(String.raw`\\.\pipe\TavernBornSetup-a35f9c83-ec98-4c6c-a137-35dcc9202221`),
  ).toBe(true)
  expect(
    isSetupControlPipe(
      String.raw`\\host\pipe\TavernBornSetup-a35f9c83-ec98-4c6c-a137-35dcc9202221`,
    ),
  ).toBe(false)
})

test('treats controller exit or extra command bytes as a failed handoff', async () => {
  await expect(waitForSetupRelease(Readable.from([]))).rejects.toThrow(/did not confirm/i)
  await expect(
    waitForSetupRelease(Readable.from(['TAVERN_BORN_RELEASE_SOURCE_V1\nextra'])),
  ).rejects.toThrow(/invalid source release/i)
})
