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
} from './catalogStorageKeys'
import {
  LOCAL_STORAGE_HANDOFF_KEYS,
  PENDING_LOCAL_PREFERENCES_KEY,
  PLAYER_STATE_KEYS,
} from './profileStorageKeys'

export function snapshotLimits(readIndexedDb: boolean) {
  return {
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
  }
}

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

export function validateSnapshot(snapshot: unknown): SourceSnapshot {
  const captured = sourceSnapshot.parse(snapshot)
  if (captured.playerState !== null) {
    captured.playerState = JSON.stringify(readSourcePlayerState(JSON.parse(captured.playerState)))
  }
  return captured
}

export function packagedPayloadLimit(payload: SavedBackup['payload']) {
  if ('catalog' in payload) return MAX_PACKAGED_CATALOG_PROFILE_BYTES
  return 'playerState' in payload ? MAX_PACKAGED_PROFILE_BYTES : MAX_PACKAGED_LIBRARY_BYTES
}

export function createBackup(
  snapshot: SourceSnapshot,
  id: string,
  utf8Length: (text: string) => number,
): SavedBackup {
  const playerState: PlayerStateHandoff | null =
    snapshot.playerState === null ? null : JSON.parse(snapshot.playerState)
  let version = LIBRARY_HANDOFF_VERSION
  if (snapshot.catalog !== null) version = CATALOG_HANDOFF_VERSION
  else if (playerState?.[PENDING_LOCAL_PREFERENCES_KEY]) version = LOCAL_PREFERENCES_HANDOFF_VERSION
  else if (playerState) version = PROFILE_HANDOFF_VERSION
  const payload = libraryHandoff.parse({
    kind: LIBRARY_HANDOFF_KIND,
    version,
    id,
    ...JSON.parse(snapshot.records),
    ...(playerState && { playerState }),
    ...(snapshot.catalog !== null && { catalog: snapshot.catalog }),
  })
  if (utf8Length(JSON.stringify(payload)) > packagedPayloadLimit(payload)) {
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
