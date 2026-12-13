export function decodeUpdaterPublicKey(value) {
  const key = value?.trim()
  if (!key || key.length > 1024) throw new Error('Set the Tavern Born Tauri updater public key.')
  const decoded = Buffer.from(key, 'base64')
  const [label, encoded] = decoded.toString('utf8').trimEnd().split(/\r?\n/)
  const bytes = Buffer.from(encoded ?? '', 'base64')
  if (
    decoded.toString('base64') !== key ||
    !/^untrusted comment: [^\r\n]+\r?\n[A-Za-z0-9+/]+={0,2}(?:\r?\n)?$/.test(
      decoded.toString('utf8'),
    ) ||
    !label ||
    bytes.length !== 42 ||
    bytes.subarray(0, 2).toString('latin1') !== 'Ed' ||
    bytes.toString('base64') !== encoded
  ) {
    throw new Error('The Tauri updater public key must come from a Tauri signer .pub file.')
  }
  return decoded
}

export function updaterConfig(value) {
  decodeUpdaterPublicKey(value)
  return JSON.stringify({
    plugins: {
      updater: {
        pubkey: value.trim(),
        endpoints: [
          'https://github.com/kevinkickback/Tavern-Born/releases/latest/download/tauri-updates.json',
        ],
        requireSignedVersion: true,
      },
    },
  })
}
