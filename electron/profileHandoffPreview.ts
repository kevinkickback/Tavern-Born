import { type ChildProcess, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import {
  copyFile,
  type FileHandle,
  link,
  mkdir,
  mkdtemp,
  open,
  realpath,
  rmdir,
  unlink,
} from 'node:fs/promises'
import { extname, isAbsolute, join } from 'node:path'
import type { WebContents } from 'electron'
import { z } from 'zod'
import {
  LIBRARY_HANDOFF_KIND,
  LIBRARY_HANDOFF_VERSION,
  libraryHandoff,
} from '@/lib/character/libraryHandoffProtocol'
import snapshotScript from './profileHandoffSnapshot.js?raw'
import { isPathWithinRoot } from './security'

const MAX_PREVIEW_BYTES = 16 * 1024 * 1024
const RECEIPT_TIMEOUT_MS = 60_000
const SNAPSHOT_TIMEOUT_MS = 15_000
const MAX_RECEIPT_BYTES = 256
const SNAPSHOT_WORLD = 1001

interface HandoffPreviewTarget {
  executable: string
  sha256: string
  sourceProfile: string
}

const sourceSnapshot = z.strictObject({ revision: z.string().nullable(), records: z.string() })
const backupSchema = z.strictObject({ revision: z.string().nullable(), payload: libraryHandoff })

export async function validateHandoffPreviewTarget(
  executable: string,
  sha256: string,
  sourceProfile: string,
  activeProfile: string,
  appData: string,
): Promise<HandoffPreviewTarget> {
  if (
    !isAbsolute(executable) ||
    executable.startsWith('\\') ||
    extname(executable).toLowerCase() !== '.exe' ||
    !/^[a-f0-9]{64}$/i.test(sha256) ||
    !isAbsolute(sourceProfile) ||
    sourceProfile.startsWith('\\')
  ) {
    throw new Error(
      'The preview requires a local executable, its SHA-256, and an explicit profile.',
    )
  }
  const profile = await realpath(activeProfile)
  const home = await realpath(appData)
  const namespace = join(home, 'Tavern Born Handoff Preview')
  if (
    home.startsWith('\\') ||
    profile.toLowerCase() === namespace.toLowerCase() ||
    !isPathWithinRoot(namespace.toLowerCase(), profile.toLowerCase()) ||
    profile.toLowerCase() !== (await realpath(sourceProfile)).toLowerCase()
  ) {
    throw new Error('The preview requires a disposable profile under Tavern Born Handoff Preview.')
  }
  return { executable, sha256: sha256.toLowerCase(), sourceProfile: profile }
}

async function privateDirectory(path: string): Promise<string> {
  await mkdir(path, { recursive: true, mode: 0o700 })
  const resolved = await realpath(path)
  if (resolved.toLowerCase() !== path.toLowerCase()) {
    throw new Error('The preview directory must be inside the selected profile.')
  }
  return resolved
}

async function readBackup(path: string): Promise<Buffer | null> {
  let file: FileHandle
  try {
    if ((await realpath(path)).toLowerCase() !== path.toLowerCase()) {
      throw new Error('The preview backup must be inside the selected profile.')
    }
    file = await open(path, 'r')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  try {
    const metadata = await file.stat()
    if (!metadata.isFile() || metadata.size > MAX_PREVIEW_BYTES + 1024) {
      throw new Error('The preview backup is not a supported file.')
    }
    const bytes = Buffer.alloc(metadata.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset)
      if (!bytesRead && offset === metadata.size) return bytes.subarray(0, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    throw new Error('The preview backup changed while being read.')
  } finally {
    await file.close()
  }
}

async function saveBackup(directory: string, snapshot: z.infer<typeof sourceSnapshot>) {
  const path = join(directory, 'library-backup.json')
  const existing = await readBackup(path)
  if (existing) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(existing)
    const backup = backupSchema.parse(JSON.parse(text))
    if (!existing.equals(Buffer.from(JSON.stringify(backup)))) {
      throw new Error('The existing preview backup is not in its original format.')
    }
    const records = JSON.stringify({
      characters: backup.payload.characters,
      unsupportedCharacters: backup.payload.unsupportedCharacters,
    })
    if (backup.revision !== snapshot.revision || records !== snapshot.records) {
      throw new Error('The library changed since this preview backup was made.')
    }
    return backup.payload
  }

  const records = JSON.parse(snapshot.records)
  const payload = libraryHandoff.parse({
    kind: LIBRARY_HANDOFF_KIND,
    version: LIBRARY_HANDOFF_VERSION,
    id: randomUUID(),
    ...records,
  })
  const expected = Buffer.from(JSON.stringify({ revision: snapshot.revision, payload }))
  const stagedPath = join(directory, `backup-${randomUUID()}.pending`)
  const staged = await open(stagedPath, 'wx', 0o600)
  try {
    try {
      await staged.writeFile(expected)
      await staged.sync()
    } finally {
      await staged.close()
    }
    // Publish without replacing a previous backup, even if another writer won the race.
    await link(stagedPath, path)
  } finally {
    await unlink(stagedPath).catch(() => undefined)
  }

  if (!(await readBackup(path))?.equals(expected)) {
    throw new Error('The local library backup could not be verified.')
  }
  return payload
}

function stopPreview(child: ChildProcess): Promise<boolean> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null)
    return Promise.resolve(true)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.removeListener('exit', exited)
      resolve(false)
    }, 3_000)
    function exited() {
      clearTimeout(timer)
      resolve(true)
    }
    child.once('exit', exited)
    child.kill()
  })
}

function sendPreview(
  executable: string,
  executableDirectory: string,
  destination: string,
  payload: Buffer,
  id: string,
): Promise<ChildProcess> {
  const expected = Buffer.from(
    `TAVERN_BORN_HANDOFF_V1 ${id} ${createHash('sha256').update(payload).digest('hex')}\n`,
  )
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('WEBVIEW2_')),
  )
  const child = spawn(executable, ['--receive-electron-profile'], {
    cwd: executableDirectory,
    env: { ...env, WEBVIEW2_USER_DATA_FOLDER: destination },
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
    shell: false,
  })

  return new Promise((resolve, reject) => {
    let received = Buffer.alloc(0)
    let settled = false
    const timer = setTimeout(
      () => finish('The Tauri preview did not confirm the transfer in time.'),
      RECEIPT_TIMEOUT_MS,
    )
    function finish(message?: string) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.stdout.destroy()
      if (message) {
        void stopPreview(child).then(() => reject(new Error(message)), reject)
      } else {
        child.unref()
        resolve(child)
      }
    }

    child.on('error', () => finish('The verified Tauri preview could not be launched.'))
    child.on('close', () => finish('Tauri closed before confirming the transfer.'))
    child.stdin.on('error', () => finish('The character transfer could not be sent.'))
    child.stdout.on('error', () => finish('The Tauri transfer receipt could not be read.'))
    child.stdout.on('data', (chunk: Buffer) => {
      if (received.length + chunk.length > MAX_RECEIPT_BYTES) {
        finish('The Tauri transfer receipt exceeded its size limit.')
        return
      }
      received = Buffer.concat([received, chunk])
      if (!received.includes(10)) return
      finish(received.equals(expected) ? undefined : 'The Tauri transfer receipt did not match.')
    })
    const header = Buffer.alloc(4)
    header.writeUInt32BE(payload.length)
    child.stdin.write(header)
    child.stdin.end(payload)
  })
}

export async function runHandoffPreview(
  target: HandoffPreviewTarget,
  renderer: WebContents,
  expectedUrl: string,
): Promise<{ pid: number | undefined; closed: Promise<void> }> {
  function assertSourceAvailable() {
    if (renderer.isDestroyed()) {
      throw new Error('The Electron source is unavailable.')
    }
    const current = new URL(renderer.mainFrame.url)
    current.hash = ''
    if (current.href !== expectedUrl) throw new Error('The preview needs the bundled renderer.')
  }
  async function capture() {
    assertSourceAvailable()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('The Electron source could not be read in time.')),
          SNAPSHOT_TIMEOUT_MS,
        )
      })
      const snapshot: unknown = await Promise.race([
        timeout,
        renderer.executeJavaScriptInIsolatedWorld(SNAPSHOT_WORLD, [{ code: snapshotScript }]),
      ])
      assertSourceAvailable()
      return sourceSnapshot.parse(snapshot)
    } finally {
      clearTimeout(timer)
    }
  }

  const snapshot = await capture()
  const directory = await privateDirectory(join(target.sourceProfile, 'tauri-handoff-preview'))
  const destination = await privateDirectory(join(directory, 'webview-profile'))
  const executableDirectory = await mkdtemp(join(directory, 'receiver-'))
  const executable = join(executableDirectory, 'tavern-born-tauri-preview.exe')
  const cleanup = async () => {
    await unlink(executable).catch(() => undefined)
    await rmdir(executableDirectory).catch(() => undefined)
  }
  let child: ChildProcess | undefined
  try {
    await copyFile(target.executable, executable, constants.COPYFILE_EXCL)
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(executable)) hash.update(chunk)
    if (hash.digest('hex') !== target.sha256) {
      throw new Error('The copied Tauri executable did not match the expected SHA-256.')
    }
    const backup = await saveBackup(directory, snapshot)
    const payload = Buffer.from(JSON.stringify(backup))
    if (payload.length > MAX_PREVIEW_BYTES) {
      throw new Error('The saved library exceeds the preview size limit.')
    }
    const unchanged = (current: z.infer<typeof sourceSnapshot>) =>
      current.revision === snapshot.revision && current.records === snapshot.records
    if (!unchanged(await capture())) {
      throw new Error('The Electron library changed before launch. The backup was retained.')
    }
    child = await sendPreview(executable, executableDirectory, destination, payload, backup.id)
    const peer = child
    const closed = new Promise<void>((resolve) => {
      const removeCopy = () => void cleanup().then(resolve)
      if (peer.exitCode === null && peer.signalCode === null) {
        peer.once('exit', removeCopy)
      } else {
        removeCopy()
      }
    })
    try {
      if (unchanged(await capture())) return { pid: child.pid, closed }
    } catch {
      // Without a final source read, do not claim this snapshot is current.
    }
    if (await stopPreview(child)) await closed
    throw new Error(
      'Could not confirm the source still matches. The Electron library and backup were kept.',
    )
  } finally {
    if (!child) await cleanup()
  }
}
