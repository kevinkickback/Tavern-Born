import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import {
  createBackup as makeBackup,
  type SourceSnapshot,
  snapshotLimits,
  validateSnapshot,
} from '@/lib/storage/legacyDesktopSnapshot'
import snapshotScript from './profileHandoffSnapshot.js?raw'

export {
  backupSchema,
  hasSavedSource,
  packagedPayloadLimit,
  requireSavedSource,
  type SavedBackup,
  type SourceSnapshot,
} from '@/lib/storage/legacyDesktopSnapshot'

const SNAPSHOT_TIMEOUT_MS = 15_000
const SNAPSHOT_WORLD = 1001
function makeSnapshotSource(readIndexedDb: boolean) {
  return snapshotScript.replace(
    '{} /* snapshot limits */',
    JSON.stringify(snapshotLimits(readIndexedDb)),
  )
}
const SNAPSHOT_SOURCE = /* @__PURE__ */ makeSnapshotSource(true)
const LOCAL_STORAGE_SNAPSHOT_SOURCE = /* @__PURE__ */ makeSnapshotSource(false)

export function createBackup(snapshot: SourceSnapshot) {
  return makeBackup(snapshot, randomUUID(), Buffer.byteLength)
}

export async function captureSource(
  renderer: WebContents,
  expectedUrl: string,
  readIndexedDb = true,
) {
  const checkOrigin = () => {
    if (renderer.isDestroyed()) throw new Error('The Electron source is unavailable.')
    const current = new URL(renderer.mainFrame.url)
    current.hash = ''
    if (current.href !== expectedUrl) throw new Error('The transfer needs the bundled renderer.')
  }
  checkOrigin()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error('The Electron source could not be read in time.')),
        SNAPSHOT_TIMEOUT_MS,
      )
    })
    const snapshot: unknown = await Promise.race([
      timeout,
      renderer.executeJavaScriptInIsolatedWorld(SNAPSHOT_WORLD, [
        { code: readIndexedDb ? SNAPSHOT_SOURCE : LOCAL_STORAGE_SNAPSHOT_SOURCE },
      ]),
    ])
    checkOrigin()
    return validateSnapshot(snapshot)
  } finally {
    clearTimeout(timer)
  }
}
