import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'

const APP = 'Tavern-Born.app'
const EXECUTABLE = 'Contents/MacOS/Tavern-Born'
const RENDERER = 'Contents/Resources/app.asar'
const MAX_BUNDLE_FILE_BYTES = 512 * 1024 * 1024
const run = promisify(execFile)

export async function requireNoMacDirectoryAcl(path: string) {
  // -e prints ACL entries even when an extended attribute takes the mode suffix.
  const { stdout, stderr } = await run('/bin/ls', ['-Bdlen', path], {
    env: { LC_ALL: 'C' },
    timeout: 10_000,
  })
  if (stderr || !/^d[rwxstST-]{9}[ @][^\n]*\n$/u.test(stdout)) {
    throw new Error('The macOS upgrade directory has an unsupported access control list.')
  }
}

export async function verifyMacBundleFile(path: string, expected: string) {
  // Electron's patched fs sees app.asar as a directory, not as the signed bytes.
  const files = process.versions.electron
    ? (createRequire(import.meta.url)('original-fs') as typeof import('node:fs')).promises
    : { lstat, open, realpath }
  if (!/^[a-f0-9]{64}$/.test(expected) || (await files.realpath(path)) !== path) {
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
      after.ctimeMs !== before.ctimeMs ||
      hash.digest('hex') !== expected
    ) {
      throw new Error('The macOS upgrade file did not match the expected SHA-256.')
    }
  } finally {
    await file.close()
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
  // The shared system Applications folder may have Apple's standard deny ACL.
  if (!systemApplications) await requireNoMacDirectoryAcl(parent)
  return { uid, parent, parentIdentity, original, systemApplications }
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
  try {
    await requireNoMacDirectoryAcl(staging)
    await run('/usr/bin/ditto', [candidate, replacement], { timeout: 120_000 })
    await verifyMacNativeBundle(replacement, nativeExecutableSha256)
    await requireNoMacDirectoryAcl(staging)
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
    return {
      staging,
      receiver,
      bundles: {
        electronInode: original.ino.toString(),
        nativeInode: native.ino.toString(),
        electronRendererSha256,
      },
    }
  } catch (error) {
    const current = await lstat(staging, { bigint: true }).catch(() => undefined)
    if (
      current?.isDirectory() &&
      current.dev === privateStaging.dev &&
      current.ino === privateStaging.ino
    ) {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    }
    throw error
  }
}
