import { Socket } from 'node:net'

export class MacInstallerCanceled extends Error {}

export function presentMacInstallerRequest(request: {
  type: 'approval' | 'attention' | 'recovery'
  app?: string
  updatingNative?: boolean
  detail?: string
}) {
  process.stdout.write(`TAVERN_BORN_MAC_UI_V1 ${JSON.stringify(request)}\n`)
}

export function connectMacInstallerLauncher() {
  const input = process.stdin
  const launcher = process.ppid
  if (!(input instanceof Socket) || launcher <= 1) throw new MacInstallerCanceled()
  let answer: ((approved: boolean) => void) | undefined
  // The launcher owns grants, including after Continue. A receiver that
  // already has its grant and source descriptor can finish its atomic step.
  input.once('end', () => process.exit(1))
  input.once('error', () => process.exit(1))
  input.on('data', (bytes: Buffer) => {
    if (!answer || bytes.length !== 1 || (bytes[0] !== 48 && bytes[0] !== 49)) process.exit(1)
    const reply = answer
    answer = undefined
    input.unref()
    reply(bytes[0] === 49)
  })
  input.unref()
  function requireRunning() {
    if (process.ppid !== launcher || input.readableEnded || input.destroyed) {
      throw new MacInstallerCanceled()
    }
  }
  return {
    requireRunning,
    async askForApproval(app: string, updatingNative = false) {
      requireRunning()
      const approved = await new Promise<boolean>((resolve) => {
        answer = resolve
        input.ref()
        presentMacInstallerRequest({ type: 'approval', app, updatingNative })
      })
      if (!approved) throw new MacInstallerCanceled()
      requireRunning()
    },
  }
}
