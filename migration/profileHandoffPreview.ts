import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream, lstatSync } from 'node:fs'
import {
  access,
  type FileHandle,
  link,
  lstat,
  mkdir,
  open,
  opendir,
  realpath,
  unlink,
} from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isDeepStrictEqual, promisify } from 'node:util'
import { z } from 'zod'
import { inflateCatalogHandoff } from '@/lib/character/catalogHandoffEncoding'
import {
  MAX_PACKAGED_BACKUP_BYTES,
  MAX_RESTAGE_REQUEST_BYTES,
  stagedLibraryReceipt,
} from '@/lib/character/libraryHandoffProtocol'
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
import { runPosixHandoffReceiver, transferHash } from './posixHandoffReceiver'
import {
  backupSchema,
  createBackup,
  type SavedBackup,
  type SourceSnapshot,
} from './profileHandoffCapture'

const RECEIPT_TIMEOUT_MS = 60_000

type StagedReceipt = z.infer<typeof stagedLibraryReceipt>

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

interface HeldPosixSource {
  bytes: string
  snapshotFile?: string
  control: Parameters<typeof runPosixHandoffReceiver>[3]
  requireRunning(): void
}

const macSnapshotReport = z.strictObject({
  profile: z.string(),
  sha256: stagedLibraryReceipt.shape.digest,
})

export async function matchesMacRetainedBackup(retained: SavedBackup, captured: SavedBackup) {
  const decode = async (backup: SavedBackup) => {
    const { id: _id, ...payload } = backup.payload
    return {
      revision: backup.revision,
      payload:
        'catalog' in payload
          ? { ...payload, catalog: JSON.parse(await inflateCatalogHandoff(payload.catalog)) }
          : payload,
    }
  }
  return isDeepStrictEqual(await decode(retained), await decode(captured))
}

async function retainMacSnapshot(
  source: LegacySourceProfile,
  held: HeldPosixSource,
  snapshotFile: string,
  requiredPrior?: StagedReceipt,
) {
  const report = macSnapshotReport.parse(JSON.parse(held.bytes))
  const bytes = await readBackup(snapshotFile)
  if (report.profile !== source.path || !bytes || transferHash(bytes) !== report.sha256) {
    throw new Error('The browser-free capture does not match the active profile.')
  }
  const parsed = JSON.parse(bytes.toString('utf8'))
  const { revision, payload } = backupSchema.parse({
    revision: parsed.revision,
    payload: { ...parsed.payload, id: randomUUID() },
  })
  const snapshot = {
    revision,
    libraryPresent: payload.characters.length > 0 || payload.unsupportedCharacters.length > 0,
    records: JSON.stringify({
      characters: payload.characters,
      unsupportedCharacters: payload.unsupportedCharacters,
    }),
    catalog: 'catalog' in payload ? payload.catalog : null,
    playerState:
      'playerState' in payload && payload.playerState ? JSON.stringify(payload.playerState) : null,
  }
  recheckLegacySourceProfile(source)
  held.requireRunning()
  const directory = await privateDirectory(join(source.path, 'tauri-migration'))
  const firstPath = join(directory, 'library-backup.json')
  requireOwnedLegacyDirectory(directory, source.uid)
  const first = await readSavedBackup(firstPath)
  if (requiredPrior) {
    // Version 1 swap intents pin the old exact frame. The gzip encoder can
    // change without changing the catalog, so compare the decoded payload.
    const prior = await findStagedBackup(directory, firstPath, first, requiredPrior)
    if (!(await matchesMacRetainedBackup(prior.backup, createBackup(snapshot)))) {
      throw new Error('The Electron library changed after the interrupted update.')
    }
    console.log('Browser-free macOS source retained for native transfer.')
    return describeHeldBackup(source, held, directory, prior.path, prior.backup)
  }
  const { backup, path } =
    first && backupMatchesSource(first, snapshot)
      ? { backup: first, path: firstPath }
      : await retainPackagedBackup(directory, firstPath, first !== null, snapshot)
  console.log('Browser-free macOS source retained for native transfer.')
  return describeHeldBackup(source, held, directory, path, backup)
}

/** Read the exact retained backup while the source database is held. */
async function readHeldPosixBackup(
  source: LegacySourceProfile,
  held: HeldPosixSource,
  requiredPrior?: StagedReceipt,
) {
  if (held.snapshotFile) return retainMacSnapshot(source, held, held.snapshotFile, requiredPrior)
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
  return describeHeldBackup(source, held, directory, path, backup)
}

function describeHeldBackup(
  source: LegacySourceProfile,
  held: HeldPosixSource,
  directory: string,
  path: string,
  backup: SavedBackup,
) {
  const digest = backupDigest(backup)
  const { id } = backup.payload
  const backupBytes = Buffer.from(JSON.stringify(backup))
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
  requiredPrior?: StagedReceipt,
) {
  const previous = requiredPrior ?? (await probeHeldPosixLibrary(receiver, held))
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
  held.requireRunning()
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
  const receipt = bundles
    ? 'TAVERN_BORN_MAC_HANDOFF_PUBLISH_V1'
    : 'TAVERN_BORN_POSIX_HANDOFF_COMMIT_V1'
  if (committed !== `${receipt} ${id} ${transferHash(request)} ${revision}\n`) {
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

/** Finish a transfer when publishing the application does not replace Electron. */
export async function transferHeldPosixLibrary(
  receiver: string,
  source: LegacySourceProfile,
  held: HeldPosixSource,
  placeVerifiedApp?: () => Promise<{ receiver: string; requireCurrent: () => void }>,
) {
  const backup = await readHeldPosixBackup(source, held)
  const previous = await probeHeldPosixLibrary(receiver, held, true)
  const matching = previous?.id === backup.id && previous.digest === backup.digest
  const revision = matching
    ? previous.revision
    : await stageHeldPosixLibrary(receiver, backup, held)
  await verifyHeldPosixLibrary(receiver, backup, revision, held)
  await syncPosixDirectory(backup.directory)
  await syncPosixDirectory(source.path)
  const placed = await placeVerifiedApp?.()
  const guarded = placed
    ? {
        ...held,
        requireRunning() {
          held.requireRunning()
          placed.requireCurrent()
        },
      }
    : held
  await promoteHeldPosixLibrary(placed?.receiver ?? receiver, backup, revision, guarded)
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
    async publishMacBundle(
      stagedReceiver: string,
      bundles: MacBundleIdentity,
      nativeExecutableSha256: string,
    ) {
      await exchangeAndPromoteMacBundle(
        stagedReceiver,
        bundles,
        nativeExecutableSha256,
        backup,
        revision,
        held,
      )
    },
  }
}

const macBundlePlacement = z.strictObject({
  version: z.literal(2),
  electronInode: z.string().regex(/^[1-9][0-9]{0,19}$/),
  nativeInode: z.string().regex(/^[1-9][0-9]{0,19}$/),
  electronRendererSha256: stagedLibraryReceipt.shape.digest,
})
const macBundleIntent = z.discriminatedUnion('version', [
  macBundlePlacement,
  macBundlePlacement.extend({
    version: z.literal(1),
    verificationSha256: stagedLibraryReceipt.shape.digest,
  }),
])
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
  electronRenderers: readonly string[],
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
    if (match || !electronRenderers.includes(bundles.electronRendererSha256)) {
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
    verificationSha256: intent.version === 1 ? intent.verificationSha256 : undefined,
  }
}

/** Retry a recorded macOS placement using the current held source. */
export async function resumeHeldMacPublication(
  receiver: string,
  source: LegacySourceProfile,
  held: HeldPosixSource,
  bundles: MacBundleIdentity,
  nativeExecutableSha256: string,
) {
  const state = await inspectMacBundlePublication(receiver, bundles, nativeExecutableSha256)
  if (state.published) {
    const probe = Buffer.from('{"installed":true}')
    const result = await runPosixHandoffReceiver(
      state.installedExecutable,
      '--probe-electron-profile',
      probe,
    )
    if (result !== `TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${transferHash(probe)} transferred\n`) {
      throw new Error('The macOS app was placed but its library still needs the installer.')
    }
    return state.installedExecutable
  }
  const previous = await probeHeldPosixLibrary(
    receiver,
    held,
    state.verificationSha256 !== undefined,
  )
  if (!previous)
    throw new Error('The staged macOS library is missing after the interrupted update.')
  const backup = await readHeldPosixBackup(
    source,
    held,
    state.verificationSha256 === undefined ? undefined : previous,
  )
  const matching = previous.id === backup.id && previous.digest === backup.digest
  if (
    state.verificationSha256 !== undefined &&
    (!matching || transferHash(backup.verification(previous.revision)) !== state.verificationSha256)
  ) {
    throw new Error('The Electron or Tauri library changed after the interrupted update.')
  }
  const revision = matching
    ? previous.revision
    : await stageHeldPosixLibrary(receiver, backup, held, previous)
  await verifyHeldPosixLibrary(receiver, backup, revision, held)
  return exchangeAndPromoteMacBundle(
    receiver,
    bundles,
    nativeExecutableSha256,
    backup,
    revision,
    held,
  )
}

async function exchangeAndPromoteMacBundle(
  receiver: string,
  bundles: MacBundleIdentity,
  nativeExecutableSha256: string,
  backup: HeldPosixBackup,
  revision: string,
  held: HeldPosixSource,
) {
  await syncPosixDirectory(backup.directory)
  await syncPosixDirectory(dirname(backup.directory))
  await promoteHeldPosixLibrary(receiver, backup, revision, held, bundles)
  const installed = await inspectMacBundlePublication(receiver, bundles, nativeExecutableSha256)
  if (!installed.published) throw new Error('Tavern Born could not confirm the installed app.')
  const app = dirname(dirname(dirname(installed.installedExecutable)))
  const placed = lstatSync(app, { bigint: true })
  const guarded = {
    ...held,
    requireRunning() {
      held.requireRunning()
      const current = lstatSync(app, { bigint: true })
      if (
        !current.isDirectory() ||
        current.dev !== placed.dev ||
        current.ino.toString() !== bundles.nativeInode
      ) {
        throw new Error('The installed macOS app changed before activating the library.')
      }
    },
  }
  await promoteHeldPosixLibrary(installed.installedExecutable, backup, revision, guarded)
  return installed.installedExecutable
}
