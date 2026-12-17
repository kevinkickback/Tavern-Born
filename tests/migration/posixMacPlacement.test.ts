import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import type { LegacySourceProfile } from '../../migration/legacySourceProfile'
import { runPosixHandoffReceiver } from '../../migration/posixHandoffReceiver'
import { transferHeldPosixLibrary } from '../../migration/profileHandoffPreview'

const directories = new Set<string>()
vi.mock(import('node:fs/promises'), async (original) => {
  const fs = await original()
  return {
    ...fs,
    open: vi.fn((...args: Parameters<typeof fs.open>) => {
      const [path] = args
      return typeof path === 'string' && directories.has(path)
        ? Promise.resolve({ sync: async () => {}, close: async () => {} } as Awaited<
            ReturnType<typeof fs.open>
          >)
        : fs.open(...args)
    }),
  }
})
vi.mock(import('../../migration/legacySourceProfile'), async (original) => ({
  ...(await original()),
  recheckLegacySourceProfile: vi.fn(),
}))
vi.mock(import('../../migration/posixHandoffReceiver'), async (original) => ({
  ...(await original()),
  runPosixHandoffReceiver: vi.fn(),
}))

function sha256(bytes: string | Buffer) {
  return createHash('sha256').update(bytes).digest('hex')
}

test('a failed Mac placement leaves the library staged, and retry promotes only the verified installed app', async () => {
  const profile = await realpath(await mkdtemp(join(tmpdir(), 'tavern-born-mac-placement-')))
  const backupDir = join(profile, 'tauri-migration')
  await mkdir(backupDir, { mode: 0o700 })
  directories.add(profile)
  directories.add(backupDir)
  try {
    const id = randomUUID()
    const revision = randomUUID()
    const backup = {
      revision: null,
      payload: {
        kind: 'tavern-born-library-handoff',
        version: 1,
        id,
        characters: [],
        unsupportedCharacters: [],
      },
    }
    const saved = JSON.stringify(backup)
    const file = 'library-backup.json'
    await writeFile(join(backupDir, file), saved, { mode: 0o600 })
    const source: LegacySourceProfile = {
      path: profile,
      uid: 1,
      device: 1,
      inode: 1,
      indexedDb: true,
      storage: [],
    }
    const digest = sha256(JSON.stringify(backup.payload))
    const held = {
      bytes: JSON.stringify({
        kind: 'tavern-born-electron-source-capture',
        version: 1,
        source: { profile, revision: null },
        backup: { file, sha256: sha256(saved) },
        transfer: { id, digest },
      }),
      control: 3,
      requireRunning: vi.fn(),
    }
    let staged = false
    const received = vi
      .mocked(runPosixHandoffReceiver)
      .mockImplementation(async (_image, mode, bytes, _control, approval) => {
        const digestOfRequest = sha256(bytes)
        switch (mode) {
          case '--probe-electron-profile':
            return `TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${digestOfRequest} ${staged ? `${id} ${digest} ${revision}` : 'empty'}\n`
          case '--stage-electron-profile':
            staged = true
            return `TAVERN_BORN_POSIX_HANDOFF_STAGE_V1 ${id} ${digestOfRequest} ${revision}\n`
          case '--verify-electron-profile':
            return `TAVERN_BORN_POSIX_HANDOFF_VERIFY_V1 ${id} ${digestOfRequest} ${revision}\n`
          case '--promote-electron-profile':
            approval?.requireSource()
            return `TAVERN_BORN_POSIX_HANDOFF_COMMIT_V1 ${id} ${digestOfRequest} ${revision}\n`
          default:
            throw new Error(`Unexpected receiver mode: ${mode}`)
        }
      })
    await expect(
      transferHeldPosixLibrary('private-stage', source, held, async () => {
        throw new Error('Destination occupied')
      }),
    ).rejects.toThrow('Destination occupied')
    expect(received.mock.calls.map(([, mode]) => mode)).toEqual([
      '--probe-electron-profile',
      '--probe-electron-profile',
      '--stage-electron-profile',
      '--verify-electron-profile',
    ])

    received.mockClear()
    const requireCurrent = vi.fn()
    await transferHeldPosixLibrary('private-stage', source, held, async () => ({
      receiver: 'installed-app',
      requireCurrent,
    }))
    expect(received.mock.calls.map(([image, mode]) => [image, mode])).toEqual([
      ['private-stage', '--probe-electron-profile'],
      ['private-stage', '--verify-electron-profile'],
      ['installed-app', '--promote-electron-profile'],
    ])
    expect(requireCurrent).toHaveBeenCalledTimes(2)
  } finally {
    directories.clear()
    await rm(profile, { recursive: true, force: true })
  }
})
