import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createPackage } from '@electron/asar'
import { build } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))

export async function buildDebianReader() {
  const scratch = join(root, '.tmp')
  await mkdir(scratch, { recursive: true })
  const work = await mkdtemp(join(scratch, 'debian-reader-'))
  const application = join(work, 'app')
  await build({
    configFile: false,
    root,
    publicDir: false,
    resolve: { alias: { '@': join(root, 'src') } },
    build: {
      outDir: application,
      target: 'node24',
      minify: false,
      lib: {
        entry: join(root, 'electron/debianMigrationReader.ts'),
        formats: ['cjs'],
        fileName: () => 'main.cjs',
      },
      rollupOptions: { external: [/^node:/, 'electron'] },
    },
  })
  const { name, version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  await writeFile(
    join(application, 'package.json'),
    JSON.stringify({ name, version, main: 'main.cjs', private: true }),
  )
  await writeFile(join(application, 'snapshot.html'), '<!doctype html><meta charset="utf-8">')
  const archive = join(work, 'legacy-reader.asar')
  await createPackage(application, archive)
  return archive
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(`Debian migration reader: ${await buildDebianReader()}`)
}
