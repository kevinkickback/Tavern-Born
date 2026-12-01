import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DownloadedUpdateHelper } from 'electron-updater/out/DownloadedUpdateHelper'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { replaceDeferredAppImage } from '../../electron/deferredUpdate'

const { installed, updater } = vi.hoisted(() => ({
  installed: { version: '1.0.0', profile: '' },
  updater: {
    on: vi.fn(),
    getOrCreateDownloadHelper: vi.fn(),
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn(),
    quitAndInstallCalled: false,
  },
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getVersion: () => installed.version,
    getPath: () => installed.profile,
  },
  BrowserWindow: { getAllWindows: () => [] },
  net: { isOnline: () => true },
}))
vi.mock('electron-updater', () => ({ autoUpdater: updater }))

const installerVersion = '1.1.0'
const payload = 'package selected and validated by the updater'
const sha512 = createHash('sha512').update(payload).digest('base64')
let cachePath: string
let receiptPath: string

async function startUpdateManager() {
  vi.resetModules()
  vi.clearAllMocks()
  updater.quitAndInstallCalled = false
  const cache = new DownloadedUpdateHelper(cachePath)
  updater.getOrCreateDownloadHelper.mockResolvedValue(cache)
  const manager = await import('../../electron/updateManager')
  manager.initAutoUpdater()
  return { cache, manager }
}

async function finishDownload(cache: DownloadedUpdateHelper) {
  const extension = process.platform === 'win32' ? 'exe' : 'deb'
  const fileName = `Tavern Born-Setup-${installerVersion}.${extension}`
  const installerPath = join(cache.cacheDirForPendingUpdate, fileName)
  await mkdir(cache.cacheDirForPendingUpdate, { recursive: true })
  await writeFile(installerPath, payload)
  const file = { url: fileName, sha512 }
  const info = { version: installerVersion, files: [file], path: fileName, sha512, releaseDate: '' }
  await cache.setDownloadedFile(
    installerPath,
    null,
    info,
    { url: pathToFileURL(installerPath), info: file },
    fileName,
    true,
  )
  updater.on.mock.calls.find(([event]) => event === 'update-downloaded')?.[1](info)
  return installerPath
}

describe.skipIf(process.platform === 'darwin')('deferred native update', () => {
  beforeEach(async () => {
    vi.stubEnv('PORTABLE_EXECUTABLE_DIR', undefined)
    vi.stubEnv('APPIMAGE', undefined)
    installed.version = '1.0.0'
    installed.profile = await mkdtemp(join(tmpdir(), 'tb-deferred-update-'))
    cachePath = join(installed.profile, 'updater-cache')
    receiptPath = join(installed.profile, 'deferred-app-update.json')
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    await rm(installed.profile, { recursive: true, force: true })
  })

  test('does not install an existing cache until Later schedules it and the app reopens', async () => {
    const first = await startUpdateManager()
    const installerPath = await finishDownload(first.cache)
    const second = await startUpdateManager()
    expect(await second.manager.installDeferredUpdate(vi.fn())).toBe(false)
    expect(second.manager.getUpdateStatus()).not.toHaveProperty('deferredInstallFailure')
    expect(updater.getOrCreateDownloadHelper).not.toHaveBeenCalled()

    await finishDownload(second.cache)
    await second.manager.deferUpdate()
    expect(updater.quitAndInstall).not.toHaveBeenCalled()

    const third = await startUpdateManager()
    const recover = vi.fn()
    expect(await third.manager.installDeferredUpdate(recover)).toBe(true)
    expect(third.cache.file).toBe(installerPath)
    expect(updater.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true)
    expect(updater.checkForUpdates).not.toHaveBeenCalled()
    expect(updater.downloadUpdate).not.toHaveBeenCalled()
    expect(recover).not.toHaveBeenCalled()

    const fourth = await startUpdateManager()
    expect(await fourth.manager.installDeferredUpdate(recover)).toBe(false)
    expect(fourth.manager.getUpdateStatus()).not.toHaveProperty('deferredInstallFailure')
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
  })

  test.each([
    'missing',
    'replaced',
  ] as const)('reports a %s installer and consumes the request without changing the cache', async (problem) => {
    const first = await startUpdateManager()
    const installerPath = await finishDownload(first.cache)
    await first.manager.deferUpdate()
    if (problem === 'missing') await rm(installerPath)
    else await writeFile(installerPath, 'different package')

    const reopened = await startUpdateManager()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await reopened.manager.installDeferredUpdate(vi.fn())).toBe(false)
    expect(reopened.manager.getUpdateStatus()).toMatchObject({
      status: 'idle',
      deferredInstallFailure: { version: installerVersion, reason: 'package' },
    })
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    if (problem === 'missing') {
      await expect(readFile(installerPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } else {
      expect(await readFile(installerPath, 'utf8')).toBe('different package')
    }
    await expect(readFile(receiptPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  test('discards intent from a previous app version before opening the cache', async () => {
    const first = await startUpdateManager()
    await finishDownload(first.cache)
    await first.manager.deferUpdate()
    installed.version = '1.2.0'

    const reopened = await startUpdateManager()
    expect(await reopened.manager.installDeferredUpdate(vi.fn())).toBe(false)
    expect(reopened.manager.getUpdateStatus()).not.toHaveProperty('deferredInstallFailure')
    expect(updater.getOrCreateDownloadHelper).not.toHaveBeenCalled()
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    await expect(readFile(receiptPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  test('resumes startup and allows a new install after a deferred handoff fails', async () => {
    const first = await startUpdateManager()
    await finishDownload(first.cache)
    await first.manager.deferUpdate()

    const reopened = await startUpdateManager()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    updater.quitAndInstall.mockImplementationOnce(() => {
      updater.quitAndInstallCalled = true
      updater.on.mock.calls.find(([event]) => event === 'error')?.[1](
        new Error('Cannot start the installer'),
      )
    })
    const recover = vi.fn()
    expect(await reopened.manager.installDeferredUpdate(recover)).toBe(true)
    expect(recover).toHaveBeenCalledTimes(1)
    expect(reopened.manager.acknowledgeInstallerHandoff()).toBe(true)
    expect(reopened.manager.getUpdateStatus()).toMatchObject({
      status: 'idle',
      deferredInstallFailure: { version: installerVersion, reason: 'launch' },
    })
    await expect(readFile(receiptPath)).rejects.toMatchObject({ code: 'ENOENT' })

    updater.checkForUpdates.mockResolvedValueOnce({ updateInfo: { version: installerVersion } })
    expect(await reopened.manager.checkForUpdate()).toMatchObject({
      status: 'available',
      version: installerVersion,
    })
    expect(reopened.manager.getUpdateStatus()).toHaveProperty('deferredInstallFailure')
    await finishDownload(reopened.cache)
    expect(reopened.manager.getUpdateStatus()).toEqual({
      status: 'downloaded',
      version: installerVersion,
    })

    const launch = vi.fn()
    updater.quitAndInstall.mockImplementationOnce(() => {
      // BaseUpdater ignores a retry while the earlier install guard is still set.
      if (!updater.quitAndInstallCalled) launch()
    })
    reopened.manager.installUpdate(recover)
    expect(launch).toHaveBeenCalledOnce()
  })

  test('preserves the AppImage launcher until a verified replacement can take its place', async () => {
    const currentImage = join(installed.profile, 'Tavern Born.AppImage')
    const offeredImage = join(installed.profile, 'offered.AppImage')
    await writeFile(currentImage, 'original launcher', { mode: 0o755 })
    await writeFile(offeredImage, 'incomplete replacement')

    expect(await replaceDeferredAppImage(offeredImage, currentImage, sha512)).toBeNull()
    expect(await readFile(currentImage, 'utf8')).toBe('original launcher')

    await writeFile(offeredImage, payload)
    expect(await replaceDeferredAppImage(offeredImage, currentImage, sha512)).toBe(
      await realpath(currentImage),
    )
    expect(await readFile(currentImage, 'utf8')).toBe(payload)
    expect((await readdir(installed.profile)).sort()).toEqual([
      'Tavern Born.AppImage',
      'offered.AppImage',
    ])
  })
})
