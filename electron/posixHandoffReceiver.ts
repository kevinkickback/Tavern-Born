import { type ChildProcess, type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const APPIMAGE_ENV = ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD']
const RECEIPT_TIMEOUT_MS = 120_000
const MAX_RECEIPT_BYTES = 512
const MAX_IMAGE_BYTES = 256 * 1024 * 1024
const MAX_SOURCE_REPORT_BYTES = 32 * 1024
const RELEASE_SOURCE = 'TAVERN_BORN_RELEASE_SOURCE_V1\n'
const PROMOTION_READY = 'TAVERN_BORN_HANDOFF_READY_V1'
const PROMOTION_GRANT = 'TAVERN_BORN_HANDOFF_GRANT_V1'
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

function terminateGroup(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') child.kill('SIGKILL')
  }
}

export function transferHash(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function verifyLinuxAppImage(path: string, sha256: string) {
  const initial = await lstat(path)
  if (!initial.isFile() || (initial.mode & 0o111) === 0 || initial.size > MAX_IMAGE_BYTES) {
    throw new Error('The update package is missing or invalid.')
  }
  const resolved = await realpath(path)
  const hash = createHash('sha256')
  const file = await open(
    resolved,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const actual = await file.stat()
    if (!actual.isFile() || actual.dev !== initial.dev || actual.ino !== initial.ino) {
      throw new Error('The verified update package changed.')
    }
    for await (const chunk of file.createReadStream({ autoClose: false, end: MAX_IMAGE_BYTES })) {
      hash.update(chunk)
    }
  } finally {
    await file.close()
  }
  const current = await lstat(path)
  if (current.dev !== initial.dev || current.ino !== initial.ino || hash.digest('hex') !== sha256) {
    throw new Error('The update package no longer matches the verified AppImage.')
  }
  return resolved
}

export function holdPosixElectronSource(executable: string, profile: string) {
  return holdPosixSource(executable, [
    '--capture-electron-profile',
    `--legacy-profile-name=${profile}`,
  ])
}

export async function holdMacSnapshotSource(resources: string, profile: string, workspace: string) {
  const reader = join(resources, 'tauri-migration', 'macos-source-reader')
  const held = await holdPosixSource(join(reader, 'python/bin/python3'), [
    '-I',
    '-B',
    join(reader, 'macos_source.py'),
    profile,
    workspace,
  ])
  return { ...held, snapshotFile: join(workspace, 'macos-source.json') }
}

async function holdPosixSource(executable: string, args: string[]) {
  const child = spawn(executable, args, {
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  child.stderr.pipe(process.stderr, { end: false })
  const closed = new Promise<number | null>((resolve) => {
    child.once('error', () => resolve(null))
    child.once('close', resolve)
  })
  child.stdin.on('error', () => undefined)
  let timer: ReturnType<typeof setTimeout> | undefined
  let output = Buffer.alloc(0)
  const report = new Promise<string>((resolve, reject) => {
    child.stdout.once('error', reject)
    child.stdout.on('data', (chunk: Buffer) => {
      if (output.length + chunk.length > MAX_SOURCE_REPORT_BYTES) {
        reject(new Error('The Electron source report exceeded its size limit.'))
      } else {
        output = Buffer.concat([output, chunk])
        if (output.includes(10)) resolve(output.toString('utf8'))
      }
    })
    timer = setTimeout(
      () => reject(new Error('The Electron source could not be read in time.')),
      RECEIPT_TIMEOUT_MS,
    )
  })
  function requireRunning() {
    if (child.exitCode !== null || child.signalCode !== null || child.stdin.destroyed) {
      throw new Error('The Electron source closed before the transfer finished.')
    }
  }
  try {
    const bytes = await Promise.race([
      report,
      closed.then(() => {
        throw new Error('Close any running Tavern Born before updating.')
      }),
    ])
    requireRunning()
    return {
      bytes,
      control: child.stdin,
      requireRunning,
      async release() {
        child.stdin.end(RELEASE_SOURCE)
        if ((await closed) !== 0) throw new Error('The Electron source did not close cleanly.')
      },
      async abort() {
        child.stdin.end()
        await closed
      },
    }
  } catch (error) {
    terminateGroup(child)
    await closed
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function receiverOptions(executable: string) {
  const env = { ...process.env }
  const appDir = env.APPDIR
  if (appDir) {
    for (const key of ['PATH', 'LD_LIBRARY_PATH', 'GSETTINGS_SCHEMA_DIR', 'XDG_DATA_DIRS']) {
      const host = env[key]
        ?.split(':')
        .filter((part) => part !== appDir && !part.startsWith(`${appDir}/`))
      if (host?.some(Boolean)) env[key] = host.join(':')
      else delete env[key]
    }
  }
  for (const name of APPIMAGE_ENV) delete env[name]
  return { cwd: dirname(executable), env, detached: true }
}

export function runPosixHandoffReceiver(
  executable: string,
  mode:
    | '--probe-electron-profile'
    | '--stage-electron-profile'
    | '--verify-electron-profile'
    | '--publish-electron-macos-bundle'
    | '--publish-electron-appimage'
    | '--promote-electron-profile',
  bytes: Buffer,
  sourceControl?: ChildProcessWithoutNullStreams['stdin'] | number,
  approval?: {
    id: string
    revision: string
    requireSource: () => void
    verification?: Buffer
  },
) {
  return new Promise<string>((resolve, reject) => {
    const publishesBundle = mode === '--publish-electron-macos-bundle'
    if (
      (mode === '--promote-electron-profile' || publishesBundle) !== Boolean(approval) ||
      publishesBundle !== Boolean(approval?.verification) ||
      (approval && sourceControl === undefined)
    ) {
      reject(new Error('Library promotion requires approval from the update launcher.'))
      return
    }
    // Keep the source alive through the terminal transaction even if this launcher is killed.
    const args = sourceControl === undefined ? [mode] : [mode, '--retain-electron-source-fd']
    const child = spawn(executable, args, {
      ...receiverOptions(executable),
      stdio: ['pipe', 'pipe', 'pipe', sourceControl ?? 'ignore'],
    })
    const { stdin, stdout, stderr } = child
    if (!stdin || !stdout || !stderr) {
      child.on('error', () => undefined)
      terminateGroup(child)
      reject(new Error('The upgrade could not open its transfer streams.'))
      return
    }
    const header = Buffer.alloc(4)
    header.writeUInt32BE(bytes.length)
    const readyPrefix =
      approval &&
      `${PROMOTION_READY} ${approval.id} ${transferHash(approval.verification ?? bytes)} ${approval.revision} `
    let granted = false
    let receipt = Buffer.alloc(0)
    let failure: Error | undefined
    function stop(error: Error) {
      if (failure) return
      failure = error
      terminateGroup(child)
    }
    const timer = setTimeout(
      () => stop(new Error('Tavern Born did not finish verifying the transfer in time.')),
      RECEIPT_TIMEOUT_MS,
    )
    child.once('error', stop)
    stdin.once('error', stop)
    stdout.once('error', stop)
    stdout.on('data', (chunk: Buffer) => {
      if (failure) return
      if (receipt.length + chunk.length > MAX_RECEIPT_BYTES) {
        stop(new Error('Tavern Born returned an invalid transfer receipt.'))
        return
      }
      receipt = Buffer.concat([receipt, chunk])
      if (approval && !granted) {
        const newline = receipt.indexOf(10)
        if (newline < 0) return
        const ready = receipt.subarray(0, newline).toString('utf8')
        const challenge =
          readyPrefix && ready.startsWith(readyPrefix) ? ready.slice(readyPrefix.length) : ''
        if (!UUID.test(challenge) || receipt.length !== newline + 1) {
          stop(new Error('Tavern Born returned an invalid promotion readiness receipt.'))
          return
        }
        try {
          approval.requireSource()
        } catch (error) {
          stop(error instanceof Error ? error : new Error('The Electron source is unavailable.'))
          return
        }
        const grant = Buffer.from(`${PROMOTION_GRANT} ${challenge}`)
        const grantHeader = Buffer.alloc(4)
        grantHeader.writeUInt32BE(grant.length)
        receipt = Buffer.alloc(0)
        granted = true
        stdin.end(Buffer.concat([grantHeader, grant]))
      }
    })
    stderr.pipe(process.stderr, { end: false })
    child.once('close', (code, signal) => {
      clearTimeout(timer)
      if (failure) reject(failure)
      else if (code !== 0 || signal || (approval && !granted))
        reject(new Error(`Tavern Born could not finish ${mode} (${code ?? signal}).`))
      else resolve(receipt.toString('utf8'))
    })
    stdin.write(header)
    if (approval) stdin.write(bytes)
    else stdin.end(bytes)
  })
}

export async function launchInstalledAppImage(executable: string) {
  const child = spawn(executable, [], { ...receiverOptions(executable), stdio: 'ignore' })
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.once('spawn', resolve)
  })
  child.unref()
}
