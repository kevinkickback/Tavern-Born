import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import {
  ensureStartupPromptResolved,
  MINIMAL_GAME_DATA,
  openCharacterFromHome,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

const SPLIT_WORKSPACES = [
  { route: '/build/race', heading: 'Race' },
  { route: '/build/class', heading: 'Class' },
  { route: '/build/background', heading: 'Background' },
  { route: '/build/choices', heading: 'Build' },
  { route: '/build/ability-scores', heading: 'Ability Scores' },
  { route: '/build/adjustments', heading: 'Actions & Effects' },
  { route: '/feats', heading: 'Feats' },
  { route: '/spells', heading: 'Spells' },
  { route: '/equipment', heading: 'Equipment' },
  { route: '/details/portrait', heading: 'Portrait' },
] as const

test('centers the compact character header without resizing on selection', async ({ page }) => {
  const character = {
    ...JSON.parse(fs.readFileSync(path.resolve('tests/fixtures/equipment-e2e.tbc'), 'utf-8')),
    customCompanions: [
      {
        id: '255acb48-e1a2-4346-8e8b-81b56f6d5606',
        name: 'Basil',
        companionType: 'pet',
        size: 'T',
      },
      {
        id: '255acb48-e1a2-4346-8e8b-81b56f6d5607',
        name: 'Clover',
        companionType: 'pet',
        size: 'T',
      },
      { id: '255acb48-e1a2-4346-8e8b-81b56f6d5608', name: 'Mint', companionType: 'pet', size: 'T' },
    ],
  }
  const otherCharacter = {
    ...character,
    id: '255acb48-e1a2-4346-8e8b-81b56f6d5609',
    name: 'Second character',
    customCompanions: [],
  }
  await page.setViewportSize({ width: 1080, height: 768 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-compact-character-header',
    gameData: MINIMAL_GAME_DATA,
    characters: [character, otherCharacter],
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-compact-character-header')
  const header = page.getByRole('banner')
  const summary = header.locator('[data-slot="active-character-summary"]').locator('> :first-child')
  const save = header.getByRole('button', { name: 'Save character', exact: true })
  const level = header.getByRole('button', { name: 'Level up character', exact: true })

  const characterCards = page.locator('[data-slot="character-card-hit-area"]')
  await expect(characterCards).toHaveCount(2)
  const createCard = page.getByRole('button', { name: 'Create character', exact: true })
  const [createBox, firstBox, secondBox] = await Promise.all([
    createCard.boundingBox(),
    characterCards.first().boundingBox(),
    characterCards.last().boundingBox(),
  ])
  if (!createBox || !firstBox || !secondBox) throw new Error('Expected the character grid cards')
  expect(Math.abs(firstBox.y - createBox.y)).toBeLessThan(2)
  expect(firstBox.x).toBeGreaterThan(createBox.x)
  expect(secondBox.y).toBeGreaterThan(firstBox.y)
  await expect(save.getByText('Save', { exact: true })).toBeVisible()

  async function measureAt(width: number) {
    await page.setViewportSize({ width, height: 768 })
    const [frame, content] = await Promise.all([header.boundingBox(), summary.boundingBox()])
    if (!frame || !content) throw new Error('Expected the header to show a character state')
    expect(Math.abs(frame.x + frame.width / 2 - content.x - content.width / 2)).toBeLessThan(2)
    return frame.height
  }

  await expect(summary).toHaveText('No character loaded')
  const normalHeight = await measureAt(1080)
  const narrowHeight = await measureAt(800)
  expect(narrowHeight).toBeGreaterThan(normalHeight)
  await openCharacterFromHome(page, character.name)
  await expect(summary).toContainText(character.name)
  expect(await measureAt(800)).toBe(narrowHeight)
  expect(await measureAt(1080)).toBe(normalHeight)
  await page.goto('/#/equipment')
  await expect(level.getByText('Level', { exact: true })).toBeVisible()
  await expect(save.getByText('Save', { exact: true })).toBeVisible()
  await page.setViewportSize({ width: 450, height: 768 })
  await expect(level).toBeInViewport({ ratio: 1 })
  await expect(save).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 1440, height: 768 })
  await expect(level.getByText('Level up', { exact: true })).toBeVisible()
  await expect(save.getByText('Save character', { exact: true })).toBeVisible()

  await page.setViewportSize({ width: 1080, height: 768 })
  await page.goto('/#/companions')
  const rosterCards = page.getByRole('list', { name: 'Companion roster' }).getByRole('listitem')
  await expect(rosterCards).toHaveCount(4)
  const rowPositions = await rosterCards.evaluateAll((cards) =>
    cards.map((card) => card.getBoundingClientRect().top),
  )
  expect(rowPositions.slice(0, 3)).toEqual(Array(3).fill(rowPositions[0]))
  expect(rowPositions[3]).toBeGreaterThan(rowPositions[0])

  await page.goto('/#/sources')
  const sourcesTitle = page.locator('main header').getByRole('tab', {
    name: 'Official Sources',
    exact: true,
  })
  await expect(sourcesTitle).toBeVisible()
  expect(await sourcesTitle.evaluate((title) => title.scrollWidth <= title.clientWidth)).toBe(true)
  await page.setViewportSize({ width: 800, height: 768 })
  await page.goto('/#/build/overview')
  await expect(header.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
  await expect(header.locator('[data-slot="active-character-summary"]')).toBeHidden()
  expect((await header.boundingBox())?.height).toBe(normalHeight)
})

test('split workspaces remain usable at the minimum app width', async ({ page }) => {
  test.setTimeout(60000)
  const fixturePath = path.resolve('tests/fixtures/equipment-e2e.tbc')
  const character = JSON.parse(fs.readFileSync(fixturePath, 'utf-8')) as { id: string }

  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-responsive-workspaces',
    gameData: {
      ...MINIMAL_GAME_DATA,
      races: [
        {
          name: 'Human',
          source: 'PHB',
          ability: [{ choose: { from: ['str', 'dex'], amount: 1, count: 1 } }],
        },
      ],
    },
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-responsive-workspaces')
  await selectCharacterFromHome(page, 'Equipment E2E Hero')
  await page.setViewportSize({ width: 1440, height: 800 })
  await page.evaluate(() => localStorage.setItem('tb:hint-dismissed:race-workspace-panes', 'true'))
  await expect(page.getByRole('complementary', { name: 'Editor navigation' })).toBeVisible()

  for (const workspace of SPLIT_WORKSPACES) {
    await page.goto(`/#${workspace.route}`)
    await ensureStartupPromptResolved(page, 'e2e-responsive-workspaces')
    await expect(
      page.getByRole('banner').getByRole('heading', { name: workspace.heading, exact: true }),
    ).toBeVisible()

    const raceSelectionHint = page.getByRole('button', {
      name: 'Dismiss race selection and options hint',
    })
    if (workspace.route === '/build/race') {
      await expect(page.getByRole('button', { name: 'Collapse details panel' })).toBeVisible()
      await expect(page.getByRole('separator', { name: 'Resize Race Options' })).toBeVisible()
      await expect(raceSelectionHint).toBeInViewport()
      await expect(page.getByRole('status').filter({ has: raceSelectionHint })).toContainText(
        /resize/i,
      )
      await page.setViewportSize({ width: 900, height: 700 })
      await expect(raceSelectionHint).toBeVisible()
    } else {
      const dismissHint = page.getByRole('button', { name: /Dismiss .*hint/i }).first()
      if (await dismissHint.isVisible().catch(() => false)) {
        await dismissHint.click({ timeout: 2_000 }).catch(() => {
          // The optional hint may finish its exit transition between detection and the click.
        })
      }
    }

    const splitPane = page.locator('[data-slot="split-pane"]')
    const paneSwitcher = splitPane.getByRole('tablist', { name: 'Workspace pane' })
    const paneTabs = paneSwitcher.getByRole('tab')
    await expect(paneSwitcher).toBeVisible()
    await expect(paneTabs).toHaveCount(2)

    const splitBox = await splitPane.boundingBox()
    const leftPane = splitPane.locator('[data-slot="split-pane-left"]')
    const rightPane = splitPane.locator('[data-slot="split-pane-right"]')
    await expect(leftPane).toBeVisible()
    const leftBox = await leftPane.boundingBox()
    expect(leftBox?.width).toBeGreaterThan((splitBox?.width ?? 0) * 0.9)

    await paneTabs.nth(1).click()
    await expect(paneTabs.nth(1)).toHaveAttribute('aria-selected', 'true')
    if (workspace.route === '/build/race') {
      await expect(raceSelectionHint).toHaveCount(0)
    }
    await expect(rightPane).toBeVisible()
    await expect(leftPane).toBeHidden()
    const rightBox = await rightPane.boundingBox()
    expect(rightBox?.width).toBeGreaterThan((splitBox?.width ?? 0) * 0.9)

    await paneTabs.first().click()
    await expect(leftPane).toBeVisible()
    if (workspace.route === '/build/race') {
      await expect(raceSelectionHint).toBeVisible()
      await raceSelectionHint.click()
      await expect(raceSelectionHint).toHaveCount(0)
    }
  }
})

test('desktop split panes animate both collapse directions for equal and fixed widths', async ({
  page,
}) => {
  const character = JSON.parse(fs.readFileSync('tests/fixtures/equipment-e2e.tbc', 'utf-8')) as {
    id: string
  }
  await page.setViewportSize({ width: 1440, height: 800 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-split-transitions',
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-split-transitions')
  await selectCharacterFromHome(page, 'Equipment E2E Hero')

  const split = page.locator('[data-slot="split-pane"]')
  const cases = [
    { route: '/build/race', side: 'left', name: 'list' },
    { route: '/build/class', side: 'left', name: 'list' },
    { route: '/build/class', side: 'right', name: 'details' },
    { route: '/equipment', side: 'left', name: 'list' },
    { route: '/equipment', side: 'right', name: 'details' },
  ] as const
  for (const { route, side, name } of cases) {
    await page.goto(`/#${route}`)
    const pane = split.locator(`[data-slot="split-pane-${side}"]`)
    await expect(pane).toBeVisible()
    const expandedWidth = (await pane.boundingBox())!.width
    for (const action of ['Collapse', 'Expand']) {
      const button = split.getByRole('button', { name: `${action} ${name} panel` })
      const { width: middleWidth, gap } = await button.evaluate(async (control, paneSide) => {
        const workspace = control.closest('[data-slot="split-pane"]')!
        const target = workspace.querySelector(`[data-slot="split-pane-${paneSide}"]`)!
        const toggle = control as HTMLButtonElement
        toggle.click()
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        const animations = workspace
          .getAnimations({ subtree: true })
          .filter(
            (animation) =>
              animation instanceof CSSTransition &&
              ['flex-grow', 'flex-basis', 'column-gap'].includes(animation.transitionProperty),
          )
        for (const animation of animations) {
          animation.pause()
          animation.currentTime = 150
        }
        const other = workspace.querySelector(
          `[data-slot="split-pane-${paneSide === 'left' ? 'right' : 'left'}"]`,
        )!
        const width = target.getBoundingClientRect().width
        const gap = workspace.clientWidth - width - other.getBoundingClientRect().width
        for (const animation of animations) animation.finish()
        return { width, gap }
      }, side)
      expect(middleWidth, `${route} ${action} interpolates the pane width`).toBeGreaterThan(20)
      expect(middleWidth).toBeLessThan(expandedWidth - 20)
      expect(gap).toBeGreaterThanOrEqual(-1)
      expect(gap).toBeLessThan(13)
      if (action === 'Collapse') await expect(pane).toBeHidden()
      else await expect(pane).toBeVisible()
    }
  }

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/#/build/adjustments')
  await expect(page.getByRole('tab', { name: 'Actions', exact: true })).toBeVisible()
  const adjustmentsPanes = split.locator(
    '[data-slot="split-pane-left"]:visible, [data-slot="split-pane-right"]:visible',
  )
  await expect(adjustmentsPanes).toHaveCount(2)
  const adjustmentsWidths = await adjustmentsPanes.evaluateAll((panes) =>
    panes.map((pane) => pane.getBoundingClientRect().width),
  )
  expect(adjustmentsWidths).toHaveLength(2)
  expect(adjustmentsWidths[0]).toBeGreaterThan(0)
  expect(adjustmentsWidths[0]).toBeCloseTo(adjustmentsWidths[1], 0)

  await page.goto('/#/details/characteristics')
  const identity = page.getByRole('tabpanel', { name: 'Identity' })
  const fields = identity.locator('input, [role="combobox"]')
  await expect(fields).toHaveCount(10)
  for (const { viewport, columns } of [
    { viewport: { width: 1440, height: 800 }, columns: 5 },
    { viewport: { width: 900, height: 700 }, columns: 2 },
  ]) {
    await page.setViewportSize(viewport)
    const bounds = await fields.evaluateAll((elements) =>
      elements.map((element) => {
        const { width, height, top } = element.getBoundingClientRect()
        return { width, height, top }
      }),
    )
    expect(bounds.filter(({ top }) => top === bounds[0].top)).toHaveLength(columns)
    for (const field of bounds) {
      expect(field.width).toBeCloseTo(bounds[0].width, 0)
      expect(field.height).toBe(bounds[0].height)
    }
  }
  await page.setViewportSize({ width: 1440, height: 800 })
  await page.goto('/#/equipment')
  await split.getByRole('button', { name: 'Collapse details panel' }).click()
  const pane = split.locator('[data-slot="split-pane-right"]')
  await expect(pane).toBeHidden()
  expect(await pane.evaluate((element) => getComputedStyle(element).transitionDuration)).toBe('0s')
})
