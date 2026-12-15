import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { decodeUpdaterPublicKey } from './tauri-update-public-key.mjs'

const [version, source, directory, ...extra] = process.argv.slice(2)
if (
  !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version ?? '') ||
  !/^[a-f0-9]{40}$/.test(source ?? '') ||
  !directory ||
  extra.length
) {
  throw new Error('Pass a stable version, tested source SHA and verified cutover directory.')
}
const publicKey = decodeUpdaterPublicKey(process.env.TAVERN_BORN_UPDATER_PUBLIC_KEY)
const {
  TAURI_SIGNING_PRIVATE_KEY: privateKey,
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password,
  ...safeEnv
} = process.env
if (!privateKey || !password) {
  throw new Error(
    'Configure the encrypted Tauri updater key and its password in the release environment.',
  )
}

const root = resolve(directory)
const inventoryPath = join(root, 'inventory.json')
const inventory = JSON.parse(await readFile(inventoryPath, 'utf8'))
if (
  inventory.version !== version ||
  inventory.source !== source ||
  inventory.files?.length !== 9 ||
  new Set(inventory.files.map(({ name }) => name)).size !== 9
) {
  throw new Error('The updater packages must come from the verified cutover build.')
}
const assets = join(root, 'release-assets')
const updateFiles = [
  ['nsis', `Tavern-Born-${version}-windows-x64-updater.nsis.zip`],
  ['appimage', `Tavern-Born_${version}_amd64.AppImage`],
  ['deb', `tavern-born_${version}_amd64.deb`],
]
const run = promisify(execFile)
const tauri = fileURLToPath(new URL('../node_modules/@tauri-apps/cli/tauri.js', import.meta.url))
const writer = fileURLToPath(new URL('./write-tauri-update-manifest.mjs', import.meta.url))

async function summarize(path, name) {
  const file = await lstat(path)
  if (!file.isFile() || !file.size) throw new Error(`Invalid signed updater asset ${name}.`)
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  return { name, size: file.size, sha256: hash.digest('hex') }
}

const staging = await mkdtemp(join(root, '.tauri-signing-'))
const keyPath = join(staging, 'updater.pub')
const signed = []
try {
  await writeFile(keyPath, publicKey, { flag: 'wx' })
  const options = ['--version', version, '--output', join(staging, 'tauri-updates.json')]
  for (const [option, name] of updateFiles) {
    const path = join(assets, name)
    const staged = inventory.files.find((file) => file.name === name)
    const summary = await summarize(path, name)
    if (!staged || staged.size !== summary.size || staged.sha256 !== summary.sha256) {
      throw new Error(`The release inventory does not match ${name}.`)
    }
    const signature = `${path}.sig`
    await run(process.execPath, [tauri, 'signer', 'sign', '--app-version', version, path], {
      env: {
        ...safeEnv,
        TAURI_SIGNING_PRIVATE_KEY: privateKey,
        TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password,
      },
      timeout: 120_000,
    }).catch(() => {
      throw new Error(`Tauri failed to sign ${name} with the release environment key.`)
    })
    signed.push(signature)
    const rawSignature = join(staging, `${option}.minisig`)
    const encoded = (await readFile(signature, 'utf8')).trim()
    await writeFile(rawSignature, Buffer.from(encoded, 'base64'), { flag: 'wx' })
    await run('minisign', ['-Vm', path, '-p', keyPath, '-x', rawSignature], {
      env: safeEnv,
      timeout: 120_000,
    }).catch(() => {
      throw new Error(`The signature for ${name} failed verification with the embedded public key.`)
    })
    options.push(`--${option}`, path)
  }
  await run(process.execPath, [writer, ...options], { env: safeEnv, timeout: 30_000 })
  const manifest = 'tauri-updates.json'
  inventory.files.push(await summarize(join(staging, manifest), manifest))
  inventory.files.sort((a, b) => a.name.localeCompare(b.name, 'en-US'))
  const signedInventory = join(staging, 'inventory.json')
  await writeFile(signedInventory, `${JSON.stringify(inventory, null, 2)}\n`, { flag: 'wx' })
  await rename(join(staging, manifest), join(assets, manifest))
  await rename(signedInventory, inventoryPath)
  console.log('Verified the signed Windows Setup, Linux AppImage and Debian updater artifacts.')
} finally {
  await Promise.all(signed.map((signature) => rm(signature, { force: true })))
  await rm(staging, { recursive: true, force: true })
}
