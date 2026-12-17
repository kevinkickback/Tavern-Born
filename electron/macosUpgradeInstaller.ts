import { execFile, spawn } from 'node:child_process'
import { constants, lstatSync } from 'node:fs'
import { access, lstat, mkdtemp, realpath, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import {
  findOptionalPosixLegacySourceProfile,
  findPosixLegacySourceProfile,
} from './legacySourceProfile'
import {
  hasMacElectronRenderer,
  inspectInstalledMacNativeBundle,
  selectMacElectronRenderer,
  stageMacBundleUpgrade,
  verifyInstalledMacNativeBundle,
  verifyMacBundleFile,
  verifyMacNativeBundle,
  withMacInstallStage,
} from './macosBundleStaging'
import {
  holdMacSnapshotSource,
  runPosixHandoffReceiver,
  transferHash,
} from './posixHandoffReceiver'
import {
  findMacBundlePublication,
  prepareHeldPosixLibrary,
  resumeHeldMacPublication,
  transferHeldPosixLibrary,
} from './profileHandoffPreview'

export interface MacInstallerDigests {
  archive: string
  electronRenderers: readonly string[]
  nativeExecutable: string
}

interface MacInstallerLauncher {
  askForApproval(app: string, updatingNative?: boolean): Promise<boolean>
  requireRunning(): void
}

export class MacInstallerAttention extends Error {}
export class MacInstallerCanceled extends Error {}

const run = promisify(execFile)
const APP = 'Tavern-Born.app'
const SHARED = `/Applications/${APP}`
type HeldSource = Awaited<ReturnType<typeof holdMacSnapshotSource>>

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

async function withMacPayload<T>(
  resources: string,
  temporary: string,
  digests: MacInstallerDigests,
  use: (app: string) => Promise<T>,
) {
  const archive = join(await realpath(resources), 'tauri-migration', 'Tavern-Born.app.zip')
  await verifyMacBundleFile(archive, digests.archive)
  const unpacked = await mkdtemp(join(await realpath(temporary), 'tavern-born-mac-payload-'))
  try {
    await run('/usr/bin/ditto', ['-x', '-k', archive, unpacked], { timeout: 120_000 })
    const candidate = join(unpacked, APP)
    await verifyMacNativeBundle(candidate, digests.nativeExecutable)
    return await use(candidate)
  } finally {
    await rm(unpacked, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function waitForMacAppApproval(
  receiver: string,
  digest: string,
  askForApproval: (app: string, updatingNative?: boolean) => Promise<boolean>,
  updatingNative = false,
) {
  const candidate = dirname(dirname(dirname(receiver)))
  while (true) {
    await verifyMacNativeBundle(candidate, digest)
    try {
      const { stdout } = await run(receiver, ['--check-macos-upgrade-launch'], {
        timeout: 30_000,
        killSignal: 'SIGKILL',
      })
      if (stdout !== 'TAVERN_BORN_MAC_LAUNCH_OK\n') {
        throw new Error('The macOS app did not confirm it was ready to transfer data.')
      }
      return
    } catch (error) {
      const { code, signal } = error as NodeJS.ErrnoException & {
        signal?: string
      }
      // Gatekeeper can deny exec, kill the probe, or hold it until the timeout while its notice is open.
      if (code !== 'EACCES' && code !== 'EPERM' && signal !== 'SIGKILL') throw error
      if (!(await askForApproval(candidate, updatingNative))) throw new MacInstallerCanceled()
    }
  }
}

async function withHeldSource(
  resources: string,
  temporary: string,
  profile: string,
  requireLauncher: () => void,
  work: (held: HeldSource) => Promise<void>,
) {
  requireLauncher()
  const workspace = await mkdtemp(join(await realpath(temporary), 'tavern-born-source-'))
  const held = await holdMacSnapshotSource(resources, profile, workspace)
  try {
    await work({
      ...held,
      requireRunning() {
        requireLauncher()
        held.requireRunning()
      },
    })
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
  digests: MacInstallerDigests,
  launcher: MacInstallerLauncher,
) {
  const { askForApproval, requireRunning: requireLauncher } = launcher
  requireLauncher()
  const { path: original, installed } = await installLocation(home)
  if (!installed) {
    const source = findOptionalPosixLegacySourceProfile(appData)
    await withMacPayload(resources, temporary, digests, (candidate) =>
      withMacInstallStage(
        original,
        candidate,
        digests.nativeExecutable,
        async (receiver, identity) => {
          await waitForMacAppApproval(receiver, digests.nativeExecutable, askForApproval)
          if (!source) {
            if (findOptionalPosixLegacySourceProfile(appData)) {
              throw new Error(
                'An Electron profile appeared during installation. Reopen the installer to transfer it.',
              )
            }
            requireLauncher()
            await placeMacBundle(receiver)
            return
          }
          await withHeldSource(resources, temporary, source.path, requireLauncher, async (held) => {
            await transferHeldPosixLibrary(receiver, source, held, async () => {
              await placeMacBundle(receiver, held)
              const placed = await inspectInstalledMacNativeBundle(original)
              if (
                placed.digest !== digests.nativeExecutable ||
                placed.identity.dev !== identity.dev ||
                placed.identity.ino !== identity.ino
              ) {
                throw new Error('The verified macOS app changed during placement.')
              }
              return {
                receiver: join(original, 'Contents', 'MacOS', basename(receiver)),
                requireCurrent() {
                  const current = lstatSync(original, { bigint: true })
                  if (
                    !current.isDirectory() ||
                    current.dev !== identity.dev ||
                    current.ino !== identity.ino
                  ) {
                    throw new Error(
                      'The installed macOS app changed before activating the library.',
                    )
                  }
                },
              }
            })
          })
        },
      ),
    )
  } else if (!(await hasMacElectronRenderer(original))) {
    const previous = await inspectInstalledMacNativeBundle(original)
    if (previous.digest !== digests.nativeExecutable) {
      await withMacPayload(resources, temporary, digests, (candidate) =>
        withMacInstallStage(
          original,
          candidate,
          digests.nativeExecutable,
          async (receiver, identity) => {
            await waitForMacAppApproval(receiver, digests.nativeExecutable, askForApproval, true)
            const current = await inspectInstalledMacNativeBundle(original)
            if (
              current.digest !== previous.digest ||
              current.identity.dev !== previous.identity.dev ||
              current.identity.ino !== previous.identity.ino
            ) {
              throw new Error('The installed macOS app changed during the update.')
            }
            const stagedApp = dirname(dirname(dirname(receiver)))
            await verifyMacNativeBundle(stagedApp, digests.nativeExecutable)
            const staged = await lstat(stagedApp, { bigint: true })
            if (staged.dev !== identity.dev || staged.ino !== identity.ino) {
              throw new Error('The staged macOS app changed during approval.')
            }
            requireLauncher()
            await run(
              receiver,
              ['--refresh-macos-bundle', previous.identity.ino.toString(), identity.ino.toString()],
              { timeout: 30_000 },
            )
          },
          previous.identity,
        ),
      )
    }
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
    await verifyInstalledMacNativeBundle(original, digests.nativeExecutable)
    // Bundle publication is shared, but each account's library is independent.
    const receiver = await verifyMacNativeBundle(original, digests.nativeExecutable)
    await waitForMacAppApproval(receiver, digests.nativeExecutable, askForApproval)
    const probe = Buffer.from('{"installed":true,"classify":true}')
    const prefix = `TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${transferHash(probe)} `
    const result = await runPosixHandoffReceiver(receiver, '--probe-electron-profile', probe)
    if (result === `${prefix}pending\n`) {
      const source = findOptionalPosixLegacySourceProfile(appData)
      if (source) {
        await withHeldSource(resources, temporary, source.path, requireLauncher, (held) =>
          transferHeldPosixLibrary(receiver, source, held),
        )
      }
    } else if (result !== `${prefix}transferred\n` && result !== `${prefix}existing\n`) {
      throw new Error('The installed Tauri library could not be checked.')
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
    const recorded = await findMacBundlePublication(
      original,
      digests.electronRenderers,
      digests.nativeExecutable,
    )
    if (recorded && !recorded.state.published) {
      await waitForMacAppApproval(recorded.receiver, digests.nativeExecutable, askForApproval)
      await withHeldSource(resources, temporary, source.path, requireLauncher, async (held) => {
        await resumeHeldMacPublication(
          recorded.receiver,
          source,
          held,
          recorded.bundles,
          digests.nativeExecutable,
        )
      })
    } else if (!recorded) {
      const renderer = await selectMacElectronRenderer(original, digests.electronRenderers)
      const { staging, receiver, bundles, removeUnpublishedStage, verifyUnpublishedStage } =
        await withMacPayload(resources, temporary, digests, (candidate) =>
          stageMacBundleUpgrade(original, candidate, renderer, digests.nativeExecutable),
        )
      let publishing = false
      try {
        await waitForMacAppApproval(receiver, digests.nativeExecutable, askForApproval)
        await withHeldSource(resources, temporary, source.path, requireLauncher, async (held) => {
          if (
            await findMacBundlePublication(
              original,
              digests.electronRenderers,
              digests.nativeExecutable,
            )
          ) {
            throw new MacInstallerAttention(
              'Another update attempt already prepared the replacement. Reopen the installer to resume that update.',
            )
          }
          await verifyUnpublishedStage()
          const prepared = await prepareHeldPosixLibrary(receiver, source, held)
          publishing = true
          await prepared.publishMacBundle(receiver, bundles, digests.nativeExecutable)
        })
      } catch (error) {
        // Once publication begins, its intent and rollback belong to the recovery path.
        if (!publishing) {
          try {
            await removeUnpublishedStage()
          } catch (cleanupError) {
            console.warn(
              'The installer paused and could not remove its unused app copy.',
              error,
              cleanupError,
            )
            throw new MacInstallerAttention(
              `The update paused before replacing the old app. Close Tavern Born and try the installer again. To remove the unused app copy, open Finder to ${dirname(staging)}, press Command-Shift-Period to show hidden folders, and move ${basename(staging)} to the Trash. Keep your installed app and save backups.`,
            )
          }
        }
        throw error
      }
    }
  }
  await verifyInstalledMacNativeBundle(original, digests.nativeExecutable)
  requireLauncher()
  await run('/usr/bin/open', ['-a', original], { timeout: 30_000 })
}
