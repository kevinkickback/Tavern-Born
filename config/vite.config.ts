import { defineConfig } from 'vite'
import electron from 'vite-plugin-electron/simple'
import { createDesktopRendererConfig, onRendererBuildWarning } from './renderer'

const renderer = createDesktopRendererConfig()

export default defineConfig({
  ...renderer,
  define: { 'import.meta.env.DESKTOP_CATALOG_WORKER': 'true' },
  plugins: [
    ...renderer.plugins,
    electron({
      main: {
        entry: { main: 'electron/main.ts', catalogWorker: 'electron/catalogWorker.ts' },
        vite: {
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
