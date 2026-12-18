import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

const [version, source, inputArg, outputArg, ...extra] = process.argv.slice(2)
if (
  !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version ?? '') ||
  !/^[a-f0-9]{40}$/.test(source ?? '') ||
  !inputArg ||
  !outputArg ||
  extra.length
) {
  throw new Error(
    'Pass the release version, tested source SHA, downloaded artifact directory and new output directory.',
  )
}

const input = resolve(inputArg)
const output = resolve(outputArg)
const existing = await lstat(output).catch((error) => {
  if (error.code !== 'ENOENT') throw error
  return undefined
})
if (existing) throw new Error('Choose a new output directory for the cutover bundle.')
const windowsSetup = `Tavern-Born-${version}-win-x64-setup.exe`
const debian = `Tavern-Born-${version}-linux-x64.deb`
const nativeDmg = `Tavern-Born_${version}_aarch64.dmg`
const migrationDmg = `Tavern-Born-${version}-arm64.dmg`
const nativeAppImage = `Tavern-Born_${version}_amd64.AppImage`
const nativeDebian = `tavern-born_${version}_amd64.deb`
const releaseNames = new Map([
  [migrationDmg, `Tavern-Born-${version}-mac-arm64.dmg`],
  [nativeAppImage, `Tavern-Born-${version}-linux-x64.AppImage`],
  [nativeDebian, debian],
])
const groups = new Map([
  [`windows-electron-upgrade-${source}`, [windowsSetup, 'latest.yml']],
  [
    `tauri-candidates-windows-x64-${source}`,
    [
      `Tavern-Born-${version}-windows-x64-updater.nsis.zip`,
      `Tavern-Born-${version}-win-x64-portable.zip`,
    ],
  ],
  [`tauri-candidates-macos-arm64-${source}`, [nativeDmg, migrationDmg]],
  [`tauri-candidates-linux-x64-${source}`, [nativeAppImage, nativeDebian]],
])

async function findAssets(directory, names, paths) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      await findAssets(path, names, paths)
    } else {
      if (!entry.isFile() || !names.includes(entry.name) || paths.has(entry.name)) {
        throw new Error(`Unexpected or duplicate cutover asset ${path}.`)
      }
      paths.set(entry.name, path)
    }
  }
}

async function summarize(path, name) {
  let size = 0
  const sha256 = createHash('sha256')
  const sha512 = createHash('sha512')
  for await (const bytes of createReadStream(path)) {
    size += bytes.length
    sha256.update(bytes)
    sha512.update(bytes)
  }
  if (size === 0) throw new Error(`Cutover asset ${name} is empty.`)
  return { name, size, sha256: sha256.digest('hex'), sha512: sha512.digest('base64') }
}

function legacyFeed({ name, size, sha512 }, date) {
  return `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${sha512}\n    size: ${size}\npath: ${name}\nsha512: ${sha512}\nreleaseDate: '${date}'\n`
}

if (!(await lstat(input)).isDirectory())
  throw new Error('Choose a real candidate artifact directory.')
if ((await readdir(input)).some((name) => !groups.has(name))) {
  throw new Error('The input must contain only the four artifacts from the same candidate run.')
}
const paths = new Map()
for (const [name, assets] of groups) {
  const artifact = join(input, name)
  if (!(await lstat(artifact)).isDirectory()) throw new Error(`Invalid candidate artifact ${name}.`)
  await findAssets(artifact, assets, paths)
  for (const asset of assets) {
    if (!paths.has(asset)) throw new Error(`Missing ${asset} in candidate artifact ${name}.`)
  }
}

// The stock DMG is test evidence and the input to the single public installer.
// Publishing it separately would let an Electron user replace the old bundle early.
paths.delete(nativeDmg)

await mkdir(dirname(output), { recursive: true })
const temporary = await mkdtemp(join(dirname(output), '.tauri-cutover-'))
try {
  const assets = join(temporary, 'release-assets')
  await mkdir(assets)
  const inventory = new Map()
  for (const [candidateName, path] of paths) {
    const name = releaseNames.get(candidateName) ?? candidateName
    const target = join(assets, name)
    await copyFile(path, target, constants.COPYFILE_EXCL)
    inventory.set(name, await summarize(target, name))
  }

  const windowsFeed = join(assets, 'latest.yml')
  if (inventory.get('latest.yml').size > 4096)
    throw new Error('The Windows update feed is too large.')
  const windowsMetadata = (await readFile(windowsFeed, 'utf8')).replaceAll('\r\n', '\n')
  const date = /^releaseDate: '(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)'$/m.exec(
    windowsMetadata,
  )?.[1]
  if (!date || windowsMetadata !== legacyFeed(inventory.get(windowsSetup), date)) {
    throw new Error('The Windows update feed does not match its tested migration package.')
  }

  // The old AppImage updater would replace its own program before transferring
  // saves. Keep the AppImage migration package on the manual download route.
  const linuxFeed = join(assets, 'latest-linux.yml')
  await writeFile(linuxFeed, legacyFeed(inventory.get(debian), date), { flag: 'wx' })
  inventory.set('latest-linux.yml', await summarize(linuxFeed, 'latest-linux.yml'))
  const files = [...inventory.values()].sort((a, b) => a.name.localeCompare(b.name, 'en-US'))
  await writeFile(
    join(temporary, 'inventory.json'),
    `${JSON.stringify({ version, source, files }, null, 2)}\n`,
    { flag: 'wx' },
  )
  await rename(temporary, output)
  console.log(`Staged and verified ${files.length} cutover assets for ${version} from ${source}.`)
} finally {
  await rm(temporary, { recursive: true, force: true })
}
