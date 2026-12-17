import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import {
  connectMacInstallerLauncher,
  MacInstallerCanceled,
  presentMacInstallerRequest,
} from './macosInstallerChannel'
import {
  installPackagedMacUpgrade,
  MacInstallerAttention,
  type MacInstallerDigests,
} from './macosUpgradeInstaller'

declare const __TAVERN_BORN_MAC_INSTALLER_DIGESTS__: MacInstallerDigests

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
    const launcher = connectMacInstallerLauncher()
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
      presentMacInstallerRequest(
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
