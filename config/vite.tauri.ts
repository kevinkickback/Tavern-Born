import { defineConfig } from 'vite'
import { createDesktopRendererConfig } from './renderer'

const renderer = createDesktopRendererConfig()

export default defineConfig({
  ...renderer,
  define: {
    'import.meta.env.TAURI_DESKTOP': 'true',
    'import.meta.env.TAVERN_BORN_WINDOWS_BRIDGE': 'false',
  },
  plugins: [
    ...renderer.plugins,
    {
      name: 'tauri-entry',
      transformIndexHtml: {
        order: 'pre',
        handler: (html) => {
          const entry = 'src="/src/main.tsx"'
          if (!html.includes(entry)) throw new Error('The shared renderer entry was not found.')
          return html.replace(entry, 'src="/src/tauri-main.ts"')
        },
      },
    },
  ],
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
