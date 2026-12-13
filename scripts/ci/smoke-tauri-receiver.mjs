import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { fstatSync } from 'node:fs'
import {
  access,
  constants,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const [argument, backupPath, source, captureReport, phase, initialStagePath, ...extra] =
  process.argv.slice(2)
const { GITHUB_ACTIONS, RUNNER_ENVIRONMENT, RUNNER_TEMP } = process.env
assert(
  GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted',
  'The receiver smoke test requires a disposable GitHub-hosted runner.',
)
assert(process.platform === 'darwin' || process.platform === 'linux')
assert(argument && !extra.length && RUNNER_TEMP && isAbsolute(RUNNER_TEMP))
assert(source === undefined || (source === '--held-source' && backupPath))
assert(captureReport === undefined || (process.platform === 'darwin' && source === '--held-source'))
assert(
  phase === undefined ||
    (captureReport &&
      initialStagePath &&
      isAbsolute(initialStagePath) &&
      (phase === 'prepare-only' || phase === 'retry')),
)
const executable = resolve(argument)
await access(executable, constants.X_OK)

const fixture = fileURLToPath(new URL('../../tests/fixtures/equipment-e2e.tbc', import.meta.url))
const character = JSON.parse(await readFile(fixture, 'utf8'))
const transfer = backupPath
  ? JSON.parse(await readFile(backupPath, 'utf8')).payload
  : {
      kind: 'tavern-born-library-handoff',
      version: 1,
      id: randomUUID(),
      characters: [{ ...character, name: 'Packaged Tauri Receiver Hero' }],
      unsupportedCharacters: [],
    }
const { id } = transfer
assert.match(id, /^[a-f0-9-]{36}$/)

function frame(bytes) {
  const header = Buffer.alloc(4)
  header.writeUInt32BE(bytes.length)
  return Buffer.concat([header, bytes])
}

function runReceiver(bytes, env, mode, receipt, application = executable, promotion) {
  const digest = createHash('sha256').update(bytes).digest('hex')
  const isOpen = mode === 'receive'
  const realSource = source === '--held-source' && !isOpen
  const retainSource = realSource || promotion !== undefined
  const openReceipt = `TAVERN_BORN_HANDOFF_V1 ${id} ${digest}\n`
  return new Promise((resolve, reject) => {
    const flag = mode === 'publish' ? '--publish-electron-appimage' : `--${mode}-electron-profile`
    const child = spawn(
      application,
      retainSource ? [flag, '--retain-electron-source-fd'] : [flag],
      {
        env,
        detached: true,
        stdio: retainSource
          ? ['pipe', 'pipe', 'inherit', realSource ? 3 : 'pipe']
          : ['pipe', 'pipe', 'inherit'],
      },
    )
    let output = ''
    let handledReady = false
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
      } else if (isOpen && output === openReceipt) {
        stop()
      } else if (promotion && !handledReady && output.includes('\n')) {
        const ready = new RegExp(
          `^TAVERN_BORN_HANDOFF_READY_V1 ${id} ${digest} ${promotion.revision} ([0-9a-f-]{36})\\n$`,
        )
        const challenge = ready.exec(output)?.[1]
        if (!challenge) {
          failure = new Error(`The packaged receiver sent an invalid readiness receipt: ${output}`)
          stop()
          return
        }
        output = ''
        handledReady = true
        if (promotion.action === 'close-input') {
          child.stdin.end()
          return
        }
        const grant = frame(
          Buffer.from(
            `TAVERN_BORN_HANDOFF_GRANT_V1 ${promotion.action === 'wrong-grant' ? randomUUID() : challenge}`,
          ),
        )
        if (promotion.action === 'lose-source') {
          const peer = child.stdio[3]
          peer.once('close', () => child.stdin.end(grant))
          peer.destroy()
        } else {
          child.stdin.end(grant)
        }
      }
    })
    child.once('close', (code, signal) => {
      clearTimeout(timer)
      stop()
      if (retainSource && !realSource) child.stdio[3].destroy()
      if (failure) reject(failure)
      else if (receipt === undefined && code === 1 && output === '' && (!promotion || handledReady))
        resolve()
      else if (isOpen && signal === 'SIGKILL' && output === openReceipt && receipt === true)
        resolve()
      else if (!isOpen && code === 0 && receipt instanceof RegExp && receipt.test(output)) {
        resolve(output.trimEnd())
      } else reject(new Error(`Unexpected receiver exit (${code ?? signal}), receipt: ${output}`))
    })
    if (promotion) child.stdin.write(frame(bytes))
    else child.stdin.end(frame(bytes))
  })
}

async function checkLinuxLease(env, frame) {
  const root = join(env.XDG_DATA_HOME, 'com.tavernborn.app')
  await mkdir(root, { recursive: true })
  const lease = join(root, 'desktop-profile.lock')
  await writeFile(lease, '', { mode: 0o600, flag: 'wx' })
  const holder = spawn(
    'flock',
    [
      '--exclusive',
      lease,
      process.execPath,
      '-e',
      'process.stdout.write("held\\n"); process.stdin.resume()',
    ],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  )
  const closed = once(holder, 'close')
  try {
    const [output] = await Promise.race([
      once(holder.stdout, 'data', { signal: AbortSignal.timeout(10_000) }),
      closed.then(() => {
        throw new Error('Could not reserve the test profile lock.')
      }),
    ])
    assert.equal(output.toString(), 'held\n')
    await runReceiver(frame, env, 'probe')
  } finally {
    holder.stdin.end()
    await closed
  }
}

async function prepareCapturedMacLibrary() {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const { outputFiles } = await build({
    entryPoints: [join(root, 'scripts', 'ci', 'prepare-posix-migration.ts')],
    alias: { '@': join(root, 'src') },
    define: { 'import.meta.env': '{}' },
    plugins: [
      {
        name: 'migration-snapshot',
        setup(builder) {
          builder.onResolve({ filter: /profileHandoffSnapshot\.js\?raw$/ }, (args) => ({
            path: resolve(args.resolveDir, args.path.slice(0, -4)),
            namespace: 'snapshot-source',
          }))
          builder.onLoad({ filter: /.*/, namespace: 'snapshot-source' }, async (args) => ({
            contents: await readFile(args.path, 'utf8'),
            loader: 'text',
          }))
        },
      },
    ],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  })
  const module = Buffer.from(outputFiles[0].contents).toString('base64')
  const { findPosixLegacySourceProfile, prepareHeldPosixLibrary } = await import(
    `data:text/javascript;base64,${module}`
  )
  const sourceProfile = findPosixLegacySourceProfile(dirname(dirname(dirname(backupPath))))
  return prepareHeldPosixLibrary(executable, sourceProfile, {
    bytes: await readFile(captureReport, 'utf8'),
    control: 3,
    requireRunning() {
      const fd = fstatSync(3)
      assert(fd.isSocket() || fd.isFIFO())
    },
  })
}

async function exerciseTransfer(env) {
  const original = Buffer.from(JSON.stringify(transfer))
  const conflict = Buffer.from(
    JSON.stringify({
      ...transfer,
      characters: transfer.characters.map((entry) => ({
        ...entry,
        name: 'Conflicting Tauri Receiver Hero',
      })),
    }),
  )
  const empty = Buffer.from('{}')
  const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
  if (process.platform === 'linux') await checkLinuxLease(env, empty)
  const revisionPattern = '[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}'
  let initialStage
  if (phase === 'retry') {
    initialStage = JSON.parse(await readFile(initialStagePath, 'utf8'))
    assert.match(initialStage.id, new RegExp(`^${revisionPattern}$`))
    assert.match(initialStage.revision, new RegExp(`^${revisionPattern}$`))
    assert.match(initialStage.digest, /^[a-f0-9]{64}$/)
    assert.notEqual(initialStage.id, id)
  }
  const initialReceipt = initialStage
    ? `${initialStage.id} ${initialStage.digest} ${initialStage.revision}`
    : 'empty'
  await runReceiver(
    empty,
    env,
    'probe',
    new RegExp(`^TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${hash(empty)} ${initialReceipt}\\n$`),
  )
  const originalDigest = hash(original)
  const prepared = captureReport ? await prepareCapturedMacLibrary() : null
  if (phase === 'prepare-only') {
    assert(prepared)
    await writeFile(
      initialStagePath,
      JSON.stringify({ id, digest: originalDigest, revision: prepared.revision }),
      { flag: 'wx', mode: 0o600 },
    )
    console.log('The released Electron save was cold-verified and left staged without promotion.')
    return
  }
  let revision = prepared?.revision
  if (!prepared) {
    const staged = await runReceiver(
      original,
      env,
      'stage',
      new RegExp(
        `^TAVERN_BORN_POSIX_HANDOFF_STAGE_V1 ${id} ${originalDigest} ${revisionPattern}\\n$`,
      ),
    )
    revision = staged.split(' ').at(-1)
  }
  assert(revision)
  if (initialStage) assert.notEqual(revision, initialStage.revision)
  await runReceiver(conflict, env, 'stage')
  const verification = Buffer.from(
    JSON.stringify({
      revision,
      payload: JSON.parse(original),
      expectedDigest: originalDigest,
    }),
  )
  if (!prepared)
    await runReceiver(
      verification,
      env,
      'verify',
      new RegExp(
        `^TAVERN_BORN_POSIX_HANDOFF_VERIFY_V1 ${id} ${hash(verification)} ${revision}\\n$`,
      ),
    )
  let completedApp = executable
  if (process.platform === 'linux' && executable.endsWith('.AppImage')) {
    const image = await readFile(executable)
    const imageSha256 = hash(image)
    const request = (appImageSha256, proof = JSON.parse(verification)) =>
      Buffer.from(
        JSON.stringify({
          appImageSha256,
          verification: proof,
        }),
      )
    const installed = join(env.XDG_DATA_HOME, 'tavern-born', 'Tavern-Born.AppImage')
    await runReceiver(request(imageSha256, { revision, payload: transfer }), env, 'publish')
    await assert.rejects(access(installed), { code: 'ENOENT' })
    await runReceiver(
      request(imageSha256, { ...JSON.parse(verification), revision: randomUUID() }),
      env,
      'publish',
    )
    await assert.rejects(access(installed), { code: 'ENOENT' })
    await runReceiver(request('0'.repeat(64)), env, 'publish')
    await assert.rejects(access(installed), { code: 'ENOENT' })
    const unrelatedImage = Buffer.concat([image.subarray(0, 11), Buffer.from('independent image')])
    await writeFile(installed, unrelatedImage, { flag: 'wx', mode: 0o700 })
    await runReceiver(request(imageSha256), env, 'publish')
    await access(installed, constants.X_OK)
    assert.deepEqual(await readFile(installed), unrelatedImage)
    await unlink(installed)
    const published = new RegExp(
      `^TAVERN_BORN_LINUX_HANDOFF_PUBLISH_V1 ${id} ${hash(verification)} ${revision} ${imageSha256}\\n$`,
    )
    await runReceiver(request(imageSha256), env, 'publish', published)
    await runReceiver(request(imageSha256), env, 'publish', published)
    await access(installed, constants.X_OK)
    assert.equal(hash(await readFile(installed)), imageSha256)
    completedApp = installed
  }
  if (!source) {
    await runReceiver(verification, env, 'promote', undefined, completedApp)
    await runReceiver(verification, env, 'promote', undefined, completedApp, {
      revision,
      action: 'lose-source',
    })
  }
  await runReceiver(verification, env, 'promote', undefined, completedApp, {
    revision,
    action: 'wrong-grant',
  })
  await runReceiver(verification, env, 'promote', undefined, completedApp, {
    revision,
    action: 'close-input',
  })
  // A rejected promotion still probes as staged from a fresh receiver.
  await runReceiver(
    empty,
    env,
    'probe',
    new RegExp(
      `^TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${hash(empty)} ${id} ${originalDigest} ${revision}\\n$`,
    ),
    completedApp,
  )
  if (prepared) await prepared.promote(completedApp)
  else
    await runReceiver(
      verification,
      env,
      'promote',
      new RegExp(
        `^TAVERN_BORN_POSIX_HANDOFF_COMMIT_V1 ${id} ${hash(verification)} ${revision}\\n$`,
      ),
      completedApp,
      { revision },
    )
  if (initialStage) {
    // A staged receipt would still answer the ordinary probe. The separate
    // verifier checks the committed rows from disk before any import replay.
    await runReceiver(empty, env, 'probe', undefined, completedApp)
    await runReceiver(
      verification,
      env,
      'verify',
      new RegExp(
        `^TAVERN_BORN_POSIX_HANDOFF_VERIFY_V1 ${id} ${hash(verification)} ${revision}\\n$`,
      ),
      completedApp,
    )
  }
  await runReceiver(original, env, 'receive', true, completedApp)
  console.log(
    'The packaged receiver staged the library, declined a conflicting transfer, verified a cold reopen, and opened the committed receipt.',
  )
}

const scratch = await realpath(RUNNER_TEMP)
const profile = await mkdtemp(join(scratch, 'tavern-born-tauri-receiver-'))
try {
  await exerciseTransfer({
    ...process.env,
    // Keep Linux WebKit and AppImage extraction in this disposable directory.
    ...(process.platform === 'linux' && { TMPDIR: profile }),
    XDG_CACHE_HOME: join(profile, 'cache'),
    XDG_CONFIG_HOME: join(profile, 'config'),
    XDG_DATA_HOME: join(profile, 'data'),
  })
} finally {
  const owned = await realpath(profile)
  assert.equal(dirname(owned), scratch)
  await rm(owned, { recursive: true, force: true })
}
