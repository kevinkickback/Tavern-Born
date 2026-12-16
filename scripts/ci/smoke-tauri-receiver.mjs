import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, fstatSync } from 'node:fs'
import {
  access,
  constants,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { build } from 'esbuild'

const run = promisify(execFile)

const [
  argument,
  backupPath,
  source,
  captureReport,
  phase,
  initialStagePath,
  releasedMac,
  ...extra
] = process.argv.slice(2)
const { GITHUB_ACTIONS, RUNNER_ENVIRONMENT, RUNNER_TEMP } = process.env
assert(
  GITHUB_ACTIONS === 'true' && RUNNER_ENVIRONMENT === 'github-hosted',
  'The receiver smoke test requires a disposable GitHub-hosted runner.',
)
assert(process.platform === 'darwin' || process.platform === 'linux')
assert(argument && !extra.length && RUNNER_TEMP && isAbsolute(RUNNER_TEMP))
assert(source === undefined || (source === '--held-source' && backupPath))
assert(captureReport === undefined || (process.platform === 'darwin' && source === '--held-source'))
assert(Boolean(phase) === Boolean(releasedMac))
assert(
  phase === undefined ||
    (captureReport &&
      initialStagePath &&
      isAbsolute(initialStagePath) &&
      (phase === 'prepare-only' || phase === 'retry')),
)
const executable = await realpath(resolve(argument))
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
  const digest = createHash('sha256')
    .update(promotion?.verification ?? bytes)
    .digest('hex')
  const isOpen = mode === 'receive'
  const realSource = source === '--held-source' && !isOpen
  const retainSource =
    realSource || promotion !== undefined || (process.platform === 'darwin' && mode === 'stage')
  const expectedError = promotion?.expectedError
  const stderr = expectedError ? 'pipe' : 'inherit'
  const openReceipt = `TAVERN_BORN_HANDOFF_V1 ${id} ${digest}\n`
  return new Promise((resolve, reject) => {
    const publishFlags = {
      publish: '--publish-electron-appimage',
      'publish-mac': '--publish-electron-macos-bundle',
    }
    const flag = publishFlags[mode] ?? `--${mode}-electron-profile`
    const child = spawn(
      application,
      retainSource ? [flag, '--retain-electron-source-fd'] : [flag],
      {
        env,
        detached: true,
        stdio: retainSource
          ? ['pipe', 'pipe', stderr, realSource ? 3 : 'pipe']
          : ['pipe', 'pipe', stderr],
      },
    )
    let output = ''
    let diagnostic = ''
    let sawExpectedError = !expectedError
    if (expectedError) {
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk) => {
        diagnostic = (diagnostic + chunk).slice(-4096)
        sawExpectedError ||= diagnostic.includes(expectedError)
      })
      child.stderr.pipe(process.stderr, { end: false })
    }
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
        try {
          promotion.beforeGrant?.()
        } catch (error) {
          failure = error
          stop()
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
      else if (
        receipt === undefined &&
        code === 1 &&
        output === '' &&
        sawExpectedError &&
        (!promotion || handledReady)
      )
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

async function capturedMacLibrary(stage) {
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
  const {
    findPosixLegacySourceProfile,
    prepareHeldPosixLibrary,
    resumeHeldMacPublication,
    inspectMacBundlePublication,
    findMacBundlePublication,
    stageMacBundleUpgrade,
  } = await import(`data:text/javascript;base64,${module}`)
  const sourceProfile = findPosixLegacySourceProfile(dirname(dirname(dirname(backupPath))))
  const held = {
    bytes: await readFile(captureReport, 'utf8'),
    control: 3,
    requireRunning() {
      const fd = fstatSync(3)
      assert(fd.isSocket() || fd.isFIFO())
    },
  }
  const prepared = stage
    ? await prepareHeldPosixLibrary(executable, sourceProfile, held)
    : undefined
  const unavailable = new Proxy(
    {},
    {
      get() {
        throw new Error('A published update must not reopen the Electron source.')
      },
    },
  )
  return {
    ...prepared,
    inspectMacBundle: inspectMacBundlePublication,
    findMacBundle: findMacBundlePublication,
    stageMacBundle: stageMacBundleUpgrade,
    resumeMacBundle: (receiver, bundles, nativeExecutableSha256) =>
      resumeHeldMacPublication(receiver, sourceProfile, held, bundles, nativeExecutableSha256),
    reopenPublishedMacBundle: (receiver, bundles, nativeExecutableSha256) =>
      resumeHeldMacPublication(receiver, unavailable, unavailable, bundles, nativeExecutableSha256),
  }
}

async function recordDeniedMacBundleExchange(prepared, scratch, verification, env) {
  const original = join(scratch, 'Tavern-Born.app')
  const renderer = 'Contents/Resources/app.asar'
  const oldBundle = dirname(dirname(dirname(releasedMac)))
  const newBundle = dirname(dirname(dirname(executable)))
  await run('/usr/bin/ditto', [oldBundle, original])
  const oldRenderer = createHash('sha256')
    .update(await readFile(join(oldBundle, renderer)))
    .digest('hex')
  const nativeExecutable = createHash('sha256')
    .update(await readFile(executable))
    .digest('hex')
  const inode = async (path) => (await lstat(path, { bigint: true })).ino.toString()
  const originalInode = await inode(original)
  const originalFiles = (await readdir(scratch)).sort()
  await run('/bin/chmod', ['+a', 'group:everyone allow search,directory_inherit', scratch])
  try {
    await assert.rejects(
      prepared.stageMacBundle(original, newBundle, oldRenderer, nativeExecutable),
      /unsupported access control list/,
    )
  } finally {
    await run('/bin/chmod', ['-N', scratch])
  }
  await assert.rejects(
    prepared.stageMacBundle(original, newBundle, '0'.repeat(64), nativeExecutable),
    /did not match the expected SHA-256/,
  )
  await assert.rejects(
    prepared.stageMacBundle(original, newBundle, oldRenderer, '0'.repeat(64)),
    /did not match the expected SHA-256/,
  )
  const damaged = join(scratch, 'damaged-candidate')
  const damagedBundle = join(damaged, 'Tavern-Born.app')
  await mkdir(damaged, { mode: 0o700 })
  try {
    await run('/usr/bin/ditto', [newBundle, damagedBundle])
    const info = join(damagedBundle, 'Contents/Info.plist')
    await writeFile(info, Buffer.concat([await readFile(info), Buffer.from('\n')]))
    await assert.rejects(
      prepared.stageMacBundle(original, damagedBundle, oldRenderer, nativeExecutable),
      /Command failed: \/usr\/bin\/codesign/,
    )
  } finally {
    await rm(damaged, { recursive: true, force: true })
  }
  assert.deepEqual((await readdir(scratch)).sort(), originalFiles)
  const {
    staging,
    receiver: stagedReceiver,
    bundles,
  } = await prepared.stageMacBundle(original, newBundle, oldRenderer, nativeExecutable)
  const replacement = join(staging, 'Tavern-Born.app')
  const { electronInode, nativeInode } = bundles
  assert.equal(electronInode, originalInode)
  const proof = JSON.parse(verification)
  assert.equal(await prepared.findMacBundle(original, [oldRenderer], nativeExecutable), undefined)
  await assert.rejects(
    prepared.publishMacBundle(stagedReceiver, { ...bundles, electronInode: '0' }, nativeExecutable),
  )
  await assert.rejects(
    prepared.publishMacBundle(
      stagedReceiver,
      { ...bundles, electronRendererSha256: '0'.repeat(64) },
      nativeExecutable,
    ),
  )
  await runReceiver(
    Buffer.from(JSON.stringify({ ...bundles, verification: proof })),
    env,
    'publish-mac',
    undefined,
    stagedReceiver,
    { revision: prepared.revision, verification, action: 'close-input' },
  )
  assert.equal(await inode(original), electronInode)
  assert.equal(await inode(replacement), nativeInode)
  const pending = await prepared.findMacBundle(original, [oldRenderer], nativeExecutable)
  assert.equal(pending.receiver, stagedReceiver)
  assert.equal(pending.state.published, false)
  assert.equal(pending.state.executable, stagedReceiver)
  const originalRenderer = join(original, renderer)
  const savedRenderer = join(scratch, 'temporarily-detached-renderer')
  await rename(originalRenderer, savedRenderer)
  try {
    await writeFile(originalRenderer, 'Unrelated Electron renderer', { flag: 'wx' })
    await assert.rejects(
      prepared.findMacBundle(original, [oldRenderer], nativeExecutable),
      /did not match the expected SHA-256/,
    )
  } finally {
    await rename(savedRenderer, originalRenderer)
  }
  const probe = Buffer.from('{}')
  const probeHash = createHash('sha256').update(probe).digest('hex')
  const intent = join(staging, 'bundle-swap.json')
  const intentInode = await inode(intent)
  const intentBytes = await readFile(intent)
  assert.deepEqual(JSON.parse(intentBytes), {
    version: 2,
    ...bundles,
  })
  const wrongCase = join(scratch, '.tavern-born-upgrade-AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA')
  await rename(staging, wrongCase)
  try {
    assert.equal(await prepared.findMacBundle(original, [oldRenderer], nativeExecutable), undefined)
  } finally {
    await rename(wrongCase, staging)
  }
  await run('/bin/chmod', ['+a', 'group:everyone allow search', staging])
  try {
    await assert.rejects(
      prepared.findMacBundle(original, [oldRenderer], nativeExecutable),
      /unsupported access control list/,
    )
  } finally {
    await run('/bin/chmod', ['-N', staging])
  }
  const duplicate = join(scratch, `.tavern-born-upgrade-${randomUUID()}`)
  await mkdir(duplicate, { mode: 0o700 })
  try {
    await writeFile(join(duplicate, 'bundle-swap.json'), intentBytes, { flag: 'wx', mode: 0o600 })
    await assert.rejects(
      prepared.findMacBundle(original, [oldRenderer], nativeExecutable),
      /single matching replacement record/,
    )
  } finally {
    await rm(duplicate, { recursive: true, force: true })
  }
  await runReceiver(
    probe,
    env,
    'probe',
    new RegExp(
      `^TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${probeHash} ${id} ${proof.expectedDigest} ${prepared.revision}\\n$`,
    ),
    stagedReceiver,
  )
  // Deny the directory exchange after admission. The verified library must
  // stay staged until a retry actually places the app.
  try {
    await runReceiver(
      Buffer.from(JSON.stringify({ ...bundles, verification: proof })),
      env,
      'publish-mac',
      undefined,
      stagedReceiver,
      {
        revision: prepared.revision,
        verification,
        beforeGrant: () => chmodSync(scratch, 0o500),
        expectedError: 'The macOS installer could not complete the bundle exchange:',
      },
    )
  } finally {
    chmodSync(scratch, 0o700)
  }
  assert.equal(await inode(original), electronInode)
  assert.equal(await inode(replacement), nativeInode)
  await runReceiver(
    probe,
    env,
    'probe',
    new RegExp(
      `^TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${probeHash} ${id} ${proof.expectedDigest} ${prepared.revision}\\n$`,
    ),
    stagedReceiver,
  )
  const resumeProbe = Buffer.from('{"resume":true}')
  const resumeHash = createHash('sha256').update(resumeProbe).digest('hex')
  await runReceiver(
    resumeProbe,
    env,
    'probe',
    new RegExp(
      `^TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${resumeHash} ${id} ${proof.expectedDigest} ${prepared.revision}\\n$`,
    ),
    stagedReceiver,
  )
  await assert.rejects(
    prepared.resumeMacBundle(stagedReceiver, bundles, '0'.repeat(64)),
    /copied Tauri executable did not match/,
  )
  return { workspace: scratch, intentInode, intentDigest: hash(intentBytes) }
}

async function resumeMacBundleAfterSourceEdit(prepared, earlier, expectedDigest, env) {
  const { workspace, intentInode, intentDigest } = earlier.publication
  const scratch = await realpath(workspace)
  assert.equal(dirname(scratch), dirname(initialStagePath))
  const original = join(scratch, 'Tavern-Born.app')
  const binary = 'Contents/MacOS/Tavern-Born'
  const renderer = 'Contents/Resources/app.asar'
  const oldRenderer = hash(await readFile(join(dirname(dirname(dirname(releasedMac))), renderer)))
  const nativeExecutable = hash(await readFile(executable))
  const inode = async (path) => (await lstat(path, { bigint: true })).ino.toString()
  const pending = await prepared.findMacBundle(original, [oldRenderer], nativeExecutable)
  assert(pending && !pending.state.published)
  const { bundles, receiver: stagedReceiver } = pending
  const { electronInode, nativeInode } = bundles
  const replacement = dirname(dirname(dirname(stagedReceiver)))
  const staging = dirname(replacement)
  const intent = join(staging, 'bundle-swap.json')
  assert.equal(await inode(intent), intentInode)
  assert.equal(hash(await readFile(intent)), intentDigest)
  assert.equal(await inode(original), electronInode)
  assert.equal(await inode(replacement), nativeInode)
  assert.equal(dirname(earlier.backupPath), dirname(backupPath))
  const { payload: older } = JSON.parse(await readFile(earlier.backupPath, 'utf8'))
  assert.equal(older.id, earlier.id)
  assert.equal(hash(JSON.stringify(older)), earlier.digest)
  assert.notEqual(earlier.digest, expectedDigest)
  const oldProbe = Buffer.from('{}')
  await runReceiver(
    oldProbe,
    env,
    'probe',
    new RegExp(
      `^TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${hash(oldProbe)} ${earlier.id} ${earlier.digest} ${earlier.revision}\\n$`,
    ),
    stagedReceiver,
  )
  const installedReceiver = await prepared.resumeMacBundle(
    pending.receiver,
    pending.bundles,
    nativeExecutable,
  )
  assert.equal(installedReceiver, join(original, binary))
  const published = await prepared.inspectMacBundle(stagedReceiver, bundles, nativeExecutable)
  assert.equal(published.published, true)
  assert.equal(published.executable, installedReceiver)
  const rediscovered = await prepared.findMacBundle(original, [oldRenderer], nativeExecutable)
  assert.equal(rediscovered.receiver, stagedReceiver)
  assert.deepEqual(rediscovered.state, published)
  assert.equal(
    await prepared.reopenPublishedMacBundle(stagedReceiver, bundles, nativeExecutable),
    installedReceiver,
  )
  const keptExecutable = join(staging, 'temporarily-detached-electron')
  await rename(stagedReceiver, keptExecutable)
  try {
    await assert.rejects(prepared.inspectMacBundle(stagedReceiver, bundles, nativeExecutable), {
      code: 'ENOENT',
    })
  } finally {
    await rename(keptExecutable, stagedReceiver)
  }
  const archivedInfo = join(replacement, 'Contents/Info.plist')
  const savedInfo = await readFile(archivedInfo)
  try {
    await writeFile(
      archivedInfo,
      '<plist version="1.0"><dict><key>CFBundleIdentifier</key><array><string>com.tavernborn.app</string></array></dict></plist>',
    )
    await assert.rejects(
      prepared.inspectMacBundle(stagedReceiver, bundles, nativeExecutable),
      /Electron bundle identifier has changed/,
    )
  } finally {
    await writeFile(archivedInfo, savedInfo)
  }
  assert.equal(await inode(intent), intentInode)
  assert.equal(hash(await readFile(intent)), intentDigest)
  assert.equal(await inode(original), nativeInode)
  assert.equal(await inode(replacement), electronInode)
  const archivedRenderer = createHash('sha256')
    .update(await readFile(join(replacement, renderer)))
    .digest('hex')
  assert.equal(archivedRenderer, oldRenderer)
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', original])
  const committed = Buffer.from('{"committed":true}')
  const receipt = await runReceiver(
    committed,
    env,
    'probe',
    new RegExp(
      `^TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${hash(committed)} ${id} ${expectedDigest} [0-9a-f-]{36}\\n$`,
    ),
    installedReceiver,
  )
  const revision = receipt.split(' ').at(-1)
  assert.notEqual(revision, earlier.revision)
  console.log(
    'The macOS retry used the Electron save edited after the failed bundle exchange and kept the full Electron rollback.',
  )
  return { installedReceiver, revision }
}

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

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
  if (process.platform === 'linux') await checkLinuxLease(env, empty)
  if (process.platform === 'darwin') {
    await assert.rejects(run(executable, ['--receive-electron-profile'], { timeout: 10_000 }), {
      code: 1,
      stderr: /Use the macOS installer to transfer a legacy library/,
    })
    await assert.rejects(run(executable, ['--stage-electron-profile'], { timeout: 10_000 }), {
      code: 1,
      stderr: /must retain the Electron source while staging/,
    })
  }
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
  const verificationFor = (revision) =>
    Buffer.from(JSON.stringify({ revision, payload: transfer, expectedDigest: originalDigest }))
  if (phase === 'retry') {
    const prepared = await capturedMacLibrary(false)
    const { installedReceiver, revision } = await resumeMacBundleAfterSourceEdit(
      prepared,
      initialStage,
      originalDigest,
      env,
    )
    const verification = verificationFor(revision)
    // The ordinary staged probe fails after promotion. This separate cold
    // verification compares the installed records with the newly saved bytes.
    await runReceiver(empty, env, 'probe', undefined, installedReceiver)
    await runReceiver(
      verification,
      env,
      'verify',
      new RegExp(
        `^TAVERN_BORN_POSIX_HANDOFF_VERIFY_V1 ${id} ${hash(verification)} ${revision}\\n$`,
      ),
      installedReceiver,
    )
    return
  }
  const prepared = captureReport ? await capturedMacLibrary(true) : null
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
  await runReceiver(conflict, env, 'stage')
  const verification = verificationFor(revision)
  if (phase === 'prepare-only') {
    assert(prepared)
    await runReceiver(verification, env, 'promote', undefined, executable, {
      revision,
      action: 'wrong-grant',
    })
    await runReceiver(verification, env, 'promote', undefined, executable, {
      revision,
      action: 'close-input',
    })
    const workspace = await mkdtemp(join(dirname(initialStagePath), 'pending-mac-install-'))
    const publication = await recordDeniedMacBundleExchange(prepared, workspace, verification, env)
    await writeFile(
      initialStagePath,
      JSON.stringify({ id, digest: originalDigest, revision, backupPath, publication }),
      { flag: 'wx', mode: 0o600 },
    )
    console.log(
      'The released Electron save and bundle placement were verified before the exchange was interrupted.',
    )
    return
  }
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
  if (process.platform === 'darwin') {
    const committed = Buffer.from('{"committed":true}')
    await runReceiver(
      committed,
      env,
      'probe',
      new RegExp(
        `^TAVERN_BORN_POSIX_HANDOFF_PROBE_V1 ${hash(committed)} ${id} ${originalDigest} ${revision}\\n$`,
      ),
      completedApp,
    )
  } else {
    await runReceiver(original, env, 'receive', true, completedApp)
  }
  console.log(
    'The packaged receiver staged the library, declined a conflicting transfer, and confirmed the committed receipt in a fresh process.',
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
