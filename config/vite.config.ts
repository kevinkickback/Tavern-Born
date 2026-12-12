import { defineConfig } from 'vite'
import electron from 'vite-plugin-electron/simple'
import { createDesktopRendererConfig, onRendererBuildWarning } from './renderer'

const renderer = createDesktopRendererConfig()
const bridgeDigest = process.env.TAVERN_BORN_BUILD_BRIDGE_SHA256
if (bridgeDigest !== undefined && !/^[a-f0-9]{64}$/.test(bridgeDigest)) {
  throw new Error('A Windows bridge build requires a valid receiver digest.')
}

export default defineConfig({
  ...renderer,
  define: {
    'import.meta.env.DESKTOP_CATALOG_WORKER': 'true',
    'import.meta.env.TAVERN_BORN_WINDOWS_BRIDGE': JSON.stringify(Boolean(bridgeDigest)),
  },
  plugins: [
    ...renderer.plugins,
    electron({
      main: {
        entry: { main: 'electron/main.ts', catalogWorker: 'electron/catalogWorker.ts' },
        vite: {
          define: { __TAVERN_BORN_BRIDGE_SHA256__: JSON.stringify(bridgeDigest ?? null) },
          resolve: { alias: renderer.resolve.alias },
          build: { rollupOptions: { onwarn: onRendererBuildWarning } },
        },
      },
      preload: {
        input: 'electron/preload.ts',
      },
    }),
  ],
})
