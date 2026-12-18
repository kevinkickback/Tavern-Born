import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const [output, ...extra] = process.argv.slice(2)
if (!output || extra.length) throw new Error('Provide the snapshot reader output directory.')

const root = new URL('../', import.meta.url)
const source = await readFile(new URL('migration/profileHandoffSnapshot.js', root), 'utf8')
const start = ';(async ('
const limits = '{} /* snapshot limits */'
const offset = source.indexOf(start)
if (offset === -1 || source.split(limits).length !== 2) {
  throw new Error('The shared snapshot script has no reader entry or limits argument.')
}
const readSource = source.slice(offset + 1).replace(limits, 'limits')
const { metafile, outputFiles } = await build({
  absWorkingDir: fileURLToPath(root),
  stdin: {
    contents: `
      import { createBackup, hasSavedSource, snapshotLimits, validateSnapshot } from './src/lib/storage/legacyDesktopSnapshot.ts'

      async function capture() {
        const options = new URLSearchParams(location.hash.slice(1))
        const proofKey = 'tb:desktop-migration-probe'
        const verification = options.get('verify')
        if (verification !== null) {
          const persisted = localStorage.getItem(proofKey)
          window.chrome.webview.postMessage(persisted === verification ? 'verified' : 'failed')
          return
        }
        const limits = snapshotLimits(!options.has('preferences'))
        const snapshot = validateSnapshot(await (${readSource}))
        const proof = options.get('proof')
        if (proof !== null) {
          try {
            localStorage.setItem(proofKey, proof)
          } catch (error) {
            if (error.name !== 'QuotaExceededError') throw error
            // The snapshot already holds the selected values. Free space only in the private copy.
            localStorage.clear()
            localStorage.setItem(proofKey, proof)
          }
        }
        if (!hasSavedSource(snapshot)) {
          window.chrome.webview.postMessage('empty')
          return
        }
        const encoder = new TextEncoder()
        const backup = createBackup(snapshot, crypto.randomUUID(), (text) => encoder.encode(text).byteLength)
        const text = JSON.stringify(backup)
        const bytes = encoder.encode(text)
        const digest = await crypto.subtle.digest('SHA-256', bytes)
        const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
        for (let offset = 0; offset < text.length;) {
          let end = Math.min(offset + 32_768, text.length)
          const last = text.charCodeAt(end - 1)
          if (end < text.length && last >= 0xd800 && last <= 0xdbff) end -= 1
          window.chrome.webview.postMessage('data:' + text.slice(offset, end))
          offset = end
        }
        window.chrome.webview.postMessage('complete:' + bytes.byteLength + ':' + hex)
      }

      capture().catch(() => window.chrome.webview.postMessage('failed'))`,
    resolveDir: fileURLToPath(root),
  },
  alias: { '@': fileURLToPath(new URL('src', root)) },
  platform: 'browser',
  format: 'iife',
  bundle: true,
  metafile: true,
  write: false,
})
for (const source of Object.keys(metafile.inputs)) {
  if (source.startsWith('src/')) console.log(`cargo:rerun-if-changed=../${source}`)
}

const script = outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
const digest = createHash('sha256').update(script).digest('base64')
await writeFile(
  join(output, 'windows-snapshot-reader.html'),
  `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'">
<title>Tavern Born migration</title>
<script>${script}</script>`,
)
