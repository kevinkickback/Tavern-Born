import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

export const profileSnapshotSource = {
  name: 'profile-snapshot-source',
  setup(builder) {
    builder.onResolve({ filter: /^\.\/profileHandoffSnapshot\.js\?raw$/ }, ({ resolveDir }) => ({
      path: join(resolveDir, 'profileHandoffSnapshot.js'),
      namespace: 'profile-snapshot-source',
    }))
    builder.onLoad({ filter: /.*/, namespace: 'profile-snapshot-source' }, async ({ path }) => ({
      contents: await readFile(path, 'utf8'),
      loader: 'text',
    }))
  },
}
