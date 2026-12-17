import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { createServer as httpServer } from 'node:http'
import { createServer as httpsServer } from 'node:https'
import { connect, createServer as tcpServer } from 'node:net'
import { basename, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const loopback = '127.0.0.1'
const repository = '/kevinkickback/Tavern-Born/releases'
const latest = `${repository}/latest/download/tauri-updates.json`

export function fixtureProxyEnv(proxy) {
  // The native driver reaches its webview on loopback while updater HTTPS uses the fixture.
  const direct = `${loopback},localhost,::1`
  return {
    HTTPS_PROXY: proxy,
    https_proxy: proxy,
    HTTP_PROXY: proxy,
    http_proxy: proxy,
    ALL_PROXY: proxy,
    all_proxy: proxy,
    NO_PROXY: direct,
    no_proxy: direct,
  }
}

async function until(read, message, timeout = 45_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const result = await read()
    if (result) return result
    await delay(150)
  }
  throw new Error(message)
}

async function listen(server) {
  server.listen(0, loopback)
  await once(server, 'listening')
  return server.address().port
}

async function digest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function openFeed({ home, manifest, payload, asset }) {
  const run = (args) => exec('openssl', args, { cwd: home, timeout: 15_000 })
  const ca = join(home, 'update-ca.pem')
  await run([
    'req',
    '-new',
    '-x509',
    '-nodes',
    '-newkey',
    'rsa:2048',
    '-days',
    '1',
    '-subj',
    '/CN=Tavern Born CI fixture root',
    '-addext',
    'basicConstraints=critical,CA:TRUE',
    '-keyout',
    'update-ca.key',
    '-out',
    'update-ca.pem',
  ])
  await run([
    'req',
    '-new',
    '-nodes',
    '-newkey',
    'rsa:2048',
    '-subj',
    '/CN=github.com',
    '-keyout',
    'update-server.key',
    '-out',
    'update-server.csr',
  ])
  await writeFile(
    join(home, 'update-server.ext'),
    'basicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:github.com\n',
    { flag: 'wx', mode: 0o600 },
  )
  await run([
    'x509',
    '-req',
    '-days',
    '1',
    '-in',
    'update-server.csr',
    '-CA',
    'update-ca.pem',
    '-CAkey',
    'update-ca.key',
    '-CAcreateserial',
    '-extfile',
    'update-server.ext',
    '-out',
    'update-server.pem',
  ])

  const records = { manifest: 0, modified: 0, genuine: 0 }
  let tamper = true
  const { size } = await stat(payload)
  assert(size > 0 && size <= 256 * 1024 * 1024)
  const https = httpsServer(
    {
      key: await readFile(join(home, 'update-server.key')),
      cert: await readFile(join(home, 'update-server.pem')),
    },
    (request, response) => {
      if (request.method !== 'GET' || request.headers.host !== 'github.com') {
        response.writeHead(404).end()
      } else if (request.url === latest) {
        records.manifest++
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(manifest)
      } else if (request.url === asset) {
        const modified = tamper
        response.writeHead(200, {
          'Content-Length': size,
          'Content-Type': 'application/octet-stream',
        })
        void pipeline(
          createReadStream(payload),
          async function* (chunks) {
            let first = true
            for await (const chunk of chunks) {
              if (modified && first) chunk[0] ^= 1
              first = false
              yield chunk
            }
          },
          response,
        ).then(
          () => {
            records[modified ? 'modified' : 'genuine']++
          },
          () => {},
        )
      } else {
        response.writeHead(404).end()
      }
    },
  )
  const localTlsPort = await listen(https)
  const proxy = httpServer((_request, response) => response.writeHead(403).end())
  const tunnels = new Set()
  proxy.on('connect', (request, client, head) => {
    if (request.url !== 'github.com:443') {
      client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    // This fixture terminates every connection on loopback. It has no upstream.
    const server = connect(localTlsPort, loopback, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) server.write(head)
      client.pipe(server).pipe(client)
    })
    tunnels.add(client)
    client.once('error', () => server.destroy())
    server.once('error', () => client.destroy())
    client.once('close', () => {
      tunnels.delete(client)
      server.destroy()
    })
  })
  try {
    const proxyUrl = `http://${loopback}:${await listen(proxy)}`
    return {
      ca,
      proxyUrl,
      records,
      serveGenuine: () => {
        tamper = false
      },
      close() {
        for (const socket of tunnels) socket.destroy()
        proxy.close()
        https.closeAllConnections()
        https.close()
      },
    }
  } catch (error) {
    https.close()
    throw error
  }
}

export async function startDriver(binary, env) {
  const socket = tcpServer()
  const port = await listen(socket)
  await new Promise((resolve) => socket.close(resolve))
  const baseUrl = `http://${loopback}:${port}`
  const driver = spawn('WebKitWebDriver', [`--port=${port}`], {
    env: { ...env, TAURI_WEBVIEW_AUTOMATION: 'true' },
    stdio: 'inherit',
    detached: true,
  })
  const closed = once(driver, 'close')
  void closed.catch(() => undefined)
  const signal = (name) => {
    if (!driver.pid) return
    try {
      process.kill(-driver.pid, name)
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
  async function stop() {
    signal('SIGTERM')
    await Promise.race([closed.catch(() => {}), delay(2000)])
    signal('SIGKILL')
    await closed.catch(() => {})
  }

  async function command(path, body) {
    const reply = await fetch(baseUrl + path, {
      signal: AbortSignal.timeout(35_000),
      ...(body && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
    const { value } = await reply.json()
    assert(reply.ok, `WebKitWebDriver ${path} failed: ${value?.error} ${value?.message}`)
    return value
  }
  try {
    await until(
      () => command('/status').catch(() => null),
      'WebKitWebDriver did not start.',
      10_000,
    )
    const { sessionId } = await command('/session', {
      capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary, args: [] } } },
    })
    assert(sessionId)
    const script = (kind, fn, args) =>
      command(`/session/${sessionId}/execute/${kind}`, {
        script: `return (${fn})(...arguments)`,
        args,
      })
    return {
      stop,
      script: (fn, ...args) => script('sync', fn, args),
      asyncScript: (fn, ...args) => script('async', fn, args),
    }
  } catch (error) {
    await stop()
    throw error
  }
}

function button(driver, name, click = false) {
  return driver.script(
    (label, activate) => {
      const element = [
        ...document.querySelectorAll('button:not(:disabled):not([aria-disabled="true"])'),
      ].find(
        (button) =>
          button.getClientRects().length &&
          (button.getAttribute('aria-label') || button.textContent.trim()) === label,
      )
      if (activate) element?.click()
      return !!element
    },
    name,
    click,
  )
}

function press(driver, name) {
  return until(() => button(driver, name, true), `Did not find the enabled “${name}” button.`)
}

export function textVisible(driver, selector, text) {
  return driver.script(
    (query, expected) =>
      [...document.querySelectorAll(query)].some(
        (element) => element.getClientRects().length && element.textContent.trim() === expected,
      ),
    selector,
    text,
  )
}

function readLibrary(driver) {
  return driver.asyncScript((done) => {
    const open = indexedDB.open('keyval-store')
    open.onerror = () => done({ error: String(open.error) })
    open.onsuccess = () => {
      const database = open.result
      try {
        const transaction = database.transaction('keyval', 'readonly')
        const store = transaction.objectStore('keyval')
        const library = store.get('character-storage')
        const receipt = store.get('character-library-handoff-receipt')
        transaction.oncomplete = () => {
          database.close()
          const characters = library.result?.state?.characters
          // Match the exported JSON contract before WebKit clones the script result.
          done({
            characters: characters && JSON.parse(JSON.stringify(characters)),
            receipt: receipt.result,
          })
        }
        transaction.onerror = () => {
          database.close()
          done({ error: String(transaction.error) })
        }
      } catch (error) {
        database.close()
        done({ error: String(error) })
      }
    }
  })
}

export async function exportEditedLibrary(driver, name, path, receipt) {
  await driver.script(() => {
    window.location.hash = '/details/characteristics'
  })
  await until(
    () =>
      driver.script((label) => {
        const input = document.querySelector('input[placeholder="Character name"]')
        if (!input?.getClientRects().length) return false
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, label)
        input.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      }, name),
    'The migrated character editor did not open.',
  )
  await press(driver, 'Save character')
  const edited = await until(async () => {
    const state = await readLibrary(driver)
    return state.characters?.[0]?.name === name && state
  }, 'Tauri did not persist the post-migration edit.')
  assert.deepEqual(edited.receipt, receipt)

  await driver.script(() => {
    window.location.hash = '/'
  })
  await press(driver, 'Export library')
  const dialog = await until(async () => {
    const result = await exec('xdotool', [
      'search',
      '--onlyvisible',
      '--name',
      '^Save export$',
    ]).catch((error) => {
      if (error.code !== 1) throw error
      return null
    })
    return result?.stdout.trim().split('\n')[0]
  }, 'The native save dialog did not open.')
  await exec('xdotool', [
    'windowfocus',
    '--sync',
    dialog,
    'key',
    '--clearmodifiers',
    'ctrl+l',
    'ctrl+a',
  ])
  await exec('xdotool', ['type', '--clearmodifiers', '--', path])
  await exec('xdotool', ['key', '--clearmodifiers', 'Return'])
  const bytes = await until(
    () =>
      readFile(path, 'utf8').catch((error) => {
        if (error.code !== 'ENOENT') throw error
        return null
      }),
    'The native library export did not appear at the selected path.',
  )
  const backup = JSON.parse(bytes)
  assert.equal(backup.kind, 'tavern-born-library')
  assert.equal(backup.version, 1)
  assert.deepEqual(backup.characters, edited.characters)
  return backup.characters[0]
}

export function nativeWindow(installed, env, format, previous) {
  return until(
    async () => {
      const report = await exec('xdotool', [
        'search',
        '--onlyvisible',
        '--name',
        '^Tavern Born$',
      ]).catch((error) => {
        if (error.code !== 1) throw error
        return null
      })
      for (const id of report?.stdout.trim().split('\n') ?? []) {
        const process = await exec('xdotool', ['getwindowpid', id]).catch(() => null)
        const pid = Number(process?.stdout.trim())
        if (!Number.isSafeInteger(pid) || pid <= 1 || pid === previous) continue
        const vars = (
          await readFile(`/proc/${pid}/environ`, 'utf8').catch((error) => {
            if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error
            return ''
          })
        ).split('\0')
        if (!vars.includes(`XDG_DATA_HOME=${env.XDG_DATA_HOME}`)) continue
        const matches =
          format === 'appimage'
            ? vars.includes(`APPIMAGE=${installed}`)
            : (await realpath(`/proc/${pid}/exe`).catch(() => null)) === installed
        if (matches) return pid
      }
      return null
    },
    `The installed ${format} did not open a new native window.`,
    90_000,
  )
}

export async function rehearseSignedUpdate({
  installed,
  baseline,
  successor,
  feed,
  env,
  home,
  character,
  transfer,
  legacyOnlyName,
  format = 'appimage',
  successorExecutable = successor,
  verifyInstall = async () => {},
  afterColdReopen,
}) {
  assert(process.platform === 'linux' && process.env.RUNNER_ENVIRONMENT === 'github-hosted')
  const manifest = await readFile(feed)
  const { version, platforms } = JSON.parse(manifest)
  const { url, signature } = platforms[`linux-x86_64-${format}`]
  const asset = `${repository}/download/v${version}/${encodeURIComponent(basename(successor))}`
  assert.equal(url, `https://github.com${asset}`)
  assert(signature)
  const beforeHash = await digest(baseline)
  const afterHash = await digest(successorExecutable)
  assert.notEqual(beforeHash, afterHash)
  assert.equal(await digest(installed), beforeHash)

  const server = await openFeed({ home, manifest, asset, payload: successor })
  const appEnv = {
    ...env,
    ...fixtureProxyEnv(server.proxyUrl),
    SSL_CERT_FILE: server.ca,
    SSL_CERT_DIR: '',
  }
  const verifyLibrary = async (driver, receipt) => {
    await until(
      () => textVisible(driver, 'h3', character.name),
      'The migrated character did not reopen.',
    )
    assert.equal(await textVisible(driver, 'h3', legacyOnlyName), false)
    const state = await readLibrary(driver)
    assert.deepEqual(
      state.characters?.map(({ id, name }) => ({ id, name })),
      [{ id: character.id, name: character.name }],
    )
    assert.equal(state.receipt?.id, transfer.id)
    assert.equal(state.receipt?.digest, transfer.digest)
    assert.match(state.receipt?.revision, /^[a-f0-9-]{36}$/)
    assert.equal(state.receipt.staged, undefined)
    if (receipt) assert.deepEqual(state.receipt, receipt)
    return state
  }

  let driver
  try {
    driver = await startDriver(installed, appEnv)
    const baselinePid = await nativeWindow(installed, appEnv, format)
    const baselineExecutable = await digest(`/proc/${baselinePid}/exe`)
    const before = await verifyLibrary(driver)
    await driver.script(() => {
      window.location.hash = '/settings'
    })
    await until(
      async () => (await button(driver, 'Download update')) || button(driver, 'Check Now', true),
      'The updater did not offer a manual check or a download.',
    )
    await press(driver, 'Download update')
    await until(
      () => textVisible(driver, '[role="alert"]', 'The downloaded update could not be verified.'),
      'The updater did not reject the modified download with a verification error.',
    )
    await until(() => server.records.modified === 1, 'The modified download did not finish.')
    assert.equal(await button(driver, 'Install update'), false)
    assert.equal(await digest(installed), beforeHash)
    assert.deepEqual(await readLibrary(driver), before)
    await verifyInstall(false)
    console.log(
      `The real updater rejected the modified download and kept the installed ${format} and save.`,
    )

    server.serveGenuine()
    await press(driver, 'Check Now')
    await press(driver, 'Download update')
    await press(driver, 'Install update')
    await until(() => server.records.genuine === 1, 'The genuine download did not finish.')
    assert(server.records.manifest >= 1)
    // Installing deliberately disconnects WebDriver. Verify the replacement from the desktop.
    const restart = press(driver, 'Install and restart')
    void restart.catch(() => {})
    const restartedPid = await nativeWindow(installed, appEnv, format, baselinePid)
    const restartedExecutable = await digest(`/proc/${restartedPid}/exe`)
    assert.notEqual(restartedExecutable, baselineExecutable)
    assert.equal(await digest(installed), afterHash)
    await verifyInstall(true)
    await driver.stop()
    driver = undefined

    driver = await startDriver(installed, appEnv)
    const coldPid = await nativeWindow(installed, appEnv, format, restartedPid)
    assert.equal(await digest(`/proc/${coldPid}/exe`), restartedExecutable)
    const after = await verifyLibrary(driver, before.receipt)
    assert.deepEqual(after.characters, before.characters)
    await press(driver, character.name)
    await until(
      () =>
        textVisible(
          driver,
          'button[data-slot="character-card-open"][aria-current="true"]',
          character.name,
        ),
      'The reopened character did not become active.',
    )
    await driver.script(() => {
      window.location.hash = '/settings'
    })
    await until(
      async () => (await button(driver, 'Up to Date')) || button(driver, 'Check Now', true),
      'The replacement did not offer a manual check or report that it was current.',
    )
    await until(
      () => textVisible(driver, '[role="status"]', 'No newer release is available.'),
      'The replacement did not report the successor as current.',
    )
    console.log(
      `The genuine signed update replaced and restarted the ${format}. A cold launch reopened the same saved character and kept the original migration receipt.`,
    )
    await afterColdReopen?.(driver, after.receipt)
  } finally {
    try {
      await driver?.stop()
    } finally {
      server.close()
    }
  }
}
