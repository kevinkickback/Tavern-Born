import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const [node, ...extra] = process.argv.slice(2)
assert(node && !extra.length)
const { outputFiles } = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('../../migration/', import.meta.url)),
    contents: `
      import { setTimeout } from 'node:timers/promises'
      import { connectMacInstallerLauncher, MacInstallerCanceled } from './macosInstallerChannel'
      const launcher = connectMacInstallerLauncher()
      try {
        await launcher.askForApproval('/Applications/Tavern-Born.app')
        console.log('approved')
        // Represent the wait for the native receiver's ready receipt.
        await setTimeout(1000)
        launcher.requireRunning()
        console.log('grant')
      } catch (error) {
        if (!(error instanceof MacInstallerCanceled)) throw error
        console.log('canceled')
        process.exitCode = 1
      }
    `,
  },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
})

async function exercise({ name, reply, disconnectAfterApproval, expected, code }) {
  const child = spawn(node, ['--input-type=module', '--eval', outputFiles[0].text], {
    stdio: ['pipe', 'pipe', 'inherit'],
    signal: AbortSignal.timeout(12_000),
    windowsHide: true,
  })
  const exited = once(child, 'close')
  const lines = []
  const prefix = 'TAVERN_BORN_MAC_UI_V1 '
  for await (const line of createInterface({ input: child.stdout })) {
    if (line.startsWith(prefix)) {
      assert.deepEqual(JSON.parse(line.slice(prefix.length)), {
        type: 'approval',
        app: '/Applications/Tavern-Born.app',
        updatingNative: false,
      })
      lines.push('approval requested')
      if (reply === undefined) child.stdin.end()
      else child.stdin.write(reply)
    } else {
      lines.push(line)
      if (line === 'approved' && disconnectAfterApproval) child.stdin.end()
    }
  }
  assert.deepEqual(await exited, [code, null], name)
  assert.deepEqual(lines, expected, name)
}

await Promise.all([
  exercise({
    name: 'Continue',
    reply: '1',
    expected: ['approval requested', 'approved', 'grant'],
    code: 0,
  }),
  exercise({
    name: 'Finish Later',
    reply: '0',
    expected: ['approval requested', 'canceled'],
    code: 1,
  }),
  exercise({ name: 'EOF before Continue', expected: ['approval requested'], code: 1 }),
  exercise({
    name: 'EOF after Continue',
    reply: '1',
    disconnectAfterApproval: true,
    expected: ['approval requested', 'approved'],
    code: 1,
  }),
])
console.log('Launcher channel passed Continue, Finish Later, and EOF before and after approval.')
