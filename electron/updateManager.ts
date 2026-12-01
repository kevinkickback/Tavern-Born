import { join } from 'node:path'
import { app, BrowserWindow, net, shell } from 'electron'
import {
  autoUpdater,
  CancellationToken,
  type ProgressInfo,
  type UpdateInfo,
} from 'electron-updater'
import { getDownloadCache, prepareDeferredInstall, saveDeferredUpdate } from './deferredUpdate'
import type { UpdateEventPayloads, UpdateSignal } from './updateEvents'

const GITHUB_OWNER = 'kevinkickback'
const GITHUB_REPO = 'Tavern-Born'
const GITHUB_RELEASES_BASE = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`

interface DeferredInstallFailure {
  version: string
  reason: 'package' | 'launch'
}

export interface UpdateStatus {
  status:
    | 'idle'
    | 'checking'
    | 'available'
    | 'not-available'
    | 'downloading'
    | 'downloaded'
    | 'error'
  version?: string
  changelog?: string
  error?: string
  progress?: ProgressInfo
  deferredInstallFailure?: DeferredInstallFailure
}

let cancellationToken: CancellationToken | null = null
let currentStatus: UpdateStatus = { status: 'idle' }
let autoCheckTimer: ReturnType<typeof setInterval> | null = null
let startupCheckTimeout: ReturnType<typeof setTimeout> | null = null
let devSimInterval: ReturnType<typeof setInterval> | null = null
let useReleaseDownloadPage = false
let downloadedUpdate: { status: 'downloaded'; version: string; error?: string } | null = null
let deferredInstallFailure: DeferredInstallFailure | null = null
let installHandoff: { recover: () => void; failed: boolean } | null = null
let nativeChecks = 0
let nativeDownloads = 0

const AUTO_CHECK_INTERVAL = 24 * 60 * 60 * 1000
const STARTUP_CHECK_DELAY = 3000
const RELEASE_CHECK_TIMEOUT = 15_000

function isOfflineNow(): boolean {
  const netWithOnline = net as typeof net & { isOnline?: () => boolean }
  return typeof netWithOnline.isOnline === 'function' && !netWithOnline.isOnline()
}

function isConnectivityError(err: unknown): boolean {
  const message = err instanceof Error ? err.message.toLowerCase() : ''
  return (
    message.includes('net::') ||
    message.includes('network') ||
    message.includes('internet') ||
    message.includes('timed out') ||
    message.includes('econn') ||
    message.includes('enotfound')
  )
}

/** @internal exported for tests only */
export function compareSemver(a: string, b: string): number {
  const parseVersion = (version: string) => {
    const withoutBuild = version.replace(/^v/, '').split('+', 1)[0]
    const separatorIndex = withoutBuild.indexOf('-')
    return {
      core: (separatorIndex === -1 ? withoutBuild : withoutBuild.slice(0, separatorIndex)).split(
        '.',
      ),
      prerelease: separatorIndex === -1 ? [] : withoutBuild.slice(separatorIndex + 1).split('.'),
    }
  }
  const compareNumericIdentifier = (left: string, right: string) => {
    const normalizedLeft = left.replace(/^0+(?=\d)/, '')
    const normalizedRight = right.replace(/^0+(?=\d)/, '')
    if (normalizedLeft.length !== normalizedRight.length) {
      return normalizedLeft.length > normalizedRight.length ? 1 : -1
    }
    if (normalizedLeft === normalizedRight) return 0
    return normalizedLeft > normalizedRight ? 1 : -1
  }

  const aVersion = parseVersion(a)
  const bVersion = parseVersion(b)
  const aParts = aVersion.core
  const bParts = bVersion.core
  const max = Math.max(aParts.length, bParts.length)

  for (let i = 0; i < max; i++) {
    const comparison = compareNumericIdentifier(aParts[i] ?? '0', bParts[i] ?? '0')
    if (comparison !== 0) return comparison
  }

  if (aVersion.prerelease.length === 0 && bVersion.prerelease.length > 0) return 1
  if (aVersion.prerelease.length > 0 && bVersion.prerelease.length === 0) return -1

  const prereleaseLength = Math.max(aVersion.prerelease.length, bVersion.prerelease.length)
  for (let i = 0; i < prereleaseLength; i++) {
    const left = aVersion.prerelease[i]
    const right = bVersion.prerelease[i]
    if (left === undefined) return -1
    if (right === undefined) return 1
    if (left === right) continue

    const leftIsNumeric = /^\d+$/.test(left)
    const rightIsNumeric = /^\d+$/.test(right)
    if (leftIsNumeric && rightIsNumeric) return compareNumericIdentifier(left, right)
    if (leftIsNumeric) return -1
    if (rightIsNumeric) return 1
    return left > right ? 1 : -1
  }

  return 0
}

function getMainWindow(): BrowserWindow | null {
  const windows = BrowserWindow.getAllWindows()
  return windows.length > 0 ? (windows[0] ?? null) : null
}

function sendToRenderer(channel: UpdateSignal): void
function sendToRenderer<Channel extends keyof UpdateEventPayloads>(
  channel: Channel,
  data: UpdateEventPayloads[Channel],
): void
function sendToRenderer(channel: UpdateSignal | keyof UpdateEventPayloads, data?: unknown) {
  const win = getMainWindow()
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, data)
  }
}

function setStatus(status: UpdateStatus) {
  currentStatus = status
}

function markUpdateDownloaded(version: string) {
  deferredInstallFailure = null
  downloadedUpdate = { status: 'downloaded', version }
  sendToRenderer('update-downloaded', { version })
}

function failInstallerHandoff(error: string) {
  if (!downloadedUpdate || !installHandoff || installHandoff.failed) return
  installHandoff.failed = true
  downloadedUpdate = {
    ...downloadedUpdate,
    error: error || 'The updater could not start the installer.',
  }
  installHandoff.recover()
}

function setErrorStatus(message: string): UpdateStatus {
  const status: UpdateStatus = { status: 'error', error: message }
  setStatus(status)
  sendToRenderer('update-error', { message })
  return status
}

function setOfflineStatus(): UpdateStatus {
  return setErrorStatus('No internet connection. Check your connection and try again.')
}

async function fetchChangelog(version: string): Promise<string | null> {
  const tag = `v${version}`
  const url = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tags/${tag}`

  try {
    const response = await net.fetch(url, {
      headers: {
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'tavern-born-updater',
      },
    })

    if (!response.ok) return null

    const data = (await response.json()) as { body?: string }
    return data.body ?? null
  } catch {
    return null
  }
}

export function initAutoUpdater() {
  useReleaseDownloadPage = process.platform === 'darwin' || !!process.env.PORTABLE_EXECUTABLE_DIR
  downloadedUpdate = null
  deferredInstallFailure = null
  installHandoff = null
  if (useReleaseDownloadPage) return

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.allowDowngrade = false

  autoUpdater.on('checking-for-update', () => {
    if (downloadedUpdate) return
    setStatus({ status: 'checking' })
    sendToRenderer('update-checking')
  })

  autoUpdater.on('update-available', async (info: UpdateInfo) => {
    const changelog = await fetchChangelog(info.version)
    if (downloadedUpdate) return
    const status: UpdateStatus = {
      status: 'available',
      version: info.version,
      changelog: changelog ?? undefined,
    }
    setStatus(status)
    sendToRenderer('update-available', {
      version: info.version,
      changelog: changelog ?? null,
      useReleaseDownloadPage: false,
    })
  })

  autoUpdater.on('update-not-available', (_info: UpdateInfo) => {
    if (downloadedUpdate) return
    setStatus({ status: 'not-available' })
    sendToRenderer('update-not-available')
  })

  autoUpdater.on('error', (err: Error) => {
    if (downloadedUpdate) {
      failInstallerHandoff(err.message)
      return
    }
    // In unpacked (--dir) builds, app-update.yml is absent — treat as not-available.
    if (err.message.includes('app-update.yml')) {
      setStatus({ status: 'not-available' })
      sendToRenderer('update-not-available')
      return
    }
    if (isConnectivityError(err)) {
      setOfflineStatus()
      return
    }
    setErrorStatus(err.message)
  })

  autoUpdater.on('download-progress', (progress: ProgressInfo) => {
    if (downloadedUpdate) return
    setStatus({ status: 'downloading', progress })
    sendToRenderer('download-progress', {
      percentage: progress.percent,
      bytesPerSecond: progress.bytesPerSecond,
      total: progress.total,
      transferred: progress.transferred,
    })
  })

  autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
    markUpdateDownloaded(info.version)
  })
}

async function readLatestReleaseTag(signal: AbortSignal): Promise<string | undefined> {
  const response = await globalThis.fetch(`${GITHUB_RELEASES_BASE}/latest`, {
    redirect: 'manual',
    signal,
  })
  const location = response.headers.get('location')
  const tagPrefix = `${GITHUB_RELEASES_BASE}/tag/`
  if (response.status !== 302 || !location?.startsWith(tagPrefix)) return
  const tag = location.slice(tagPrefix.length)
  if (/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)) return tag
}

async function checkForReleaseDownload(): Promise<UpdateStatus> {
  const currentVersion = app.getVersion()
  const url = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`

  try {
    setStatus({ status: 'checking' })
    sendToRenderer('update-checking')

    // Isolate the macOS release check from Chromium's persistent session.
    const macOS = process.platform === 'darwin'
    const signal = macOS ? AbortSignal.timeout(RELEASE_CHECK_TIMEOUT) : undefined
    const request = macOS ? globalThis.fetch : net.fetch
    const response = await request(url, {
      ...(signal && { signal }),
      headers: {
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'tavern-born-updater',
      },
    })

    let release: { tag_name?: string; body?: string }
    if (response.ok) {
      release = (await response.json()) as typeof release
    } else {
      const tag =
        signal && (response.status === 403 || response.status === 429)
          ? await readLatestReleaseTag(signal)
          : undefined
      if (!tag) return setErrorStatus(`The update server returned HTTP ${response.status}.`)
      release = { tag_name: tag }
    }
    const latestVersion = (release.tag_name ?? '').replace(/^v/, '')

    if (latestVersion && compareSemver(latestVersion, currentVersion) > 0) {
      const status: UpdateStatus = {
        status: 'available',
        version: latestVersion,
        changelog: release.body ?? undefined,
      }
      setStatus(status)
      sendToRenderer('update-available', {
        version: latestVersion,
        changelog: release.body ?? null,
        useReleaseDownloadPage: true,
      })
      return status
    }

    setStatus({ status: 'not-available' })
    sendToRenderer('update-not-available')
    return { status: 'not-available' }
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') {
      return setErrorStatus('The update server did not respond in time. Try again.')
    }
    if (err instanceof TypeError && err.message === 'fetch failed') {
      return setErrorStatus(
        'Could not reach the update server. Check your connection and try again.',
      )
    }
    if (isConnectivityError(err)) {
      return setOfflineStatus()
    }
    return setErrorStatus((err as Error).message)
  }
}

export async function checkForUpdate(): Promise<UpdateStatus> {
  if (downloadedUpdate) return downloadedUpdate

  if (!app.isPackaged) {
    setStatus({ status: 'not-available' })
    sendToRenderer('update-not-available')
    return { status: 'not-available' }
  }

  if (isOfflineNow()) {
    return setOfflineStatus()
  }

  if (useReleaseDownloadPage) {
    return checkForReleaseDownload()
  }

  nativeChecks += 1
  try {
    setStatus({ status: 'checking' })
    const checkResult = await autoUpdater.checkForUpdates()
    const statusAfterCheck = getUpdateStatus()
    if (statusAfterCheck.status === 'downloaded') return statusAfterCheck
    const nextVersion = checkResult?.updateInfo?.version

    if (nextVersion && compareSemver(nextVersion, app.getVersion()) > 0) {
      const status: UpdateStatus = {
        status: 'available',
        version: nextVersion,
        changelog:
          currentStatus.status === 'available' && currentStatus.version === nextVersion
            ? currentStatus.changelog
            : undefined,
      }
      setStatus(status)
      return status
    }

    if (currentStatus.status === 'error') return currentStatus
    if (currentStatus.status === 'available') return currentStatus

    setStatus({ status: 'not-available' })
    return { status: 'not-available' }
  } catch (err) {
    const statusAfterCheck = getUpdateStatus()
    if (statusAfterCheck.status === 'downloaded') return statusAfterCheck
    if (isConnectivityError(err)) {
      return setOfflineStatus()
    }
    return setErrorStatus((err as Error).message)
  } finally {
    nativeChecks -= 1
  }
}

export async function downloadUpdate(): Promise<void> {
  if (downloadedUpdate) {
    sendToRenderer('update-downloaded', { version: downloadedUpdate.version })
    return
  }
  if (!app.isPackaged) {
    if (devSimInterval) return
    const mockVersion = currentStatus.version ?? '99.0.0'
    let progress = 0
    devSimInterval = setInterval(() => {
      progress += 20
      sendToRenderer('download-progress', {
        percentage: Math.min(progress, 100),
        bytesPerSecond: 2_500_000,
        total: 85_000_000,
        transferred: (Math.min(progress, 100) / 100) * 85_000_000,
      })
      if (progress >= 100) {
        if (devSimInterval) clearInterval(devSimInterval)
        devSimInterval = null
        markUpdateDownloaded(mockVersion)
      }
    }, 800)
    return
  }

  if (useReleaseDownloadPage) {
    throw new Error('Install this update from the release download page')
  }

  if (cancellationToken) return

  const token = new CancellationToken()
  cancellationToken = token
  nativeDownloads += 1
  try {
    await autoUpdater.downloadUpdate(token)
  } catch (error) {
    if (!token.cancelled) throw error
  } finally {
    if (cancellationToken === token) cancellationToken = null
    nativeDownloads -= 1
  }
}

export async function openUpdateDownloadPage(): Promise<void> {
  if (!useReleaseDownloadPage) {
    throw new Error('This build installs updates in the app')
  }
  if (currentStatus.status !== 'available' || !currentStatus.version) {
    throw new Error('No update is currently available')
  }

  const releaseTag = encodeURIComponent(`v${currentStatus.version}`)
  await shell.openExternal(`${GITHUB_RELEASES_BASE}/tag/${releaseTag}`)
}

export function cancelDownload(): boolean {
  if (devSimInterval) {
    clearInterval(devSimInterval)
    devSimInterval = null
    setStatus({ status: 'idle' })
    sendToRenderer('update-cancelled')
    return true
  }
  if (cancellationToken) {
    cancellationToken.cancel()
    cancellationToken = null
    setStatus({ status: 'idle' })
    sendToRenderer('update-cancelled')
    return true
  }
  return false
}

function getUpdateInstallation() {
  const appImage = process.platform === 'linux' ? process.env.APPIMAGE : undefined
  return {
    installedVersion: app.getVersion(),
    executable: appImage || process.execPath,
    architecture: process.arch,
    extension: process.platform === 'win32' ? '.exe' : appImage ? '.appimage' : '.deb',
  }
}

function getDeferredUpdatePath(): string {
  return join(app.getPath('userData'), 'deferred-app-update.json')
}

export async function deferUpdate(): Promise<void> {
  if (!app.isPackaged) return
  if (useReleaseDownloadPage || !downloadedUpdate || downloadedUpdate.error) {
    throw new Error('Download the update before scheduling it.')
  }
  const version = downloadedUpdate.version
  const cache = await getDownloadCache(autoUpdater)
  await saveDeferredUpdate(getDeferredUpdatePath(), getUpdateInstallation(), cache, version)
}

export async function installDeferredUpdate(recover: () => void): Promise<boolean> {
  if (!app.isPackaged || useReleaseDownloadPage) return false
  let attemptedVersion: string | undefined
  try {
    const installation = getUpdateInstallation()
    const pending = await prepareDeferredInstall(
      getDeferredUpdatePath(),
      installation,
      () => getDownloadCache(autoUpdater),
      (version) => compareSemver(version, installation.installedVersion) > 0,
    )
    if (!pending) return false
    attemptedVersion = pending.version
    if (pending.status === 'unavailable') {
      deferredInstallFailure = { version: pending.version, reason: 'package' }
      return false
    }
    if (pending.appImage) {
      // Electron's native relaunch reports failure even though its declaration returns void.
      const relaunched: unknown = app.relaunch({
        execPath: pending.appImage,
        args: process.argv.slice(1),
      })
      if (relaunched === false) throw new Error('Could not reopen the updated AppImage.')
      app.quit()
      return true
    }
    markUpdateDownloaded(pending.version)
    installUpdate(() => {
      console.warn('Could not start the deferred installer.', downloadedUpdate?.error)
      downloadedUpdate = null
      deferredInstallFailure = { version: pending.version, reason: 'launch' }
      recover()
    })
    return true
  } catch (error) {
    downloadedUpdate = null
    if (attemptedVersion) deferredInstallFailure = { version: attemptedVersion, reason: 'launch' }
    console.warn('Could not restore the deferred app update.', error)
    return false
  }
}

export function assertUpdateCanInstall() {
  if (!app.isPackaged || useReleaseDownloadPage) {
    throw new Error('An in-app restart is unavailable for this build.')
  }
  if (!downloadedUpdate) throw new Error('Download the update before restarting.')
  if (downloadedUpdate.error) {
    throw new Error('Close and reopen Tavern Born before trying the update again.')
  }
  if (nativeChecks > 0 || nativeDownloads > 0) {
    throw new Error('Wait for the current update request to finish, then try again.')
  }
}

export function installUpdate(recover: () => void): void {
  assertUpdateCanInstall()
  installHandoff = { recover, failed: false }
  try {
    autoUpdater.quitAndInstall(true, true)
  } catch (error) {
    failInstallerHandoff(error instanceof Error ? error.message : String(error))
  }
}

export function acknowledgeInstallerHandoff(): boolean {
  const failed = installHandoff?.failed ?? false
  installHandoff = null
  if (failed && deferredInstallFailure?.reason === 'launch') {
    // Electron vetoes the pending quit after this acknowledgment. The pinned BaseUpdater
    // keeps its install guard set when an asynchronous launch error arrives before that quit.
    const updater = autoUpdater as typeof autoUpdater & { quitAndInstallCalled?: boolean }
    if (updater.quitAndInstallCalled === true) updater.quitAndInstallCalled = false
  }
  return failed
}

export function getUpdateStatus(): UpdateStatus {
  const status = downloadedUpdate ?? currentStatus
  return deferredInstallFailure ? { ...status, deferredInstallFailure } : status
}

export function startAutoCheckSchedule() {
  if (startupCheckTimeout || autoCheckTimer) return

  startupCheckTimeout = setTimeout(async () => {
    startupCheckTimeout = null
    try {
      await checkForUpdate()
    } catch {}
  }, STARTUP_CHECK_DELAY)

  autoCheckTimer = setInterval(async () => {
    try {
      await checkForUpdate()
    } catch {}
  }, AUTO_CHECK_INTERVAL)
}

export function stopAutoCheckSchedule() {
  if (startupCheckTimeout) {
    clearTimeout(startupCheckTimeout)
    startupCheckTimeout = null
  }
  if (autoCheckTimer) {
    clearInterval(autoCheckTimer)
    autoCheckTimer = null
  }
}
