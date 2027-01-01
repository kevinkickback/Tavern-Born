import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { readSavedCharacter } from '@/types/characterSchema'
import { CURRENT_CHARACTER_SCHEMA_VERSION } from '../../src/lib/schema/characterSchemaVersion'
import {
  ensureStartupPromptResolved,
  readPersistedCharacters,
  seedAppState,
} from './helpers/startup'

function loadLibraryCharacters(): Record<string, unknown>[] {
  const fixturePath = path.resolve('tests/fixtures/equipment-e2e.tbc')
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf-8')) as Record<string, unknown>
  return [
    {
      ...fixture,
      id: 'library-alpha',
      name: 'Alpha Hero',
      lastModified: '2026-01-02T00:00:00.000Z',
    },
    {
      ...fixture,
      id: 'library-bravo',
      name: 'Bravo Mage',
      classProgression: [{ name: 'Wizard', source: 'PHB', levels: 1 }],
      initialClass: { name: 'Wizard', source: 'PHB' },
      lastModified: '2026-01-03T00:00:00.000Z',
    },
  ]
}

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-library-seed',
    characters: loadLibraryCharacters(),
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-library-seed')
})

test('sidebar views, filters, sort and group compose with toolbar search', async ({ page }) => {
  await page.getByRole('button', { name: '5.5e (2024) 0' }).click()
  await expect(
    page.getByRole('heading', { name: 'No characters match this filter.' }),
  ).toBeVisible()

  const [classic, second] = loadLibraryCharacters()
  const revised = {
    ...second,
    id: 'library-revised',
    name: 'Charlie Revised',
    originSystem: '2024',
  }
  await seedAppState(page, {
    sourcePath: 'e2e-library-seed',
    characters: [classic, second, revised],
  })
  await page.reload()
  await page.setViewportSize({ width: 900, height: 700 })

  const sidebar = page.getByRole('complementary', { name: 'Characters navigation' })
  const views = sidebar.getByRole('region', { name: 'View' })
  const filters = sidebar.getByRole('region', { name: 'Filter' })
  const group = sidebar.getByRole('region', { name: 'Group' })
  const gridView = views.getByRole('button', { name: 'Grid view' })
  const listView = views.getByRole('button', { name: 'List view' })
  const toolbar = page.locator('[data-slot="workspace-toolbar"]')
  const search = toolbar.getByRole('searchbox', { name: 'Search characters' })
  const renderedNames = page.locator('main h3')
  await expect(sidebar.getByRole('heading')).toHaveText(['View', 'Filter', 'Sort', 'Group'])
  await expect(gridView).toHaveAttribute('aria-pressed', 'true')
  await expect(filters.getByRole('button', { name: 'All 3', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(filters.getByRole('button', { name: 'Pending Choices 3' })).toBeVisible()
  await expect(toolbar.getByRole('button', { name: 'Import', exact: true })).toBeVisible()
  await expect(toolbar.getByRole('button', { name: 'Export library' })).toBeVisible()
  await expect(toolbar.getByRole('button', { name: /^(grid|gallery|list) view$/i })).toHaveCount(0)
  await expect(toolbar.getByRole('button', { name: 'Select multiple' })).toHaveCount(0)
  await expect(toolbar.getByRole('combobox')).toHaveCount(0)

  await filters.getByRole('button', { name: '5.5e (2024) 1' }).click()
  await expect(renderedNames).toHaveText(['Charlie Revised'])
  await search.fill('Alpha')
  await expect(renderedNames).toHaveCount(0)
  await expect(toolbar.getByRole('button', { name: 'Import', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create character', exact: true })).toBeVisible()
  await search.clear()

  await group.getByRole('button', { name: 'Select multiple' }).click()
  await page.getByRole('button', { name: 'Select visible', exact: true }).click()
  await filters.getByRole('button', { name: '5e (2014) 2' }).click()
  await expect(page.getByText('1 selected (1 hidden)')).toBeVisible()
  await group.getByRole('button', { name: 'Cancel selection' }).click()

  await sidebar.getByRole('combobox', { name: 'Sort', exact: true }).click()
  await page.getByRole('option', { name: 'Name (A–Z)' }).click()
  await expect(renderedNames).toHaveText(['Alpha Hero', 'Bravo Mage'])
  await sidebar.getByRole('combobox', { name: 'Group', exact: true }).click()
  await page.getByRole('option', { name: 'Class', exact: true }).click()
  await expect(page.locator('main section').filter({ hasText: /^Fighter 1/ })).toHaveCount(1)
  await expect(renderedNames).toHaveText(['Alpha Hero', 'Bravo Mage'])

  await listView.focus()
  const gridBox = (await gridView.boundingBox())!
  const listBox = (await listView.boundingBox())!
  expect(listBox.y).toBe(gridBox.y)
  expect(listBox.x).toBeGreaterThan(gridBox.x + gridBox.width)
  await listView.press('Space')
  await expect(listView).toHaveAttribute('aria-pressed', 'true')
  await expect(gridView).toHaveAttribute('aria-pressed', 'false')
  await expect(renderedNames).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Duplicate Alpha Hero' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Export Alpha Hero' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Delete Alpha Hero' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Actions for Alpha Hero' })).toBeHidden()
  const alphaRow = page.getByRole('button', { name: /^Alpha Hero/ })
  await expect(alphaRow.getByText('Level 1', { exact: true })).toHaveCSS('text-align', 'left')
  await expect(alphaRow.getByText('5e (2014)', { exact: true })).toHaveCSS('text-align', 'left')
  await expect(page.getByRole('button', { name: 'Duplicate Charlie Revised' })).toHaveCount(0)
  await filters.getByRole('button', { name: '5.5e (2024) 1' }).click()
  const revisedRow = page.getByRole('button', { name: /^Charlie Revised/ })
  await expect(revisedRow.getByText('5.5e (2024)', { exact: true })).toBeVisible()
  await filters.getByRole('button', { name: '5e (2014) 2' }).click()
  await gridView.click()
  await expect(renderedNames).toHaveText(['Alpha Hero', 'Bravo Mage'])

  const rows = filters.getByRole('button').or(sidebar.getByRole('combobox'))
  const dimensions = await rows.evaluateAll((controls) =>
    controls.map((el) => {
      const style = getComputedStyle(el)
      return [style.height, style.width, style.fontSize, style.paddingLeft]
    }),
  )
  expect(dimensions).toHaveLength(6)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const standardRow = await page
    .getByRole('link', { name: 'General', exact: true })
    .evaluate((el) => {
      const style = getComputedStyle(el)
      return [style.height, style.width, style.fontSize, style.paddingLeft]
    })
  for (const row of dimensions) expect(row).toEqual(standardRow)
})

test('secondary sidebar stays collapsed across workspaces and reloads', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const rail = page.getByRole('navigation', { name: 'Primary workspaces' })
  const toggle = rail.getByRole('button', { name: /^(Collapse|Expand) secondary sidebar$/ })
  const shell = page.locator('#app-interactive-content')
  const sidebar = page.getByRole('complementary', { name: 'Characters navigation' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(toggle.locator('.lucide-panel-left-close')).toBeVisible()
  const filter = sidebar.getByRole('button', { name: '5.5e (2024) 0' })
  await filter.click()
  const content = page.locator('main').locator('..')
  const status = page.getByTestId('app-status-bar')
  const sidebarWidth = (await sidebar.boundingBox())!.width
  const openContent = (await content.boundingBox())!
  const openStatus = (await status.boundingBox())!
  const shellBounds = (await shell.boundingBox())!
  const railBounds = (await rail.locator('..').boundingBox())!
  const rightGap = shellBounds.x + shellBounds.width - (openContent.x + openContent.width)
  const reclaimedWidth = sidebarWidth - rightGap
  expect(rightGap).toBeGreaterThan(0)
  await shell.evaluate((element) => {
    element.addEventListener('transitionrun', (event) => {
      if (
        !(event instanceof TransitionEvent) ||
        event.target !== element ||
        event.propertyName !== 'grid-template-columns'
      )
        return
      element.dataset.sidebarTransitions = String(
        Number(element.dataset.sidebarTransitions ?? 0) + 1,
      )
    })
  })

  await toggle.focus()
  await toggle.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(toggle.locator('.lucide-panel-left-open')).toBeVisible()
  await expect(sidebar).toHaveCount(0)
  await expect(filter).toHaveCount(0)
  await expect(toggle).toBeFocused()
  await expect(shell).toHaveAttribute('data-sidebar-transitions', '1')
  await expect
    .poll(async () => (await content.boundingBox())!.width - openContent.width)
    .toBeCloseTo(reclaimedWidth)
  await expect
    .poll(async () => (await status.boundingBox())!.width - openStatus.width)
    .toBeCloseTo(reclaimedWidth)
  const closedContent = (await content.boundingBox())!
  expect(closedContent.x - (railBounds.x + railBounds.width)).toBeCloseTo(rightGap)
  expect(shellBounds.x + shellBounds.width - (closedContent.x + closedContent.width)).toBeCloseTo(
    rightGap,
  )
  await expect(page.locator('#secondary-workspace-sidebar')).toHaveCSS('opacity', '0')

  await toggle.press('Space')
  await expect(filter).toHaveAttribute('aria-pressed', 'true')
  await expect(shell).toHaveAttribute('data-sidebar-transitions', '2')
  await expect.poll(async () => (await content.boundingBox())!.width).toBeCloseTo(openContent.width)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(shell).toHaveCSS('transition-property', 'none')
  await toggle.click()
  expect((await content.boundingBox())!.width - openContent.width).toBeCloseTo(reclaimedWidth)
  await rail.getByRole('button', { name: 'Settings', exact: true }).click()
  const settingsSidebar = page.getByRole('complementary', { name: 'Settings navigation' })
  await expect(page.getByRole('region', { name: 'General', exact: true })).toBeVisible()
  await expect(settingsSidebar).toHaveCount(0)
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = '/src/store/appPreferencesStore.ts'
        const { useAppPreferencesStore } = await import(path)
        const stored = await useAppPreferencesStore.persist
          .getOptions()
          .storage.getItem('app-preferences-storage')
        return stored?.state.secondarySidebarOpen
      }),
    )
    .toBe(false)

  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-library-seed')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(settingsSidebar).toHaveCount(0)
  await toggle.click()
  const appearance = settingsSidebar.getByRole('link', { name: 'Appearance' })
  await appearance.click()
  await expect(appearance).toHaveAttribute('aria-current', 'page')
})

test('card favorites, exports and keyboard activation survive sorting, view changes and reload', async ({
  page,
}) => {
  const alpha = page.getByRole('button', { name: 'Favorite Alpha Hero', exact: true })
  const bravo = page.getByRole('button', { name: 'Favorite Bravo Mage', exact: true })
  const favoriteButtons = page.getByRole('button', { name: /^Favorite / })
  const sidebar = page.getByRole('complementary', { name: 'Characters navigation' })
  await sidebar.getByRole('combobox', { name: 'Sort', exact: true }).click()
  await page.getByRole('option', { name: 'Name (Z–A)' }).click()
  await expect(favoriteButtons.first()).toHaveAccessibleName('Favorite Bravo Mage')
  const card = page.locator('[data-slot="character-card-hit-area"]').filter({ has: alpha })
  const actions = card.locator('[data-slot="character-card-actions"]')
  const exportButton = actions.getByRole('button', { name: 'Export Alpha Hero' })
  const details = [
    actions,
    card.getByText('5e (2014)', { exact: true }),
    card.locator('[data-slot="character-card-date"]'),
  ]
  const expectDetailsOpacity = async (opacity: string) => {
    for (const detail of details) await expect(detail).toHaveCSS('opacity', opacity)
  }

  await test.step('pointer reordering and exports hide details; keyboard reveals them', async () => {
    await card.hover()
    await expectDetailsOpacity('1')
    await alpha.click()
    await expect(alpha).toHaveAttribute('aria-pressed', 'true')
    await expect(favoriteButtons.first()).toHaveAccessibleName('Favorite Alpha Hero')
    await page.mouse.move(0, 0)
    await expectDetailsOpacity('0')

    await card.hover()
    const download = page.waitForEvent('download')
    await exportButton.click()
    expect((await download).suggestedFilename()).toMatch(/\.tbc$/)
    await page.mouse.move(0, 0)
    await expect(exportButton).toBeFocused()
    await expectDetailsOpacity('0')

    await page.keyboard.press('Shift+Tab')
    await expect(actions.getByRole('button', { name: 'Duplicate Alpha Hero' })).toBeFocused()
    await expectDetailsOpacity('1')

    await page.keyboard.press('Tab')
    await expect(exportButton).toBeFocused()
    const secondDownload = page.waitForEvent('download')
    await exportButton.click()
    await secondDownload
    await page.mouse.move(0, 0)
    await expect(exportButton).toBeFocused()
    await expectDetailsOpacity('0')
  })

  await alpha.press('Space')
  await expect(alpha).toHaveAttribute('aria-pressed', 'false')
  await expect(favoriteButtons.first()).toHaveAccessibleName('Favorite Bravo Mage')

  await test.step('keyboard favorites retain identity in Grid, List and reopened state', async () => {
    await alpha.focus()
    await alpha.press('Space')
    await expect(alpha).toHaveAttribute('aria-pressed', 'true')
    await expect(bravo).toHaveAttribute('aria-pressed', 'false')
    await expect(favoriteButtons.first()).toHaveAccessibleName('Favorite Alpha Hero')
    await expect(alpha).toBeFocused()
    await expect(actions.getByRole('button').first()).toHaveAccessibleName('Favorite Alpha Hero')
    const favoriteBorder = card.locator('.character-card-favorite')
    const animation = () =>
      favoriteBorder.evaluate((el) => getComputedStyle(el, '::after').animationName)
    await expect.poll(animation).toBe('character-favorite-shine')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect.poll(animation).toBe('none')
    await expect(page.getByRole('heading', { name: 'Alpha Hero', exact: true })).toBeVisible()

    await sidebar.getByRole('combobox', { name: 'Group', exact: true }).click()
    await page.getByRole('option', { name: 'Class', exact: true }).click()
    await expect(page.locator('main section').first()).toContainText('Favorites')
    await page.getByRole('button', { name: 'List view' }).click()
    await alpha.focus()
    await alpha.press('Space')
    await expect(alpha).toHaveAttribute('aria-pressed', 'false')
    await expect(alpha).toBeFocused()
    await expect(alpha).toBeInViewport()
    await alpha.press('Space')
    await expect(alpha).toHaveAttribute('aria-pressed', 'true')
    await expect(favoriteButtons.first()).toHaveAccessibleName('Favorite Alpha Hero')
    await expect(page.getByRole('button', { name: /^Alpha Hero/ })).toBeVisible()
    const originalViewport = page.viewportSize()!
    await page.setViewportSize({ width: 420, height: originalViewport.height })
    await expect(page.getByRole('button', { name: 'Actions for Alpha Hero' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Duplicate Alpha Hero' })).toBeHidden()
    await page.setViewportSize(originalViewport)
    await page.reload()
    await ensureStartupPromptResolved(page, 'e2e-library-seed')
    await expect(alpha).toHaveAttribute('aria-pressed', 'true')
    await alpha.click()
    await expect(alpha).toHaveAttribute('aria-pressed', 'false')
    await page.getByRole('button', { name: 'Grid view' }).click()
    await expect(alpha).toHaveAttribute('aria-pressed', 'false')
  })

  await sidebar.getByRole('combobox', { name: 'Group', exact: true }).click()
  await page.getByRole('option', { name: 'None', exact: true }).click()
  await page.emulateMedia({ reducedMotion: 'no-preference' })

  await test.step('Grid traversal and activation retain focus through warnings', async () => {
    await page.getByRole('searchbox', { name: 'Search characters' }).fill('Alpha Hero')
    await page.mouse.move(0, 0)

    const open = card.getByRole('button', { name: 'Alpha Hero', exact: true })
    const create = page.getByRole('button', { name: 'Create character', exact: true })
    await create.focus()
    await page.keyboard.press('Tab')
    await expect(open).toBeFocused()
    await expect
      .poll(() =>
        card.evaluate((element) => {
          const style = getComputedStyle(element)
          return style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0
        }),
      )
      .toBe(true)

    expect(
      await card.evaluate((element) => {
        const { left, top, right, bottom } = element.getBoundingClientRect()
        const corners = [
          [left + 1, top + 1],
          [right - 1, top + 1],
          [left + 1, bottom - 1],
          [right - 1, bottom - 1],
        ]
        return corners.every(([x, y]) => element.contains(document.elementFromPoint(x, y)))
      }),
    ).toBe(true)

    await page.keyboard.press('Tab')
    await expect(alpha).toBeFocused()
    await page.keyboard.press('Shift+Tab')

    const warning = page.getByRole('dialog', { name: 'Additional content unavailable' })
    await page.keyboard.press('Enter')
    await expect(warning).toContainText('Alpha Hero')
    await expect(
      warning.getByRole('heading', { name: 'Additional content unavailable' }),
    ).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(open).toBeFocused()

    // Assistive technology can invoke the card while DOM focus is still on another control.
    await page.getByRole('searchbox', { name: 'Search characters' }).focus()
    await open.dispatchEvent('click')
    await expect(warning).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(open).toBeFocused()

    await page.keyboard.press('Enter')
    await warning.getByRole('button', { name: 'Open with limited access' }).press('Enter')
    await expect(page.locator('header').getByText('Alpha Hero', { exact: true })).toBeVisible()
    await expect(open).toHaveAttribute('aria-current', 'true')
    await expect(open).toBeFocused()

    await create.focus()
    await page.keyboard.press('Tab')
    await expect(open).toBeFocused()
    await open.click()
    await page.mouse.move(0, 0)
    await expect(card.locator('[data-slot="character-card-actions"]')).toHaveCSS('opacity', '0')
    await expect(card).toHaveCSS('outline-style', 'none')
  })
})

test('character deletion persists and its confirmation can be skipped and restored', async ({
  page,
}) => {
  const [alpha, bravo] = loadLibraryCharacters()
  await seedAppState(page, {
    sourcePath: 'e2e-library-seed',
    characters: [alpha, bravo, { ...alpha, id: 'library-charlie', name: 'Charlie Hero' }],
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-library-seed')
  const main = page.locator('main')
  const search = page.getByRole('searchbox', { name: 'Search characters' })
  const dialog = page.getByRole('alertdialog', { name: 'Delete character?' })
  const skipWarning = dialog.getByRole('checkbox', { name: 'Don’t warn me again' })
  const requestDelete = async (name: string) => {
    await main
      .locator('[data-slot="card"]')
      .filter({ has: page.getByRole('heading', { name, exact: true }) })
      .hover()
    await main.getByRole('button', { name: `Delete ${name}` }).click()
  }

  await test.step('filter the library by character metadata', async () => {
    await search.fill('wizard')
    await expect(main.getByText('Bravo Mage').first()).toBeVisible()
    await expect(main.getByText('Alpha Hero')).toHaveCount(0)
    await expect(search.locator('xpath=..')).toContainText('1 / 3')
    await search.clear()
  })

  await test.step('cancel leaves the character untouched', async () => {
    await requestDelete('Bravo Mage')
    await expect(dialog.getByText('This action cannot be undone.')).toBeVisible()
    await skipWarning.check()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(main.getByRole('button', { name: 'Delete Bravo Mage' })).toBeFocused()
    await expect(main.getByText('Bravo Mage').first()).toBeVisible()
  })

  await test.step('return focus to the compact List actions menu trigger', async () => {
    const viewport = page.viewportSize()!
    await page.setViewportSize({ width: 620, height: viewport.height })
    await page.getByRole('button', { name: 'List view' }).press('Enter')
    const actions = main.getByRole('button', { name: 'Actions for Bravo Mage' })
    await actions.press('Enter')
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).press('Enter')
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(actions).toBeFocused()
    await page.getByRole('button', { name: 'Grid view' }).press('Enter')
    await page.setViewportSize(viewport)
  })

  await test.step('confirm with the opt-out and persist only the requested deletion', async () => {
    await requestDelete('Bravo Mage')
    await expect(skipWarning).not.toBeChecked()
    await skipWarning.check()
    await dialog.getByRole('button', { name: 'Delete character' }).click()
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Character deleted' })
    const bell = page.getByRole('button', { name: /^Notifications(?:, new activity)?$/ })
    await expect(toast).toBeVisible()
    await expect(search).toBeFocused()
    const countdown = toast.locator('[data-app-toast-countdown]')
    await expect(countdown).toHaveCSS('animation-duration', '4s')
    await toast.hover()
    await expect(countdown).toHaveCSS('animation-play-state', 'paused')
    await bell.hover()
    await expect(countdown).toHaveCSS('animation-play-state', 'running')
    await page.keyboard.press('Alt+t')
    await expect(page.locator('[data-sonner-toaster]')).toBeFocused()
    await expect(countdown).toHaveCSS('animation-play-state', 'paused')
    await page.keyboard.press('Escape')
    await expect(countdown).toHaveCSS('animation-play-state', 'running')
    await page.keyboard.press('Alt+t')
    const closeToast = toast.getByRole('button', { name: 'Close toast' })
    await closeToast.focus()
    await expect(closeToast).toBeFocused()
    await expect(countdown).toHaveCSS('animation-play-state', 'paused')
    await page.keyboard.press('Escape')
    await expect(countdown).toHaveCSS('animation-play-state', 'running')
    await bell.focus()
    await expect(bell).toHaveAccessibleName('Notifications, new activity')
    const dot = bell.locator('[data-notification-dot]')
    await expect(dot).toBeVisible()
    await expect
      .poll(async () => {
        const [frameBox, bellBox] = await Promise.all([
          main.locator('..').boundingBox(),
          bell.boundingBox(),
        ])
        if (!frameBox || !bellBox) return Number.POSITIVE_INFINITY
        return Math.abs(frameBox.x + frameBox.width - bellBox.x - bellBox.width)
      })
      .toBeLessThan(2)
    const bellBox = await bell.boundingBox()
    const gameDataBox = await page.getByTestId('game-data-status').boundingBox()
    expect(gameDataBox?.x).toBeLessThan(bellBox?.x ?? 0)
    await expect(page.getByRole('complementary', { name: 'Characters navigation' })).toBeVisible()
    const sidebarBox = await page
      .getByRole('complementary', { name: 'Characters navigation' })
      .boundingBox()
    const toastBox = await toast.boundingBox()
    expect(toastBox?.x).toBeGreaterThan((sidebarBox?.x ?? 0) + (sidebarBox?.width ?? 0))
    expect((toastBox?.x ?? 0) + (toastBox?.width ?? 0)).toBeGreaterThan(bellBox?.x ?? 0)
    await bell.click()
    await expect(bell).toHaveAccessibleName('Notifications')
    await expect(dot).toHaveCount(0)
    const history = page.getByRole('dialog', { name: 'Notifications', exact: true })
    let edgeCheck: { right: number; bottom: number; onTop: boolean } | null = null
    await expect
      .poll(async () => {
        edgeCheck =
          (await history.evaluate((panel) => {
            const toast = [...document.querySelectorAll('[data-sonner-toast]')].find((item) =>
              item.textContent?.includes('Character deleted'),
            )
            if (!toast) return null
            const panelRect = panel.getBoundingClientRect()
            const toastRect = toast.getBoundingClientRect()
            const left = Math.max(panelRect.left, toastRect.left)
            const right = Math.min(panelRect.right, toastRect.right)
            const top = Math.max(panelRect.top, toastRect.top)
            const bottom = Math.min(panelRect.bottom, toastRect.bottom)
            return {
              right: Math.round(panelRect.right - toastRect.right),
              bottom: Math.round(panelRect.bottom - toastRect.bottom),
              onTop:
                left < right &&
                top < bottom &&
                panel.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)),
            }
          })) ?? edgeCheck
        return edgeCheck
      })
      .toEqual({ right: 0, bottom: 0, onTop: true })
    const deletion = history.getByRole('listitem').filter({ hasText: 'Character deleted' })
    await expect(deletion).toHaveCount(1)
    await expect(deletion.getByRole('button')).toHaveCount(1)
    await expect(
      deletion.getByRole('button', {
        name: 'Delete notification: Character deleted',
        exact: true,
      }),
    ).toBeVisible()
    await expect(toast).toBeHidden({ timeout: 7000 })
    await expect(deletion).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(main.getByText('Bravo Mage')).toHaveCount(0)
    await expect(main.getByText('Alpha Hero').first()).toBeVisible()

    await expect
      .poll(async () => {
        const characters = (await readPersistedCharacters(page)) as Array<{ id?: string }>
        return characters.map((character) => character.id)
      })
      .toEqual(['library-alpha', 'library-charlie'])

    await page.reload()
    await ensureStartupPromptResolved(page, 'e2e-library-seed')
    await expect(page.getByText('Bravo Mage')).toHaveCount(0)
  })

  await test.step('skip the prompt after reload, then restore it from Settings', async () => {
    await requestDelete('Alpha Hero')
    await expect(main.getByText('Alpha Hero')).toHaveCount(0)
    await expect(dialog).toHaveCount(0)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: 'Restore warnings' }).click()
    await page.getByRole('button', { name: 'Characters', exact: true }).click()
    await requestDelete('Charlie Hero')
    await expect(dialog).toBeVisible()
    await expect(skipWarning).not.toBeChecked()
  })
})

test('bulk delete returns focus to Delete on cancel and Search after success', async ({ page }) => {
  await page.getByRole('button', { name: 'Select multiple', exact: true }).press('Enter')
  const checkbox = page.getByRole('checkbox', { name: 'Select Alpha Hero', exact: true })
  await checkbox.press('Space')
  const remove = page.getByRole('button', { name: 'Delete', exact: true })
  const dialog = page.getByRole('alertdialog', { name: 'Delete selected characters?' })
  await remove.press('Enter')
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(remove).toBeFocused()
  await expect(checkbox).toBeChecked()
  await page.keyboard.press('Enter')
  await dialog.getByRole('button', { name: 'Delete selected', exact: true }).press('Enter')
  await expect(dialog).toBeHidden()
  await expect(remove).toHaveCount(0)
  await expect(page.getByRole('searchbox', { name: 'Search characters' })).toBeFocused()
  await expect(page.getByRole('heading', { name: 'Bravo Mage', exact: true })).toBeVisible()
})

test('gallery shows multiclass details and keeps card actions reachable', async ({ page }) => {
  const names = [
    'Irelia Tisesh of the Ashen Court and Keeper of the Northern Gate',
    'W'.repeat(100),
  ]
  const editions = ['2014', '2024']
  await seedAppState(page, {
    sourcePath: 'e2e-library-seed',
    activeCharacterId: 'library-alpha',
    characters: loadLibraryCharacters().map((character, index) => ({
      ...character,
      name: names[index],
      originSystem: editions[index],
      portrait: 'assets/images/characters/placeholder_char_card.jpg',
      initialClass: { name: 'Fighter', source: 'PHB' },
      classProgression: [
        { name: 'Fighter', source: 'PHB', levels: 3 },
        { name: 'Wizard', source: 'PHB', levels: 2 },
        { name: 'Rogue', source: 'PHB', levels: 1 },
      ],
    })),
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-library-seed')
  for (const [index, name] of names.entries()) {
    await page.setViewportSize({ width: index === 0 ? 1280 : 620, height: 768 })
    const heading = page.getByRole('heading', { name, exact: true })
    const card = page.locator('[data-slot="card"]').filter({ has: heading })
    const edition = card.getByText(['5e (2014)', '5.5e (2024)'][index], { exact: true })
    const actions = card.locator('[data-slot="character-card-actions"]')
    const duplicate = actions.getByRole('button', { name: `Duplicate ${name}` })
    const revealedDetails = [edition, card.locator('[data-slot="character-card-date"]'), actions]
    const expectDetailsRevealed = async () => {
      for (const detail of revealedDetails) {
        await expect(detail).toBeVisible()
        await expect
          .poll(() => detail.evaluate((node) => Number(getComputedStyle(node).opacity)))
          .toBeGreaterThan(0)
      }
    }
    await expect(heading).toHaveAttribute('title', name)
    await expect(card.getByText('Level 6')).toBeVisible()
    await expect(card.getByRole('list', { name: 'Class levels' }).getByRole('listitem')).toHaveText(
      ['Fighter 3', 'Wizard 2', 'Rogue 1'],
    )
    await expect(card.getByText(/^Additional content\./)).toBeVisible()

    await card.hover()
    await expectDetailsRevealed()
    await expect(duplicate).toBeInViewport()
    const [title, badge] = await Promise.all([heading.boundingBox(), edition.boundingBox()])
    expect(title && badge).toBeTruthy()
    const titleLineHeight = await heading.evaluate((element) =>
      Number.parseFloat(getComputedStyle(element).lineHeight),
    )
    expect(title!.height).toBeLessThanOrEqual(2 * titleLineHeight + 1)
    await expect(card.getByText('Level 6')).toBeInViewport({ ratio: 1 })
    const overlapWidth =
      Math.min(title!.x + title!.width, badge!.x + badge!.width) - Math.max(title!.x, badge!.x)
    const overlapHeight =
      Math.min(title!.y + title!.height, badge!.y + badge!.height) - Math.max(title!.y, badge!.y)
    expect(overlapWidth <= 0 || overlapHeight <= 0).toBe(true)
    await page.mouse.move(0, 0)
    for (const detail of revealedDetails) await expect(detail).toHaveCSS('opacity', '0')
    await actions.getByRole('button', { name: `Favorite ${name}` }).focus()
    await page.keyboard.press('Tab')
    await expect(duplicate).toBeFocused()
    await expectDetailsRevealed()
    await page.getByRole('searchbox', { name: 'Search characters' }).focus()
  }

  const card = page.locator('[data-slot="card"]').filter({
    has: page.getByRole('heading', { name: names[0], exact: true }),
  })
  const hitArea = page.locator('[data-slot="character-card-hit-area"]').filter({ has: card })
  await hitArea.scrollIntoViewIfNeeded()
  const { width, height } = (await hitArea.boundingBox())!
  await hitArea.hover({ position: { x: width / 2, y: height - 1 } })
  await expect(card.getByRole('button', { name: `Duplicate ${names[0]}` })).toBeInViewport()
  await expect
    .poll(() =>
      card
        .locator('[data-slot="character-card-actions"]')
        .evaluate((node) => Number(getComputedStyle(node).opacity)),
    )
    .toBeGreaterThan(0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(card.locator('[data-slot="character-card-actions"]')).toHaveCSS(
    'transition-duration',
    '0s',
  )

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.getByRole('button', { name: 'Select multiple' }).click()
  const selectionBox = (await hitArea.boundingBox())!
  await hitArea.click({ position: { x: selectionBox.width / 2, y: selectionBox.height - 1 } })
  await expect(card.getByRole('checkbox', { name: `Select ${names[0]}` })).toBeChecked()
})

test('malformed and schema-invalid imports show distinct errors without changing the library', async ({
  page,
}) => {
  await test.step('malformed JSON reports a parse failure', async () => {
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Import' }).first().click()
    await (await chooser).setFiles({
      name: 'malformed.tbc',
      mimeType: 'application/json',
      buffer: Buffer.from('{not-json'),
    })
    await expect(page.getByText(/Failed to import character:/)).toBeVisible()
  })

  await test.step('a current-version character with corrupted nested data is rejected', async () => {
    const [fixture] = loadLibraryCharacters()
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Import' }).first().click()
    await (await chooser).setFiles({
      name: 'invalid-schema.tbc',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          ...fixture,
          id: 'bad',
          name: 'Corrupted',
          schemaVersion: CURRENT_CHARACTER_SCHEMA_VERSION,
          proficiencies: {
            ...(fixture.proficiencies as Record<string, unknown>),
            weapons: [{ name: 'Not a valid proficiency' }],
          },
        }),
      ),
    })
    await expect(page.getByText(/Invalid character:/)).toBeVisible()
  })

  await expect(page.getByText('Alpha Hero').first()).toBeVisible()
  await expect(page.getByText('Bravo Mage').first()).toBeVisible()
  await page.getByRole('button', { name: 'Notifications, new activity', exact: true }).click()
  const notifications = page.getByRole('dialog', { name: 'Notifications', exact: true })
  const failedImports = notifications.getByRole('button', {
    name: 'Details: Character import',
    exact: true,
  })
  await expect(failedImports).toHaveCount(2)
  await expect(notifications).not.toContainText('0 imported · 1 failed')
  await failedImports.last().click()
  await expect(page.getByRole('region', { name: 'Notification details' })).toContainText(
    'malformed.tbc',
  )
  const persisted = (await readPersistedCharacters(page)) as Array<{ id?: string }>
  expect(persisted.map((character) => character.id).sort()).toEqual([
    'library-alpha',
    'library-bravo',
  ])
})

test('exports and restores a complete library backup with collision-safe identities', async ({
  page,
}) => {
  const downloadEvent = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export library' }).click()
  const download = await downloadEvent
  expect(download.suggestedFilename()).toMatch(/\.tbclib$/)
  const backup = JSON.parse(fs.readFileSync(await download.path(), 'utf8')) as {
    kind: string
    version: number
    characters: Array<{ id: string; name: string; raceSource?: string; portrait?: string }>
  }
  expect(backup.kind).toBe('tavern-born-library')
  expect(backup.version).toBe(1)
  expect(backup.characters.map((character) => character.name).sort()).toEqual([
    'Alpha Hero',
    'Bravo Mage',
  ])

  const importButton = page.getByRole('button', { name: 'Import', exact: true })
  const chooserEvent = page.waitForEvent('filechooser')
  await importButton.press('Enter')
  await (await chooserEvent).setFiles([
    {
      name: download.suggestedFilename(),
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(backup)),
    },
    {
      name: 'invalid-characters.tbclib',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          ...backup,
          characters: Array.from({ length: 30 }, (_, index) => ({ name: `Invalid ${index + 1}` })),
        }),
      ),
    },
  ])
  const dialog = page.getByRole('dialog', { name: 'Character import' })
  await expect(dialog).toContainText('2 imported · 30 failed')
  await expect(dialog).toContainText('renamed to avoid a name collision')
  await expect(dialog).toContainText('assigned a new ID')
  await expect(dialog.getByRole('heading', { name: 'Character import' })).toBeFocused()
  await dialog.getByRole('button', { name: 'Done' }).press('Enter')
  await expect(importButton).toBeFocused()

  await page.setViewportSize({ width: 760, height: 540 })
  for (let index = 0; index < 8; index++) {
    const failedChooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Import', exact: true }).first().click()
    await (await failedChooser).setFiles({
      name: 'broken.tbc',
      mimeType: 'application/json',
      buffer: Buffer.from('{broken'),
    })
  }
  await page.getByRole('button', { name: 'Collapse secondary sidebar', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'App Updates' })).toBeVisible()
  const bell = page.getByRole('button', { name: /^Notifications(?:, new activity)?$/ })
  await bell.press('Enter')
  const notifications = page.getByRole('dialog', { name: 'Notifications', exact: true })
  await expect(notifications).toBeInViewport({ ratio: 1 })
  await expect(notifications.getByRole('heading', { name: 'Notifications' })).toBeFocused()
  const importRows = notifications.getByRole('listitem').filter({ hasText: 'Character import' })
  await expect(importRows).toHaveCount(9)
  await expect(notifications).not.toContainText('2 imported · 30 failed')
  const panelHeight = (await notifications.boundingBox())!.height
  const recent = notifications.getByRole('region', { name: 'Recent notifications' })
  const importResult = importRows
    .last()
    .getByRole('button', { name: 'Details: Character import', exact: true })
  await expect(importResult).toHaveText('')
  await recent.press('End')
  await expect.poll(() => recent.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await importResult.press('Enter')
  const details = page.getByRole('dialog', { name: 'Character import' })
  const report = details.getByRole('region', { name: 'Notification details' })
  await expect(details.getByRole('heading', { name: 'Character import' })).toBeFocused()
  await expect.poll(() => report.evaluate((element) => element.scrollTop)).toBe(0)
  await expect(details).toContainText('Alpha Hero (Imported)')
  await expect(details).toContainText('assigned a new ID')
  await report.press('End')
  await expect.poll(() => report.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await details.getByRole('button', { name: 'Back to notifications' }).press('Enter')
  await expect(importResult).toBeFocused()
  await importRows
    .first()
    .getByRole('button', { name: 'Details: Character import', exact: true })
    .click()
  await expect(details).toContainText('0 imported · 1 failed')
  await expect.poll(async () => (await details.boundingBox())?.height).toBeCloseTo(panelHeight, 0)
  await details.getByRole('button', { name: 'Back to notifications' }).press('Enter')
  await importRows
    .first()
    .getByRole('button', { name: 'Delete notification: Character import' })
    .click()
  await expect(importRows).toHaveCount(8)
  await expect(
    importRows.first().getByRole('button', { name: 'Delete notification: Character import' }),
  ).toBeFocused()
  await notifications.getByRole('button', { name: 'Clear all' }).press('Space')
  await expect(notifications.getByRole('status')).toHaveText('No notifications yet.')
  await expect(notifications.getByRole('button', { name: 'Clear all' })).toBeDisabled()
  await expect
    .poll(async () => (await notifications.boundingBox())?.height)
    .toBeCloseTo(panelHeight, 0)
  await page.keyboard.press('Escape')
  await expect(bell).toBeFocused()
  await expect(page.getByRole('button', { name: 'Expand secondary sidebar' })).toBeInViewport()

  await expect
    .poll(async () => {
      const characters = (await readPersistedCharacters(page)) as Array<{
        id: string
        name: string
        raceSource?: string
        portrait?: string
      }>
      return characters.map((character) => character.name).sort()
    })
    .toEqual(['Alpha Hero', 'Alpha Hero (Imported)', 'Bravo Mage', 'Bravo Mage (Imported)'])

  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-library-seed')
  await bell.click()
  await expect(notifications).toContainText('No notifications yet.')
})

test('startup downloads all incompatible originals in one library backup', async ({ page }) => {
  const [valid, previous] = loadLibraryCharacters()
  const admitted = readSavedCharacter(valid)
  if (!admitted.success) throw admitted.error
  const originals = [
    {
      ...previous,
      schemaVersion: 15,
      retiredFields: { list: ['preserve', null, false], options: { enabled: true } },
    },
    { id: 'incomplete', schemaVersion: CURRENT_CHARACTER_SCHEMA_VERSION, originalValue: 'é' },
  ]
  await seedAppState(page, {
    sourcePath: 'e2e-library-seed',
    characters: [valid, ...originals],
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-library-seed')
  const dialog = page.getByRole('alertdialog', { name: 'Character compatibility issue' })
  await expect(dialog).toContainText('removed 2 characters')
  await expect(dialog).toContainText('Support for characters created before v1.0.0 has ended.')
  await expect(dialog.locator('strong')).toHaveText(
    'Character saves created in v1.0.0 or later will work with future versions of Tavern Born.',
  )

  const filenames: string[] = []
  page.on('download', (download) => filenames.push(download.suggestedFilename()))
  const downloadEvent = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Download backup' }).click()
  const download = await downloadEvent
  expect(download.suggestedFilename()).toMatch(
    /^tavern-born-legacy-backup-\d{4}-\d{2}-\d{2}\.tbclib$/,
  )
  const backup = JSON.parse(fs.readFileSync(await download.path(), 'utf8'))
  expect(backup).toEqual({
    kind: 'tavern-born-library',
    version: 1,
    exportedAt: expect.any(String),
    characters: originals,
  })

  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Continue' }).click()
  await expect(dialog).toBeHidden()
  expect(filenames).toEqual([download.suggestedFilename()])
  expect(await readPersistedCharacters(page)).toEqual([admitted.data])
})
