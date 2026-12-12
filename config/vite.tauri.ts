import { defineConfig } from 'vite'
import { createDesktopRendererConfig } from './renderer'

const renderer = createDesktopRendererConfig()

export default defineConfig({
  ...renderer,
  server: {
    ...renderer.server,
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    watch: {
      ignored: [...renderer.server.watch.ignored, '**/src-tauri/**'],
    },
  },
  build: {
    ...renderer.build,
    outDir: 'dist-tauri',
  },
})
