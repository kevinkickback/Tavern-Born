import { lstat, readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'

const releases = 'https://github.com/kevinkickback/Tavern-Born/releases/download'
// Keep this in step with the native counterpart's bounded download.
const maxUpdateBytes = 256 * 1024 * 1024
const packageTypes = {
  nsis: { target: 'windows-x86_64-nsis', suffix: '.nsis.zip' },
  appimage: { target: 'linux-x86_64-appimage', suffix: '.AppImage' },
  deb: { target: 'linux-x86_64-deb', suffix: '.deb' },
}
const { values } = parseArgs({
  options: {
    version: { type: 'string' },
    output: { type: 'string' },
    nsis: { type: 'string' },
    appimage: { type: 'string' },
    deb: { type: 'string' },
  },
})
const { version, output } = values
if (!version || !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version) || !output) {
  throw new Error('Pass a stable release version and an output path for tauri-updates.json.')
}

function canonicalBytes(text, length) {
  if (text === undefined) return null
  const bytes = Buffer.from(text, 'base64')
  return bytes.length === length && bytes.toString('base64') === text ? bytes : null
}

async function readArtifact(path, suffix) {
  const name = basename(path)
  const validName = name.endsWith(suffix) || (suffix === '.nsis.zip' && name.endsWith('-setup.exe'))
  if (!validName)
    throw new Error(`Update artifact ${name} does not have a supported package suffix.`)
  const file = await lstat(path)
  if (!file.isFile() || !file.size) throw new Error(`Update artifact ${name} is missing or empty.`)
  if (file.size > maxUpdateBytes)
    throw new Error(`Update artifact ${name} exceeds the updater limit.`)
  const signaturePath = `${path}.sig`
  const info = await lstat(signaturePath)
  if (!info.isFile() || info.size > 4096)
    throw new Error(`Update signature for ${name} is invalid.`)
  const signature = (await readFile(signaturePath, 'utf8')).trim()
  const decoded = Buffer.from(signature, 'base64')
  const lines = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
    .decode(decoded)
    .split(/\r?\n/)
  const trustedComment = lines[2]?.split('\t') ?? []
  const signatureBytes = canonicalBytes(lines[1], 74)
  const algorithm = signatureBytes?.subarray(0, 2).toString('latin1')
  if (
    decoded.toString('base64') !== signature ||
    (lines.length !== 4 && (lines.length !== 5 || lines[4] !== '')) ||
    !lines[0]?.startsWith('untrusted comment: ') ||
    (algorithm !== 'Ed' && algorithm !== 'ED') ||
    !canonicalBytes(lines[3], 64) ||
    trustedComment.length !== 3 ||
    !/^trusted comment: timestamp:\d+$/.test(trustedComment[0]) ||
    trustedComment[1] !== `file:${name}` ||
    trustedComment[2] !== `version:${version}`
  ) {
    throw new Error(`Update signature for ${name} must name this file and version ${version}.`)
  }
  return { url: `${releases}/v${version}/${encodeURIComponent(name)}`, signature }
}

const platforms = {}
for (const [option, { target, suffix }] of Object.entries(packageTypes)) {
  const path = values[option]
  if (!path) continue
  platforms[target] = await readArtifact(path, suffix)
}
if (!Object.keys(platforms).length)
  throw new Error('Pass at least one signed NSIS, AppImage, or DEB artifact.')
await writeFile(output, `${JSON.stringify({ version, platforms }, null, 2)}\n`, { flag: 'wx' })
