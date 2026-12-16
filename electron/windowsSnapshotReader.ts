import { lstatSync, realpathSync } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { app } from 'electron'
import { captureSource, createBackup, hasSavedSource } from './profileHandoffCapture'
import { createHandoffSource } from './profileHandoffRenderer'

const FLAG = '--read-windows-electron-snapshot-v1'
const WORKSPACE_NAME =
  /^tavern-born-electron-snapshot-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function prepareSnapshot() {
  const [flag, workspace, mode, ...extra] = process.argv.slice(1)
  const localAppData = process.env.LOCALAPPDATA
  if (
    process.platform !== 'win32' ||
    !app.isPackaged ||
    app.isReady() ||
    flag !== FLAG ||
    !workspace ||
    !localAppData ||
    extra.length ||
    (mode !== 'indexeddb' && mode !== 'preferences-only') ||
    !/^[a-z]:\\/i.test(workspace) ||
    resolve(workspace) !== workspace ||
    !WORKSPACE_NAME.test(basename(workspace)) ||
    dirname(workspace).toLowerCase() !== realpathSync.native(localAppData).toLowerCase() ||
    !lstatSync(workspace).isDirectory() ||
    realpathSync.native(workspace).toLowerCase() !== workspace.toLowerCase()
  ) {
    throw new Error('A Tavern Born snapshot workspace is required.')
  }
  const preferencesPath = join(workspace, 'Local Storage', 'leveldb')
  const preferences = lstatSync(preferencesPath, { bigint: true, throwIfNoEntry: false })
  if (preferences && (!preferences.isDirectory() || preferences.ino === 0n)) {
    throw new Error('The copied preferences directory is invalid.')
  }
  // Both paths must be set before ready so Chromium only opens the writable copy.
  app.setPath('userData', workspace)
  app.setPath('sessionData', workspace)
  return { workspace, indexedDb: mode === 'indexeddb', preferencesPath, preferences }
}

async function captureSnapshot({
  workspace,
  indexedDb,
  preferencesPath,
  preferences,
}: ReturnType<typeof prepareSnapshot>) {
  const { source, entry } = await createHandoffSource(join(app.getAppPath(), 'snapshot.html'))
  try {
    const snapshot = await captureSource(source.webContents, entry, indexedDb)
    if (preferences) {
      // Chromium can recreate a corrupt Local Storage database without a renderer error.
      const current = await lstat(preferencesPath, { bigint: true })
      if (
        !current.isDirectory() ||
        current.dev !== preferences.dev ||
        current.ino !== preferences.ino
      ) {
        throw new Error('The reader replaced the copied preferences directory.')
      }
    }
    if (!hasSavedSource(snapshot)) return false
    const bytes = JSON.stringify(createBackup(snapshot))
    // The supervising process reads this file only after a successful child exit.
    const output = await open(join(workspace, 'reader-backup.json'), 'wx')
    try {
      await output.writeFile(bytes)
      await output.sync()
    } finally {
      await output.close()
    }
    return true
  } finally {
    source.destroy()
  }
}

try {
  const prepared = prepareSnapshot()
  app.on('window-all-closed', () => {
    // The capture owns the exit status and may still need to report an error.
  })
  void app
    .whenReady()
    .then(() => captureSnapshot(prepared))
    .then(
      (saved) => app.exit(saved ? 0 : 3),
      () => app.exit(1),
    )
} catch {
  app.exit(2)
}
