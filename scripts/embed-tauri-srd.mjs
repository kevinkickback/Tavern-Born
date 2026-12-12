import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseBundledSrdManifest } from '../src/lib/5etools/bundledManifest.ts'
import { BUNDLE_BUDGETS, validateBundledSrdPack } from './check-bundle-budget.mjs'

const packRoot = fileURLToPath(new URL('../resources/srd', import.meta.url))
const [output] = process.argv.slice(2)
if (!output) throw new Error('Cargo must provide the Included SRD output directory.')

const pack = await validateBundledSrdPack(packRoot, { captureBytes: true })
if (pack.reduce((total, file) => total + file.bytes.length, 0) > BUNDLE_BUDGETS.bundledSrdPack) {
  throw new Error('Included SRD exceeds the approved pack size budget.')
}
const read = (path) => pack.find((file) => file.path === path).bytes
const manifest = parseBundledSrdManifest(JSON.parse(read('manifest.json')))
if (manifest.packId !== 'tavern-born-srd-core') {
  throw new Error('Included SRD manifest has an unexpected pack identity.')
}
const bundle = join(output, 'included-srd')
await mkdir(bundle, { recursive: true })
await writeFile(
  join(bundle, 'manifest.json'),
  JSON.stringify({
    ...manifest,
    notices: read('THIRD_PARTY_NOTICES.md').toString('utf8'),
  }),
)
const entries = []
for (const { path, bytes } of pack) {
  if (!path.startsWith('data/')) continue
  const key = path.slice('data/'.length)
  if (!/^(?:[\w-]+\/)*[\w-]+\.json$/.test(key)) {
    throw new Error(`Included SRD has an invalid resource key: ${path}`)
  }
  const target = join(bundle, path)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, bytes)
  entries.push(`        ${JSON.stringify(key)} => Some(include_bytes!("included-srd/${path}")),`)
}

await writeFile(
  join(output, 'included_srd.rs'),
  `
const MANIFEST: &[u8] = include_bytes!("included-srd/manifest.json");

fn resource(path: &str) -> Option<&'static [u8]> {
    match path {
${entries.sort().join('\n')}
        _ => None,
    }
}
`,
)
