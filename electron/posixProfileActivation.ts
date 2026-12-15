import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, open, realpath, unlink } from 'node:fs/promises'
import { Socket } from 'node:net'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { addAbortSignal } from 'node:stream'
import { promisify } from 'node:util'
import { MAX_PACKAGED_BACKUP_BYTES } from '@/lib/character/libraryHandoffProtocol'

const RELEASE = 'TAVERN_BORN_RELEASE_SOURCE_V1'
const SEAL_REQUEST = 'TAVERN_BORN_SEAL_SOURCE_V1'
const SEAL = 'electron-library-activation.json'
const FRAME = 'electron-library-verification.json'
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const SHA256 = /^[a-f0-9]{64}$/
const FILE_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK

async function publishActivation(
  profile: string,
  transfer: { id: string; digest: string },
  fields: string[],
) {
  const [command, challenge, frameSha256, device, inode, id, digest, revision] = fields
  if (
    fields.length !== 8 ||
    command !== SEAL_REQUEST ||
    !UUID.test(challenge) ||
    !UUID.test(revision) ||
    !SHA256.test(frameSha256) ||
    id !== transfer.id ||
    digest !== transfer.digest
  ) {
    throw new Error('The activation does not match the held Electron capture.')
  }
  const uid = BigInt(process.getuid?.() ?? -1)
  const xdg = process.env.XDG_DATA_HOME
  const data =
    process.platform === 'darwin'
      ? dirname(profile)
      : xdg && isAbsolute(xdg)
        ? xdg
        : join(homedir(), '.local', 'share')
  // Native holds and identifies the canonical profile directory before sending
  // the request, so a redirected or newly-created directory cannot substitute.
  const expectedDestination = join(data, 'com.tavernborn.app')
  const destination = await realpath(expectedDestination)
  if (process.platform === 'darwin' && destination !== expectedDestination) {
    throw new Error('The activation directory is redirected.')
  }
  const root = await open(destination, FILE_FLAGS | constants.O_DIRECTORY)
  try {
    const directory = await root.stat({ bigint: true })
    if (
      directory.uid !== uid ||
      (directory.mode & 0o022n) !== 0n ||
      directory.dev.toString() !== device ||
      directory.ino.toString() !== inode
    ) {
      throw new Error('The activation directory changed.')
    }
    const frame = await open(join(destination, FRAME), FILE_FLAGS)
    try {
      const metadata = await frame.stat({ bigint: true })
      if (
        !metadata.isFile() ||
        metadata.uid !== uid ||
        (metadata.mode & 0o077n) !== 0n ||
        metadata.size > BigInt(MAX_PACKAGED_BACKUP_BYTES)
      ) {
        throw new Error('The staged verification file is invalid.')
      }
      const hash = createHash('sha256')
      for await (const bytes of frame.createReadStream({ autoClose: false })) hash.update(bytes)
      if (hash.digest('hex') !== frameSha256)
        throw new Error('The staged verification file changed.')
    } finally {
      await frame.close()
    }
    const current = await lstat(destination, { bigint: true })
    if (!current.isDirectory() || current.dev !== directory.dev || current.ino !== directory.ino) {
      throw new Error('The activation directory changed before publication.')
    }
    const contents = Buffer.from(JSON.stringify({ id, digest, revision, frameSha256 }))
    const temporary = join(destination, `.electron-activation-${randomUUID()}`)
    const file = await open(temporary, 'wx', 0o600)
    try {
      try {
        await file.writeFile(contents)
        await file.sync()
      } finally {
        await file.close()
      }
      const seal = join(destination, SEAL)
      await link(temporary, seal).catch(async (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error
        const existing = await open(seal, FILE_FLAGS)
        try {
          const metadata = await existing.stat({ bigint: true })
          const buffer = Buffer.alloc(contents.length + 1)
          const { bytesRead } = await existing.read(buffer, 0, buffer.length, 0)
          if (
            !metadata.isFile() ||
            metadata.uid !== uid ||
            (metadata.mode & 0o077n) !== 0n ||
            !contents.equals(buffer.subarray(0, bytesRead))
          ) {
            throw new Error('A different library activation already exists.')
          }
        } finally {
          await existing.close()
        }
      })
      await root.sync()
      const after = await lstat(destination, { bigint: true })
      if (!after.isDirectory() || after.dev !== directory.dev || after.ino !== directory.ino) {
        throw new Error('The activation directory changed during publication.')
      }
    } finally {
      const after = await lstat(destination, { bigint: true }).catch(() => undefined)
      if (after?.isDirectory() && after.dev === directory.dev && after.ino === directory.ino) {
        await unlink(temporary).catch(() => undefined)
      }
    }
    return `TAVERN_BORN_SOURCE_SEALED_V1 ${challenge} ${frameSha256}\n`
  } finally {
    await root.close()
  }
}

export async function holdPosixActivationSource(
  profile: string,
  transfer: { id: string; digest: string },
  timeout: number,
) {
  const control = new Socket({ fd: 0, readable: true, writable: true })
  const write = promisify(control.write.bind(control))
  addAbortSignal(AbortSignal.timeout(timeout), control)
  let pending = ''
  let activated = false
  try {
    for await (const chunk of control) {
      pending += Buffer.from(chunk).toString('latin1')
      if (pending.length > 512) throw new Error('The source control request is too large.')
      const newline = pending.indexOf('\n')
      if (newline < 0) continue
      if (newline + 1 !== pending.length) throw new Error('Invalid source control framing.')
      const command = pending.slice(0, newline)
      if (command === RELEASE) return
      if (activated) throw new Error('The Electron capture already activated a library.')
      await write(await publishActivation(profile, transfer, command.split(' ')))
      activated = true
      pending = ''
    }
    throw new Error('The installer disconnected before releasing the Electron source.')
  } finally {
    control.destroy()
  }
}
