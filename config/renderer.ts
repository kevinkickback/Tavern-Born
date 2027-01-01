import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react-swc'
import { normalizePath, type Rollup, transformWithEsbuild, type UserConfig } from 'vite'

const projectRoot = process.env.PROJECT_ROOT || resolve(import.meta.dirname, '..')

export function createRendererConfig(root = projectRoot) {
  return {
    plugins: [react(), tailwindcss()],
    // Module workers can load Homebrew preparation on demand without growing the core worker.
    worker: {
      format: 'es' as const,
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (/\/src\/lib\/5etools\/[^/]+\.generated\.(?:ts|json)$/.test(normalizePath(id)))
              return 'catalog-worker-rules'
          },
        },
      },
    },
    resolve: { alias: { '@': resolve(root, 'src') } },
    server: {
      watch: {
        // Ignore this checkout's scratch tree, not an ancestor containing the checkout.
        ignored: [`${normalizePath(resolve(root, '.tmp'))}/**`],
      },
    },
  }
}

// Zod mentions pure annotations in prose in these two comments. See zod#6619.
const onRendererBuildWarning: Rollup.WarningHandlerWithDefault = (warning, warn) => {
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

export function createDesktopRendererConfig(root = projectRoot) {
  const renderer = createRendererConfig(root)
  return {
    ...renderer,
    plugins: [
      ...renderer.plugins,
      {
        name: 'desktop-pdf-worker',
        apply: 'build',
        enforce: 'pre',
        async load(id) {
          const suffix = '?url'
          if (!normalizePath(id).endsWith(`/pdfjs-dist/build/pdf.worker.min.mjs${suffix}`)) return
          const file = id.slice(0, -suffix.length)
          const source = await readFile(file, 'utf8')
          // PDF.js uses @licstart, which esbuild does not retain as a legal comment.
          const license = /^\/\*[\s\S]*?\*\//.exec(source)?.[0] ?? ''
          const { code } = await transformWithEsbuild(source, file, {
            charset: 'utf8',
            format: 'esm',
            keepNames: true,
            legalComments: 'inline',
            minify: true,
          })
          const reference = this.emitFile({
            type: 'asset',
            name: 'pdf.worker.min.mjs',
            source: `${license}\n${code}`,
          })
          return `export default import.meta.ROLLUP_FILE_URL_${reference}`
        },
      },
    ],
    // The desktop build resolves embedded assets relative to index.html.
    base: './',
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
