import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'

const localSettings = '.env.tauri.local'
if (existsSync(localSettings)) process.loadEnvFile(localSettings)

if (process.argv[2] === '--unsigned-macos-candidate') {
  process.argv.splice(2, 1)
  // Tauri can prefer these credentials over the candidate's ad-hoc identity
  // and upload the build to Apple for notarization.
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('APPLE_')) delete process.env[key]
  }
}

const rustRoot = process.env.TAVERN_BORN_RUST_ROOT
if (rustRoot) {
  const cargoHome = resolve(rustRoot, 'cargo')
  const cargoBin = join(cargoHome, 'bin')
  const cargo = join(cargoBin, process.platform === 'win32' ? 'cargo.exe' : 'cargo')
  if (!existsSync(cargo)) {
    console.error(`Tauri could not find Cargo at ${cargo}. Check TAVERN_BORN_RUST_ROOT.`)
    process.exit(1)
  }

  process.env.CARGO_HOME = cargoHome
  process.env.RUSTUP_HOME = resolve(rustRoot, 'rustup')
  process.env.PATH = process.env.PATH ? [cargoBin, process.env.PATH].join(delimiter) : cargoBin
}

if (process.argv[2] === '--print-cargo-target-directory') {
  const metadata = execFileSync(
    'cargo',
    ['metadata', '--no-deps', '--format-version', '1', '--locked'],
    { cwd: 'src-tauri', encoding: 'utf8' },
  )
  console.log(JSON.stringify(JSON.parse(metadata).target_directory))
  process.exit(0)
}

await import('@tauri-apps/cli/tauri.js')
