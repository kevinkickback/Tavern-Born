import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { findPosixLegacySourceProfile } from '../../migration/legacySourceProfile'
import { stageMacBundleUpgrade } from '../../migration/macosBundleStaging'
import { holdMacSnapshotSource, transferHash } from '../../migration/posixHandoffReceiver'
import { prepareHeldPosixLibrary } from '../../migration/profileHandoffPreview'

export async function stageInterruptedMacUpgrade(
  installed: string,
  native: string,
  electronRenderer: string,
  nativeExecutable: string,
  resources: string,
  config: string,
  workspace: string,
) {
  const stage = await stageMacBundleUpgrade(installed, native, electronRenderer, nativeExecutable)
  const source = findPosixLegacySourceProfile(config)
  const path = join(stage.staging, 'bundle-swap.json')
  const held = await holdMacSnapshotSource(resources, source.path, workspace)
  try {
    const interruption = new Error('Rehearsal stopped after recording the replacement.')
    const prepared = await prepareHeldPosixLibrary(stage.receiver, source, {
      ...held,
      requireRunning() {
        held.requireRunning()
        if (existsSync(path)) throw interruption
      },
    })
    await assert.rejects(
      prepared.publishMacBundle(stage.receiver, stage.bundles, nativeExecutable),
      (error) => error === interruption,
    )
    const placement = JSON.parse(await readFile(path, 'utf8'))
    assert.deepEqual(placement, { version: 2, ...stage.bundles })

    // Recreate the on-disk shape left by the earlier transaction format.
    // The staged library and exact verification frame come from the real receiver.
    const backup = await readFile(
      join(source.path, 'tauri-migration', 'library-backup.json'),
      'utf8',
    )
    const { payload } = JSON.parse(backup)
    const verification = JSON.stringify({
      revision: prepared.revision,
      payload,
      expectedDigest: transferHash(Buffer.from(JSON.stringify(payload))),
    })
    const intent = JSON.stringify({
      ...placement,
      version: 1,
      verificationSha256: transferHash(Buffer.from(verification)),
    })
    await writeFile(path, intent, { flush: true })
    return { backup, intent, path, archived: join(stage.staging, 'Tavern-Born.app') }
  } finally {
    await held.abort()
  }
}
