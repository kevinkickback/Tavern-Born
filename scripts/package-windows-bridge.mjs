import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Arch, build, Platform } from 'electron-builder'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const npm = process.env.npm_execpath
if (process.platform !== 'win32' || process.arch !== 'x64' || !npm || process.argv.length !== 3) {
  throw new Error(
    'Run npm run package:windows-bridge -- <built Tauri receiver.exe> on Windows x64.',
  )
}

const source = await realpath(resolve(process.argv[2]))
const receiverName = 'tavern-born-tauri-preview.exe'
if (
  source.startsWith('\\') ||
  !source.toLowerCase().endsWith(`\\${receiverName}`) ||
  !(await stat(source)).isFile()
) {
  throw new Error(`Select the standalone Windows build named ${receiverName}.`)
}
const scratch = join(root, '.tmp')
await mkdir(scratch, { recursive: true })
const work = await mkdtemp(join(scratch, 'windows-bridge-'))
const receiver = join(work, receiverName)
await copyFile(source, receiver)

async function digest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

function runNpm(args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [npm, ...args], { cwd: root, env, stdio: 'inherit' })
    child.once('error', reject)
    child.once('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`npm ${args.join(' ')} exited with code ${code}.`))
    })
  })
}

const sha256 = await digest(receiver)
await runNpm(['run', 'build'], { ...process.env, TAVERN_BORN_BUILD_BRIDGE_SHA256: sha256 })
await runNpm(['run', 'check:bundle', '--', '--require-srd', '--windows-bridge'])
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const output = join(work, 'package')
await build({
  projectDir: root,
  targets: Platform.WINDOWS.createTarget('dir', Arch.x64),
  publish: 'never',
  config: {
    ...manifest.build,
    electronDist: join(root, 'node_modules', 'electron', 'dist'),
    directories: { ...manifest.build.directories, output },
    extraResources: [
      ...manifest.build.extraResources,
      { from: receiver, to: `tauri-migration/${receiverName}` },
    ],
  },
})

const packaged = join(output, 'win-unpacked')
if ((await digest(join(packaged, 'resources', 'tauri-migration', receiverName))) !== sha256) {
  throw new Error('The packaged receiver did not match the embedded bridge digest.')
}
console.log(`Windows bridge package: ${packaged}`)
