import { constants, lstatSync, realpathSync } from 'node:fs'
import { lstat, mkdir, open, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'

const PROFILE_NAMES = ['tavern-born', 'Tavern-Born']
const FILE_DATABASE = 'IndexedDB/file__0.indexeddb.leveldb'
const FILE_BLOBS = 'IndexedDB/file__0.indexeddb.blob'
const LOCAL_DATABASE = 'Local Storage/leveldb'
const LOCAL_DATABASE_FILE = /^(?:CURRENT|MANIFEST-\d+|\d+\.(?:ldb|sst|log))$/
const MAX_LOCAL_DATABASE_BYTES = 64 * 1024 * 1024
const MAX_LOCAL_DATABASE_FILES = 1024
const STORAGE_DIRECTORIES = [
  'IndexedDB',
  FILE_DATABASE,
  FILE_BLOBS,
  'Local Storage',
  LOCAL_DATABASE,
] as const

export interface LegacySourceProfile {
  path: string
  uid: number
  device: number
  inode: number
  indexedDb: boolean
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
  return { path, uid, device: stat.dev, inode: stat.ino, ...inspectLegacyStorage(path, uid) }
}

export function findPosixLegacySourceProfile(appData: string) {
  const candidates = PROFILE_NAMES.flatMap((name) => {
    try {
      const { dev, ino } = lstatSync(join(appData, name), { bigint: true })
      return [{ name, dev, ino }]
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  })
  const selected = candidates[0]
  // Both released names can resolve to the same directory on case-insensitive APFS.
  if (
    !selected ||
    candidates.some(({ dev, ino }) => dev !== selected.dev || ino !== selected.ino)
  ) {
    throw new Error('Tavern Born could not identify a single existing Electron profile.')
  }
  const profile = bindLegacySourceProfile(appData, selected.name)
  const current = lstatSync(profile.path, { bigint: true })
  if (current.dev !== selected.dev || current.ino !== selected.ino) {
    throw new Error('The Electron profile changed while selecting it.')
  }
  return profile
}

export function recheckLegacySourceProfile(source: LegacySourceProfile) {
  const current = requireOwnedLegacyDirectory(source.path, source.uid)
  if (current.ino !== source.inode || current.dev !== source.device) {
    throw new Error('The Electron profile changed during source capture.')
  }
  const { storage, indexedDb } = inspectLegacyStorage(source.path, source.uid)
  if (source.indexedDb !== indexedDb) {
    throw new Error('The Electron database appeared or disappeared during source capture.')
  }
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

export async function copyLegacyLocalStorage(source: LegacySourceProfile, workspace: string) {
  // Chromium can repair a damaged database as it opens it. A preferences-only
  // transfer uses its disposable session directory for these writes.
  recheckLegacySourceProfile(source)
  const original = join(source.path, LOCAL_DATABASE)
  const target = join(workspace, LOCAL_DATABASE)
  await mkdir(target, { recursive: true, mode: 0o700 })
  const entries = (await readdir(original)).sort()
  if (entries.length > MAX_LOCAL_DATABASE_FILES) {
    throw new Error('The saved local preferences contain too many database files.')
  }
  let remaining = MAX_LOCAL_DATABASE_BYTES
  const files = new Map<string, Awaited<ReturnType<typeof lstat>>>()
  for (const name of entries.filter((entry) => LOCAL_DATABASE_FILE.test(entry))) {
    const file = await open(
      join(original, name),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    )
    try {
      const before = await file.stat()
      if (
        !before.isFile() ||
        before.uid !== source.uid ||
        before.size > remaining ||
        (name === 'CURRENT' && before.size > 64)
      ) {
        throw new Error('The saved local preferences contain an invalid database file.')
      }
      const bytes = Buffer.alloc(before.size + 1)
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
      const after = await file.stat()
      if (bytesRead !== before.size || !sameDatabaseFile(before, after)) {
        throw new Error('The local preferences changed during source capture.')
      }
      if (
        name === 'CURRENT' &&
        !/^MANIFEST-[0-9]+\n(?![\s\S])/.test(bytes.toString('latin1', 0, bytesRead))
      ) {
        throw new Error('The local preferences database refers to an invalid manifest.')
      }
      files.set(name, before)
      remaining -= bytesRead
      await writeFile(join(target, name), bytes.subarray(0, bytesRead), { flag: 'wx', mode: 0o600 })
    } finally {
      await file.close()
    }
  }
  if (!files.has('CURRENT')) {
    throw new Error('The local preferences database marker disappeared.')
  }
  return async () => {
    recheckLegacySourceProfile(source)
    if (JSON.stringify((await readdir(original)).sort()) !== JSON.stringify(entries)) {
      throw new Error('The local preferences changed during source capture.')
    }
    for (const [name, before] of files) {
      if (!sameDatabaseFile(before, await lstat(join(original, name)))) {
        throw new Error('The local preferences changed during source capture.')
      }
    }
  }
}

function sameDatabaseFile(
  before: Awaited<ReturnType<typeof lstat>>,
  after: Awaited<ReturnType<typeof lstat>>,
) {
  return (
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.size === after.size &&
    before.mtimeMs === after.mtimeMs &&
    before.ctimeMs === after.ctimeMs
  )
}

function inspectLegacyStorage(root: string, uid: number) {
  const storage = STORAGE_DIRECTORIES.flatMap((relative) => {
    const path = join(root, relative)
    try {
      const stat = requireOwnedLegacyDirectory(path, uid)
      return [{ path, device: stat.dev, inode: stat.ino }]
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  })
  const hasStorage = (name: string) => storage.some((entry) => entry.path === join(root, name))
  const indexedDb = hasStorage(FILE_DATABASE)
  if (!indexedDb && (hasStorage(FILE_BLOBS) || !hasStorage(LOCAL_DATABASE))) {
    throw new Error('The Electron source does not contain a complete storage database.')
  }
  const marker = lstatSync(join(root, indexedDb ? FILE_DATABASE : LOCAL_DATABASE, 'CURRENT'))
  if (!marker.isFile() || marker.size === 0 || marker.uid !== uid) {
    throw new Error('The Electron database marker is unreadable.')
  }
  return { storage, indexedDb }
}
