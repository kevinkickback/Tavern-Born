import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { decodeUpdaterPublicKey } from './tauri-update-public-key.mjs'

const publisherName = 'Tavern-Born-Machine-Update.exe'
const manifestName = 'bridge-manifest.json'
const maxManifestBytes = 256 * 1024
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const isDigest = (value) => /^[a-f0-9]{64}$/.test(value ?? '')
const run = promisify(execFile)

async function readSmall(path, limit) {
  const file = await lstat(path)
  if (!file.isFile() || !file.size || file.size > limit) {
    throw new Error('Invalid or oversized Windows upgrade metadata.')
  }
  const bytes = await readFile(path)
  if (bytes.length !== file.size) throw new Error('Windows upgrade metadata changed while reading.')
  return bytes
}

async function inspectPayload(directory, version, source) {
  if (!(await lstat(directory)).isDirectory())
    throw new Error('The preflight artifact is not a directory.')
  const entries = await readdir(directory)
  const expected = [
    manifestName,
    'release-source.json',
    'Tavern-Born.exe',
    'tauri-setup.exe',
    publisherName,
  ]
  if (entries.length !== expected.length || entries.some((name) => !expected.includes(name))) {
    throw new Error('The unsigned Windows upgrade artifact has unexpected files.')
  }
  const provenance = JSON.parse(await readSmall(join(directory, 'release-source.json'), 1024))
  const manifestPath = join(directory, manifestName)
  const manifestBytes = await readSmall(manifestPath, maxManifestBytes)
  const bridgeManifestSha256 = sha256(manifestBytes)
  if (
    provenance.source !== source ||
    provenance.version !== version ||
    provenance.bridgeManifestSha256 !== bridgeManifestSha256
  ) {
    throw new Error('The unsigned Windows upgrade does not match the tested release build.')
  }
  const manifest = JSON.parse(manifestBytes)
  const expectedPublisher = manifest.machine_publisher
  if (
    manifest.version !== 5 ||
    !manifest.receiver ||
    Object.hasOwn(manifest, 'files') ||
    !manifest.installer ||
    Object.hasOwn(manifest, 'publisher_signature') ||
    !isDigest(expectedPublisher?.sha256) ||
    !Number.isSafeInteger(expectedPublisher?.bytes) ||
    expectedPublisher.bytes <= 0 ||
    expectedPublisher.bytes > 256 * 1024 * 1024
  ) {
    throw new Error('The release must begin with an unsigned paired native Windows package.')
  }
  const publisher = join(directory, publisherName)
  const info = await lstat(publisher)
  if (!info.isFile() || info.size !== expectedPublisher.bytes) {
    throw new Error('The shared Windows publisher has an unexpected size.')
  }
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(publisher)) hash.update(chunk)
  const publisherSha256 = hash.digest('hex')
  if (publisherSha256 !== expectedPublisher.sha256) {
    throw new Error('The shared Windows publisher differs from the tested package.')
  }
  return {
    publisher,
    manifest,
    manifestPath,
    binding: { source, version, bridgeManifestSha256, publisherSha256 },
  }
}

async function sign(payload, result) {
  const publicKey = decodeUpdaterPublicKey(process.env.TAVERN_BORN_UPDATER_PUBLIC_KEY)
  const {
    TAURI_SIGNING_PRIVATE_KEY: privateKey,
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password,
    ...safeEnv
  } = process.env
  if (!privateKey) throw new Error('The protected Windows publisher signing key is required.')
  const scratch = await mkdtemp(join(tmpdir(), 'tavern-born-publisher-sign-'))
  const signaturePath = `${payload.publisher}.sig`
  try {
    const tauri = fileURLToPath(
      new URL('../node_modules/@tauri-apps/cli/tauri.js', import.meta.url),
    )
    await run(
      process.execPath,
      [tauri, 'signer', 'sign', '--app-version', payload.binding.version, payload.publisher],
      {
        env: {
          ...safeEnv,
          TAURI_SIGNING_PRIVATE_KEY: privateKey,
          ...(password === undefined ? {} : { TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password }),
        },
        timeout: 120_000,
      },
    ).catch(() => {
      throw new Error('The protected signer could not sign the shared Windows publisher.')
    })
    const encoded = (await readSmall(signaturePath, 4096)).toString().trim()
    const raw = Buffer.from(encoded, 'base64')
    const comment = raw.toString().split(/\r?\n/)[2] ?? ''
    const [timestamp, file, version, ...extras] = comment.split('\t')
    if (
      raw.toString('base64') !== encoded ||
      !/^trusted comment: timestamp:\d+$/.test(timestamp) ||
      file !== `file:${publisherName}` ||
      version !== `version:${payload.binding.version}` ||
      extras.length
    ) {
      throw new Error(
        'The signature did not bind the expected shared publisher filename and version.',
      )
    }
    const publicPath = join(scratch, 'updater.pub')
    const rawPath = join(scratch, 'publisher.minisig')
    await writeFile(publicPath, publicKey, { flag: 'wx' })
    await writeFile(rawPath, raw, { flag: 'wx' })
    await run('minisign', ['-Vm', payload.publisher, '-p', publicPath, '-x', rawPath], {
      env: safeEnv,
      timeout: 120_000,
    }).catch(() => {
      throw new Error('The shared publisher signature does not match the release public key.')
    })
    const signatureSha256 = sha256(encoded)
    await mkdir(result)
    await writeFile(join(result, 'publisher.sig'), encoded, { flag: 'wx' })
    await writeFile(
      join(result, 'proof.json'),
      JSON.stringify({ ...payload.binding, signatureSha256 }),
      { flag: 'wx' },
    )
    console.log(signatureSha256)
  } finally {
    await rm(signaturePath, { force: true })
    await rm(scratch, { recursive: true, force: true })
  }
}

async function attach(payload, signed, signatureSha256) {
  const files = await readdir(signed)
  if (files.length !== 2 || !files.includes('publisher.sig') || !files.includes('proof.json')) {
    throw new Error('The protected signing job did not provide one publisher signature.')
  }
  const proof = JSON.parse(await readSmall(join(signed, 'proof.json'), 2048))
  const signature = (await readSmall(join(signed, 'publisher.sig'), 4096)).toString()
  if (
    Object.entries(payload.binding).some(([key, value]) => proof[key] !== value) ||
    proof.signatureSha256 !== signatureSha256 ||
    sha256(signature) !== signatureSha256
  ) {
    throw new Error('The protected signature and unsigned payload came from different builds.')
  }
  const manifest = JSON.stringify({ ...payload.manifest, publisher_signature: signature })
  if (Buffer.byteLength(manifest) > maxManifestBytes) {
    throw new Error('The signed Windows payload manifest exceeds its size limit.')
  }
  const signedManifest = `${payload.manifestPath}.signed`
  await writeFile(signedManifest, manifest, { flag: 'wx' })
  await rename(signedManifest, payload.manifestPath)
  console.log(
    'Bound the verified versioned publisher signature to the exact Windows update payload.',
  )
}

const [operation, version, source, directory, result, signatureSha256, ...extra] =
  process.argv.slice(2)
if (
  !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version ?? '') ||
  !/^[a-f0-9]{40}$/.test(source ?? '') ||
  !directory ||
  !result ||
  extra.length ||
  !(
    (operation === 'sign' && signatureSha256 === undefined) ||
    (operation === 'attach' && isDigest(signatureSha256))
  )
) {
  throw new Error(
    'Pass sign or attach, version, source SHA, unsigned payload and signature directory. Attach requires the protected signature digest.',
  )
}
const payload = await inspectPayload(resolve(directory), version, source)
if (operation === 'sign') {
  await sign(payload, resolve(result))
} else {
  await attach(payload, resolve(result), signatureSha256)
}
