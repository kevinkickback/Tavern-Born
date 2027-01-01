import { defineConfig } from 'vite'
import { createRendererConfig } from './renderer'

const renderer = createRendererConfig()

export default defineConfig({
  ...renderer,
  resolve: {
    ...renderer.resolve,
    dedupe: ['react', 'react-dom'],
  },
  optimizeDeps: {
    include: ['@radix-ui/react-radio-group'],
  },
})
