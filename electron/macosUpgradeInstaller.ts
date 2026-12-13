import { execFile, spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, lstat, mkdtemp, realpath, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import {
  findOptionalPosixLegacySourceProfile,
  findPosixLegacySourceProfile,
} from './legacySourceProfile'
import {
  hasMacElectronRenderer,
  selectMacElectronRenderer,
  stageMacBundleUpgrade,
  verifyInstalledMacNativeBundle,
  verifyMacBundleFile,
  verifyMacNativeBundle,
  withMacInstallStage,
} from './macosBundleStaging'
import {
  holdPosixElectronSource,
  runPosixHandoffReceiver,
  transferHash,
} from './posixHandoffReceiver'
import {
  findMacBundlePublication,
  inspectMacBundlePublication,
  prepareHeldPosixLibrary,
  resumeHeldMacPublication,
  transferHeldPosixLibrary,
} from './profileHandoffPreview'

export interface MacInstallerDigests {
  archive: string
  electronRenderers: readonly string[]
  nativeExecutable: string
}

export class MacInstallerAttention extends Error {}

const run = promisify(execFile)
const APP = 'Tavern-Born.app'
const SHARED = `/Applications/${APP}`
type HeldSource = Awaited<ReturnType<typeof holdPosixElectronSource>>

async function exists(path: string) {
  try {
    await lstat(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

async function installLocation(home: string) {
  const personal = join(await realpath(home), 'Applications', APP)
  const [hasShared, hasPersonal] = await Promise.all([exists(SHARED), exists(personal)])
  if (hasShared && hasPersonal) {
    throw new MacInstallerAttention(
      'Tavern Born found apps in both Applications folders. Keep the copy you use in its Applications folder, then retry.',
    )
  }
  return hasShared ? { path: SHARED, installed: true } : { path: personal, installed: hasPersonal }
}

async function withMacPayload(
  resources: string,
  temporary: string,
  digests: MacInstallerDigests,
  install: (app: string, executable: string) => Promise<void>,
) {
  const archive = join(await realpath(resources), 'tauri-migration', 'Tavern-Born.app.zip')
  await verifyMacBundleFile(archive, digests.archive)
  const unpacked = await mkdtemp(join(await realpath(temporary), 'tavern-born-mac-payload-'))
  try {
    await run('/usr/bin/ditto', ['-x', '-k', archive, unpacked], { timeout: 120_000 })
    const candidate = join(unpacked, APP)
    const executable = await verifyMacNativeBundle(candidate, digests.nativeExecutable)
    await install(candidate, executable)
  } finally {
    await rm(unpacked, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function withHeldSource(
  self: string,
  profile: string,
  work: (held: HeldSource) => Promise<void>,
) {
  const held = await holdPosixElectronSource(self, basename(profile))
  try {
    await work(held)
  } catch (error) {
    await held.abort()
    throw error
  }
  await held.release().catch((error: unknown) => {
    console.warn('The verified app was installed. Electron source release failed:', error)
  })
}

function placeMacBundle(receiver: string, held?: HeldSource) {
  const args = ['--place-macos-bundle']
  if (held) {
    held.requireRunning()
    args.push('--retain-electron-source-fd')
  }
  return new Promise<void>((resolve, reject) => {
    const child = spawn(receiver, args, {
      stdio: ['ignore', 'inherit', 'inherit', held?.control ?? 'ignore'],
    })
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000)
    child.once('error', reject)
    child.once('close', (status) => {
      clearTimeout(timer)
      if (status === 0) resolve()
      else reject(new Error('The macOS installer could not place the verified app.'))
    })
  })
}

/** Run only in the transient packaged installer, as the owner of the profile. */
export async function installPackagedMacUpgrade(
  home: string,
  appData: string,
  temporary: string,
  resources: string,
  self: string,
  digests: MacInstallerDigests,
) {
  const { path: original, installed } = await installLocation(home)
  if (!installed) {
    const source = findOptionalPosixLegacySourceProfile(appData)
    await withMacPayload(resources, temporary, digests, (candidate) =>
      withMacInstallStage(original, candidate, digests.nativeExecutable, async (receiver) => {
        if (!source) {
          if (findOptionalPosixLegacySourceProfile(appData)) {
            throw new Error(
              'An Electron profile appeared during installation. Reopen the installer to transfer it.',
            )
          }
          await placeMacBundle(receiver)
          return
        }
        await withHeldSource(self, source.path, async (held) => {
          await transferHeldPosixLibrary(receiver, source, held)
          await placeMacBundle(receiver, held)
        })
      }),
    )
  } else if (!(await hasMacElectronRenderer(original))) {
    // Another desktop user can already have installed the shared app. Each
    // account still owns its own saves and transfer receipt.
    const recorded = await findMacBundlePublication(
      original,
      digests.electronRenderers,
      digests.nativeExecutable,
    )
    if (recorded && !recorded.state.published) {
      throw new Error('The previous macOS replacement is inconsistent.')
    }
    await verifyMacNativeBundle(original, digests.nativeExecutable)
    if (!recorded) {
      await withMacPayload(resources, temporary, digests, async (_, receiver) => {
        const probe = Buffer.from('{"installed":true}')
        const prefix = `TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${transferHash(probe)} `
        const result = await runPosixHandoffReceiver(receiver, '--probe-electron-profile', probe)
        if (result === `${prefix}pending\n`) {
          const source = findOptionalPosixLegacySourceProfile(appData)
          if (source) {
            await withHeldSource(self, source.path, (held) =>
              transferHeldPosixLibrary(receiver, source, held),
            )
          }
        } else if (result !== `${prefix}transferred\n`) {
          throw new Error('The installed Tauri library could not be checked.')
        }
      })
    }
  } else {
    if (original === SHARED) {
      await access('/Applications', constants.W_OK).catch((error: unknown) => {
        if (!['EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
        throw new MacInstallerAttention(
          'This account needs permission to update the app in Applications. Ask your Mac administrator to grant access, then retry from this account.',
        )
      })
    }
    const source = findPosixLegacySourceProfile(appData)
    await withHeldSource(self, source.path, async (held) => {
      const recorded = await findMacBundlePublication(
        original,
        digests.electronRenderers,
        digests.nativeExecutable,
      )
      if (recorded && !recorded.state.published) {
        await resumeHeldMacPublication(
          recorded.receiver,
          source,
          held,
          recorded.bundles,
          digests.nativeExecutable,
        )
      } else if (!recorded) {
        const renderer = await selectMacElectronRenderer(original, digests.electronRenderers)
        await withMacPayload(
          resources,
          temporary,
          digests,
          async (candidate, candidateExecutable) => {
            const prepared = await prepareHeldPosixLibrary(candidateExecutable, source, held)
            const { receiver, bundles } = await stageMacBundleUpgrade(
              original,
              candidate,
              renderer,
              digests.nativeExecutable,
            )
            await prepared.publishMacBundle(receiver, bundles)
            const state = await inspectMacBundlePublication(
              receiver,
              bundles,
              digests.nativeExecutable,
            )
            if (!state.published)
              throw new Error('Tavern Born could not confirm the installed app.')
          },
        )
      }
    })
  }
  await verifyInstalledMacNativeBundle(original, digests.nativeExecutable)
  await run('/usr/bin/open', ['-a', original], { timeout: 30_000 })
}
