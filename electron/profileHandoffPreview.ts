import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import {
  access,
  copyFile,
  type FileHandle,
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  opendir,
  realpath,
  rmdir,
  unlink,
} from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { WebContents } from 'electron'
import { z } from 'zod'
import {
  MAX_DECODED_CATALOG_BYTES,
  MAX_ENCODED_CATALOG_BYTES,
} from '@/lib/character/catalogHandoffEncoding'
import {
  CATALOG_HANDOFF_VERSION,
  LIBRARY_HANDOFF_KIND,
  LIBRARY_HANDOFF_VERSION,
  LOCAL_PREFERENCES_HANDOFF_VERSION,
  libraryHandoff,
  MAX_PACKAGED_BACKUP_BYTES,
  MAX_PACKAGED_CATALOG_PROFILE_BYTES,
  MAX_PACKAGED_LIBRARY_BYTES,
  MAX_PACKAGED_PROFILE_BYTES,
  MAX_RESTAGE_REQUEST_BYTES,
  PROFILE_HANDOFF_VERSION,
  stagedLibraryReceipt,
} from '@/lib/character/libraryHandoffProtocol'
import { type PlayerStateHandoff, readSourcePlayerState } from '@/lib/character/playerStateHandoff'
import {
  GAME_DATA_CACHE_KEY,
  GAME_DATA_SETTINGS_KEY,
  LEGACY_CATALOG_STORAGE_KEYS,
  LEGACY_LOCAL_CATALOG_PATH_KEY,
} from '@/lib/storage/catalogStorageKeys'
import {
  LOCAL_STORAGE_HANDOFF_KEYS,
  PENDING_LOCAL_PREFERENCES_KEY,
  PLAYER_STATE_KEYS,
} from '@/lib/storage/profileStorageKeys'
import {
  type LegacySourceProfile,
  recheckLegacySourceProfile,
  requireOwnedLegacyDirectory,
} from './legacySourceProfile'
import {
  requireMacInstallLocation,
  requireNoMacDirectoryAcl,
  verifyMacBundleFile,
} from './macosBundleStaging'
import {
  holdPosixElectronSource,
  launchInstalledAppImage,
  runPosixHandoffReceiver,
  transferHash,
  verifyLinuxAppImage,
} from './posixHandoffReceiver'
import snapshotScript from './profileHandoffSnapshot.js?raw'
import { isPathWithinRoot } from './security'

const RECEIPT_TIMEOUT_MS = 60_000
const SNAPSHOT_TIMEOUT_MS = 15_000
const MAX_RECEIPT_BYTES = 256
const SNAPSHOT_WORLD = 1001
function makeSnapshotSource(readIndexedDb: boolean) {
  return snapshotScript.replace(
    '{} /* snapshot limits */',
    JSON.stringify({
      READ_INDEXED_DB: readIndexedDb,
      MAX_PACKAGED_LIBRARY_BYTES,
      MAX_PACKAGED_PROFILE_BYTES,
      PLAYER_STATE_KEYS,
      LOCAL_STORAGE_HANDOFF_KEYS,
      PENDING_LOCAL_PREFERENCES_KEY,
      LEGACY_CATALOG_STORAGE_KEYS,
      GAME_DATA_SETTINGS_KEY,
      GAME_DATA_CACHE_KEY,
      LEGACY_LOCAL_CATALOG_PATH_KEY,
      MAX_DECODED_CATALOG_BYTES,
      MAX_ENCODED_CATALOG_BYTES,
    }),
  )
}
const SNAPSHOT_SOURCE = makeSnapshotSource(true)
const LOCAL_STORAGE_SNAPSHOT_SOURCE = makeSnapshotSource(false)
export const BUNDLED_RECEIVER_FILENAME = 'tavern-born-tauri-preview.exe'

interface HandoffPreviewTarget {
  executable: string
  sha256: string
  sourceProfile: string
}

const sourceSnapshot = z.strictObject({
  revision: z.string().nullable(),
  records: z.string(),
  libraryPresent: z.boolean(),
  playerState: z.string().nullable(),
  catalog: z.string().max(MAX_ENCODED_CATALOG_BYTES).nullable(),
})
const backupSchema = z.strictObject({ revision: z.string().nullable(), payload: libraryHandoff })
type SourceSnapshot = z.infer<typeof sourceSnapshot>
type SavedBackup = z.infer<typeof backupSchema>
type StagedReceipt = z.infer<typeof stagedLibraryReceipt>
type TerminalMode =
  | '--probe-electron-profile'
  | '--stage-electron-profile'
  | '--stage-electron-setup-retry'
  | '--verify-electron-profile'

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
  if (!sameCanonicalPath(resolved, path)) {
    throw new Error('The migration directory must be local and must not be redirected.')
  }
  return resolved
}

function sameCanonicalPath(left: string, right: string) {
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right
}

async function readBackup(
  path: string,
  maximum = MAX_PACKAGED_BACKUP_BYTES,
): Promise<Buffer | null> {
  let file: FileHandle
  try {
    if (!sameCanonicalPath(await realpath(path), path)) {
      throw new Error('The preview backup must be inside the selected profile.')
    }
    const flags =
      process.platform === 'win32'
        ? 'r'
        : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    file = await open(path, flags)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  try {
    const metadata = await file.stat()
    const uid = process.getuid?.()
    if (
      !metadata.isFile() ||
      metadata.size > maximum ||
      (uid !== undefined && (metadata.uid !== uid || (metadata.mode & 0o022) !== 0))
    ) {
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

async function readSavedBackup(path: string): Promise<SavedBackup | null> {
  const bytes = await readBackup(path)
  if (!bytes) return null
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const backup = backupSchema.parse(JSON.parse(text))
  if (!bytes.equals(Buffer.from(JSON.stringify(backup)))) {
    throw new Error('The existing preview backup is not in its original format.')
  }
  return backup
}

function backupMatchesSource(backup: SavedBackup, snapshot: SourceSnapshot): boolean {
  return (
    backup.revision === snapshot.revision &&
    ('catalog' in backup.payload ? backup.payload.catalog : null) === snapshot.catalog &&
    ('playerState' in backup.payload ? JSON.stringify(backup.payload.playerState) : null) ===
      snapshot.playerState &&
    JSON.stringify({
      characters: backup.payload.characters,
      unsupportedCharacters: backup.payload.unsupportedCharacters,
    }) === snapshot.records
  )
}

function packagedPayloadLimit(payload: SavedBackup['payload']) {
  if ('catalog' in payload) return MAX_PACKAGED_CATALOG_PROFILE_BYTES
  return 'playerState' in payload ? MAX_PACKAGED_PROFILE_BYTES : MAX_PACKAGED_LIBRARY_BYTES
}

function createBackup(snapshot: SourceSnapshot): SavedBackup {
  const playerState: PlayerStateHandoff | null =
    snapshot.playerState === null ? null : JSON.parse(snapshot.playerState)
  let version = LIBRARY_HANDOFF_VERSION
  if (snapshot.catalog !== null) version = CATALOG_HANDOFF_VERSION
  else if (playerState?.[PENDING_LOCAL_PREFERENCES_KEY]) version = LOCAL_PREFERENCES_HANDOFF_VERSION
  else if (playerState) version = PROFILE_HANDOFF_VERSION
  const payload = libraryHandoff.parse({
    kind: LIBRARY_HANDOFF_KIND,
    version,
    id: randomUUID(),
    ...JSON.parse(snapshot.records),
    ...(playerState && { playerState }),
    ...(snapshot.catalog !== null && { catalog: snapshot.catalog }),
  })
  if (Buffer.byteLength(JSON.stringify(payload)) > packagedPayloadLimit(payload)) {
    throw new Error('The library exceeds the bridge limit.')
  }
  return { revision: snapshot.revision, payload }
}

async function verifyBackupFile(path: string, expected: Buffer) {
  if (!(await readBackup(path))?.equals(expected)) {
    throw new Error('The local library backup could not be verified.')
  }
}

async function publishBackup(path: string, backup: SavedBackup) {
  await publishTransferFile(path, Buffer.from(JSON.stringify(backup)))
}

async function publishTransferFile(path: string, expected: Buffer) {
  const stagedPath = `${path}.${randomUUID()}.pending`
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

  await verifyBackupFile(path, expected)
}

async function saveBackup(directory: string, snapshot: SourceSnapshot) {
  const path = join(directory, 'library-backup.json')
  const existing = await readSavedBackup(path)
  if (existing) {
    if (!backupMatchesSource(existing, snapshot)) {
      throw new Error('The library changed since this preview backup was made.')
    }
    return existing.payload
  }
  const backup = createBackup(snapshot)
  await publishBackup(path, backup)
  return backup.payload
}

async function captureSource(renderer: WebContents, expectedUrl: string, readIndexedDb = true) {
  const checkOrigin = () => {
    if (renderer.isDestroyed()) throw new Error('The Electron source is unavailable.')
    const current = new URL(renderer.mainFrame.url)
    current.hash = ''
    if (current.href !== expectedUrl) throw new Error('The transfer needs the bundled renderer.')
  }
  checkOrigin()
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
      renderer.executeJavaScriptInIsolatedWorld(SNAPSHOT_WORLD, [
        { code: readIndexedDb ? SNAPSHOT_SOURCE : LOCAL_STORAGE_SNAPSHOT_SOURCE },
      ]),
    ])
    checkOrigin()
    const captured = sourceSnapshot.parse(snapshot)
    if (captured.playerState !== null) {
      captured.playerState = JSON.stringify(readSourcePlayerState(JSON.parse(captured.playerState)))
    }
    return captured
  } finally {
    clearTimeout(timer)
  }
}

function sameSource(original: SourceSnapshot, current: SourceSnapshot) {
  return (
    current.revision === original.revision &&
    current.records === original.records &&
    current.libraryPresent === original.libraryPresent &&
    current.playerState === original.playerState &&
    current.catalog === original.catalog
  )
}

async function verifyExecutable(executable: string, sha256: string) {
  if ((await realpath(executable)).toLowerCase() !== executable.toLowerCase()) {
    throw new Error('The copied receiver path changed.')
  }
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(executable)) hash.update(chunk)
  if (hash.digest('hex') !== sha256) {
    throw new Error('The copied Tauri executable did not match the expected SHA-256.')
  }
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

function spawnReceiver(
  executable: string,
  executableDirectory: string,
  mode: '--receive-electron-profile' | TerminalMode,
  destination?: string,
) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('WEBVIEW2_')),
  )
  return spawn(executable, [mode], {
    cwd: executableDirectory,
    env: destination ? { ...env, WEBVIEW2_USER_DATA_FOLDER: destination } : env,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
    shell: false,
  })
}

function sendFrame(child: ReturnType<typeof spawnReceiver>, payload: Buffer) {
  const header = Buffer.alloc(4)
  header.writeUInt32BE(payload.length)
  child.stdin.write(header)
  child.stdin.end(payload)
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
  const child = spawnReceiver(
    executable,
    executableDirectory,
    '--receive-electron-profile',
    destination,
  )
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
    sendFrame(child, payload)
  })
}

function runTerminalReceiver(
  executable: string,
  directory: string,
  mode: TerminalMode,
  payload: Buffer,
  id?: string,
): Promise<{ fields: string[]; browserPid: number }> {
  const child = spawnReceiver(executable, directory, mode)
  const digest = createHash('sha256').update(payload).digest('hex')
  const prefix =
    mode === '--probe-electron-profile'
      ? `TAVERN_BORN_HANDOFF_PROBE_V1 ${digest} `
      : `TAVERN_BORN_HANDOFF_V2 ${id} ${digest} `
  return new Promise((resolve, reject) => {
    let received = Buffer.alloc(0)
    let settled = false
    const timer = setTimeout(
      () => fail('The packaged Tauri receiver did not finish in time.'),
      RECEIPT_TIMEOUT_MS,
    )
    function fail(message: string) {
      if (settled) return
      settled = true
      clearTimeout(timer)
      void stopPreview(child).then(() => reject(new Error(message)), reject)
    }
    child.on('error', () => fail('The packaged Tauri receiver could not be launched.'))
    child.stdin.on('error', () => fail('The bridge could not send the transfer.'))
    child.stdout.on('error', () => fail('The bridge could not read the receipt.'))
    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return
      if (received.length + chunk.length > MAX_RECEIPT_BYTES) {
        fail('The bridge receipt exceeded its size limit.')
        return
      }
      received = Buffer.concat([received, chunk])
    })
    child.once('close', (code, signal) => {
      if (settled) return
      const text = received.toString('utf8')
      const fields = text.slice(prefix.length, -1).split(' ')
      const browserPid = Number(fields.pop())
      if (
        code !== 0 ||
        signal ||
        text !== `${prefix}${fields.join(' ')} ${browserPid}\n` ||
        !Number.isInteger(browserPid) ||
        browserPid < 1 ||
        browserPid > 0x7fffffff
      ) {
        fail('The packaged Tauri receiver did not verify the library.')
        return
      }
      settled = true
      clearTimeout(timer)
      resolve({ fields, browserPid })
    })
    sendFrame(child, payload)
  })
}

function receiptRevision(fields: string[]): string {
  if (fields.length !== 1 || !z.uuid().safeParse(fields[0]).success) {
    throw new Error('The Tauri bridge did not return a destination revision.')
  }
  return fields[0]
}

function probeReceipt(fields: string[]): StagedReceipt | null {
  if (fields.length === 1 && fields[0] === 'empty') return null
  if (fields.length !== 3) throw new Error('The Tauri bridge returned an invalid staged receipt.')
  const [id, digest, revision] = fields
  return stagedLibraryReceipt.parse({ id, digest, revision })
}

function backupDigest(backup: SavedBackup): string {
  return createHash('sha256').update(JSON.stringify(backup.payload)).digest('hex')
}

function generationPath(directory: string, digest: string): string {
  return join(directory, `library-backup-${digest}.json`)
}

async function retainPackagedBackup(
  directory: string,
  firstPath: string,
  hasHistory: boolean,
  snapshot: SourceSnapshot,
) {
  if (!hasHistory) {
    const backup = createBackup(snapshot)
    await publishBackup(firstPath, backup)
    return { backup, path: firstPath }
  }

  // Keep a stable name for an uncommitted snapshot. The digest name is a second
  // hard link to the same bytes, so the receiver can identify it after a crash.
  const { revision, records, playerState, catalog } = snapshot
  const sourceDigest = createHash('sha256')
    .update(
      JSON.stringify({
        revision,
        records,
        ...(playerState !== null && { playerState }),
        ...(catalog !== null && { catalog }),
      }),
    )
    .digest('hex')
  const sourcePath = join(directory, `library-candidate-${sourceDigest}.json`)
  let backup = await readSavedBackup(sourcePath)
  if (!backup) {
    backup = createBackup(snapshot)
    await publishBackup(sourcePath, backup)
  } else if (!backupMatchesSource(backup, snapshot)) {
    throw new Error('The retained backup does not match this Electron library.')
  }

  const path = generationPath(directory, backupDigest(backup))
  try {
    await link(sourcePath, path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  await verifyBackupFile(path, Buffer.from(JSON.stringify(backup)))
  return { backup, path }
}

async function findStagedBackup(
  directory: string,
  firstPath: string,
  first: SavedBackup | null,
  receipt: StagedReceipt,
) {
  if (first?.payload.id === receipt.id && backupDigest(first) === receipt.digest) {
    return { backup: first, path: firstPath }
  }
  const path = generationPath(directory, receipt.digest)
  const backup = await readSavedBackup(path)
  if (!backup || backup.payload.id !== receipt.id || backupDigest(backup) !== receipt.digest) {
    throw new Error('The staged Tauri library does not match a retained Electron backup.')
  }
  return { backup, path }
}

export async function capturePackagedSource(
  source: LegacySourceProfile,
  renderer: WebContents,
  expectedUrl: string,
  verifyOriginal: () => Promise<void>,
) {
  const { path: profile, uid } = source
  recheckLegacySourceProfile(source)
  const snapshot = await captureSource(renderer, expectedUrl, source.indexedDb)
  if (!snapshot.libraryPresent && snapshot.playerState === null && snapshot.catalog === null) {
    throw new Error('No saved character or player data was found in the legacy profile.')
  }
  await verifyOriginal()
  const directory = await privateDirectory(join(profile, 'tauri-migration'))
  requireOwnedLegacyDirectory(directory, uid)
  const firstPath = join(directory, 'library-backup.json')
  const first = await readSavedBackup(firstPath)
  const { backup, path } =
    first && backupMatchesSource(first, snapshot)
      ? { backup: first, path: firstPath }
      : await retainPackagedBackup(directory, firstPath, first !== null, snapshot)
  if (!sameSource(snapshot, await captureSource(renderer, expectedUrl, source.indexedDb))) {
    throw new Error('The Electron library changed during source capture.')
  }
  await verifyOriginal()
  const bytes = Buffer.from(JSON.stringify(backup))
  await verifyBackupFile(path, bytes)
  return {
    kind: 'tavern-born-electron-source-capture',
    version: 1,
    source: { profile, revision: snapshot.revision },
    backup: {
      file: basename(path),
      sha256: createHash('sha256').update(bytes).digest('hex'),
    },
    transfer: { id: backup.payload.id, digest: backupDigest(backup) },
  } as const
}

const appImageRecord = z.strictObject({
  version: z.literal(1),
  revision: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  receiver: z.string().regex(/^[a-f0-9]{64}$/),
})
const posixSourceReport = z.strictObject({
  kind: z.literal('tavern-born-electron-source-capture'),
  version: z.literal(1),
  source: z.strictObject({ profile: z.string(), revision: z.string().nullable() }),
  backup: z.strictObject({ file: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/) }),
  transfer: z.strictObject({ id: z.uuid(), digest: z.string().regex(/^[a-f0-9]{64}$/) }),
})

async function syncPosixDirectory(path: string) {
  const dir = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
  try {
    await dir.sync()
  } finally {
    await dir.close()
  }
}

export async function upgradePackagedLinuxAppImage(
  bundledImage: string,
  receiverSha256: string,
  home: string,
  source: LegacySourceProfile,
) {
  const bundled = await verifyLinuxAppImage(bundledImage, receiverSha256)
  const held = await holdPosixElectronSource(process.execPath, basename(source.path))
  let installed: string
  try {
    installed = await transferLinuxProfile(bundled, receiverSha256, home, source, held)
  } catch (error) {
    await held.abort()
    throw error
  }
  // The installed receiver has already confirmed the durable commit.
  await held.release().catch((error: unknown) => {
    console.warn('The verified library was installed. Electron source release failed:', error)
  })
  await launchInstalledAppImage(installed)
}

interface HeldPosixSource {
  bytes: string
  control: Parameters<typeof runPosixHandoffReceiver>[3]
  requireRunning(): void
}

/** Read the exact retained backup while the Electron profile lock is held. */
async function readHeldPosixBackup(source: LegacySourceProfile, held: HeldPosixSource) {
  const captured = posixSourceReport.parse(JSON.parse(held.bytes))
  const { id, digest } = captured.transfer
  if (
    captured.source.profile !== source.path ||
    (captured.backup.file !== 'library-backup.json' &&
      captured.backup.file !== `library-backup-${digest}.json`)
  ) {
    throw new Error('The source report does not match the active Electron profile.')
  }
  const directory = join(source.path, 'tauri-migration')
  const path = join(directory, captured.backup.file)
  const backup = await readSavedBackup(path)
  if (
    !backup ||
    backup.revision !== captured.source.revision ||
    backup.payload.id !== id ||
    backupDigest(backup) !== digest
  )
    throw new Error('The Electron backup changed.')
  const backupBytes = Buffer.from(JSON.stringify(backup))
  if (transferHash(backupBytes) !== captured.backup.sha256) {
    throw new Error('The Electron backup digest changed.')
  }
  return {
    backup,
    directory,
    digest,
    id,
    async recheck() {
      recheckLegacySourceProfile(source)
      await verifyBackupFile(path, backupBytes)
      held.requireRunning()
    },
    verification: (revision: string) =>
      Buffer.from(JSON.stringify({ revision, payload: backup.payload, expectedDigest: digest })),
  }
}

type HeldPosixBackup = Awaited<ReturnType<typeof readHeldPosixBackup>>

interface MacBundleIdentity {
  electronInode: string
  nativeInode: string
  electronRendererSha256: string
}

async function probeHeldPosixLibrary(receiver: string, held: HeldPosixSource, resume = false) {
  const probe = Buffer.from(resume ? '{"resume":true}' : '{}')
  const prefix = `TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${transferHash(probe)} `
  held.requireRunning()
  const receipt = await runPosixHandoffReceiver(
    receiver,
    '--probe-electron-profile',
    probe,
    held.control,
  )
  if (!receipt.startsWith(prefix) || !receipt.endsWith('\n')) {
    throw new Error('The Tauri profile probe did not match this upgrade.')
  }
  return probeReceipt(receipt.slice(prefix.length, -1).split(' '))
}

async function stageHeldPosixLibrary(
  receiver: string,
  { backup, directory, digest, id }: HeldPosixBackup,
  held: HeldPosixSource,
) {
  const previous = await probeHeldPosixLibrary(receiver, held)
  if (previous?.id === id && previous.digest === digest) {
    return previous.revision
  }
  let request = Buffer.from(JSON.stringify(backup.payload))
  if (previous) {
    const firstPath = join(directory, 'library-backup.json')
    const prior = await findStagedBackup(
      directory,
      firstPath,
      await readSavedBackup(firstPath),
      previous,
    )
    request = Buffer.from(
      JSON.stringify({
        payload: backup.payload,
        previous: { revision: previous.revision, payload: prior.backup.payload },
      }),
    )
  }
  if (request.length > MAX_RESTAGE_REQUEST_BYTES) {
    throw new Error('The staged replacement exceeds the bridge size limit.')
  }
  held.requireRunning()
  const staged = await runPosixHandoffReceiver(
    receiver,
    '--stage-electron-profile',
    request,
    held.control,
  )
  const stagePrefix = `TAVERN_BORN_POSIX_HANDOFF_STAGE_V1 ${id} ${transferHash(request)} `
  if (!staged.startsWith(stagePrefix) || !staged.endsWith('\n')) {
    throw new Error('The Tauri staging receipt did not match this upgrade.')
  }
  return receiptRevision(staged.slice(stagePrefix.length, -1).split(' '))
}

async function promoteHeldPosixLibrary(
  receiver: string,
  backup: HeldPosixBackup,
  revision: string,
  held: HeldPosixSource,
  bundles?: MacBundleIdentity,
) {
  const { id } = backup
  await backup.recheck()
  const request = backup.verification(revision)
  const approval = { id, revision, requireSource: held.requireRunning }
  const committed = bundles
    ? await runPosixHandoffReceiver(
        receiver,
        '--publish-electron-macos-bundle',
        Buffer.from(JSON.stringify({ ...bundles, verification: JSON.parse(request.toString()) })),
        held.control,
        { ...approval, verification: request },
      )
    : await runPosixHandoffReceiver(
        receiver,
        '--promote-electron-profile',
        request,
        held.control,
        approval,
      )
  if (
    committed !== `TAVERN_BORN_POSIX_HANDOFF_COMMIT_V1 ${id} ${transferHash(request)} ${revision}\n`
  ) {
    throw new Error('Tavern Born could not confirm the transferred save files.')
  }
}

async function verifyHeldPosixLibrary(
  receiver: string,
  backup: HeldPosixBackup,
  revision: string,
  held: HeldPosixSource,
) {
  await backup.recheck()
  const proof = backup.verification(revision)
  const verified = await runPosixHandoffReceiver(
    receiver,
    '--verify-electron-profile',
    proof,
    held.control,
  )
  if (
    verified !==
    `TAVERN_BORN_POSIX_HANDOFF_VERIFY_V1 ${backup.id} ${transferHash(proof)} ${revision}\n`
  ) {
    throw new Error('Tavern Born could not verify the staged library.')
  }
}

/** Cold-verify the staged library before an installer changes an existing app bundle. */
export async function prepareHeldPosixLibrary(
  receiver: string,
  source: LegacySourceProfile,
  held: HeldPosixSource,
) {
  const backup = await readHeldPosixBackup(source, held)
  const revision = await stageHeldPosixLibrary(receiver, backup, held)
  await verifyHeldPosixLibrary(receiver, backup, revision, held)
  return {
    revision,
    promote: (installedReceiver: string) =>
      promoteHeldPosixLibrary(installedReceiver, backup, revision, held),
    async publishMacBundle(stagedReceiver: string, bundles: MacBundleIdentity) {
      await syncPosixDirectory(backup.directory)
      await syncPosixDirectory(source.path)
      await promoteHeldPosixLibrary(stagedReceiver, backup, revision, held, bundles)
    },
  }
}

const macBundleIntent = z.strictObject({
  version: z.literal(1),
  electronInode: z.string().regex(/^[1-9][0-9]{0,19}$/),
  nativeInode: z.string().regex(/^[1-9][0-9]{0,19}$/),
  electronRendererSha256: stagedLibraryReceipt.shape.digest,
  verificationSha256: stagedLibraryReceipt.shape.digest,
})
const macStagePrefix = '.tavern-born-upgrade-'

function isMacStageName(name: string) {
  const id = name.slice(macStagePrefix.length)
  return (
    name.startsWith(macStagePrefix) && id === id.toLowerCase() && z.uuid().safeParse(id).success
  )
}

/** Rediscover the exact recorded swap when an installer is reopened. */
export async function findMacBundlePublication(
  installed: string,
  electronRendererSha256: string,
  nativeExecutableSha256: string,
) {
  const { uid, parent, original } = await requireMacInstallLocation(installed)
  const inode = original.ino.toString()
  let match: { receiver: string; bundles: MacBundleIdentity } | undefined
  for await (const entry of await opendir(parent)) {
    if (!isMacStageName(entry.name)) continue
    const directory = join(parent, entry.name)
    const stat = await lstat(directory, { bigint: true })
    if (
      !stat.isDirectory() ||
      stat.uid !== BigInt(uid) ||
      (stat.mode & 0o077n) !== 0n ||
      stat.dev !== original.dev
    ) {
      continue
    }
    await requireNoMacDirectoryAcl(directory)
    const saved = await readBackup(join(directory, 'bundle-swap.json'), 512)
    if (!saved) continue
    const intent = macBundleIntent.parse(JSON.parse(saved.toString('utf8')))
    const bundles = {
      electronInode: intent.electronInode,
      nativeInode: intent.nativeInode,
      electronRendererSha256: intent.electronRendererSha256,
    }
    if (bundles.electronInode !== inode && bundles.nativeInode !== inode) continue
    if (match || bundles.electronRendererSha256 !== electronRendererSha256) {
      throw new Error('The macOS update does not have a single matching replacement record.')
    }
    const receiver = join(directory, 'Tavern-Born.app', 'Contents/MacOS/Tavern-Born')
    match = { receiver, bundles }
  }
  if (match) {
    const state = await inspectMacBundlePublication(
      match.receiver,
      match.bundles,
      nativeExecutableSha256,
    )
    return { ...match, state }
  }
}

/** Identify whether the recorded exchange reached the original install path. */
export async function inspectMacBundlePublication(
  receiver: string,
  bundles: MacBundleIdentity,
  nativeExecutableSha256: string,
) {
  const uid = process.getuid?.()
  const staged = dirname(dirname(dirname(receiver)))
  const directory = dirname(staged)
  if (
    process.platform !== 'darwin' ||
    uid === undefined ||
    uid === 0 ||
    !isMacStageName(basename(directory)) ||
    staged !== join(directory, 'Tavern-Born.app') ||
    receiver !== join(staged, 'Contents/MacOS/Tavern-Born') ||
    (await realpath(directory)) !== directory ||
    (requireOwnedLegacyDirectory(directory, uid).mode & 0o077) !== 0
  ) {
    throw new Error('The macOS update staging location is invalid.')
  }
  await requireNoMacDirectoryAcl(directory)
  const original = join(dirname(directory), 'Tavern-Born.app')
  await requireMacInstallLocation(original)
  const [atOriginal, atStaging, saved] = await Promise.all([
    lstat(original, { bigint: true }),
    lstat(staged, { bigint: true }),
    readBackup(join(directory, 'bundle-swap.json'), 512),
  ])
  if (
    !atOriginal.isDirectory() ||
    !atStaging.isDirectory() ||
    atOriginal.dev !== atStaging.dev ||
    atOriginal.ino === atStaging.ino ||
    !saved
  ) {
    throw new Error('The macOS update bundles no longer match the recorded exchange.')
  }
  const inPlace = atOriginal.ino.toString()
  const archived = atStaging.ino.toString()
  const published = inPlace === bundles.nativeInode && archived === bundles.electronInode
  if (!published && (inPlace !== bundles.electronInode || archived !== bundles.nativeInode)) {
    throw new Error('The macOS update bundles no longer match the recorded exchange.')
  }
  const intent = macBundleIntent.parse(JSON.parse(saved.toString('utf8')))
  if (
    intent.electronInode !== bundles.electronInode ||
    intent.nativeInode !== bundles.nativeInode ||
    intent.electronRendererSha256 !== bundles.electronRendererSha256
  ) {
    throw new Error('The macOS update does not match the recorded exchange.')
  }
  const native = published ? original : staged
  const executable = join(native, 'Contents/MacOS/Tavern-Born')
  if (!(await lstat(executable)).isFile() || (await realpath(executable)) !== executable) {
    throw new Error('The verified macOS executable is missing.')
  }
  await verifyExecutable(executable, nativeExecutableSha256)
  const run = promisify(execFile)
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', native], {
    timeout: RECEIPT_TIMEOUT_MS,
  })
  const electron = published ? staged : original
  const previousExecutable = join(electron, 'Contents/MacOS/Tavern-Born')
  const previousInfo = join(electron, 'Contents/Info.plist')
  for (const file of [previousExecutable, previousInfo]) {
    const metadata = await lstat(file)
    if (
      !metadata.isFile() ||
      (file === previousInfo && metadata.size > 64 * 1024) ||
      (await realpath(file)) !== file
    ) {
      throw new Error('The Electron bundle is incomplete.')
    }
  }
  await access(previousExecutable, constants.X_OK)
  const info = await run(
    '/usr/bin/plutil',
    ['-extract', 'CFBundleIdentifier', 'xml1', '-o', '-', previousInfo],
    { timeout: RECEIPT_TIMEOUT_MS },
  )
  const identifier =
    /<plist version="1\.0">\s*<string>com\.tavernborn\.app<\/string>\s*<\/plist>\s*$/
  if (!identifier.test(info.stdout)) {
    throw new Error('The Electron bundle identifier has changed.')
  }
  await verifyMacBundleFile(
    join(electron, 'Contents/Resources/app.asar'),
    bundles.electronRendererSha256,
  )
  const [currentOriginal, currentStaging] = await Promise.all([
    lstat(original, { bigint: true }),
    lstat(staged, { bigint: true }),
  ])
  if (
    !currentOriginal.isDirectory() ||
    !currentStaging.isDirectory() ||
    currentOriginal.dev !== atOriginal.dev ||
    currentStaging.dev !== atStaging.dev ||
    currentOriginal.ino !== atOriginal.ino ||
    currentStaging.ino !== atStaging.ino
  ) {
    throw new Error('The macOS app bundle locations changed during verification.')
  }
  return {
    published,
    executable,
    installedExecutable: join(original, 'Contents/MacOS/Tavern-Born'),
    verificationSha256: intent.verificationSha256,
  }
}

/** Retry a recorded, still-unpublished macOS exchange with the same source save. */
export async function resumeHeldMacPublication(
  receiver: string,
  source: LegacySourceProfile,
  held: HeldPosixSource,
  bundles: MacBundleIdentity,
  nativeExecutableSha256: string,
) {
  const state = await inspectMacBundlePublication(receiver, bundles, nativeExecutableSha256)
  if (state.published) return state.executable
  const backup = await readHeldPosixBackup(source, held)
  const previous = await probeHeldPosixLibrary(receiver, held, true)
  if (
    !previous ||
    previous.id !== backup.id ||
    previous.digest !== backup.digest ||
    transferHash(backup.verification(previous.revision)) !== state.verificationSha256
  ) {
    throw new Error('The Electron or Tauri library changed after the interrupted update.')
  }
  await verifyHeldPosixLibrary(receiver, backup, previous.revision, held)
  await promoteHeldPosixLibrary(receiver, backup, previous.revision, held, bundles)
  return state.installedExecutable
}

/** Run only in the one-time upgrade package, with the Electron profile lock held. */
async function transferLinuxProfile(
  bundled: string,
  receiverSha256: string,
  home: string,
  source: LegacySourceProfile,
  held: HeldPosixSource,
) {
  const xdgData = process.env.XDG_DATA_HOME
  const data = xdgData && isAbsolute(xdgData) ? xdgData : join(home, '.local', 'share')
  const installed = join(data, 'tavern-born', 'Tavern-Born.AppImage')
  await syncPosixDirectory(join(source.path, 'tauri-migration'))
  await syncPosixDirectory(source.path)
  const backup = await readHeldPosixBackup(source, held)
  const { id, digest, directory } = backup
  const marker = join(directory, `appimage-${digest}.json`)
  const completed = await readBackup(marker, 512)
  let revision: string
  if (completed) {
    const checkpoint = appImageRecord.parse(JSON.parse(completed.toString('utf8')))
    if (checkpoint.digest !== digest || checkpoint.receiver !== receiverSha256) {
      throw new Error('The saved AppImage transfer belongs to a different update.')
    }
    revision = checkpoint.revision
  } else {
    revision = await stageHeldPosixLibrary(bundled, backup, held)
    await backup.recheck()
    const proof = backup.verification(revision)
    const publication = Buffer.from(
      JSON.stringify({
        appImageSha256: receiverSha256,
        verification: JSON.parse(proof.toString()),
      }),
    )
    const published = await runPosixHandoffReceiver(
      bundled,
      '--publish-electron-appimage',
      publication,
      held.control,
    )
    const expected = `TAVERN_BORN_LINUX_HANDOFF_PUBLISH_V1 ${id} ${transferHash(proof)} ${revision} ${receiverSha256}\n`
    if (published !== expected)
      throw new Error('Tavern Born could not verify the installed AppImage.')
    const record = { version: 1, revision, digest, receiver: receiverSha256 } as const
    await publishTransferFile(marker, Buffer.from(JSON.stringify(record)))
    await syncPosixDirectory(directory)
  }

  const next = await verifyLinuxAppImage(installed, receiverSha256)
  await promoteHeldPosixLibrary(next, backup, revision, held)
  return next
}

async function waitForBrowserExit(pid: number) {
  const deadline = Date.now() + 12_000
  while (Date.now() < deadline) {
    try {
      // Signal zero only checks whether the stage's reported browser process still exists.
      process.kill(pid, 0)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return
      throw error
    }
    await delay(120)
  }
  throw new Error('Close other Tauri windows before retrying the library transfer.')
}

export async function stagePackagedHandoff(
  bundledExecutable: string,
  sha256: string,
  sourceProfile: string,
  userHome: string,
  renderer: WebContents,
  expectedUrl: string,
  options?: { checkSource?: () => void; usePinnedReceiver?: boolean; canRetryCommitted?: boolean },
) {
  const { checkSource, usePinnedReceiver, canRetryCommitted } = options ?? {}
  const capture = async () => {
    checkSource?.()
    const snapshot = await captureSource(renderer, expectedUrl)
    checkSource?.()
    return snapshot
  }
  const [home, profile] = await Promise.all([realpath(userHome), realpath(sourceProfile)])
  const homeKey = home.toLowerCase()
  const profileKey = profile.toLowerCase()
  if (
    home.startsWith('\\') ||
    homeKey !== resolve(userHome).toLowerCase() ||
    !isAbsolute(sourceProfile) ||
    profileKey !== resolve(sourceProfile).toLowerCase() ||
    profileKey === homeKey ||
    !isPathWithinRoot(homeKey, profileKey)
  ) {
    throw new Error('The Windows bridge requires a local Electron profile inside your user folder.')
  }
  // The copy inherits the current user's local application data permissions.
  const local = join(home, 'AppData', 'Local')
  if ((await realpath(local)).toLowerCase() !== local.toLowerCase()) {
    throw new Error('The Windows bridge requires a local, non-redirected application data folder.')
  }
  if (usePinnedReceiver) {
    const [root, ...parts] = relative(local, bundledExecutable).split(sep)
    const workspace =
      root === 'Tavern Born Setup' ? parts.shift() : root.slice('Tavern Born Setup '.length)
    if (
      (root !== 'Tavern Born Setup' && !root.startsWith('Tavern Born Setup ')) ||
      !z.uuid().safeParse(workspace).success ||
      parts.join('/') !== `electron-bridge/resources/tauri-migration/${BUNDLED_RECEIVER_FILENAME}`
    ) {
      throw new Error('The verified Setup receiver is outside its payload directory.')
    }
  }
  const snapshot = await capture()
  const directory = await privateDirectory(join(profile, 'tauri-migration'))
  const scratch = usePinnedReceiver ? null : await mkdtemp(join(local, 'tavern-born-migration-'))
  const receiverDirectory = scratch ?? dirname(bundledExecutable)
  const executable = scratch ? join(scratch, BUNDLED_RECEIVER_FILENAME) : bundledExecutable
  try {
    if (scratch) await copyFile(bundledExecutable, executable, constants.COPYFILE_EXCL)
    await verifyExecutable(executable, sha256)
    const probe = await runTerminalReceiver(
      executable,
      receiverDirectory,
      '--probe-electron-profile',
      Buffer.from(usePinnedReceiver ? '{"resume":true}' : '{}'),
    )
    const previous = probeReceipt(probe.fields)
    await waitForBrowserExit(probe.browserPid)
    checkSource?.()

    const firstPath = join(directory, 'library-backup.json')
    const first = await readSavedBackup(firstPath)
    const owned = previous ? await findStagedBackup(directory, firstPath, first, previous) : null
    const existing = owned ?? (first ? { backup: first, path: firstPath } : null)
    const matches = existing && backupMatchesSource(existing.backup, snapshot)
    const { backup, path } = matches
      ? existing
      : await retainPackagedBackup(directory, firstPath, !!existing, snapshot)
    const payload = Buffer.from(JSON.stringify(backup.payload))
    if (payload.length > packagedPayloadLimit(backup.payload)) {
      throw new Error('The library exceeds the bridge limit.')
    }
    if (!sameSource(snapshot, await capture())) {
      throw new Error('The Electron library changed before staging.')
    }

    // A matching prior generation needs only a fresh read-only verification. A
    // changed source carries the full old backup for the receiver's atomic check.
    let revision = previous && matches ? previous.revision : null
    if (!revision) {
      const request =
        previous && owned
          ? Buffer.from(
              JSON.stringify({
                payload: backup.payload,
                previous: { revision: previous.revision, payload: owned.backup.payload },
              }),
            )
          : payload
      if (request.length > MAX_RESTAGE_REQUEST_BYTES) {
        throw new Error('The staged replacement exceeds the bridge size limit.')
      }
      await verifyExecutable(executable, sha256)
      checkSource?.()
      const staged = await runTerminalReceiver(
        executable,
        receiverDirectory,
        canRetryCommitted ? '--stage-electron-setup-retry' : '--stage-electron-profile',
        request,
        backup.payload.id,
      )
      revision = receiptRevision(staged.fields)
      await waitForBrowserExit(staged.browserPid)
    }

    const request = Buffer.from(JSON.stringify({ revision, payload: backup.payload }))
    await verifyExecutable(executable, sha256)
    checkSource?.()
    const reopened = await runTerminalReceiver(
      executable,
      receiverDirectory,
      '--verify-electron-profile',
      request,
      backup.payload.id,
    )
    await waitForBrowserExit(reopened.browserPid)
    if (receiptRevision(reopened.fields) !== revision || !sameSource(snapshot, await capture())) {
      throw new Error('The source or destination library changed during verification.')
    }
    const written = await readBackup(path)
    if (!written?.equals(Buffer.from(JSON.stringify(backup)))) {
      throw new Error('The retained Electron backup was changed.')
    }
    return {
      kind: 'tavern-born-windows-preparation',
      version: 1,
      source: { profile, revision: snapshot.revision },
      backup: {
        file: basename(path),
        sha256: createHash('sha256').update(written).digest('hex'),
      },
      receiverSha256: sha256,
      destination: {
        id: backup.payload.id,
        digest: createHash('sha256').update(payload).digest('hex'),
        revision,
      },
    } as const
  } finally {
    if (scratch) {
      await unlink(executable).catch(() => undefined)
      await rmdir(scratch).catch(() => undefined)
    }
  }
}

export async function runHandoffPreview(
  target: HandoffPreviewTarget,
  renderer: WebContents,
  expectedUrl: string,
): Promise<{ pid: number | undefined; closed: Promise<void> }> {
  const capture = () => captureSource(renderer, expectedUrl)
  const snapshot = await capture()
  const directory = await privateDirectory(join(target.sourceProfile, 'tauri-handoff-preview'))
  const destination = await privateDirectory(join(directory, 'webview-profile'))
  const executableDirectory = await mkdtemp(join(directory, 'receiver-'))
  const executable = join(executableDirectory, BUNDLED_RECEIVER_FILENAME)
  const cleanup = async () => {
    await unlink(executable).catch(() => undefined)
    await rmdir(executableDirectory).catch(() => undefined)
  }
  let child: ChildProcess | undefined
  try {
    await copyFile(target.executable, executable, constants.COPYFILE_EXCL)
    await verifyExecutable(executable, target.sha256)
    const backup = await saveBackup(directory, snapshot)
    const payload = Buffer.from(JSON.stringify(backup))
    if (payload.length > packagedPayloadLimit(backup)) {
      throw new Error('The saved library exceeds the preview size limit.')
    }
    const unchanged = (current: z.infer<typeof sourceSnapshot>) => sameSource(snapshot, current)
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
