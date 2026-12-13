import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import { z } from 'zod'
import {
  MAX_DECODED_CATALOG_BYTES,
  MAX_ENCODED_CATALOG_BYTES,
} from '@/lib/character/catalogHandoffEncoding'
import {
  CATALOG_HANDOFF_VERSION,
  LIBRARY_HANDOFF_KIND,
  LIBRARY_HANDOFF_VERSION,
  LOCAL_PREFERENCES_HANDOFF_VERSION,
  libraryHandoff,
  MAX_PACKAGED_CATALOG_PROFILE_BYTES,
  MAX_PACKAGED_LIBRARY_BYTES,
  MAX_PACKAGED_PROFILE_BYTES,
  PROFILE_HANDOFF_VERSION,
} from '@/lib/character/libraryHandoffProtocol'
import { type PlayerStateHandoff, readSourcePlayerState } from '@/lib/character/playerStateHandoff'
import {
  GAME_DATA_CACHE_KEY,
  GAME_DATA_SETTINGS_KEY,
  LEGACY_CATALOG_STORAGE_KEYS,
  LEGACY_LOCAL_CATALOG_PATH_KEY,
} from '@/lib/storage/catalogStorageKeys'
import {
  LOCAL_STORAGE_HANDOFF_KEYS,
  PENDING_LOCAL_PREFERENCES_KEY,
  PLAYER_STATE_KEYS,
} from '@/lib/storage/profileStorageKeys'
import snapshotScript from './profileHandoffSnapshot.js?raw'

const SNAPSHOT_TIMEOUT_MS = 15_000
const SNAPSHOT_WORLD = 1001
function makeSnapshotSource(readIndexedDb: boolean) {
  return snapshotScript.replace(
    '{} /* snapshot limits */',
    JSON.stringify({
      READ_INDEXED_DB: readIndexedDb,
      MAX_PACKAGED_LIBRARY_BYTES,
      MAX_PACKAGED_PROFILE_BYTES,
      PLAYER_STATE_KEYS,
      LOCAL_STORAGE_HANDOFF_KEYS,
      PENDING_LOCAL_PREFERENCES_KEY,
      LEGACY_CATALOG_STORAGE_KEYS,
      GAME_DATA_SETTINGS_KEY,
      GAME_DATA_CACHE_KEY,
      LEGACY_LOCAL_CATALOG_PATH_KEY,
      MAX_DECODED_CATALOG_BYTES,
      MAX_ENCODED_CATALOG_BYTES,
    }),
  )
}
const SNAPSHOT_SOURCE = makeSnapshotSource(true)
const LOCAL_STORAGE_SNAPSHOT_SOURCE = makeSnapshotSource(false)

const sourceSnapshot = z.strictObject({
  revision: z.string().nullable(),
  records: z.string(),
  libraryPresent: z.boolean(),
  playerState: z.string().nullable(),
  catalog: z.string().max(MAX_ENCODED_CATALOG_BYTES).nullable(),
})
export const backupSchema = z.strictObject({
  revision: z.string().nullable(),
  payload: libraryHandoff,
})
export type SourceSnapshot = z.infer<typeof sourceSnapshot>
export type SavedBackup = z.infer<typeof backupSchema>

export function packagedPayloadLimit(payload: SavedBackup['payload']) {
  if ('catalog' in payload) return MAX_PACKAGED_CATALOG_PROFILE_BYTES
  return 'playerState' in payload ? MAX_PACKAGED_PROFILE_BYTES : MAX_PACKAGED_LIBRARY_BYTES
}

export function createBackup(snapshot: SourceSnapshot): SavedBackup {
  const playerState: PlayerStateHandoff | null =
    snapshot.playerState === null ? null : JSON.parse(snapshot.playerState)
  let version = LIBRARY_HANDOFF_VERSION
  if (snapshot.catalog !== null) version = CATALOG_HANDOFF_VERSION
  else if (playerState?.[PENDING_LOCAL_PREFERENCES_KEY]) version = LOCAL_PREFERENCES_HANDOFF_VERSION
  else if (playerState) version = PROFILE_HANDOFF_VERSION
  const payload = libraryHandoff.parse({
    kind: LIBRARY_HANDOFF_KIND,
    version,
    id: randomUUID(),
    ...JSON.parse(snapshot.records),
    ...(playerState && { playerState }),
    ...(snapshot.catalog !== null && { catalog: snapshot.catalog }),
  })
  if (Buffer.byteLength(JSON.stringify(payload)) > packagedPayloadLimit(payload)) {
    throw new Error('The library exceeds the bridge limit.')
  }
  return { revision: snapshot.revision, payload }
}

export function requireSavedSource(snapshot: SourceSnapshot) {
  if (!hasSavedSource(snapshot)) {
    throw new Error('No saved character or player data was found in the legacy profile.')
  }
}

export function hasSavedSource(snapshot: SourceSnapshot) {
  return snapshot.libraryPresent || snapshot.playerState !== null || snapshot.catalog !== null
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
    const captured = sourceSnapshot.parse(snapshot)
    if (captured.playerState !== null) {
      captured.playerState = JSON.stringify(readSourcePlayerState(JSON.parse(captured.playerState)))
    }
    return captured
  } finally {
    clearTimeout(timer)
  }
}
