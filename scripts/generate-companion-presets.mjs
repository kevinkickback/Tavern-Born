import { readFileSync, writeFileSync } from 'node:fs'

const references = {
  '2014:bat': ['Bat', 'MM'],
  '2014:cat': ['Cat', 'MM'],
  '2014:mastiff': ['Mastiff', 'MM'],
  '2014:owl': ['Owl', 'MM'],
  '2014:pony': ['Pony', 'MM'],
  '2014:raven': ['Raven', 'MM'],
  '2014:warhorse': ['Warhorse', 'MM'],
  '2014:weasel': ['Weasel', 'MM'],
  '2024:bat': ['Bat', 'XMM'],
  '2024:cat': ['Cat', 'XMM'],
  '2024:owl': ['Owl', 'XMM'],
  '2024:raven': ['Raven', 'XMM'],
  '2024:weasel': ['Weasel', 'XMM'],
}
const pack = new URL('../resources/srd/data/bestiary/', import.meta.url)
const directory = new URL('../src/lib/character/', import.meta.url)
const curated = JSON.parse(
  readFileSync(new URL('companionPresetCreatures.json', directory), 'utf8'),
)
const output = new URL('companionPresetData.ts', directory)
const monsters = ['mm', 'xmm'].flatMap(
  (source) => JSON.parse(readFileSync(new URL(`bestiary-${source}.json`, pack), 'utf8')).monster,
)

const presets = Object.fromEntries(
  Object.entries(references).map(([id, [name, source]]) => {
    const matches = monsters.filter((monster) => monster.name === name && monster.source === source)
    if (matches.length !== 1 || matches[0].sourceIdentityConflict || '_copy' in matches[0])
      throw new Error(`Expected one standalone Included SRD creature for preset ${id}`)
    const { srd, srd52, ...creature } = matches[0]
    return [id, creature]
  }),
)
const data = { ...curated, ...presets }
const uses = new Map()
for (const creature of Object.values(data)) {
  for (const field of Object.values(creature)) {
    if (field && typeof field === 'object') {
      const text = JSON.stringify(field)
      uses.set(text, (uses.get(text) ?? 0) + 1)
    }
  }
}
const constants = new Map(
  [...uses]
    .filter(([text, count]) => (text.length - 4) * (count - 1) > 28)
    .map(([text], index) => [text, `shared${index}`]),
)
const rows = Object.entries(data).map(([id, creature]) => {
  const fields = Object.entries(creature).map(([key, value]) => {
    const field = JSON.stringify(value)
    return `${JSON.stringify(key)}: ${constants.get(field) ?? field}`
  })
  return `  ${JSON.stringify(id)}: { ${fields.join(', ')} },`
})
const next = [
  '// biome-ignore-all format: Generated from Included SRD and curated presets.',
  ...[...constants].map(([value, name]) => `const ${name} = ${value}`),
  '',
  'export default {',
  ...rows,
  '}',
  '',
].join('\n')

if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== next)
    throw new Error(
      'Regenerate the Included SRD companion presets with node scripts/generate-companion-presets.mjs',
    )
} else {
  writeFileSync(output, next)
}
