import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { type BigIntStats, constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'

const APP = 'Tavern-Born.app'
const EXECUTABLE = 'Contents/MacOS/Tavern-Born'
const RENDERER = 'Contents/Resources/app.asar'
const MAX_BUNDLE_FILE_BYTES = 512 * 1024 * 1024
const run = promisify(execFile)

function physicalBundleFiles() {
  // Electron's patched fs sees app.asar as a directory, not as the signed bytes.
  return process.versions.electron
    ? (createRequire(import.meta.url)('original-fs') as typeof import('node:fs')).promises
    : { lstat, open, realpath }
}

export async function hasMacElectronRenderer(bundle: string) {
  try {
    await physicalBundleFiles().lstat(join(bundle, RENDERER))
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

async function requireSafeMacAcl(path: string, kind: 'directory' | 'file', allowDenials = false) {
  // -e prints ACL entries even when an extended attribute takes the mode suffix.
  const { stdout, stderr } = await run('/bin/ls', ['-Bdlen', path], {
    env: { LC_ALL: 'C' },
    timeout: 10_000,
  })
  const [entry, ...acl] = stdout.trimEnd().split('\n')
  if (
    stderr ||
    !entry.startsWith(kind === 'directory' ? 'd' : '-') ||
    !/^[d-][rwxstST-]{9}[ @+]/u.test(entry) ||
    (acl.length > 0 &&
      (!allowDenials ||
        !acl.every((rule) =>
          /^\s*\d+: (?:user|group):\S+ (?:inherited )?deny [a-z_,]+$/u.test(rule),
        )))
  ) {
    throw new Error('The macOS upgrade directory has an unsupported access control list.')
  }
}

export function requireNoMacDirectoryAcl(path: string) {
  return requireSafeMacAcl(path, 'directory')
}

async function macBundleDigest(path: string) {
  const files = physicalBundleFiles()
  if ((await files.realpath(path)) !== path) {
    throw new Error('The macOS upgrade file could not be identified.')
  }
  const file = await files.open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    const before = await file.stat()
    if (!before.isFile() || before.size === 0 || before.size > MAX_BUNDLE_FILE_BYTES) {
      throw new Error('The macOS upgrade file is invalid.')
    }
    const hash = createHash('sha256')
    for await (const chunk of file.createReadStream({ autoClose: false, end: before.size })) {
      hash.update(chunk)
    }
    const after = await files.lstat(path)
    if (
      after.dev !== before.dev ||
      after.ino !== before.ino ||
      after.size !== before.size ||
      after.mtimeMs !== before.mtimeMs ||
      after.ctimeMs !== before.ctimeMs
    ) {
      throw new Error('The macOS upgrade file changed during verification.')
    }
    return hash.digest('hex')
  } finally {
    await file.close()
  }
}

export async function verifyMacBundleFile(path: string, expected: string) {
  if (!/^[a-f0-9]{64}$/.test(expected) || (await macBundleDigest(path)) !== expected) {
    throw new Error('The macOS upgrade file did not match the expected SHA-256.')
  }
}

export async function selectMacElectronRenderer(bundle: string, allowed: readonly string[]) {
  const digest = await macBundleDigest(join(bundle, RENDERER))
  if (!allowed.includes(digest)) {
    throw new Error('The installed Electron app is not a recognized Tavern Born release.')
  }
  return digest
}

/** Place a verified app from a private sibling on the destination volume. */
export async function withMacInstallStage(
  installed: string,
  candidate: string,
  nativeExecutableSha256: string,
  place: (receiver: string, candidateIdentity: BigIntStats) => Promise<void>,
  previous?: { dev: bigint; ino: bigint },
) {
  const uid = process.getuid?.()
  const parent = dirname(installed)
  if (process.platform !== 'darwin' || !uid || basename(installed) !== APP) {
    throw new Error('The macOS Applications directory is invalid.')
  }
  if (!previous) {
    await mkdir(parent, { mode: 0o755 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
    })
  }
  const applications = await lstat(parent, { bigint: true })
  if (previous) {
    const { original, parentIdentity } = await requireMacInstallLocation(installed)
    if (
      original.dev !== previous.dev ||
      original.ino !== previous.ino ||
      applications.dev !== parentIdentity.dev ||
      applications.ino !== parentIdentity.ino
    ) {
      throw new Error('The installed macOS app changed before the update.')
    }
  } else {
    if (
      (await realpath(parent)) !== parent ||
      !applications.isDirectory() ||
      applications.uid !== BigInt(uid) ||
      (applications.mode & 0o022n) !== 0n
    ) {
      throw new Error('The macOS Applications directory must belong to the current user.')
    }
    await requireNoMacDirectoryAcl(parent)
  }
  const staging = join(parent, `.tavern-born-upgrade-${randomUUID()}`)
  await mkdir(staging, { mode: 0o700 })
  const created = await lstat(staging, { bigint: true })
  const app = join(staging, APP)
  let updated = false
  let candidateIdentity: BigIntStats | undefined
  let placing = false
  function readStageIdentity() {
    return lstat(app, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return undefined
    })
  }
  try {
    await requireNoMacDirectoryAcl(staging)
    await run('/usr/bin/ditto', [candidate, app], { timeout: 120_000 })
    candidateIdentity = await readStageIdentity()
    if (!candidateIdentity?.isDirectory() || candidateIdentity.dev !== applications.dev) {
      throw new Error('The staged macOS bundle is invalid.')
    }
    const receiver = await verifyMacNativeBundle(app, nativeExecutableSha256)
    const current = await lstat(parent, { bigint: true })
    if (current.dev !== applications.dev || current.ino !== applications.ino) {
      throw new Error('The macOS Applications directory changed during installation.')
    }
    placing = true
    await place(receiver, candidateIdentity)
    await verifyInstalledMacNativeBundle(installed, nativeExecutableSha256)
    updated = true
  } finally {
    const current = await lstat(staging, { bigint: true }).catch(() => undefined)
    if (current?.isDirectory() && current.dev === created.dev && current.ino === created.ino) {
      // Keep the old app if the exchange completed but verification failed.
      const stageApp = await readStageIdentity().catch(() => null)
      const containsOnlyCandidate =
        stageApp === undefined ||
        (candidateIdentity &&
          stageApp?.dev === candidateIdentity.dev &&
          stageApp.ino === candidateIdentity.ino)
      if (!previous || !placing || containsOnlyCandidate || updated) {
        await rm(staging, { recursive: true, force: true }).catch(() => undefined)
      }
    }
  }
}

export async function verifyMacNativeBundle(bundle: string, executableSha256: string) {
  const executable = join(bundle, EXECUTABLE)
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { timeout: 60_000 })
  await verifyMacBundleFile(executable, executableSha256)
  return executable
}

export async function requireMacInstallLocation(installed: string) {
  const uid = process.getuid?.()
  if (
    process.platform !== 'darwin' ||
    !uid ||
    basename(installed) !== APP ||
    (await realpath(installed)) !== installed
  ) {
    throw new Error('The installed macOS app location could not be confirmed.')
  }
  const parent = dirname(installed)
  const parentIdentity = await lstat(parent, { bigint: true })
  const original = await lstat(installed, { bigint: true })
  const privateParent = parentIdentity.uid === BigInt(uid) && (parentIdentity.mode & 0o022n) === 0n
  const systemApplications =
    parent === '/Applications' &&
    parentIdentity.uid === 0n &&
    (parentIdentity.mode & 0o002n) === 0n &&
    ((parentIdentity.mode & 0o020n) === 0n || parentIdentity.gid === 80n)
  if (
    !original.isDirectory() ||
    original.dev !== parentIdentity.dev ||
    (!systemApplications && (!privateParent || original.uid !== BigInt(uid)))
  ) {
    throw new Error('The installed macOS app location is unsuitable for an in-place upgrade.')
  }
  // Apple's shared Applications folder may have a deny entry. No extra
  // account may be granted write access to this replacement boundary.
  await requireSafeMacAcl(parent, 'directory', systemApplications)
  return { uid, parent, parentIdentity, original, systemApplications }
}

export async function inspectInstalledMacNativeBundle(installed: string) {
  const { uid, original, systemApplications } = await requireMacInstallLocation(installed)
  const trusted = new Set([uid, ...(systemApplications ? [0] : [])])
  const components: Array<[string, 'directory' | 'file']> = [
    [installed, 'directory'],
    [join(installed, 'Contents'), 'directory'],
    [join(installed, 'Contents/MacOS'), 'directory'],
    [join(installed, EXECUTABLE), 'file'],
  ]
  for (const [path, kind] of components) {
    const info = await lstat(path)
    if (!(kind === 'directory' ? info.isDirectory() : info.isFile()) || (info.mode & 0o022) !== 0) {
      throw new Error('The installed macOS app is writable by another account.')
    }
    if (!trusted.has(info.uid)) {
      if (!systemApplications) throw new Error('The installed macOS app has an unexpected owner.')
      const groups = await run('/usr/bin/id', ['-G', String(info.uid)], { timeout: 10_000 })
      if (!groups.stdout.trim().split(/\s+/).includes('80')) {
        throw new Error('The shared macOS app must belong to a Mac administrator.')
      }
      trusted.add(info.uid)
    }
    await requireSafeMacAcl(path, kind)
  }
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', installed], { timeout: 60_000 })
  const digest = await macBundleDigest(join(installed, EXECUTABLE))
  const { original: current } = await requireMacInstallLocation(installed)
  if (current.dev !== original.dev || current.ino !== original.ino) {
    throw new Error('The installed macOS app changed before launch.')
  }
  return { identity: original, digest }
}

export async function verifyInstalledMacNativeBundle(installed: string, digest: string) {
  if ((await inspectInstalledMacNativeBundle(installed)).digest !== digest) {
    throw new Error('The macOS upgrade file did not match the expected SHA-256.')
  }
}

/** Copy only the verified candidate into a private sibling of the installed app. */
export async function stageMacBundleUpgrade(
  installed: string,
  candidate: string,
  electronRendererSha256: string,
  nativeExecutableSha256: string,
) {
  const { uid, parent, parentIdentity, original, systemApplications } =
    await requireMacInstallLocation(installed)
  if (
    installed === candidate ||
    basename(candidate) !== APP ||
    (await realpath(candidate)) !== candidate
  ) {
    throw new Error('The macOS upgrade requires a separate local candidate bundle.')
  }
  await verifyMacBundleFile(join(installed, RENDERER), electronRendererSha256)

  const staging = join(parent, `.tavern-born-upgrade-${randomUUID()}`)
  const replacement = join(staging, APP)
  const receiver = join(replacement, EXECUTABLE)
  await mkdir(staging, { mode: 0o700 })
  const privateStaging = await lstat(staging, { bigint: true })
  if (
    !privateStaging.isDirectory() ||
    privateStaging.dev !== original.dev ||
    privateStaging.uid !== BigInt(uid) ||
    (privateStaging.mode & 0o077n) !== 0n ||
    (await realpath(staging)) !== staging
  ) {
    throw new Error('The macOS upgrade staging directory is unsuitable.')
  }
  async function removeUnpublishedStage() {
    const current = await lstat(staging, { bigint: true }).catch(() => undefined)
    if (
      current?.isDirectory() &&
      current.dev === privateStaging.dev &&
      current.ino === privateStaging.ino
    ) {
      const swap = await lstat(join(staging, 'bundle-swap.json')).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error
        },
      )
      if (!swap) await rm(staging, { recursive: true, force: true })
    }
  }
  async function inspectUnpublishedStage() {
    await requireNoMacDirectoryAcl(staging)
    await verifyMacNativeBundle(replacement, nativeExecutableSha256)
    await verifyMacBundleFile(join(installed, RENDERER), electronRendererSha256)
    if (!systemApplications) await requireNoMacDirectoryAcl(parent)
    const [currentOriginal, native, directory, currentParent] = await Promise.all([
      lstat(installed, { bigint: true }),
      lstat(replacement, { bigint: true }),
      lstat(staging, { bigint: true }),
      lstat(parent, { bigint: true }),
    ])
    if (
      !currentParent.isDirectory() ||
      currentParent.ino !== parentIdentity.ino ||
      currentParent.dev !== parentIdentity.dev ||
      !currentOriginal.isDirectory() ||
      currentOriginal.ino !== original.ino ||
      currentOriginal.dev !== original.dev ||
      !native.isDirectory() ||
      native.dev !== original.dev ||
      native.ino === original.ino ||
      !directory.isDirectory() ||
      directory.dev !== privateStaging.dev ||
      directory.ino !== privateStaging.ino ||
      directory.uid !== BigInt(uid) ||
      (directory.mode & 0o077n) !== 0n
    ) {
      throw new Error('The macOS app bundle locations changed during staging.')
    }
    return native
  }
  try {
    await requireNoMacDirectoryAcl(staging)
    await run('/usr/bin/ditto', [candidate, replacement], { timeout: 120_000 })
    const native = await inspectUnpublishedStage()
    return {
      staging,
      receiver,
      async verifyUnpublishedStage() {
        const current = await inspectUnpublishedStage()
        if (current.dev !== native.dev || current.ino !== native.ino) {
          throw new Error('The macOS app changed while the installer was waiting for approval.')
        }
      },
      removeUnpublishedStage,
      bundles: {
        electronInode: original.ino.toString(),
        nativeInode: native.ino.toString(),
        electronRendererSha256,
      },
    }
  } catch (error) {
    await removeUnpublishedStage().catch(() => undefined)
    throw error
  }
}
