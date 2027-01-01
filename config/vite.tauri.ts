import { resolve } from 'node:path'
import { defineConfig, normalizePath } from 'vite'
import { createDesktopRendererConfig } from './renderer'

const renderer = createDesktopRendererConfig()
const rendererEntryHtml = normalizePath(resolve(import.meta.dirname, '../index.html'))

export default defineConfig({
  ...renderer,
  define: {
    'import.meta.env.TAURI_DESKTOP': 'true',
    'import.meta.env.BUNDLED_PLAYTEST': 'true',
    'import.meta.env.TAVERN_BORN_WINDOWS_BRIDGE': 'false',
  },
  plugins: [
    ...renderer.plugins,
    {
      name: 'tauri-entry',
      transformIndexHtml: {
        order: 'pre',
        handler: (html, { filename }) => {
          if (normalizePath(filename) !== rendererEntryHtml) return html
          const entry = 'src="/src/main.tsx"'
          if (!html.includes(entry)) throw new Error('The shared renderer entry was not found.')
          return html.replace(entry, 'src="/src/tauri-main.ts"')
        },
      },
    },
    {
      name: 'tauri-react-inspector',
      apply: 'serve',
      transformIndexHtml: {
        order: 'post',
        handler: (_, { filename, server }) => {
          if (!server || normalizePath(filename) !== rendererEntryHtml) return
          // Run the real hook before the React Fast Refresh preamble installs its fallback.
          return [
            {
              tag: 'script',
              attrs: { type: 'module', src: '/src/devtools/react-backend.ts' },
              injectTo: 'head-prepend',
            },
          ]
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
    rollupOptions: {
      ...renderer.build.rollupOptions,
      output: {
        ...renderer.build.rollupOptions.output,
        manualChunks(id) {
          if (/\/node_modules\/@tanstack\/(react-virtual|virtual-core)\//.test(id))
            return 'vendor-virtual'
          if (/\/src\/lib\/5etools\/[^/]+\.generated\.(?:ts|json)$/.test(id))
            return 'catalog-rule-tables'
          return renderer.build.rollupOptions.output.manualChunks(id)
        },
      },
    },
  },
})
