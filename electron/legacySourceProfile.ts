import { constants, createWriteStream, lstatSync, realpathSync } from 'node:fs'
import { lstat, mkdir, open, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { pipeline } from 'node:stream/promises'

const PROFILE_NAMES = ['tavern-born', 'Tavern-Born']
const FILE_DATABASE = 'IndexedDB/file__0.indexeddb.leveldb'
const FILE_BLOBS = 'IndexedDB/file__0.indexeddb.blob'
const LOCAL_DATABASE = 'Local Storage/leveldb'
const LEVEL_DATABASE_FILE = /^(?:CURRENT|MANIFEST-\d+|\d+\.(?:ldb|sst|log))$/
const MAX_SESSION_STORAGE_BYTES = 512 * 1024 * 1024
const MAX_SESSION_STORAGE_ENTRIES = 4096
const MAX_BLOB_DEPTH = 8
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

function requireUnredirectedMissingProfileRoot(appData: string) {
  const uid = process.getuid?.()
  if (uid === undefined || !isAbsolute(appData)) {
    throw new Error('The bridge requires the current user’s standard Electron profile.')
  }
  // An absent directory can mean a fresh installation. A redirected or
  // inaccessible ancestor cannot tell us whether the source is absent.
  let existing = appData
  for (;;) {
    try {
      requireOwnedLegacyDirectory(existing, uid)
      if (realpathSync(existing) !== existing) throw new Error('The profile root is redirected.')
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const parent = dirname(existing)
      if (parent === existing) throw error
      existing = parent
    }
  }
}

export function findOptionalPosixLegacySourceProfile(appData: string) {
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
  if (!selected) {
    requireUnredirectedMissingProfileRoot(appData)
    return undefined
  }
  if (candidates.some(({ dev, ino }) => dev !== selected.dev || ino !== selected.ino)) {
    throw new Error('Tavern Born could not identify a single existing Electron profile.')
  }
  const profile = bindLegacySourceProfile(appData, selected.name)
  const current = lstatSync(profile.path, { bigint: true })
  if (current.dev !== selected.dev || current.ino !== selected.ino) {
    throw new Error('The Electron profile changed while selecting it.')
  }
  return profile
}

export function findPosixLegacySourceProfile(appData: string) {
  const profile = findOptionalPosixLegacySourceProfile(appData)
  if (!profile)
    throw new Error('Tavern Born could not identify a single existing Electron profile.')
  return profile
}

export function recheckLegacySourceProfile(source: LegacySourceProfile) {
  const current = requireOwnedLegacyDirectory(source.path, source.uid)
  if (current.ino !== source.inode || current.dev !== source.device) {
    throw new Error('The Electron profile changed during source capture.')
  }
  const { storage, indexedDb } = inspectLegacyStorage(source.path, source.uid)
  if (source.indexedDb !== indexedDb || storage.length !== source.storage.length) {
    throw new Error(
      'The Electron storage directories appeared or disappeared during source capture.',
    )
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

export async function copyLegacySessionStorage(source: LegacySourceProfile, workspace: string) {
  // Opening LevelDB can repair or discard damaged Chromium storage.
  // Keep that activity in the disposable session, even while holding the source lock.
  recheckLegacySourceProfile(source)
  let remainingBytes = MAX_SESSION_STORAGE_BYTES
  let remainingEntries = MAX_SESSION_STORAGE_ENTRIES
  const files = new Map<string, Awaited<ReturnType<typeof lstat>>>()
  const directories = new Map<
    string,
    { names: string[]; stat: Awaited<ReturnType<typeof lstat>> }
  >()

  async function copyDirectory(relative: string, database: boolean, depth = 0) {
    if (depth > MAX_BLOB_DEPTH) {
      throw new Error('The Electron storage contains too many levels of blob directories.')
    }
    const original = join(source.path, relative)
    const target = join(workspace, relative)
    const stat = requireOwnedLegacyDirectory(original, source.uid)
    const names = (await readdir(original)).sort()
    remainingEntries -= names.length
    if (remainingEntries < 0) {
      throw new Error('The Electron storage contains too many files.')
    }
    directories.set(original, { names, stat })
    await mkdir(target, { recursive: true, mode: 0o700 })
    if (database && !names.includes('CURRENT')) {
      if (relative === LOCAL_DATABASE && !names.some((name) => LEVEL_DATABASE_FILE.test(name)))
        return
      throw new Error('The Electron database marker disappeared.')
    }
    for (const name of names) {
      if (database && !LEVEL_DATABASE_FILE.test(name)) continue
      const path = join(original, name)
      if (!database && (await lstat(path)).isDirectory()) {
        await copyDirectory(join(relative, name), false, depth + 1)
        continue
      }
      const file = await open(
        path,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      )
      try {
        const before = await file.stat()
        if (!before.isFile() || before.uid !== source.uid || before.size > remainingBytes) {
          throw new Error('The Electron storage contains an invalid or oversized file.')
        }
        const output = join(target, name)
        let bytesRead: number
        if (database && name === 'CURRENT') {
          if (before.size > 64) throw new Error('The Electron database marker is oversized.')
          const bytes = Buffer.alloc(before.size + 1)
          const result = await file.read(bytes, 0, bytes.length, 0)
          bytesRead = result.bytesRead
          const manifest = /^(MANIFEST-\d+)\n(?![\s\S])/.exec(
            bytes.toString('latin1', 0, bytesRead),
          )?.[1]
          if (!manifest || !names.includes(manifest)) {
            throw new Error('The Electron database refers to a missing or invalid manifest.')
          }
          await writeFile(output, bytes.subarray(0, bytesRead), { flag: 'wx', mode: 0o600 })
        } else {
          const input = file.createReadStream({ autoClose: false, end: before.size, start: 0 })
          await pipeline(input, createWriteStream(output, { flags: 'wx', mode: 0o600 }))
          bytesRead = input.bytesRead
        }
        if (bytesRead !== before.size || !sameDatabaseFile(before, await file.stat())) {
          throw new Error('The Electron storage changed during source capture.')
        }
        files.set(path, before)
        remainingBytes -= bytesRead
      } finally {
        await file.close()
      }
    }
  }

  for (const relative of [FILE_DATABASE, FILE_BLOBS, LOCAL_DATABASE]) {
    if (source.storage.some(({ path }) => path === join(source.path, relative))) {
      await copyDirectory(relative, relative !== FILE_BLOBS)
    }
  }
  const verifyOriginal = async () => {
    recheckLegacySourceProfile(source)
    for (const [path, { names, stat }] of directories) {
      if (
        !sameDatabaseFile(stat, requireOwnedLegacyDirectory(path, source.uid)) ||
        JSON.stringify((await readdir(path)).sort()) !== JSON.stringify(names)
      ) {
        throw new Error('The Electron storage changed during source capture.')
      }
    }
    for (const [path, before] of files) {
      if (!sameDatabaseFile(before, await lstat(path))) {
        throw new Error('The Electron storage changed during source capture.')
      }
    }
  }
  await verifyOriginal()
  return verifyOriginal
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
