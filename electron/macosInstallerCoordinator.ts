import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { Socket } from 'node:net'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import {
  installPackagedMacUpgrade,
  MacInstallerAttention,
  MacInstallerCanceled,
  type MacInstallerDigests,
} from './macosUpgradeInstaller'

declare const __TAVERN_BORN_MAC_INSTALLER_DIGESTS__: MacInstallerDigests

function present(request: {
  type: 'approval' | 'attention' | 'recovery'
  app?: string
  updatingNative?: boolean
  detail?: string
}) {
  process.stdout.write(`TAVERN_BORN_MAC_UI_V1 ${JSON.stringify(request)}\n`)
}

function connectLauncher() {
  const input = process.stdin
  const launcher = process.ppid
  if (!(input instanceof Socket) || launcher <= 1) throw new MacInstallerCanceled()
  let answer: ((approved: boolean) => void) | undefined
  // The launcher owns grants, including after Continue. A receiver that
  // already has its grant and source descriptor can finish its atomic step.
  input.once('end', () => process.exit(1))
  input.once('error', () => process.exit(1))
  input.on('data', (bytes: Buffer) => {
    if (!answer || bytes.length !== 1 || (bytes[0] !== 48 && bytes[0] !== 49)) process.exit(1)
    const reply = answer
    answer = undefined
    input.unref()
    reply(bytes[0] === 49)
  })
  input.unref()
  function requireRunning() {
    if (process.ppid !== launcher || input.readableEnded || input.destroyed) {
      throw new MacInstallerCanceled()
    }
  }
  return {
    requireRunning,
    askForApproval(app: string, updatingNative = false) {
      requireRunning()
      return new Promise<boolean>((resolve) => {
        answer = resolve
        input.ref()
        present({ type: 'approval', app, updatingNative })
      })
    },
  }
}

async function main() {
  if (process.platform !== 'darwin' || process.argv.length !== 2) return 1
  const user = userInfo()
  if (!user.uid || process.geteuid?.() !== user.uid) return 1
  let workspace: string | undefined
  try {
    const home = await realpath(user.homedir)
    const resources = await realpath(import.meta.dirname)
    if ((await realpath(process.execPath)) !== join(resources, '..', 'MacOS', 'installer-node')) {
      throw new Error('The installer coordinator requires its bundled runtime.')
    }
    const launcher = connectLauncher()
    workspace = await mkdtemp(join(await realpath(tmpdir()), 'tavern-born-mac-upgrade-'))
    await installPackagedMacUpgrade(
      home,
      join(home, 'Library', 'Application Support'),
      workspace,
      resources,
      __TAVERN_BORN_MAC_INSTALLER_DIGESTS__,
      launcher,
    )
    return 0
  } catch (error) {
    if (!(error instanceof MacInstallerCanceled)) {
      console.warn('The Tavern Born update paused.', error)
      present(
        error instanceof MacInstallerAttention
          ? { type: 'attention', detail: error.message }
          : { type: 'recovery' },
      )
    }
    return 1
  } finally {
    if (workspace) await rm(workspace, { recursive: true, force: true }).catch(() => undefined)
  }
}

process.exitCode = await main()
