import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react-swc'
import { normalizePath, type Rollup, type UserConfig } from 'vite'

const projectRoot = process.env.PROJECT_ROOT || resolve(import.meta.dirname, '..')

export function createRendererConfig() {
  return {
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '@': resolve(projectRoot, 'src') } },
  }
}

// Zod mentions pure annotations in prose in these two comments. See zod#6619.
export const onRendererBuildWarning: Rollup.WarningHandlerWithDefault = (warning, warn) => {
  if (warning.code === 'INVALID_ANNOTATION' && warning.id) {
    const id = normalizePath(warning.id)
    if (
      (id.endsWith('/node_modules/zod/v4/core/regexes.js') &&
        warning.message.includes('Anchors a pattern source.')) ||
      (id.endsWith('/node_modules/zod/v4/core/util.js') &&
        warning.message.includes('Wrapped in a `@__PURE__` IIFE:'))
    )
      return
  }
  warn(warning)
}

export function createDesktopRendererConfig() {
  const renderer = createRendererConfig()
  return {
    ...renderer,
    // Both desktop build outputs resolve embedded assets relative to index.html.
    base: './',
    server: {
      watch: {
        ignored: ['**/.tmp/**'],
      },
    },
    build: {
      modulePreload: { polyfill: false },
      chunkSizeWarningLimit: 600,
      rollupOptions: {
        onwarn: onRendererBuildWarning,
        output: {
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined
            if (id.includes('@cantoo/pdf-lib')) return 'vendor-pdf-lib'
            if (id.includes('pdfjs-dist')) return 'vendor-pdfjs'
            if (id.includes('/zod/')) return 'vendor-schema'
            if (id.includes('/dompurify/')) return 'vendor-sanitize'
            if (id.includes('/react-router')) return 'vendor-router'
            if (
              id.includes('/react/') ||
              id.includes('/react-dom/') ||
              id.includes('/scheduler/')
            ) {
              return 'vendor-react'
            }
            if (id.includes('@radix-ui') || id.includes('/cmdk/')) return 'vendor-ui'
            if (id.includes('@phosphor-icons') || id.includes('/lucide-react/')) {
              return 'vendor-icons'
            }
            if (
              id.includes('/react-markdown/') ||
              id.includes('/unified/') ||
              id.includes('/remark-') ||
              id.includes('/micromark') ||
              id.includes('/mdast-') ||
              id.includes('/hast-')
            ) {
              return 'vendor-markdown'
            }
            return undefined
          },
        },
      },
    },
    resolve: {
      ...renderer.resolve,
      dedupe: ['react', 'react-dom'],
    },
    optimizeDeps: {
      // Late dependency discovery can reload the frontend during startup.
      include: [
        '@radix-ui/react-dropdown-menu',
        '@radix-ui/react-radio-group',
        '@radix-ui/react-separator',
        '@radix-ui/react-toggle-group',
      ],
    },
  } satisfies UserConfig
}
