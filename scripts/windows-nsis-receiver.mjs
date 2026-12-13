import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { join } from 'node:path'

export async function readWindowsSetupReceiver(installer, consume) {
  const defaultExtractor = join(process.env.ProgramFiles ?? 'C:\\Program Files', '7-Zip', '7z.exe')
  const extractor = await access(defaultExtractor).then(
    () => defaultExtractor,
    () => '7z.exe',
  )
  const child = spawn(extractor, ['x', '-tNsis', '-so', '-bse0', installer, 'Tavern-Born.exe'], {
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
      else
        reject(launchError ?? new Error('7-Zip could not extract the native receiver from Setup.'))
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
