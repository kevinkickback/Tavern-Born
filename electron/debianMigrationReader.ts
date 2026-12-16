import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import {
  preparePackagedSourceCapture,
  startInstalledDebianTransfer,
  startPackagedSourceCapture,
} from './packagedProfileCapture'

if (process.platform !== 'linux' || !process.getuid?.() || !app.isPackaged) {
  app.exit(1)
} else if (app.commandLine.hasSwitch('capture-electron-profile')) {
  const capture = preparePackagedSourceCapture(false)
  if (capture && app.requestSingleInstanceLock()) {
    app.once('ready', () => {
      void startPackagedSourceCapture(capture, join(__dirname, 'snapshot.html'), 900_000)
    })
  } else {
    if (capture) rmSync(capture.workspace, { recursive: true, force: true })
    app.exit(1)
  }
} else if (app.commandLine.hasSwitch('migrate-installed-debian')) {
  void startInstalledDebianTransfer(false)
} else {
  app.exit(1)
}
