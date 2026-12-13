import { randomUUID } from 'node:crypto'
import { existsSync, fstatSync, mkdtempSync, rmSync } from 'node:fs'
import { mkdir, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import {
  app,
  BrowserWindow,
  dialog,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  Menu,
  autoUpdater as nativeAutoUpdater,
  session,
  shell,
} from 'electron'
import type { BundledSrdManifestSummary } from '@/lib/5etools/bundledManifest'
import type { CatalogRequestMessage } from '@/lib/5etools/catalogProtocol'
import { getReleaseHistory } from '@/lib/changelog'
import changelogMarkdown from '../docs/changelog.md?raw'
import {
  assertBundledManifestAllowed,
  readBundledJsonText,
  readBundledManifestFromRoot,
  resolveBundledPackRoot,
} from './bundledResources'
import { createCatalogService } from './catalogService'
import {
  bindLegacySourceProfile,
  copyLegacySessionStorage,
  findPosixLegacySourceProfile,
  type LegacySourceProfile,
  recheckLegacySourceProfile,
} from './legacySourceProfile'
import { readLocalCatalogResource } from './localCatalogResource'
import type { MacInstallerDigests } from './macosUpgradeInstaller'
import { createHandoffSource } from './profileHandoffRenderer'
import { isTrustedRendererUrl, rendererRootFileUrl } from './security'
import {
  acknowledgeInstallerHandoff,
  assertUpdateCanInstall,
  cancelDownload,
  checkForUpdate,
  deferUpdate,
  downloadUpdate,
  getUpdateStatus,
  initAutoUpdater,
  installDeferredUpdate,
  installUpdate,
  openUpdateDownloadPage,
  startAutoCheckSchedule,
  stopAutoCheckSchedule,
} from './updateManager'
import {
  attachWindowStatePersistence,
  flushWindowStateWrites,
  loadWindowState,
  MIN_HEIGHT,
  MIN_WIDTH,
} from './windowState'

declare const __TAVERN_BORN_BRIDGE_SHA256__: string | null
declare const __TAVERN_BORN_CAPTURE_LEGACY_PROFILE__: boolean
declare const __TAVERN_BORN_LINUX_APPIMAGE_SHA256__: string | null
declare const __TAVERN_BORN_MAC_INSTALLER__: MacInstallerDigests | null

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const RENDERER_ROOT_URL = rendererRootFileUrl(join(__dirname, '../dist') + sep)
const RENDERER_ENTRY = join(__dirname, '../dist/index.html')
const WINDOWS_TITLE_BAR_BACKGROUND = '#00000000'

let mainWindow: BrowserWindow | null = null
let desktopState: 'starting' | 'ready' | 'closing' = 'starting'
let reopenAfterClose = false
let openingMainWindow = false
let mainWindowReadyToShow = false
let hasUnsavedChanges = false
let forceClose = false
let macQuitEvent: Electron.Event | undefined
let resumeQuitAfterConfirmation = false
let updateRestart: { window: BrowserWindow; cancelClose: (message: string) => void } | null = null
let updateDeferral: Promise<void> | null = null
interface MigrationPreparation {
  token: string
  window: BrowserWindow
  contents: Electron.WebContents
  phase: 'pending' | 'running' | 'settled'
  interrupted: boolean
  interrupt: () => void
}
let migration: MigrationPreparation | null = null
let localDataRoots = new Set<string>()
let selectingLocalDataRoot = false
let pendingLocalDataRoot: string | null = null
let localGrantGeneration = 0
let bundledManifestCache: {
  rootPath: string
  promise: Promise<BundledSrdManifestSummary>
} | null = null

const isDev = !!process.env.VITE_DEV_SERVER_URL
const LOCAL_DATA_AUTH_FILE = 'trusted-data-root.json'

type TrustedIpcEvent = IpcMainEvent | IpcMainInvokeEvent

function isTrustedIpcSender(event: TrustedIpcEvent): boolean {
  const senderFrame = event.senderFrame
  if (!senderFrame || senderFrame !== event.sender.mainFrame) return false

  return isTrustedRendererUrl(
    senderFrame.url,
    RENDERER_ROOT_URL,
    isDev ? process.env.VITE_DEV_SERVER_URL : undefined,
  )
}

function assertTrustedIpcSender(event: TrustedIpcEvent): void {
  if (!isTrustedIpcSender(event)) throw new Error('IPC request rejected: untrusted sender')
}

function ownedMigration(event: TrustedIpcEvent, token: unknown) {
  assertTrustedIpcSender(event)
  return migration && event.sender === migration.contents && token === migration.token
    ? migration
    : null
}

function checkLocalRoot(root: unknown): asserts root is string {
  if (typeof root !== 'string' || (!localDataRoots.has(root) && root !== pendingLocalDataRoot)) {
    throw new Error('Select the local data directory first.')
  }
}

function getLocalDataAuthPath(): string {
  return join(app.getPath('userData'), LOCAL_DATA_AUTH_FILE)
}

async function loadAuthorizedLocalDataRoots(): Promise<Set<string>> {
  try {
    const stored = JSON.parse(await readFile(getLocalDataAuthPath(), 'utf-8'))
    const roots: unknown[] = Array.isArray(stored.rootPaths) ? stored.rootPaths : [stored.rootPath]
    return new Set(
      roots
        .filter((path): path is string => typeof path === 'string' && isAbsolute(path))
        .map(normalize),
    )
  } catch {
    return new Set()
  }
}

async function approveLocalDataRoot(root: unknown): Promise<void> {
  if (typeof root !== 'string') throw new Error('Invalid data directory')
  if (localDataRoots.has(root)) return
  if (root !== pendingLocalDataRoot) throw new Error('Select the data directory again.')
  const roots = new Set([...localDataRoots, root])
  const path = getLocalDataAuthPath()
  await mkdir(app.getPath('userData'), { recursive: true })
  const pendingPath = `${path}.tmp`
  await writeFile(pendingPath, JSON.stringify({ rootPaths: [...roots] }), 'utf-8')
  await rename(pendingPath, path)
  localDataRoots = roots
}

async function saveExportFile(
  ownerWindow: BrowserWindow,
  filename: string,
  filter: Electron.FileFilter,
  contents: string | Uint8Array,
): Promise<boolean> {
  const { canceled, filePath } = await dialog.showSaveDialog(ownerWindow, {
    defaultPath: join(app.getPath('downloads'), filename),
    filters: [filter],
  })
  if (canceled || !filePath) return false

  // Write beside the destination so a failed export cannot truncate a previous file.
  const temporaryPath = join(dirname(filePath), `.tavern-born-${randomUUID()}.tmp`)
  const temporary = await open(temporaryPath, 'wx')
  try {
    try {
      await temporary.writeFile(contents)
    } finally {
      await temporary.close()
    }
    await rename(temporaryPath, filePath)
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => undefined)
  }
  return true
}

function getBundledPackRoot(): string {
  return resolveBundledPackRoot({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    repositoryRoot: join(__dirname, '..'),
  })
}

async function getAllowedBundledManifest(): Promise<{
  manifest: BundledSrdManifestSummary
  rootPath: string
}> {
  const rootPath = getBundledPackRoot()
  if (bundledManifestCache?.rootPath !== rootPath) {
    const promise = readBundledManifestFromRoot(rootPath).then((manifest) => {
      assertBundledManifestAllowed(manifest, { isPackaged: app.isPackaged })
      return manifest
    })
    bundledManifestCache = { rootPath, promise }
  }

  try {
    return { manifest: await bundledManifestCache.promise, rootPath }
  } catch (error) {
    if (bundledManifestCache?.rootPath === rootPath) bundledManifestCache = null
    throw error
  }
}

function isDevToolsShortcut(input: Electron.Input): boolean {
  const key = input.key.toLowerCase()
  return (
    key === 'f12' ||
    ((input.control || input.meta) && input.shift && ['c', 'i', 'j'].includes(key)) ||
    (input.meta && input.alt && ['c', 'i', 'j'].includes(key))
  )
}

async function createWindow(): Promise<void> {
  const windowState = await loadWindowState()
  forceClose = false
  resumeQuitAfterConfirmation = false
  hasUnsavedChanges = false
  mainWindowReadyToShow = false

  mainWindow = new BrowserWindow({
    width: windowState.width,
    height: windowState.height,
    useContentSize: true,
    center: windowState.x === undefined || windowState.y === undefined,
    ...(windowState.x !== undefined ? { x: windowState.x } : {}),
    ...(windowState.y !== undefined ? { y: windowState.y } : {}),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    backgroundColor: '#111113',
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const }
      : {
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: {
            color: process.platform === 'win32' ? WINDOWS_TITLE_BAR_BACKGROUND : '#111113',
            symbolColor: '#fafafa',
            height: 32,
          },
        }),
    webPreferences: {
      preload: join(__dirname, 'preload.mjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      devTools: isDev,
      webviewTag: false,
      allowRunningInsecureContent: false,
      navigateOnDragDrop: false,
    },
    show: false,
    autoHideMenuBar: true,
    title: 'Tavern Born',
  })

  if (!isDev) {
    mainWindow.removeMenu()
    mainWindow.setMenuBarVisibility(false)
  }

  if (windowState.isMaximized) {
    mainWindow.maximize()
  }

  attachWindowStatePersistence(mainWindow)

  mainWindow.once('ready-to-show', () => {
    mainWindowReadyToShow = true
    mainWindow?.show()
    if (isDev) {
      mainWindow?.webContents.openDevTools({ mode: 'detach' })
    }
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      if (new URL(url).protocol === 'https:') void shell.openExternal(url)
    } catch {
      // Invalid and non-HTTPS destinations remain blocked.
    }
    return { action: 'deny' }
  })

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
  } else {
    mainWindow.loadFile(RENDERER_ENTRY)
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.on('close', (event) => {
    if (migration?.window === mainWindow) {
      event.preventDefault()
      return
    }
    const quitEvent = macQuitEvent
    macQuitEvent = undefined
    if (hasUnsavedChanges && updateRestart && updateRestart.window === mainWindow) {
      event.preventDefault()
      updateRestart.cancelClose('Save your character before restarting.')
      return
    }
    if (hasUnsavedChanges && !forceClose) {
      event.preventDefault()
      // Electron cancels the original quit when its window close is prevented.
      resumeQuitAfterConfirmation = quitEvent?.defaultPrevented === false
      mainWindow?.webContents.send('app:confirmClose')
    }
  })
}

async function activateMainWindow(): Promise<void> {
  if (updateRestart) return
  if (desktopState === 'closing') {
    reopenAfterClose = true
    return
  }
  if (desktopState !== 'ready' || openingMainWindow) return
  if (mainWindow) {
    if (!mainWindowReadyToShow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    return
  }

  openingMainWindow = true
  try {
    await createWindow()
  } finally {
    openingMainWindow = false
  }
}

async function restartToInstallUpdate(window: BrowserWindow): Promise<void> {
  assertUpdateCanInstall()
  if (updateRestart) return

  try {
    await new Promise<void>((resolve, reject) => {
      const contents = window.webContents
      const cancelClose = (message: string) => {
        window.removeListener('closed', resolve)
        contents.removeListener('will-prevent-unload', onPrevented)
        reject(new Error(message))
      }
      const onPrevented = () => cancelClose('The window kept your changes open. Try again.')
      updateRestart = { window, cancelClose }
      window.once('closed', resolve)
      contents.once('will-prevent-unload', onPrevented)
      try {
        window.close()
      } catch (error) {
        cancelClose(error instanceof Error ? error.message : String(error))
      }
    })
    // Keep the restart pending during Electron's synchronous window-all-closed notification.
    await new Promise<void>((resolve) => setImmediate(resolve))
    await flushWindowStateWrites()
    installUpdate(() => {
      updateRestart = null
      void activateMainWindow().catch(console.error)
    })
  } catch (error) {
    updateRestart = null
    if (window.isDestroyed()) void activateMainWindow().catch(console.error)
    throw error
  }
}

async function initializeDesktop(): Promise<void> {
  if (!isDev) {
    Menu.setApplicationMenu(null)
  }

  let reactDevToolsUrl: string | undefined
  if (isDev && !app.isPackaged) {
    const reactDevToolsPath = join(app.getAppPath(), '.tmp', 'react-devtools')
    if (existsSync(join(reactDevToolsPath, 'manifest.json'))) {
      try {
        const extension = await session.defaultSession.extensions.loadExtension(reactDevToolsPath)
        reactDevToolsUrl = `chrome-extension://${extension.id}/`
        console.info(`Loaded ${extension.name} ${extension.version}`)
      } catch (error) {
        console.warn('Could not load React Developer Tools', error)
      }
    }
  }

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    // The DevTools frontend embeds the extension's pages, which have their own CSP.
    if (reactDevToolsUrl && details.url.startsWith(reactDevToolsUrl)) {
      callback({ responseHeaders: details.responseHeaders })
      return
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          [
            "default-src 'self'",
            isDev ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
            "font-src 'self' data: https://fonts.gstatic.com",
            "img-src 'self' data: blob: https:",
            isDev ? "connect-src 'self' ws://localhost:* https:" : "connect-src 'self' https:",
            "worker-src 'self' blob:",
            "frame-src 'none'",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
          ].join('; '),
        ],
      },
    })
  })

  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false)
  })

  localDataRoots = await loadAuthorizedLocalDataRoots()
  initAutoUpdater()

  ipcMain.handle('dialog:selectFolder', async (event) => {
    assertTrustedIpcSender(event)
    if (selectingLocalDataRoot) return null
    selectingLocalDataRoot = true
    try {
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, {
            properties: ['openDirectory'],
          })
        : await dialog.showOpenDialog({
            properties: ['openDirectory'],
          })
      if (result.canceled || result.filePaths.length === 0) return null
      pendingLocalDataRoot = normalize(await realpath(result.filePaths[0]))
      localGrantGeneration += 1
      return pendingLocalDataRoot
    } finally {
      selectingLocalDataRoot = false
    }
  })

  ipcMain.handle('character:save-file', (event, filename: unknown, text: unknown) => {
    assertTrustedIpcSender(event)
    const ownerWindow = mainWindow
    if (!ownerWindow || event.sender !== ownerWindow.webContents) return false
    const libraryBackup = typeof filename === 'string' && filename.endsWith('.tbclib')
    if (
      typeof filename !== 'string' ||
      (!filename.endsWith('.tbc') && !libraryBackup) ||
      /[<>:"/\\|?*]/.test(filename) ||
      Array.from(filename).some((char) => char.charCodeAt(0) < 32) ||
      typeof text !== 'string'
    ) {
      throw new TypeError('Invalid character export.')
    }
    return saveExportFile(
      ownerWindow,
      filename,
      libraryBackup
        ? { name: 'Tavern Born Library Backup', extensions: ['tbclib'] }
        : { name: 'Tavern Born Character', extensions: ['tbc'] },
      text,
    )
  })

  ipcMain.handle('pdf:save-file', (event, filename: unknown, bytes: unknown) => {
    assertTrustedIpcSender(event)
    const ownerWindow = mainWindow
    if (!ownerWindow || event.sender !== ownerWindow.webContents) return false
    if (
      typeof filename !== 'string' ||
      !filename.endsWith('.pdf') ||
      /[<>:"/\\|?*\p{Cc}]/u.test(filename) ||
      !(bytes instanceof Uint8Array) ||
      Buffer.from(bytes.subarray(0, 5)).toString('latin1') !== '%PDF-'
    ) {
      throw new TypeError('Invalid PDF export.')
    }
    return saveExportFile(ownerWindow, filename, { name: 'PDF', extensions: ['pdf'] }, bytes)
  })

  ipcMain.on('fs:discardDataRoot', (event, root: unknown) => {
    if (isTrustedIpcSender(event) && root === pendingLocalDataRoot) {
      pendingLocalDataRoot = null
      localGrantGeneration += 1
    }
  })
  ipcMain.handle('fs:approveDataRoot', (event, root: unknown) => {
    assertTrustedIpcSender(event)
    return approveLocalDataRoot(root)
  })
  ipcMain.handle('resources:getBundledManifest', async (event) => {
    assertTrustedIpcSender(event)
    return (await getAllowedBundledManifest()).manifest
  })
  const catalogServices = new WeakMap<
    Electron.WebContents,
    ReturnType<typeof createCatalogService>
  >()
  ipcMain.on('catalog:message', (event, message: CatalogRequestMessage) => {
    if (!isTrustedIpcSender(event) || event.sender !== mainWindow?.webContents) return
    if (!message || typeof message.id !== 'string' || !/^[a-f0-9-]{36}$/.test(message.id)) return
    const owner = event.sender
    try {
      let service = catalogServices.get(owner)
      if (!service || service.closed) {
        if (message.kind !== 'run') return
        service = createCatalogService(
          owner,
          join(__dirname, 'catalogWorker.js'),
          async (request) => {
            if (request.kind === 'local') {
              checkLocalRoot(request.root)
              return readLocalCatalogResource(
                request.path,
                request.root,
                request.observation?.probe,
              )
            }
            const { rootPath } = await getAllowedBundledManifest()
            return { text: await readBundledJsonText(join(rootPath, 'data'), request.path) }
          },
          (root) => {
            checkLocalRoot(root)
            const generation = localGrantGeneration
            return () => {
              if (
                !localDataRoots.has(root) &&
                (root !== pendingLocalDataRoot || generation !== localGrantGeneration)
              )
                throw new Error('Select the data directory again.')
            }
          },
        )
        catalogServices.set(owner, service)
      }
      service.receive(message)
    } catch (error) {
      owner.send('catalog:event', {
        kind: 'error',
        id: message.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })
  app.on('web-contents-created', (_event, owner) => {
    const close = () => {
      catalogServices.get(owner)?.close()
      catalogServices.delete(owner)
    }
    owner.on('did-start-navigation', (event) => {
      if (event.isMainFrame && !event.isSameDocument) close()
    })
    owner.on('render-process-gone', close)
    owner.once('destroyed', close)
  })
  ipcMain.on('state:setUnsavedChanges', (event, value: unknown) => {
    if (!isTrustedIpcSender(event) || event.sender !== mainWindow?.webContents) return
    if (typeof value !== 'boolean') return
    hasUnsavedChanges = value
    if (value && migration?.phase === 'running') migration.interrupt()
  })

  ipcMain.on('app:forceClose', (event) => {
    if (!isTrustedIpcSender(event) || migration) return
    forceClose = true
    const shouldQuit = resumeQuitAfterConfirmation
    resumeQuitAfterConfirmation = false
    if (shouldQuit) app.quit()
    else mainWindow?.close()
  })

  ipcMain.on(
    'window:set-title-bar-overlay',
    (event, colors: { color?: unknown; symbolColor?: unknown; height?: unknown }) => {
      if (!isTrustedIpcSender(event)) return
      if (process.platform === 'darwin') return

      const senderWindow = BrowserWindow.fromWebContents(event.sender)
      if (!senderWindow || senderWindow !== mainWindow) return

      const color = typeof colors?.color === 'string' ? colors.color : ''
      const symbolColor = typeof colors?.symbolColor === 'string' ? colors.symbolColor : ''
      const requestedHeight = typeof colors?.height === 'number' ? colors.height : 32
      const height = Math.min(48, Math.max(24, Math.round(requestedHeight)))
      const hexColor = /^#[0-9a-f]{6}$/i
      if (!hexColor.test(color) || !hexColor.test(symbolColor)) return

      // Let the renderer's startup frame show through the native caption buttons.
      senderWindow.setTitleBarOverlay({
        color: process.platform === 'win32' ? WINDOWS_TITLE_BAR_BACKGROUND : color,
        symbolColor,
        height,
      })
    },
  )

  ipcMain.handle('update:check', async (event) => {
    assertTrustedIpcSender(event)
    try {
      const status = await checkForUpdate()
      return { success: true, data: status, error: null }
    } catch (err) {
      return { success: false, data: null, error: (err as Error).message }
    }
  })

  ipcMain.handle('update:download', async (event) => {
    assertTrustedIpcSender(event)
    try {
      await downloadUpdate()
      return { success: true, data: null, error: null }
    } catch (err) {
      return { success: false, data: null, error: (err as Error).message }
    }
  })

  ipcMain.handle('update:open-download-page', async (event) => {
    assertTrustedIpcSender(event)
    try {
      await openUpdateDownloadPage()
      return { success: true, data: null, error: null }
    } catch (err) {
      return { success: false, data: null, error: (err as Error).message }
    }
  })

  ipcMain.handle('update:cancel', (event) => {
    assertTrustedIpcSender(event)
    const cancelled = cancelDownload()
    return { success: cancelled, data: null, error: cancelled ? null : 'No download in progress' }
  })

  ipcMain.handle('update:install', (event) => {
    assertTrustedIpcSender(event)
    const window = mainWindow
    if (!window || event.sender !== window.webContents) throw new Error('Update request rejected.')
    if (migration) throw new Error('Wait for the library transfer to finish before restarting.')
    if (hasUnsavedChanges) throw new Error('Save your character before restarting.')
    return restartToInstallUpdate(window)
  })

  ipcMain.handle('migration:available', (event) => {
    assertTrustedIpcSender(event)
    return event.sender === mainWindow?.webContents && !!packagedMigrationDigest()
  })

  ipcMain.handle('migration:begin', (event) => {
    assertTrustedIpcSender(event)
    const window = mainWindow
    if (
      !window ||
      event.sender !== window.webContents ||
      !packagedMigrationDigest() ||
      desktopState !== 'ready' ||
      event.sender.isLoadingMainFrame() ||
      migration ||
      updateRestart
    )
      return null

    const contents = window.webContents
    const release = () => {
      contents.removeListener('did-start-navigation', onNavigation)
      contents.removeListener('did-navigate', operation.interrupt)
      contents.removeListener('render-process-gone', operation.interrupt)
      contents.removeListener('destroyed', operation.interrupt)
      if (migration === operation) migration = null
    }
    const operation: MigrationPreparation = {
      token: randomUUID(),
      window,
      contents,
      phase: 'pending',
      interrupted: false,
      interrupt() {
        operation.interrupted = true
        if (operation.phase !== 'running') release()
      },
    }
    const onNavigation = (
      details: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>,
    ) => {
      if (details.isMainFrame && !details.isSameDocument) operation.interrupt()
    }
    migration = operation
    contents.on('did-start-navigation', onNavigation)
    contents.once('did-navigate', operation.interrupt)
    contents.once('render-process-gone', operation.interrupt)
    contents.once('destroyed', operation.interrupt)
    return operation.token
  })

  ipcMain.handle('migration:prepare', async (event, token: unknown) => {
    const operation = ownedMigration(event, token)
    const digest = packagedMigrationDigest()
    if (!operation || !digest || operation.phase !== 'pending' || hasUnsavedChanges) {
      return false
    }
    const checkSource = () => {
      if (operation.interrupted || mainWindow !== operation.window || hasUnsavedChanges) {
        throw new Error('The Electron window or draft changed during transfer preparation.')
      }
    }

    operation.phase = 'running'
    try {
      await runPackagedHandoff(digest, operation.contents, { checkSource })
      checkSource()
      return true
    } catch (error) {
      console.warn('The packaged migration bridge paused.', error)
      return false
    } finally {
      operation.phase = 'settled'
      if (operation.interrupted) operation.interrupt()
    }
  })

  ipcMain.on('migration:finish', (event, token: unknown) => {
    if (!isTrustedIpcSender(event)) return
    if (migration?.contents === event.sender && token === migration.token) migration.interrupt()
  })

  ipcMain.handle('update:defer', (event) => {
    assertTrustedIpcSender(event)
    if (event.sender !== mainWindow?.webContents) throw new Error('Update request rejected.')
    updateDeferral ??= deferUpdate().finally(() => {
      updateDeferral = null
    })
    return updateDeferral
  })

  ipcMain.handle('update:status', (event) => {
    assertTrustedIpcSender(event)
    return getUpdateStatus()
  })

  ipcMain.handle('update:set-auto-check', (event, enabled: unknown) => {
    assertTrustedIpcSender(event)
    if (typeof enabled !== 'boolean') return
    if (enabled) startAutoCheckSchedule()
    else stopAutoCheckSchedule()
  })

  ipcMain.handle('update:get-version', (event) => {
    assertTrustedIpcSender(event)
    return app.getVersion()
  })

  ipcMain.handle('update:get-release-history', (event) => {
    assertTrustedIpcSender(event)
    return getReleaseHistory(changelogMarkdown, app.getVersion())
  })

  const openDesktop = async () => {
    desktopState = 'ready'
    await activateMainWindow()
  }
  const installing = await installDeferredUpdate(() => void openDesktop().catch(console.error))
  if (!installing) await openDesktop()
}

async function startHandoffPreview(): Promise<void> {
  let exitCode = 1
  try {
    const { runHandoffPreview, validateHandoffPreviewTarget } = await import(
      './profileHandoffPreview'
    )
    const target = await validateHandoffPreviewTarget(
      app.commandLine.getSwitchValue('tauri-handoff-preview'),
      app.commandLine.getSwitchValue('tauri-handoff-sha256'),
      app.commandLine.getSwitchValue('user-data-dir'),
      app.getPath('userData'),
      app.getPath('appData'),
    )
    const { source, entry } = await createHandoffSource(RENDERER_ENTRY)
    try {
      const preview = await runHandoffPreview(target, source.webContents, entry)
      console.info('Tavern Born handoff preview confirmed. Receiver process:', preview.pid)
      await preview.closed
    } finally {
      source.destroy()
    }
    exitCode = 0
  } catch (error) {
    console.warn('Tavern Born handoff preview paused.', error)
  } finally {
    app.exit(exitCode)
  }
}

function packagedMigrationDigest() {
  return app.isPackaged && process.platform === 'win32' && !isDev
    ? __TAVERN_BORN_BRIDGE_SHA256__
    : null
}

async function runPackagedHandoff(
  digest: string,
  renderer: Electron.WebContents,
  options?: { checkSource?: () => void; usePinnedReceiver?: boolean; canRetryCommitted?: boolean },
) {
  const { BUNDLED_RECEIVER_FILENAME, stagePackagedHandoff } = await import(
    './profileHandoffPreview'
  )
  return stagePackagedHandoff(
    join(process.resourcesPath, 'tauri-migration', BUNDLED_RECEIVER_FILENAME),
    digest,
    app.getPath('userData'),
    app.getPath('home'),
    renderer,
    rendererRootFileUrl(RENDERER_ENTRY),
    options,
  )
}

async function startPackagedHandoff(): Promise<void> {
  let exitCode = 1
  try {
    const digest = packagedMigrationDigest()
    if (!digest) throw new Error('This build does not include the Windows migration bridge.')
    const usePinnedReceiver = app.commandLine.hasSwitch('use-pinned-tauri-receiver')
    const controlPipe = app.commandLine.hasSwitch('setup-control-pipe')
      ? app.commandLine.getSwitchValue('setup-control-pipe')
      : undefined
    const control = controlPipe === undefined ? undefined : await import('./setupBridgeControl')
    if (
      controlPipe !== undefined &&
      (!usePinnedReceiver || !control?.isSetupControlPipe(controlPipe))
    ) {
      throw new Error(
        'Holding the Electron source requires the pinned Setup bridge and a local control pipe.',
      )
    }
    const { source } = await createHandoffSource(RENDERER_ENTRY)
    try {
      const result = await runPackagedHandoff(digest, source.webContents, {
        usePinnedReceiver,
        canRetryCommitted:
          !!control && !!controlPipe && app.commandLine.hasSwitch('setup-publish-replacement'),
      })
      await pipeline([Buffer.from(`${JSON.stringify(result)}\n`)], process.stdout)
      if (control && controlPipe) {
        await control.waitForSetupReleaseOnPipe(controlPipe)
      }
    } finally {
      source.destroy()
    }
    exitCode = 0
  } catch (error) {
    console.warn('The packaged migration bridge paused.', error)
  } finally {
    app.exit(exitCode)
  }
}

function preparePackagedSourceCapture() {
  let workspace: string | undefined
  try {
    if (!app.isPackaged || isDev) throw new Error('The source bridge requires the packaged app.')
    const control = fstatSync(0)
    if (!control.isFIFO() && !control.isSocket()) {
      throw new Error('The source bridge requires a redirected control pipe.')
    }
    if (app.commandLine.hasSwitch('user-data-dir')) {
      throw new Error(
        'The source bridge uses the app’s profile inside the standard config directory.',
      )
    }
    const requested = app.commandLine.hasSwitch('legacy-profile-name')
      ? app.commandLine.getSwitchValue('legacy-profile-name')
      : undefined
    const appData = app.getPath('appData')
    const source = bindLegacySourceProfile(appData, app.getName(), requested)
    workspace = mkdtempSync(join(app.getPath('temp'), 'tavern-born-source-'))
    app.setPath('userData', source.path)
    app.setPath('sessionData', workspace)
    return { source, workspace }
  } catch (error) {
    console.warn('The packaged Electron source could not be selected.', error)
    if (workspace) rmSync(workspace, { recursive: true, force: true })
    return undefined
  }
}

async function startLinuxAppImageUpgrade(sha256: string) {
  let code = 1
  let workspace: string | undefined
  try {
    if (
      process.platform !== 'linux' ||
      !app.isPackaged ||
      isDev ||
      !isAbsolute(process.env.APPIMAGE ?? '') ||
      app.commandLine.hasSwitch('user-data-dir')
    )
      throw new Error('The automatic upgrade requires the packaged Linux AppImage.')
    workspace = mkdtempSync(join(app.getPath('temp'), 'tavern-born-upgrade-'))
    app.setPath('userData', workspace)
    app.setPath('sessionData', workspace)
    await app.whenReady()
    const profile = findPosixLegacySourceProfile(app.getPath('appData'))
    const { upgradePackagedLinuxAppImage } = await import('./profileHandoffPreview')
    recheckLegacySourceProfile(profile)
    await upgradePackagedLinuxAppImage(
      join(process.resourcesPath, 'tauri-migration', 'Tavern-Born.AppImage'),
      sha256,
      app.getPath('home'),
      profile,
    )
    code = 0
  } catch (error) {
    console.warn('The Tavern Born update paused.', error)
    if (workspace) {
      await app.whenReady()
      await dialog.showMessageBox({
        type: 'error',
        title: 'Tavern Born update paused',
        message: 'Tavern Born could not finish the update.',
        detail:
          'Your old Tavern Born remains available. Close both versions of Tavern Born and run the update again.',
      })
    }
  } finally {
    if (workspace) await rm(workspace, { recursive: true, force: true }).catch(() => undefined)
    app.exit(code)
  }
}

async function startPackagedSourceCapture(profile: LegacySourceProfile, workspace: string) {
  let exitCode = 1
  try {
    const [{ capturePackagedSource }, { waitForSetupRelease }] = await Promise.all([
      import('./profileHandoffPreview'),
      import('./setupBridgeControl'),
    ])
    recheckLegacySourceProfile(profile)
    const verifySource = await copyLegacySessionStorage(profile, workspace)
    const { source, entry } = await createHandoffSource(RENDERER_ENTRY)
    try {
      const result = await capturePackagedSource(profile, source.webContents, entry, verifySource)
      const report = Buffer.from(`${JSON.stringify(result)}\n`)
      if (report.byteLength > 32 * 1024) {
        throw new Error('The source capture report exceeds its size limit.')
      }
      await pipeline([report], process.stdout)
      await waitForSetupRelease(
        process.stdin,
        process.platform === 'linux' || __TAVERN_BORN_MAC_INSTALLER__ ? 900_000 : undefined,
      )
    } finally {
      source.destroy()
    }
    exitCode = 0
  } catch (error) {
    console.warn('The packaged Electron source capture paused.', error)
  } finally {
    await rm(workspace, { recursive: true, force: true }).catch(() => undefined)
    app.exit(exitCode)
  }
}

async function startPackagedMacUpgrade(digests: MacInstallerDigests) {
  if (
    process.platform !== 'darwin' ||
    !app.isPackaged ||
    isDev ||
    app.commandLine.hasSwitch('user-data-dir')
  ) {
    app.exit(1)
    return
  }
  let code = 1
  let workspace: string | undefined
  try {
    workspace = mkdtempSync(join(app.getPath('temp'), 'tavern-born-mac-upgrade-'))
    app.setPath('userData', workspace)
    app.setPath('sessionData', workspace)
    await app.whenReady()
    const { installPackagedMacUpgrade } = await import('./macosUpgradeInstaller')
    await installPackagedMacUpgrade(
      app.getPath('home'),
      app.getPath('appData'),
      workspace,
      process.resourcesPath,
      process.execPath,
      digests,
    )
    code = 0
  } catch (error) {
    console.warn('The Tavern Born update paused.', error)
    await app.whenReady()
    await dialog.showMessageBox({
      type: 'error',
      title: 'Tavern Born update paused',
      message: 'Tavern Born could not finish the update.',
      detail: 'Close Tavern Born and run the installer again from the disk image.',
    })
  } finally {
    if (workspace) await rm(workspace, { recursive: true, force: true }).catch(() => undefined)
    app.exit(code)
  }
}

async function startInstalledDebianTransfer() {
  if (
    process.platform !== 'linux' ||
    !process.getuid?.() ||
    !app.isPackaged ||
    isDev ||
    app.commandLine.hasSwitch('user-data-dir')
  ) {
    app.exit(1)
    return
  }
  let code = 1
  let workspace: string | undefined
  try {
    workspace = mkdtempSync(join(app.getPath('temp'), 'tavern-born-debian-transfer-'))
    app.setPath('userData', workspace)
    app.setPath('sessionData', workspace)
    await app.whenReady()
    const source = findPosixLegacySourceProfile(app.getPath('appData'))
    const { transferInstalledDebianProfile } = await import('./profileHandoffPreview')
    await transferInstalledDebianProfile(source)
    code = 0
  } catch (error) {
    console.warn('The Debian library transfer paused.', error)
  } finally {
    if (workspace) await rm(workspace, { recursive: true, force: true }).catch(() => undefined)
    app.exit(code)
  }
}

function configureWebContents(contents: Electron.WebContents): void {
  if (!isDev) {
    contents.on('before-input-event', (event, input) => {
      if (isDevToolsShortcut(input)) {
        event.preventDefault()
      }
    })
    contents.on('devtools-opened', () => contents.closeDevTools())
  }

  contents.on('will-navigate', (event, url) => {
    const isTrustedMainRenderer =
      contents === mainWindow?.webContents &&
      isTrustedRendererUrl(
        url,
        RENDERER_ROOT_URL,
        isDev ? process.env.VITE_DEV_SERVER_URL : undefined,
      )
    if (!isTrustedMainRenderer || migration?.contents === contents) event.preventDefault()
  })

  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
}

const stagingTauri = app.commandLine.hasSwitch('stage-tauri-migration')
const capturingSource =
  __TAVERN_BORN_CAPTURE_LEGACY_PROFILE__ && app.commandLine.hasSwitch('capture-electron-profile')
const automaticUpgrade = __TAVERN_BORN_LINUX_APPIMAGE_SHA256__
const captureProfile = capturingSource ? preparePackagedSourceCapture() : undefined
const transferInstalledDebian =
  __TAVERN_BORN_CAPTURE_LEGACY_PROFILE__ &&
  !automaticUpgrade &&
  !__TAVERN_BORN_MAC_INSTALLER__ &&
  app.commandLine.hasSwitch('migrate-installed-debian')
if (__TAVERN_BORN_MAC_INSTALLER__ && !capturingSource) {
  void startPackagedMacUpgrade(__TAVERN_BORN_MAC_INSTALLER__)
} else if (automaticUpgrade && !capturingSource) {
  void startLinuxAppImageUpgrade(automaticUpgrade)
} else if (transferInstalledDebian && !capturingSource) {
  void startInstalledDebianTransfer()
} else if (__TAVERN_BORN_CAPTURE_LEGACY_PROFILE__ && !captureProfile) {
  app.exit(1)
} else if (app.requestSingleInstanceLock()) {
  // Vite's immutable optimized chunks can outlive their renderer imports in Electron's disk cache.
  if (isDev) app.commandLine.appendSwitch('disable-http-cache')

  if (captureProfile) {
    app.on(
      'ready',
      () => void startPackagedSourceCapture(captureProfile.source, captureProfile.workspace),
    )
  } else if (stagingTauri) {
    app.on('ready', startPackagedHandoff)
  } else if (
    process.platform === 'win32' &&
    !app.isPackaged &&
    !isDev &&
    app.commandLine.hasSwitch('tauri-handoff-preview')
  ) {
    app.on('ready', startHandoffPreview)
  } else {
    app.on('ready', initializeDesktop)
    app.on('second-instance', () => {
      void activateMainWindow()
    })
    app.on('activate', () => {
      void activateMainWindow()
    })
  }
  app.on('before-quit', (event) => {
    if (migration) event.preventDefault()
    if (process.platform === 'darwin') macQuitEvent = event
  })
  nativeAutoUpdater.on('before-quit-for-update', () => {
    if (!acknowledgeInstallerHandoff()) return
    // The pinned updater emits this immediately before its own app.quit().
    app.once('before-quit', (event) => event.preventDefault())
  })
  app.on('window-all-closed', async () => {
    // The standalone bridge owns its exit code and flushes its result after closing its window.
    if (stagingTauri || capturingSource || automaticUpgrade) return
    if (process.platform === 'darwin' || updateRestart) return

    desktopState = 'closing'
    await flushWindowStateWrites()
    await updateDeferral?.catch(() => {})
    if (reopenAfterClose) {
      reopenAfterClose = false
      desktopState = 'ready'
      await activateMainWindow()
    } else {
      app.quit()
    }
  })
  app.on('web-contents-created', (_event, contents) => configureWebContents(contents))
} else {
  if (captureProfile?.workspace) rmSync(captureProfile.workspace, { recursive: true, force: true })
  app.exit(stagingTauri || capturingSource ? 1 : 0)
}
