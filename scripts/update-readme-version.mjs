import { readFile, writeFile } from 'node:fs/promises'
import { stableVersionPattern } from '../src/lib/changelog.ts'

const manifest = new URL('../package.json', import.meta.url)
const { version } = JSON.parse(await readFile(manifest, 'utf8'))

// Prereleases do not replace the latest stable release in the README.
if (stableVersionPattern.test(version)) {
  const readmeFile = new URL('../README.md', import.meta.url)
  const readme = await readFile(readmeFile, 'utf8')
  const latestBadge =
    /^(\[!\[Latest\]\(https:\/\/img\.shields\.io\/badge\/Latest-)v\d+\.\d+\.\d+(?=-)/m
  if (!latestBadge.test(readme)) throw new Error('Latest release badge is missing from README.md.')

  const updated = readme.replace(latestBadge, `$1v${version}`)
  if (updated !== readme) await writeFile(readmeFile, updated)
}
