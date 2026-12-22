import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'

const [checkout, revision] = process.argv.slice(2)
if (!checkout || !/^[a-f0-9]{40}$/.test(revision ?? '')) {
  throw new Error(
    'Usage: node scripts/pack-included-playtest.mjs <prerelease checkout> <commit SHA>',
  )
}

const upstream = 'https://github.com/TheGiddyLimit/unearthed-arcana'
const git = (...args) =>
  execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
const paths = git('ls-tree', '-r', '-z', '--name-only', revision)
  .split('\0')
  .filter((path) => /^(?:_generated|[a-z]+)\/[^/]+\.json$/.test(path))
const documents = Object.fromEntries(
  paths.map((path) => {
    const text = git('show', `${revision}:${path}`)
    JSON.parse(text)
    return [path, text]
  }),
)
const index = JSON.parse(documents['_generated/index-sources.json'])
for (const path of Object.values(index)) {
  if (!Object.hasOwn(documents, path)) throw new Error(`Missing indexed Playtest file: ${path}`)
}

await writeFile(
  new URL('../src/lib/5etools/playtestSourceIds.json', import.meta.url),
  `${JSON.stringify(
    Object.keys(index).map((id) => id.toUpperCase()),
    null,
    2,
  )}\n`,
)
const directory = new URL('../resources/playtest/', import.meta.url)
await mkdir(directory, { recursive: true })
await writeFile(
  new URL('prerelease.pack', directory),
  gzipSync(JSON.stringify({ upstream, revision, documents }), { level: 9 }),
)
console.log(`Packed ${paths.length} Playtest JSON files from ${upstream}/tree/${revision}.`)
