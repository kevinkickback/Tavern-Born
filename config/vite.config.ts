import { join } from 'node:path'
import { defineConfig } from 'vite'
import electron from 'vite-plugin-electron/simple'
import { createDesktopRendererConfig, onRendererBuildWarning } from './renderer'

const renderer = createDesktopRendererConfig()
const bridgeDigest = process.env.TAVERN_BORN_BUILD_BRIDGE_SHA256
const appImageDigest = process.env.TAVERN_BORN_BUILD_LINUX_APPIMAGE_SHA256
const captureLegacyProfile = process.env.TAVERN_BORN_BUILD_PROFILE_CAPTURE === '1'
const bridgeOutput = process.env.TAVERN_BORN_ELECTRON_BRIDGE_OUTPUT
if (bridgeDigest !== undefined && !/^[a-f0-9]{64}$/.test(bridgeDigest)) {
  throw new Error('A Windows bridge build requires a valid receiver digest.')
}
if (captureLegacyProfile && !bridgeOutput) {
  throw new Error('A legacy source bridge requires an isolated build directory.')
}
if (
  appImageDigest !== undefined &&
  (!captureLegacyProfile || !/^[a-f0-9]{64}$/.test(appImageDigest))
) {
  throw new Error(
    'An AppImage upgrade build requires an isolated legacy source and receiver digest.',
  )
}
const electronOutput = bridgeOutput ? { outDir: join(bridgeOutput, 'dist-electron') } : {}

export default defineConfig({
  ...renderer,
  build: {
    ...renderer.build,
    ...(bridgeOutput && { outDir: join(bridgeOutput, 'dist') }),
  },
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
          define: {
            __TAVERN_BORN_BRIDGE_SHA256__: JSON.stringify(bridgeDigest ?? null),
            __TAVERN_BORN_LINUX_APPIMAGE_SHA256__: JSON.stringify(appImageDigest ?? null),
            __TAVERN_BORN_CAPTURE_LEGACY_PROFILE__: JSON.stringify(captureLegacyProfile),
          },
          resolve: { alias: renderer.resolve.alias },
          build: { ...electronOutput, rollupOptions: { onwarn: onRendererBuildWarning } },
        },
      },
      preload: {
        input: 'electron/preload.ts',
        vite: { build: electronOutput },
      },
    }),
  ],
})
