import { existsSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'

const localSettings = '.env.tauri.local'
if (existsSync(localSettings)) process.loadEnvFile(localSettings)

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

await import('@tauri-apps/cli/tauri.js')
