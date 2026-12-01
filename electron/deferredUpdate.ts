import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import {
  access,
  chmod,
  copyFile,
  lstat,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { extname, isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { AppUpdater } from 'electron-updater'
import type { DownloadedUpdateHelper } from 'electron-updater/out/DownloadedUpdateHelper'

export function getDownloadCache(updater: AppUpdater): Promise<DownloadedUpdateHelper> {
  // Use the same cache location and in-memory installer state as the locked electron-updater.
  // Its public download API needs a provider and can fetch a package when the cache misses.
  return (
    updater as unknown as { getOrCreateDownloadHelper(): Promise<DownloadedUpdateHelper> }
  ).getOrCreateDownloadHelper()
}

interface UpdateInstallation {
  installedVersion: string
  executable: string
  architecture: string
  extension: string
}

interface DeferredUpdate {
  installedVersion: string
  executable: string
  architecture: string
  version: string
  fileName: string
  sha512: string
  isAdminRightsRequired: boolean
}

function isCompatibleReceipt(
  receipt: Partial<DeferredUpdate> | null,
  installation: UpdateInstallation,
): receipt is DeferredUpdate {
  return (
    receipt !== null &&
    receipt.installedVersion === installation.installedVersion &&
    receipt.executable === installation.executable &&
    receipt.architecture === installation.architecture &&
    typeof receipt.version === 'string' &&
    /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(receipt.version) &&
    typeof receipt.fileName === 'string' &&
    /^[\w .()+-]+$/.test(receipt.fileName) &&
    extname(receipt.fileName).toLowerCase() === installation.extension &&
    typeof receipt.sha512 === 'string' &&
    /^[A-Za-z0-9+/]{86}==$/.test(receipt.sha512) &&
    typeof receipt.isAdminRightsRequired === 'boolean'
  )
}

export async function saveDeferredUpdate(
  receiptPath: string,
  installation: UpdateInstallation,
  cache: DownloadedUpdateHelper,
  version: string,
): Promise<void> {
  const { installedVersion, executable, architecture } = installation
  const receipt = {
    installedVersion,
    executable,
    architecture,
    version,
    ...cache.downloadedFileInfo,
  }
  if (
    !isCompatibleReceipt(receipt, installation) ||
    cache.packageFile !== null ||
    cache.file !== join(cache.cacheDirForPendingUpdate, receipt.fileName)
  ) {
    throw new Error('The downloaded installer is unavailable. Check for updates and try again.')
  }

  const temporaryPath = `${receiptPath}.${randomUUID()}.tmp`
  try {
    await writeFile(temporaryPath, JSON.stringify(receipt), { flag: 'wx', mode: 0o600 })
    await rename(temporaryPath, receiptPath)
  } finally {
    await rm(temporaryPath, { force: true })
  }
}

async function matchesChecksum(path: string, sha512: string): Promise<boolean> {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('base64') === sha512
}

export async function replaceDeferredAppImage(
  source: string,
  currentImage: string,
  sha512: string,
): Promise<string | null> {
  if (!isAbsolute(currentImage)) return null
  const executable = await realpath(currentImage)
  const original = await lstat(executable)
  if (!original.isFile()) return null

  // Stage on the same filesystem so a copy or validation failure leaves the launcher usable.
  const temporaryPath = `${executable}.${randomUUID()}.tmp`
  try {
    await copyFile(source, temporaryPath, constants.COPYFILE_EXCL)
    if (!(await matchesChecksum(temporaryPath, sha512))) return null
    await chmod(temporaryPath, original.mode & 0o777)
    await access(temporaryPath, constants.X_OK)
    const current = await lstat(executable)
    if (current.dev !== original.dev || current.ino !== original.ino) return null
    await rename(temporaryPath, executable)
    return executable
  } finally {
    await rm(temporaryPath, { force: true })
  }
}

export async function prepareDeferredInstall(
  receiptPath: string,
  installation: UpdateInstallation,
  openCache: () => Promise<DownloadedUpdateHelper>,
  isNewerVersion: (version: string) => boolean,
): Promise<
  | { status: 'unavailable'; version: string }
  | { status: 'ready'; version: string; appImage?: string }
  | null
> {
  const stored = await readFile(receiptPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (stored === null) return null
  // Consume before validation and handoff so an interrupted attempt cannot block every launch.
  await rm(receiptPath)
  const receipt = JSON.parse(stored) as Partial<DeferredUpdate> | null
  if (!isCompatibleReceipt(receipt, installation) || !isNewerVersion(receipt.version)) return null

  const { fileName, isAdminRightsRequired, sha512, version } = receipt
  const unavailable = { status: 'unavailable' as const, version }
  try {
    const cache = await openCache()
    const installerPath = join(cache.cacheDirForPendingUpdate, fileName)
    if (!(await lstat(cache.cacheDirForPendingUpdate)).isDirectory()) return unavailable
    if (!(await lstat(installerPath)).isFile()) return unavailable
    if (installation.extension === '.appimage') {
      const appImage = await replaceDeferredAppImage(installerPath, installation.executable, sha512)
      return appImage ? { status: 'ready', version, appImage } : unavailable
    }
    if (!(await matchesChecksum(installerPath, sha512))) return unavailable

    const file = { url: fileName, sha512, isAdminRightsRequired }
    const info = { version, files: [file], path: fileName, sha512, releaseDate: '' }
    await cache.setDownloadedFile(
      installerPath,
      null,
      info,
      { url: pathToFileURL(installerPath), info: file },
      fileName,
      false,
    )
    return { status: 'ready', version }
  } catch (error) {
    console.warn('Could not prepare the deferred app update.', error)
    return unavailable
  }
}
