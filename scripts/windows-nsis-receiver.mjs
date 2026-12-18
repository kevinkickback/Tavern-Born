import { execFile, spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

export function readWindowsSetupReceiver(installer, consume) {
  return readWindowsNsisEntry(installer, 'Tavern-Born.exe', consume)
}

function windowsExtractor() {
  const path = join(process.env.ProgramFiles ?? 'C:\\Program Files', '7-Zip', '7z.exe')
  return access(path).then(
    () => path,
    () => '7z.exe',
  )
}

export async function listWindowsNsisEntries(installer) {
  const extractor = await windowsExtractor()
  const { stdout } = await promisify(execFile)(extractor, ['l', '-slt', '-tNsis', installer], {
    timeout: 60_000,
    maxBuffer: 256 * 1024,
    windowsHide: true,
  })
  const entries = stdout.split(/^----------\r?$/m)
  if (entries.length !== 2) throw new Error('Could not read the native Setup inventory.')
  return [...entries[1].matchAll(/^Path = ([^\r\n]+)\r?$/gm)].map((match) => match[1])
}

export async function requireReceiverlessWindowsSetup(installer, stockInstaller) {
  const [stockEntries, entries] = await Promise.all(
    [stockInstaller, installer].map(listWindowsNsisEntries),
  )
  const expected = stockEntries.filter((name) => name !== 'Tavern-Born.exe').sort()
  if (
    expected.length !== stockEntries.length - 1 ||
    entries.sort().join('\n') !== expected.join('\n')
  ) {
    throw new Error('The thin installer must omit only the native receiver.')
  }
}

export async function readWindowsNsisEntry(installer, entry, consume) {
  const extractor = await windowsExtractor()
  const child = spawn(extractor, ['x', '-tNsis', '-so', '-bse0', '-spd', installer, entry], {
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 60_000,
    windowsHide: true,
  })
  const completion = new Promise((resolve, reject) => {
    let launchError
    child.once('error', (error) => {
      launchError = error
    })
    child.once('close', (code) => {
      if (code === 0) resolve()
      else reject(launchError ?? new Error(`7-Zip could not extract ${entry} from Setup.`))
    })
  })
  try {
    const [result] = await Promise.all([consume(child.stdout), completion])
    return result
  } catch (error) {
    child.kill()
    await completion.catch(() => undefined)
    throw error
  }
}
