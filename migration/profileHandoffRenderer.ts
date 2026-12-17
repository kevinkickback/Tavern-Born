import { BrowserWindow } from 'electron'
import { rendererRootFileUrl } from './security'

export async function createHandoffSource(entryPath: string) {
  // Open the bundled origin in the same profile without mounting the renderer or preload.
  const source = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, devTools: false },
  })
  const renderer = source.webContents
  const entry = rendererRootFileUrl(entryPath)
  renderer.session.webRequest.onBeforeRequest((request, respond) => {
    respond({ cancel: request.resourceType !== 'mainFrame' || request.url !== entry })
  })
  renderer.session.webRequest.onHeadersReceived((request, respond) => {
    respond({
      responseHeaders: {
        ...request.responseHeaders,
        'Content-Security-Policy': ["default-src 'none'"],
      },
    })
  })
  await source.loadFile(entryPath)
  return { source, entry }
}
