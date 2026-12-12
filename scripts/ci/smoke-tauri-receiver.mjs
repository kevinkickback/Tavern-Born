import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { access, constants, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [argument, ...extra] = process.argv.slice(2)
const { GITHUB_ACTIONS, RUNNER_ENVIRONMENT, RUNNER_TEMP } = process.env
assert(
  GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted',
  'The receiver smoke test requires a disposable GitHub-hosted runner.',
)
assert(process.platform === 'darwin' || process.platform === 'linux')
assert(argument && !extra.length && RUNNER_TEMP && isAbsolute(RUNNER_TEMP))
const executable = resolve(argument)
await access(executable, constants.X_OK)

const fixture = fileURLToPath(new URL('../../tests/fixtures/equipment-e2e.tbc', import.meta.url))
const character = JSON.parse(await readFile(fixture, 'utf8'))
const id = randomUUID()
const payload = (name) =>
  Buffer.from(
    JSON.stringify({
      kind: 'tavern-born-library-handoff',
      version: 1,
      id,
      characters: [{ ...character, name }],
      unsupportedCharacters: [],
    }),
  )

function runReceiver(bytes, env, shouldAccept) {
  const header = Buffer.alloc(4)
  header.writeUInt32BE(bytes.length)
  const digest = createHash('sha256').update(bytes).digest('hex')
  const expected = `TAVERN_BORN_HANDOFF_V1 ${id} ${digest}\n`
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['--receive-electron-profile'], {
      env,
      detached: true,
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    let output = ''
    let failure
    function stop() {
      if (!child.pid) return
      try {
        // This process group belongs to our detached package launch.
        process.kill(-child.pid, 'SIGKILL')
      } catch (error) {
        if (error.code !== 'ESRCH') failure ??= error
      }
    }
    const timer = setTimeout(() => {
      failure = new Error('The packaged receiver did not finish in time.')
      stop()
    }, 60_000)
    child.once('error', (error) => {
      failure = error
    })
    child.stdin.once('error', (error) => {
      failure ??= error
      stop()
    })
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      output += chunk
      if (output.length > 4096) {
        failure = new Error('The packaged receiver exceeded the receipt size limit.')
        stop()
      } else if (output === expected) {
        stop()
      }
    })
    child.once('close', (code, signal) => {
      clearTimeout(timer)
      stop()
      if (failure) reject(failure)
      else if (shouldAccept && signal === 'SIGKILL' && output === expected) resolve()
      else if (!shouldAccept && code === 1 && output === '') resolve()
      else reject(new Error(`Unexpected receiver exit (${code ?? signal}), receipt: ${output}`))
    })
    child.stdin.end(Buffer.concat([header, bytes]))
  })
}

const scratch = await realpath(RUNNER_TEMP)
const profile = await mkdtemp(join(scratch, 'tavern-born-tauri-receiver-'))
try {
  const env = {
    ...process.env,
    // Keep Linux WebKit and AppImage extraction in this disposable directory.
    ...(process.platform === 'linux' && { TMPDIR: profile }),
    XDG_CACHE_HOME: join(profile, 'cache'),
    XDG_CONFIG_HOME: join(profile, 'config'),
    XDG_DATA_HOME: join(profile, 'data'),
  }
  const original = payload('Packaged Tauri Receiver Hero')
  await runReceiver(original, env, true)
  await runReceiver(payload('Conflicting Tauri Receiver Hero'), env, false)
  await runReceiver(original, env, true)
  console.log(
    'The packaged receiver accepted, rejected a conflicting replay, and reopened the original transfer.',
  )
} finally {
  const owned = await realpath(profile)
  assert.equal(dirname(owned), scratch)
  await rm(owned, { recursive: true, force: true })
}
