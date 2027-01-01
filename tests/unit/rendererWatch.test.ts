import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { createServer, normalizePath, type ViteDevServer } from 'vite'
import { expect, test, vi } from 'vitest'
import { createDesktopRendererConfig } from '../../config/renderer'

test('hot updates renderer source beneath an ancestor .tmp while ignoring project-local temporary files', async () => {
  const scratchParent = resolve('.tmp')
  await mkdir(scratchParent, { recursive: true })
  const scratch = await mkdtemp(join(scratchParent, 'renderer-watch-'))
  if (dirname(scratch) !== scratchParent) throw new Error('Unexpected watcher fixture location')
  const root = join(scratch, '.tmp', 'checkout')
  const sourceDirectory = join(root, 'src')
  const temporaryDirectory = join(root, '.tmp')
  const sourceFile = join(sourceDirectory, 'probe.ts')
  const temporaryFile = join(temporaryDirectory, 'private.ts')
  let server: ViteDevServer | undefined
  try {
    await mkdir(sourceDirectory, { recursive: true })
    await mkdir(temporaryDirectory)
    await writeFile(
      sourceFile,
      'export const value = "before"; if (import.meta.hot) import.meta.hot.accept();',
    )
    await writeFile(temporaryFile, 'private output')
    const config = createDesktopRendererConfig(root)
    server = await createServer({
      ...config,
      configFile: false,
      root,
      logLevel: 'silent',
      appType: 'custom',
      server: { ...config.server, host: '127.0.0.1', port: 0 },
    })
    await server.listen()
    const watcher = server.watcher
    await expect
      .poll(() => Object.keys(watcher.getWatched()).map(normalizePath))
      .toContain(normalizePath(sourceDirectory))
    expect(Object.keys(watcher.getWatched()).map(normalizePath)).not.toContain(
      normalizePath(temporaryDirectory),
    )

    await server.transformRequest('/src/probe.ts')
    const updates = vi.spyOn(server.ws, 'send')
    await writeFile(temporaryFile, 'new private output')
    await writeFile(
      sourceFile,
      'export const value = "after"; if (import.meta.hot) import.meta.hot.accept();',
    )
    await expect
      .poll(() => updates.mock.calls)
      .toContainEqual([
        expect.objectContaining({
          type: 'update',
          updates: expect.arrayContaining([expect.objectContaining({ path: '/src/probe.ts' })]),
        }),
      ])
    expect((await server.transformRequest('/src/probe.ts'))?.code).toContain('after')
  } finally {
    await server?.close()
    await rm(scratch, { recursive: true, force: true })
  }
})
