import { lstatSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join } from 'node:path'

const PROFILE_NAMES = ['tavern-born', 'Tavern-Born']
const STORAGE_DIRECTORIES = [
  ['IndexedDB', true],
  ['IndexedDB/file__0.indexeddb.leveldb', true],
  ['IndexedDB/file__0.indexeddb.blob', false],
  ['Local Storage', false],
  ['Local Storage/leveldb', false],
] as const

export interface LegacySourceProfile {
  path: string
  uid: number
  device: number
  inode: number
  storage: Array<{ path: string; device: number; inode: number }>
}

export function requireOwnedLegacyDirectory(path: string, uid: number) {
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o022) !== 0) {
    throw new Error('The Electron profile and backup directory must belong to the current user.')
  }
  return stat
}

export function bindLegacySourceProfile(
  appData: string,
  appName: string,
  requestedName?: string,
): LegacySourceProfile {
  const uid = process.getuid?.()
  const name = requestedName ?? appName
  if (uid === undefined || !isAbsolute(appData) || !PROFILE_NAMES.includes(name)) {
    throw new Error('The bridge requires the current user’s standard Electron profile.')
  }
  const config = realpathSync(appData)
  requireOwnedLegacyDirectory(config, uid)
  requireOwnedLegacyDirectory(join(config, name), uid)
  const path = realpathSync(join(config, name))
  if (dirname(path) !== config || !PROFILE_NAMES.includes(basename(path))) {
    throw new Error('The Electron profile must not be redirected.')
  }
  const stat = requireOwnedLegacyDirectory(path, uid)
  const storage = readStorageDirectories(path, uid)
  return { path, uid, device: stat.dev, inode: stat.ino, storage }
}

export function findLinuxLegacySourceProfile(appData: string) {
  const candidates = PROFILE_NAMES.filter((name) => {
    try {
      lstatSync(join(appData, name))
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  })
  if (candidates.length !== 1) {
    throw new Error('Tavern Born could not identify a single existing Electron profile.')
  }
  return bindLegacySourceProfile(appData, candidates[0])
}

export function recheckLegacySourceProfile(source: LegacySourceProfile) {
  const current = requireOwnedLegacyDirectory(source.path, source.uid)
  if (current.ino !== source.inode || current.dev !== source.device) {
    throw new Error('The Electron profile changed during source capture.')
  }
  const storage = readStorageDirectories(source.path, source.uid)
  for (const expected of source.storage) {
    if (
      !storage.some(
        (entry) =>
          entry.path === expected.path &&
          entry.device === expected.device &&
          entry.inode === expected.inode,
      )
    ) {
      throw new Error('The Electron storage directories changed during source capture.')
    }
  }
}

function readStorageDirectories(root: string, uid: number) {
  return STORAGE_DIRECTORIES.flatMap(([relative, required]) => {
    const path = join(root, relative)
    try {
      const stat = requireOwnedLegacyDirectory(path, uid)
      return [{ path, device: stat.dev, inode: stat.ino }]
    } catch (error) {
      if (!required && (error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  })
}
