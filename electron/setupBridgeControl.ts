import { createConnection } from 'node:net'
import { addAbortSignal, type Readable } from 'node:stream'

const RELEASE = Buffer.from('TAVERN_BORN_RELEASE_SOURCE_V1\n')
const PIPE_PREFIX = ['', '', '.', 'pipe', 'TavernBornSetup-'].join('\\')
const WORKSPACE_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

export function isSetupControlPipe(pipe: string): boolean {
  return pipe.startsWith(PIPE_PREFIX) && WORKSPACE_ID.test(pipe.slice(PIPE_PREFIX.length))
}

export async function waitForSetupReleaseOnPipe(pipe: string) {
  await waitForSetupRelease(createConnection(pipe), 1_200_000)
}

/** Keep the Electron single-instance lock until the bound Setup caller finishes. */
export async function waitForSetupRelease(input: Readable, timeoutMs = 180_000): Promise<void> {
  addAbortSignal(AbortSignal.timeout(timeoutMs), input)
  let offset = 0
  for await (const data of input) {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data)
    const end = offset + bytes.length
    if (!bytes.equals(RELEASE.subarray(offset, end))) {
      throw new Error('Setup sent an invalid source release response.')
    }
    offset = end
    if (offset === RELEASE.length) return
  }
  throw new Error('Setup did not confirm that it finished verifying the transfer.')
}
