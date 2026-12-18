import { expect, type Locator, type Page, test } from '@playwright/test'
import { getReleaseHistory } from '@/lib/changelog'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeSpellFixture } from '../fixtures/gameDataFixtures'
import {
  MINIMAL_GAME_DATA,
  openCharacterFromHome,
  readPersistedCharacters,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

function seedBundledCache(page: Page) {
  return seedAppState(page, {
    sourcePath: 'srd/core',
    gameData: { ...MINIMAL_GAME_DATA, spells: [makeSpellFixture()] },
    dataSourceConfig: {
      type: 'bundled',
      path: 'srd/core',
      packId: 'tavern-born-srd-core',
      packVersion: '1.0.0',
      isValid: true,
    },
  })
}

const compendiumModule = /\/src\/pages\/compendium\/CompendiumPage\.tsx(?:\?|$)/

async function holdWorkspaceModule(page: Page, module: RegExp) {
  let requested = false
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(module, async (route) => {
    requested = true
    await gate
    await route.continue()
  })
  return { requested: () => requested, release }
}

function holdCharacterLibrary(page: Page) {
  return holdWorkspaceModule(page, /\/src\/pages\/HomePage\.tsx(?:\?|$)/)
}

test('shows the Compendium skeleton while startup warmup is pending and reuses the loaded route', async ({
  page,
}, testInfo) => {
  const character = makeCharacterFixture({ name: 'Compendium Scout' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-compendium-skeleton',
    characters: [character],
    gameData: MINIMAL_GAME_DATA,
  })
  const summary = page.getByRole('region', { name: 'Character overview' })
  const heldModule = await holdWorkspaceModule(page, compendiumModule)

  const rail = page.getByRole('navigation', { name: 'Primary workspaces' })
  const builder = rail.getByRole('button', { name: 'Editor', exact: true })
  const compendium = rail.getByRole('button', { name: 'Compendium', exact: true })
  const skeleton = page.getByTestId('compendium-skeleton')
  const search = page.getByRole('searchbox', { name: 'Search compendium' })

  try {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await selectCharacterFromHome(page, character.name)
    await expect(summary).toBeVisible()
    await expect.poll(heldModule.requested).toBe(true)
    await compendium.click()
    await expect(skeleton).toBeVisible()
    await expect(skeleton).toHaveAttribute('aria-hidden', 'true')
    await expect(skeleton.locator('button, a, input, [tabindex]')).toHaveCount(0)
    await expect(page.getByRole('status').filter({ hasText: 'Loading Compendium…' })).toHaveCount(1)
    await expect(page.getByText('Loading page…', { exact: true })).toHaveCount(0)
    await expect(search).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('compendium-skeleton.png') })

    await builder.click()
    await expect(summary).toBeVisible()
    await expect(skeleton).toBeHidden()

    await compendium.click()
    await expect(skeleton).toBeVisible()
  } finally {
    heldModule.release()
  }

  await expect(search).toBeVisible()
  await expect(skeleton).toHaveCount(0)
  await builder.click()
  await expect(summary).toBeVisible()
  await page.evaluate(() => {
    const guard = new MutationObserver(() => {
      if (document.querySelector('[data-testid="compendium-skeleton"]')) {
        document.body.dataset.compendiumSkeletonReappeared = 'true'
      }
    })
    guard.observe(document.body, { subtree: true, childList: true })
  })
  await compendium.click()
  await expect(search).toBeVisible()
  await expect(page.locator('body')).not.toHaveAttribute(
    'data-compendium-skeleton-reappeared',
    'true',
  )
})

test('waits for the Compendium page before completing startup on its route', async ({ page }) => {
  await page.goto('/')
  await seedBundledCache(page)
  await page.evaluate(() => {
    localStorage.setItem('tb:bundled-srd-intro:v1', '1')
    history.replaceState(null, '', '#/compendium')
  })
  const heldModule = await holdWorkspaceModule(page, compendiumModule)
  const overlay = page.getByTestId('app-loading-overlay')

  try {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect.poll(heldModule.requested).toBe(true)
    await expect(page.getByTestId('game-data-status')).toHaveText('SRD Content Only')
    await expect(overlay).toContainText('Opening your workspace…')
    await expect(page.locator('#app-interactive-content')).toHaveAttribute('inert', '')
    await expect(page.locator('input[aria-label="Search compendium"]')).toHaveCount(0)
  } finally {
    heldModule.release()
  }

  await expect(overlay).toBeHidden()
  await expect(page.getByRole('searchbox', { name: 'Search compendium' })).toBeVisible()
})

test('recovers a failed Compendium module without reloading unsaved edits', async ({ page }) => {
  const character = makeCharacterFixture({ name: 'Compendium Recovery' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-compendium-recovery',
    characters: [character],
    gameData: MINIMAL_GAME_DATA,
  })
  await page.evaluate(() => history.replaceState(null, '', '#/compendium'))
  let requests = 0
  await page.route(compendiumModule, async (route) => {
    requests += 1
    if (requests === 1) await route.fulfill({ status: 503, body: 'Temporarily unavailable' })
    else await route.continue()
  })

  await page.reload({ waitUntil: 'domcontentloaded' })
  const failure = page.getByRole('alert').filter({ hasText: 'Compendium couldn’t load' })
  const reload = page.getByRole('button', { name: 'Reload app', exact: true })
  const rail = page.getByRole('navigation', { name: 'Primary workspaces' })
  await expect(failure).toBeVisible()
  await expect(page.getByTestId('app-loading-overlay')).toBeHidden()
  await expect(reload).toBeEnabled()
  await rail.getByRole('button', { name: 'Characters', exact: true }).click()
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Equipment', exact: true }).click()
  await page.getByRole('spinbutton', { name: 'GP', exact: true }).fill('7')
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await expect(save).toBeEnabled()

  await rail.getByRole('button', { name: 'Compendium', exact: true }).click()
  await expect(failure).toContainText('Save your character before reloading.')
  await expect(reload).toBeDisabled()
  expect(requests).toBe(1)
  await save.click()
  await expect(reload).toBeEnabled()
  await reload.click()
  await expect(page.getByRole('searchbox', { name: 'Search compendium' })).toBeVisible()
  expect(requests).toBe(2)
})

const startupThemes = [
  {
    appearance: 'light',
    accent: 'radiant',
    background: 'rgb(205, 206, 214)',
  },
  {
    appearance: 'dark',
    accent: 'rose',
    background: 'rgb(17, 17, 19)',
  },
] as const

for (const { appearance, accent, background } of startupThemes) {
  test(`matches the two startup overlays with web fonts blocked (${appearance})`, async ({
    page,
  }) => {
    await page.addInitScript(
      ({ appearance, accent }) => {
        localStorage.setItem('tb.theme.appearance', appearance)
        localStorage.setItem('tb.theme.accent', accent)
      },
      { appearance, accent },
    )
    await page.route('https://fonts.googleapis.com/**', (route) => route.abort())
    await page.route('https://fonts.gstatic.com/**', (route) => route.abort())

    let releaseRenderer = () => {}
    const rendererGate = new Promise<void>((resolve) => {
      releaseRenderer = resolve
    })
    await page.route('**/src/main.tsx', async (route) => {
      await rendererGate
      await route.continue()
    })
    const home = await holdCharacterLibrary(page)

    async function inspect(screen: Locator) {
      await expect(screen).toBeVisible()
      return screen.evaluate(async (overlay) => {
        await document.fonts.ready
        const heading = overlay.querySelector('h1')!
        const track = overlay.querySelector('.startup-track')!
        const bar = track.querySelector('.startup-indeterminate')!
        const overlayStyle = getComputedStyle(overlay)
        const frameStyle = getComputedStyle(overlay, '::before')
        const headingStyle = getComputedStyle(heading)
        const pixel = new OffscreenCanvas(1, 1).getContext('2d')!
        function luminance(element: Element) {
          pixel.fillStyle = getComputedStyle(element).backgroundColor
          pixel.fillRect(0, 0, 1, 1)
          const channels = [...pixel.getImageData(0, 0, 1, 1).data].map((value) => {
            const srgb = value / 255
            return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
          })
          return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
        }
        const [dim, bright] = [luminance(track), luminance(bar)].sort((a, b) => a - b)
        return {
          background: overlayStyle.backgroundColor,
          frameContent: frameStyle.content,
          frameWidth: frameStyle.borderTopWidth,
          overlayBorderWidth: overlayStyle.borderTopWidth,
          outline: overlayStyle.outlineStyle,
          font: headingStyle.fontFamily,
          fontLoaded: [...document.fonts].some(
            (font) =>
              font.family.replace(/^"|"$/g, '') === 'Cinzel Startup' && font.status === 'loaded',
          ),
          headingTop: heading.getBoundingClientRect().top,
          trackTop: track.getBoundingClientRect().top,
          trackWidth: track.getBoundingClientRect().width,
          indicatorContrast: (bright + 0.05) / (dim + 0.05),
        }
      })
    }

    try {
      await page.goto('/', { waitUntil: 'commit' })
      const first = await inspect(page.locator('#tb-pre-loader'))
      expect(first).toMatchObject({
        background,
        frameContent: 'none',
        frameWidth: '0px',
        overlayBorderWidth: '0px',
        outline: 'none',
        font: '"Cinzel Startup", serif',
        fontLoaded: true,
      })
      expect(first.indicatorContrast).toBeGreaterThanOrEqual(3)

      releaseRenderer()
      const second = page.getByTestId('app-loading-overlay')
      await expect(second).toBeFocused()
      expect(await inspect(second)).toEqual(first)
      // The saved interface scale is applied after React starts.
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '120%'
      })
      expect(await inspect(second)).toEqual(first)
    } finally {
      releaseRenderer()
      home.release()
    }
  })
}

for (const initialHash of ['', '#/build', '#/build/overview']) {
  test(`keeps the startup overlay visible until the Character Library is ready (${initialHash || 'home'})`, async ({
    page,
  }) => {
    const reducedMotion = initialHash !== ''
    await page.emulateMedia({ reducedMotion: reducedMotion ? 'reduce' : 'no-preference' })
    await page.goto('/')
    await seedBundledCache(page)
    await page.evaluate((hash) => {
      localStorage.setItem('tb:bundled-srd-intro:v1', '1')
      history.replaceState(null, '', hash || '/')
    }, initialHash)

    const home = await holdCharacterLibrary(page)

    try {
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect.poll(home.requested).toBe(true)
      await expect(page.getByTestId('game-data-status')).toHaveText('SRD Content Only')
      const overlay = page.getByTestId('app-loading-overlay')
      await expect(overlay).toContainText('Opening your workspace…')
      await expect(page.getByText('Loading page…')).toBeHidden()

      await overlay.evaluate((element) => {
        const observer = new MutationObserver(() => {
          if (element.querySelector('[role="status"]')?.textContent?.trim() !== 'Ready') return
          if (!element.classList.contains('startup-ready-exit')) return
          const { animationDelay, animationDuration } = getComputedStyle(element)
          const check = element.querySelector('[data-testid="startup-ready-check"]')
          Reflect.set(window, 'startupExit', {
            animationDelay,
            animationDuration,
            checkAnimation: check ? getComputedStyle(check).animationName : null,
            checkDuration: check ? getComputedStyle(check).animationDuration : null,
            busy: element.getAttribute('aria-busy'),
            workspaceInert: document
              .getElementById('app-interactive-content')
              ?.hasAttribute('inert'),
          })
          observer.disconnect()
        })
        observer.observe(element, {
          attributes: true,
          attributeFilter: ['class'],
          childList: true,
          characterData: true,
          subtree: true,
        })
      })
      home.release()
      await expect(overlay).toBeHidden()
      expect(await page.evaluate(() => Reflect.get(window, 'startupExit'))).toEqual({
        animationDelay: '0.5s',
        animationDuration: '0.16s',
        checkAnimation: reducedMotion ? 'none' : 'startup-ready-zoom',
        checkDuration: reducedMotion ? '0s' : '0.2s',
        busy: 'false',
        workspaceInert: true,
      })
      await expect(page.getByRole('button', { name: 'Create character' }).first()).toBeVisible()
    } finally {
      home.release()
    }
  })
}

test('opens source recovery while the first workspace is still loading', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'electronAPI', {
      value: {
        getBundledManifest: () => Promise.reject(new Error('Included SRD is unavailable')),
        getAppVersion: () => Promise.resolve('0.0.0'),
        onConfirmClose: () => () => {},
      },
    })
  })
  const home = await holdCharacterLibrary(page)

  try {
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await expect.poll(home.requested).toBe(true)
    await page.getByRole('button', { name: 'Change source' }).click()
    await expect(page.getByRole('dialog', { name: 'Choose Game Data' })).toBeVisible()
    await expect(page.getByLabel('Web Address')).toBeEditable()
    await expect(page.getByTestId('app-loading-overlay')).toBeHidden()
  } finally {
    home.release()
  }
})

test('opens an update requested from the toast after the startup overlay clears', async ({
  page,
}) => {
  await page.goto('/')
  await seedBundledCache(page)
  await page.evaluate(() => localStorage.setItem('tb:bundled-srd-intro:v1', '1'))
  await page.addInitScript(() => {
    Object.defineProperty(window, 'electronAPI', {
      value: {
        getAppVersion: () => Promise.resolve('0.0.0'),
        onConfirmClose: () => () => {},
        onUpdateAvailable: (
          callback: (update: {
            version: string
            changelog: string
            useReleaseDownloadPage: boolean
          }) => void,
        ) => {
          queueMicrotask(() =>
            callback({
              version: '1.2.3',
              changelog: 'Notes for the incoming release',
              useReleaseDownloadPage: false,
            }),
          )
          return () => {}
        },
      },
    })
  })
  const home = await holdCharacterLibrary(page)

  try {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect.poll(home.requested).toBe(true)
    const overlay = page.getByTestId('app-loading-overlay')
    await expect(overlay).toContainText('Opening your workspace…')
    await page.getByRole('button', { name: 'View', exact: true }).click()
    const update = page.getByRole('dialog', { name: 'Update Available — v1.2.3' })
    await expect(update).toBeHidden()
    await expect(overlay).toBeVisible()

    home.release()
    await expect(overlay).toBeHidden()
    await expect(update).toBeVisible()
    await expect(update.getByRole('region', { name: 'Release notes' })).toHaveText(
      'Notes for the incoming release',
    )
    await expect(update.getByRole('button', { name: 'Download', exact: true })).toBeVisible()
  } finally {
    home.release()
  }
})

test('installs a deferred download directly from App Updates', async ({ page }) => {
  await page.goto('/')
  await seedBundledCache(page)
  await page.evaluate(() => localStorage.setItem('tb:bundled-srd-intro:v1', '1'))

  const calls: string[] = []
  await page.exposeFunction('recordUpdateCall', (action: string) => {
    calls.push(action)
    if (action === 'install' && calls.filter((call) => call === 'install').length === 1) {
      throw new Error('Installer is temporarily unavailable.')
    }
  })
  await page.addInitScript(() => {
    const { recordUpdateCall } = window as typeof window & {
      recordUpdateCall: (action: string) => Promise<void>
    }
    const version = '1.2.3'
    const unsubscribe = () => {}
    let notifyDownloaded: (data: { version: string }) => void
    Object.defineProperty(window, 'electronAPI', {
      value: {
        getAppVersion: async () => '1.2.2',
        getUpdateStatus: async () => ({ status: 'idle' }),
        onConfirmClose: () => unsubscribe,
        onUpdateAvailable: (callback: (update: object) => void) => {
          queueMicrotask(() =>
            callback({ version, changelog: null, useReleaseDownloadPage: false }),
          )
          return unsubscribe
        },
        onUpdateDownloaded: (callback: typeof notifyDownloaded) => {
          notifyDownloaded = callback
          return unsubscribe
        },
        onDownloadProgress: () => unsubscribe,
        onUpdateError: () => unsubscribe,
        onUpdateCancelled: () => unsubscribe,
        checkForUpdate: () => recordUpdateCall('check'),
        downloadUpdate: async () => {
          await recordUpdateCall('download')
          notifyDownloaded({ version })
          return { success: true }
        },
        deferUpdate: () => recordUpdateCall('later'),
        installUpdate: () => recordUpdateCall('install'),
      },
    })
  })
  await page.reload()
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('button', { name: 'Check Now' })).toBeVisible()

  await page.getByRole('button', { name: 'App update available' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Download', exact: true }).click()
  const ready = page.getByRole('dialog', { name: 'Update Ready' })
  await ready.getByRole('button', { name: 'Later', exact: true }).click()
  await expect(ready).toBeHidden()
  expect(calls).toEqual(['download', 'later'])

  await page.getByRole('link', { name: 'Appearance' }).click()
  await page.getByRole('link', { name: 'General' }).click()
  const install = page.getByRole('button', { name: 'Install update', exact: true })
  await expect(install).toBeVisible()
  await expect(page.getByRole('button', { name: 'Check Now' })).toHaveCount(0)
  await expect(page.getByText('v1.2.3 is ready.', { exact: false })).toBeVisible()

  await install.click()
  await expect(page.getByRole('alert')).toContainText('Installer is temporarily unavailable.')
  await install.click()
  await expect(page.getByRole('button', { name: 'Preparing to restart…' })).toBeDisabled()
  await expect.poll(() => calls).toEqual(['download', 'later', 'install', 'install'])
})

test('recovers a failed deferred update from App Updates after startup', async ({ page }) => {
  await page.goto('/')
  await seedBundledCache(page)
  await page.evaluate(() => localStorage.setItem('tb:bundled-srd-intro:v1', '1'))
  await page.addInitScript(() => {
    const version = '1.2.3'
    const offer = { version, changelog: null, useReleaseDownloadPage: false }
    const unsubscribe = () => {}
    const availabilityListeners = new Set<(data: typeof offer) => void>()
    const checkingListeners = new Set<() => void>()
    let notifyDownloaded: (data: { version: string }) => void
    Object.defineProperty(window, 'electronAPI', {
      value: {
        getAppVersion: async () => '1.2.2',
        getUpdateStatus: async () => ({
          status: 'idle',
          deferredInstallFailure: { version, reason: 'package' },
        }),
        onConfirmClose: () => unsubscribe,
        onUpdateChecking: (callback: () => void) => {
          checkingListeners.add(callback)
          return () => {
            checkingListeners.delete(callback)
          }
        },
        onUpdateAvailable: (callback: (data: typeof offer) => void) => {
          availabilityListeners.add(callback)
          return () => {
            availabilityListeners.delete(callback)
          }
        },
        onUpdateDownloaded: (callback: typeof notifyDownloaded) => {
          notifyDownloaded = callback
          return unsubscribe
        },
        onUpdateNotAvailable: () => unsubscribe,
        onUpdateError: () => unsubscribe,
        onDownloadProgress: () => unsubscribe,
        onUpdateCancelled: () => unsubscribe,
        checkForUpdate: () => {
          for (const listener of checkingListeners) listener()
          for (const listener of availabilityListeners) {
            listener(offer)
            listener(offer)
          }
          return Promise.resolve({ success: true, data: { status: 'available', version } })
        },
        downloadUpdate: () => {
          notifyDownloaded({ version })
          return Promise.resolve({ success: true })
        },
        deferUpdate: () => Promise.resolve(),
      },
    })
  })
  const home = await holdCharacterLibrary(page)
  const notice = page.getByText('Scheduled update failed', { exact: true })
  try {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect.poll(home.requested).toBe(true)
    await expect(page.getByTestId('app-loading-overlay')).toBeVisible()
    await expect(notice).toBeHidden()
  } finally {
    home.release()
  }

  await expect(notice).toBeVisible()
  await page.getByRole('button', { name: 'Close toast' }).click()
  await expect(notice).toBeHidden()
  await page.getByRole('button', { name: 'Notifications, new activity', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Notifications', exact: true })
    .getByRole('button', { name: 'Details: Scheduled update failed', exact: true })
    .click()
  const failureDetails = page.getByRole('dialog', {
    name: 'Scheduled update failed',
  })
  await expect(failureDetails).toContainText('installer for v1.2.3 is missing')
  await failureDetails.getByRole('link', { name: 'App Updates', exact: true }).click()
  await expect(failureDetails).toBeHidden()
  await expect(page.getByRole('heading', { name: 'App Updates' })).toBeVisible()
  const failedPackage = page.getByText(
    'The downloaded installer for v1.2.3 is missing or could not be used. Check for updates to download it again.',
  )
  await expect(failedPackage).toBeVisible()

  await page.getByRole('button', { name: 'Check Now' }).click()
  const availableToast = page
    .locator('[data-sonner-toast]')
    .filter({ hasText: 'Update v1.2.3 available' })
  await expect(availableToast).toHaveCount(1)
  await expect(availableToast.locator('[data-app-toast-countdown]')).toHaveCSS(
    'animation-duration',
    '8s',
  )
  await page.getByRole('button', { name: 'Notifications, new activity', exact: true }).click()
  const history = page.getByRole('dialog', { name: 'Notifications', exact: true })
  const availableHistory = history
    .getByRole('listitem')
    .filter({ hasText: 'Update v1.2.3 available' })
  await expect(availableHistory).toHaveCount(1)
  await expect(
    history.getByRole('button', {
      name: 'Details: Scheduled update failed',
      exact: true,
    }),
  ).toHaveCount(1)
  await page.keyboard.press('Escape')
  await availableToast.getByRole('button', { name: 'View', exact: true }).click()
  await expect(
    page.getByRole('dialog').getByRole('button', { name: 'Download', exact: true }),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(availableToast).toBeHidden()
  await page.getByRole('button', { name: 'Check Now' }).click()
  await expect(availableToast).toHaveCount(1)
  await page.getByRole('button', { name: 'Notifications', exact: true }).click()
  await expect(availableHistory).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'App update available' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Download', exact: true }).click()
  const ready = page.getByRole('dialog', { name: 'Update Ready' })
  await ready.getByRole('button', { name: 'Later', exact: true }).click()
  await expect(ready).toBeHidden()
  await expect(page.getByRole('button', { name: 'Install update', exact: true })).toBeVisible()
  await expect(failedPackage).toHaveCount(0)
})

test('first Tab can bypass the shell and reach the current workspace', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await seedBundledCache(page)
  await page.evaluate(() => localStorage.setItem('tb:bundled-srd-intro:v1', '1'))
  await page.reload()
  const startup = page.getByTestId('app-loading-overlay')
  await expect(startup).toBeHidden()
  const main = page.getByRole('main')
  const search = main.getByRole('searchbox', { name: 'Search characters' })
  await expect(search).toBeVisible()

  const skip = page.getByRole('link', { name: 'Skip to main content' })
  await expect(skip).not.toBeInViewport()
  await page.keyboard.press('Tab')
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport()
  const libraryUrl = page.url()
  await page.keyboard.press('Enter')
  await expect(main).toBeFocused()
  await expect(page).toHaveURL(libraryUrl)
  await expect(skip).not.toBeInViewport()
  await page.keyboard.press('Tab')
  await expect(search).toBeFocused()

  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await expect(save.getByText('Save character', { exact: true })).toBeVisible()
  await page.goto('/#/settings?section=shortcuts')
  await page.setViewportSize({ width: 500, height: 420 })
  await page.reload()
  await expect(startup).toBeHidden()
  const guide = main.getByRole('region', { name: 'Keyboard Shortcuts' })
  await expect(guide).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport()
  await page.keyboard.press('Enter')
  await expect(main).toBeFocused()
  await expect(page).toHaveURL(/\/settings\?section=shortcuts$/)
  await page.keyboard.press('Tab')
  await expect(guide).toBeFocused()
  await expect(save).toBeVisible()
})

test('New Character opens over Settings and returns to the same focused control', async ({
  page,
}) => {
  await page.goto('/')
  await seedBundledCache(page)
  await page.evaluate(() => localStorage.setItem('tb:bundled-srd-intro:v1', '1'))
  await page.addInitScript(() => {
    Object.defineProperty(window, 'electronAPI', {
      value: {
        platform: 'win32',
        getAppVersion: () => Promise.resolve('1.0.0'),
        onConfirmClose: () => () => {},
      },
    })
  })
  await page.goto('/#/settings?section=shortcuts')
  const wizardModule = await holdWorkspaceModule(
    page,
    /\/src\/components\/character\/wizard\/CharacterCreationWizard\.tsx(?:\?|$)/,
  )
  const startup = page.getByTestId('app-loading-overlay')
  try {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect.poll(wizardModule.requested).toBe(true)
    await expect(page.getByText('Open Character Creator', { exact: true })).toBeVisible()
    await expect(startup.getByRole('status')).toHaveText('Opening your workspace…')
  } finally {
    wizardModule.release()
  }

  const guide = page.getByRole('region', { name: 'Keyboard Shortcuts', exact: true })
  await expect(startup).toBeHidden()
  await expect(guide.getByText('Open Character Creator', { exact: true })).toBeVisible()
  await guide.focus()
  const settingsUrl = page.url()
  await page.keyboard.press('Control+p')
  await expect(page).toHaveURL(settingsUrl)
  await expect(guide).toBeFocused()
  await page.keyboard.press('Control+n')

  const creator = page.getByRole('dialog', { name: 'Create new character' })
  await expect(creator.getByRole('heading', { name: 'Create new character' })).toBeFocused()
  await expect(page).toHaveURL(settingsUrl)
  await page.keyboard.press('Control+n')
  await expect(creator).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(creator).toBeHidden()
  await expect(guide).toBeFocused()
  await expect(page).toHaveURL(settingsUrl)
})

test('Ctrl+P opens the editor draft PDF page without saving', async ({ page }) => {
  const character = makeCharacterFixture({ name: 'Saved character', originSystem: '2014' })
  const draft = 'Character with an unsaved edit'
  const saves: string[] = []
  await page.goto('/')
  await seedAppState(page, { sourcePath: 'e2e-pdf-shortcut', characters: [character] })
  await page.evaluate(() => localStorage.setItem('tb:bundled-srd-intro:v1', '1'))
  await page.exposeFunction('recordPdfSave', (filename: string) => {
    saves.push(filename)
  })
  await page.addInitScript(() => {
    const { recordPdfSave } = window as typeof window & {
      recordPdfSave: (filename: string) => Promise<void>
    }
    Object.defineProperty(window, 'electronAPI', {
      value: {
        platform: 'win32',
        getAppVersion: () => Promise.resolve('1.0.0'),
        onConfirmClose: () => () => {},
        savePdfFile: async (filename: string) => {
          document.documentElement.dataset.requestedPdfFilename = filename
          await recordPdfSave(filename)
          return true
        },
      },
    })
  })
  await page.reload()
  await openCharacterFromHome(page, character.name)
  await page.evaluate(() => {
    location.hash = '/details/characteristics'
  })
  const name = page.getByPlaceholder('Character name', { exact: true })
  await name.fill(draft)
  const editorUrl = page.url()
  await page.keyboard.press('Control+p')

  await expect(page).toHaveURL(/\/character-sheet\/2014\/official$/)
  const generate = page.getByRole('button', { name: 'Generate preview', exact: true })
  const save = page.getByRole('button', { name: 'Save PDF', exact: true })
  await expect(generate).toBeFocused()
  await expect(generate).toHaveAccessibleDescription('Includes unsaved edits')
  await expect(save).toBeDisabled()
  expect(saves).toEqual([])

  await page.keyboard.press('Enter')
  await expect(save).toBeEnabled()
  const sheetUrl = page.url()
  await page.keyboard.press('Control+p')
  await expect(page).toHaveURL(sheetUrl)
  expect(
    await page.evaluate(() => document.documentElement.dataset.requestedPdfFilename),
  ).toBeUndefined()

  await save.click()
  await expect.poll(() => saves).toEqual([`${draft}.pdf`])
  expect(await readPersistedCharacters(page)).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: character.id, name: character.name })]),
  )

  await page.goBack()
  await expect(page).toHaveURL(editorUrl)
  await expect(name).toHaveValue(draft)
  await page.goForward()
  await expect(generate).toBeVisible()
  await expect(generate).not.toBeFocused()
  expect(saves).toHaveLength(1)
})

test('opens and reads the Keyboard Shortcuts reference using the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 420 })
  await page.goto('/')
  await seedBundledCache(page)
  await page.evaluate(() => localStorage.setItem('tb:bundled-srd-intro:v1', '1'))
  await page.reload()

  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter')
  const navigation = page.getByRole('complementary', { name: 'Settings navigation' })
  await navigation.getByRole('link', { name: 'Game Data' }).focus()
  const shortcuts = navigation.getByRole('link', { name: 'Keyboard Shortcuts' })
  await page.keyboard.press('Tab')
  await expect(shortcuts).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/settings\?section=shortcuts$/)
  await expect(shortcuts).toHaveAttribute('aria-current', 'page')
  await expect(shortcuts).toBeFocused()

  const guide = page.getByRole('region', { name: 'Keyboard Shortcuts', exact: true })
  await expect(
    guide.getByRole('heading', { name: 'Keyboard Shortcuts', exact: true }),
  ).toBeVisible()
  for (const [command, letter] of [
    ['Open Character Creator', 'N'],
    ['Save current draft', 'S'],
    ['Open Character Sheet', 'P'],
  ]) {
    const row = guide.locator('dt').filter({ hasText: command }).locator('..')
    await expect(row).toContainText(new RegExp(`Ctrl\\s*\\+\\s*${letter}`))
  }
  await expect(
    guide.getByRole('heading', { name: 'Keyboard Navigation', exact: true }),
  ).toBeAttached()
  await expect(guide.getByText('Opens the PDF page for the active character.')).toBeVisible()
  const lastShortcut = guide.getByText('Restore automatic sizing', { exact: true })
  await expect(guide.getByRole('heading', { name: 'Rules previews' })).toBeAttached()
  await expect(guide.getByRole('heading', { name: 'Options pane' })).toBeAttached()
  await expect(lastShortcut).not.toBeInViewport()
  for (
    let step = 0;
    step < 8 && !(await guide.evaluate((element) => element.matches(':focus')));
    step++
  ) {
    await page.keyboard.press('Tab')
  }
  await expect(guide).toBeFocused()
  await page.keyboard.press('End')
  await expect(lastShortcut).toBeInViewport()
  await expect
    .poll(() => guide.evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBe(0)

  const primary = page.getByRole('navigation', { name: 'Primary workspaces' })
  const characters = primary.getByRole('button', { name: 'Characters', exact: true })
  const titleBar = page.locator('[data-slot="electron-title-bar"]')
  const titleBarClearance = async () => {
    const [bar, button] = await Promise.all([titleBar.boundingBox(), characters.boundingBox()])
    if (!bar || !button) throw new Error('Title bar or Characters button is missing')
    return button.y - (bar.y + bar.height)
  }
  expect(await titleBarClearance()).toBeLessThan(0)

  await page.addInitScript(() => {
    Object.defineProperty(window, 'electronAPI', {
      value: {
        platform: 'darwin',
        getAppVersion: () => Promise.resolve('1.0.0'),
        onConfirmClose: () => () => {},
      },
    })
  })
  await page.reload()
  await expect(shortcuts).toHaveAttribute('aria-current', 'page')
  await expect(guide).toBeVisible()
  await expect(guide.locator('kbd', { hasText: /^Command$/ })).toHaveCount(3)
  await expect(guide.locator('kbd', { hasText: /^Ctrl$/ })).toHaveCount(0)
  expect(await titleBarClearance()).toBeGreaterThanOrEqual(0)
  expect((await titleBar.boundingBox())?.x).toBeGreaterThanOrEqual(88)
  await characters.click()
  await expect(page.getByRole('heading', { name: 'Characters', exact: true })).toBeVisible()
})

test('browses bundled changelog history offline in a compact viewport', async ({ page }) => {
  await page.goto('/')
  await seedBundledCache(page)
  await page.evaluate(() => localStorage.setItem('tb:bundled-srd-intro:v1', '1'))
  const installed = '7.2.0'
  const previous = '7.1.0'
  const upcoming = '7.3.0'
  const installedNotes = 'The character sheet now shows prepared spells.'
  const previousNotes = 'Character backups can be restored from the Library.'
  const lastNote = 'Keyboard shortcuts work while browsing release notes.'
  const history = getReleaseHistory(
    [
      [upcoming, 'A future release.'],
      [
        installed,
        [
          installedNotes,
          ...Array.from({ length: 20 }, (_, index) => `Release note ${index + 2}`),
          lastNote,
        ].join('\n- '),
      ],
      [previous, previousNotes],
    ]
      .map(([version, entry]) =>
        [
          '<details>',
          `<summary><strong>v${version}</strong></summary>`,
          '',
          `- ${entry}`,
          '</details>',
        ].join('\n'),
      )
      .join('\n\n'),
    installed,
  )
  await page.addInitScript(
    ({ releases, version }) => {
      Object.defineProperty(window, 'electronAPI', {
        value: {
          getAppVersion: async () => version,
          getReleaseHistory: async () => releases,
          onConfirmClose: () => () => {},
        },
      })
    },
    { releases: history, version: installed },
  )
  await page.evaluate(() => window.history.replaceState(null, '', '#/settings'))
  await page.reload()
  const openChangelog = page.getByRole('button', { name: `Changelog (v${installed})` })
  await expect(openChangelog).toBeVisible()
  await page.context().setOffline(true)

  await page.setViewportSize({ width: 500, height: 420 })
  await openChangelog.click()
  const dialog = page.getByRole('dialog')
  const notes = dialog.getByRole('region', { name: 'Release notes' })
  const selector = dialog.getByRole('combobox', { name: 'Release version' })
  await expect(dialog).toHaveAccessibleName(`Changelog — v${installed}`)
  await expect(notes).toContainText(installedNotes)
  const close = dialog.getByRole('button', { name: 'Close', exact: true }).first()
  await expect(close).toBeInViewport()
  await expect(selector).toBeInViewport()
  const tail = notes.getByText(lastNote, { exact: true })
  await expect(tail).not.toBeInViewport()
  await notes.focus()
  await expect(notes).toBeFocused()
  await page.keyboard.press('End')
  await expect(tail).toBeInViewport()
  await expect(close).toBeInViewport()
  await expect(selector).toBeInViewport()

  await selector.click()
  await expect(page.getByRole('option', { name: `v${upcoming}` })).toHaveCount(0)
  await page.getByRole('option', { name: `v${previous}` }).click()
  await expect(dialog).toHaveAccessibleName(`Changelog — v${previous}`)
  await expect(notes).toContainText(previousNotes)

  await page.keyboard.press('Escape')
  await expect(openChangelog).toBeFocused()
  await openChangelog.click()
  await expect(dialog).toHaveAccessibleName(`Changelog — v${installed}`)
})

test('startup data source modal supports remote/local setup flow', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Choose Game Data' }).first()).toBeVisible()
  await seedBundledCache(page)
  await page.evaluate(() => localStorage.removeItem('tb:bundled-srd-intro:v1'))
  await page.reload()

  const welcome = page.getByRole('dialog', { name: 'Welcome to Tavern Born' })
  const addContent = welcome.getByRole('button', { name: 'Add additional content' })
  const getStarted = welcome.getByRole('button', { name: 'Get started' })
  await expect(welcome.getByRole('heading', { name: 'Welcome to Tavern Born' })).toBeFocused()
  await expect(page.getByText(/includes the 2014 and 2024 5e SRDs/)).toBeVisible()

  await page.keyboard.press('Shift+Tab')
  await expect(getStarted).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(addContent).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(getStarted).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(addContent).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Add additional content' })).toBeVisible()
  await expect(page.getByText('Expand your character choices.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Choose a Source' })).toBeVisible()
  await expect(page.getByRole('link', { name: '5etools community wiki' })).toBeVisible()
  await expect(page.getByText(/Select 5etools compatible JSON data/)).toBeVisible()

  await page.getByRole('button', { name: 'Back' }).click()
  await expect(page.getByRole('heading', { name: 'Welcome to Tavern Born' })).toBeVisible()
  await page.getByRole('button', { name: 'Add additional content' }).click()

  await expect(page.getByRole('tab', { name: 'Online' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'This Computer' })).toBeVisible()

  await page.getByRole('tab', { name: 'This Computer' }).click()
  await expect(page.getByRole('button', { name: 'Browse folders' })).toBeVisible()

  await page.getByRole('tab', { name: 'Online' }).click()
  await expect(page.getByLabel('Web Address')).toBeVisible()
  await page
    .getByLabel('Web Address')
    .fill('https://raw.githubusercontent.com/5etools-mirror-3/5etools-src/master')
  await expect(page.getByLabel('Web Address')).toHaveValue(
    'https://raw.githubusercontent.com/5etools-mirror-3/5etools-src/master',
  )
})
