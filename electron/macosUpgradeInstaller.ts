import { execFile } from 'node:child_process'
import { lstat, mkdtemp, realpath, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { findPosixLegacySourceProfile } from './legacySourceProfile'
import {
  stageMacBundleUpgrade,
  verifyMacBundleFile,
  verifyMacNativeBundle,
} from './macosBundleStaging'
import { holdPosixElectronSource } from './posixHandoffReceiver'
import {
  findMacBundlePublication,
  inspectMacBundlePublication,
  prepareHeldPosixLibrary,
  resumeHeldMacPublication,
} from './profileHandoffPreview'

export interface MacInstallerDigests {
  archive: string
  electronRenderer: string
  nativeExecutable: string
}

const run = promisify(execFile)
const APP = 'Tavern-Born.app'

async function installedUserBundle(home: string) {
  const system = await lstat(`/Applications/${APP}`).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  if (system)
    throw new Error('Updating a shared Applications installation requires separate verification.')
  return join(await realpath(home), 'Applications', APP)
}

/** Run only in the transient packaged installer, as the owner of both profiles. */
export async function installPackagedMacUpgrade(
  home: string,
  appData: string,
  temporary: string,
  resources: string,
  self: string,
  digests: MacInstallerDigests,
) {
  const original = await installedUserBundle(home)
  const findPublication = () =>
    findMacBundlePublication(original, digests.electronRenderer, digests.nativeExecutable)
  const previous = await findPublication()
  if (!previous?.state.published) {
    const source = findPosixLegacySourceProfile(appData)
    const held = await holdPosixElectronSource(self, basename(source.path))
    try {
      // Another invocation may have published before this one acquired custody.
      const recorded = await findPublication()
      if (recorded && !recorded.state.published) {
        await resumeHeldMacPublication(
          recorded.receiver,
          source,
          held,
          recorded.bundles,
          digests.nativeExecutable,
        )
      } else if (!recorded) {
        await verifyMacBundleFile(
          join(original, 'Contents/Resources/app.asar'),
          digests.electronRenderer,
        )
        const archive = join(await realpath(resources), 'tauri-migration', 'Tavern-Born.app.zip')
        await verifyMacBundleFile(archive, digests.archive)
        const unpacked = await mkdtemp(join(await realpath(temporary), 'tavern-born-mac-payload-'))
        try {
          await run('/usr/bin/ditto', ['-x', '-k', archive, unpacked], { timeout: 120_000 })
          const candidate = join(unpacked, APP)
          const candidateExecutable = await verifyMacNativeBundle(
            candidate,
            digests.nativeExecutable,
          )
          const prepared = await prepareHeldPosixLibrary(candidateExecutable, source, held)
          const { receiver, bundles } = await stageMacBundleUpgrade(
            original,
            candidate,
            digests.electronRenderer,
            digests.nativeExecutable,
          )
          await prepared.publishMacBundle(receiver, bundles)
          const state = await inspectMacBundlePublication(
            receiver,
            bundles,
            digests.nativeExecutable,
          )
          if (!state.published) throw new Error('Tavern Born could not confirm the installed app.')
        } finally {
          await rm(unpacked, { recursive: true, force: true }).catch(() => undefined)
        }
      }
    } catch (error) {
      await held.abort()
      throw error
    }
    await held.release().catch((error: unknown) => {
      console.warn('The verified app was installed. Electron source release failed:', error)
    })
  }
  await run('/usr/bin/open', ['-a', original], { timeout: 30_000 })
}
