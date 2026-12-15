import { fstatSync, mkdtempSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { app } from 'electron'
import {
  bindLegacySourceProfile,
  copyLegacySessionStorage,
  findPosixLegacySourceProfile,
  type LegacySourceProfile,
  recheckLegacySourceProfile,
} from './legacySourceProfile'
import { createHandoffSource } from './profileHandoffRenderer'

export function preparePackagedSourceCapture(isDev: boolean) {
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
    const source = bindLegacySourceProfile(app.getPath('appData'), app.getName(), requested)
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

export async function startPackagedSourceCapture(
  { source: profile, workspace }: { source: LegacySourceProfile; workspace: string },
  rendererEntry: string,
  releaseTimeout?: number,
) {
  let exitCode = 1
  try {
    const [{ capturePackagedSource }, { waitForSetupRelease }] = await Promise.all([
      import('./profileHandoffPreview'),
      import('./setupBridgeControl'),
    ])
    recheckLegacySourceProfile(profile)
    const verifySource = await copyLegacySessionStorage(profile, workspace)
    const { source, entry } = await createHandoffSource(rendererEntry)
    try {
      const result = await capturePackagedSource(profile, source.webContents, entry, verifySource)
      const report = Buffer.from(`${JSON.stringify(result)}\n`)
      if (report.byteLength > 32 * 1024) {
        throw new Error('The source capture report exceeds its size limit.')
      }
      await pipeline([report], process.stdout)
      if (process.platform !== 'win32' && fstatSync(0).isSocket()) {
        const { holdPosixActivationSource } = await import('./posixProfileActivation')
        await holdPosixActivationSource(profile.path, result.transfer, releaseTimeout ?? 900_000)
      } else {
        await waitForSetupRelease(process.stdin, releaseTimeout)
      }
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

export async function startInstalledDebianTransfer(isDev: boolean) {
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
