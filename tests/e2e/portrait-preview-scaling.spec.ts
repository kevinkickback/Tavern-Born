import fs from 'node:fs'
import path from 'node:path'
import { PDFDocument, PDFName, PDFRawStream } from '@cantoo/pdf-lib'
import { expect, type Page, test } from '@playwright/test'
import {
  ensureStartupPromptResolved,
  readPersistedCharacters,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

interface PreviewMeasurements {
  previewWidth: number
  previewHeight: number
  canvasWidth: number
  titleHeight: number
}

function measurePreview(page: Page): Promise<PreviewMeasurements> {
  return page.locator('[data-slot="portrait-card-preview"]').evaluate((preview) => {
    const canvas = preview.querySelector<HTMLElement>('[data-slot="portrait-card-preview-canvas"]')
    const title = preview.querySelector<HTMLElement>('h3')
    if (!canvas || !title) throw new Error('Portrait preview is incomplete')

    return {
      previewWidth: preview.getBoundingClientRect().width,
      previewHeight: preview.getBoundingClientRect().height,
      canvasWidth: canvas.getBoundingClientRect().width,
      titleHeight: title.getBoundingClientRect().height,
    }
  })
}

test('portrait preview enlarges the complete card when its pane expands', async ({ page }) => {
  const fixturePath = path.resolve('tests/fixtures/equipment-e2e.tbc')
  const character = JSON.parse(fs.readFileSync(fixturePath, 'utf-8')) as { id: string }

  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-portrait-preview-scaling',
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-portrait-preview-scaling')
  await selectCharacterFromHome(page, 'Equipment E2E Hero')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/#/details/portrait')
  await ensureStartupPromptResolved(page, 'e2e-portrait-preview-scaling')

  const preview = page.locator('[data-slot="portrait-card-preview"]')
  await expect(preview).toBeVisible()
  await expect(preview.getByText(/Last modified: \d/)).toHaveCSS('opacity', '1')
  await expect(preview.getByText('5e (2014)', { exact: true })).toHaveCSS('opacity', '1')
  const actions = preview.locator('[data-slot="character-card-actions"]')
  await expect(actions).toHaveCSS('opacity', '1')
  await expect(actions.locator('button')).toHaveCount(3)
  await expect(preview.getByRole('button')).toHaveCount(0)
  await expect
    .poll(async () => {
      const measurements = await measurePreview(page)
      return Math.abs(measurements.canvasWidth - measurements.previewWidth)
    })
    .toBeLessThan(2)
  const before = await measurePreview(page)

  await page.getByRole('button', { name: 'Collapse details panel' }).click()
  await expect
    .poll(async () => {
      const measurements = await measurePreview(page)
      return measurements.previewWidth
    })
    .toBeGreaterThan(before.previewWidth * 1.5)
  await expect
    .poll(async () => {
      const measurements = await measurePreview(page)
      return Math.abs(measurements.canvasWidth - measurements.previewWidth)
    })
    .toBeLessThan(2)

  const after = await measurePreview(page)
  expect(after.titleHeight / before.titleHeight).toBeCloseTo(
    after.previewWidth / before.previewWidth,
    1,
  )

  const resetView = page.getByRole('button', { name: 'Reset view' })
  await expect(resetView).toBeVisible()
  const controls = page.locator('[data-slot="portrait-image-controls"]')
  await expect
    .poll(async () => {
      const [previewBounds, controlsBounds] = await Promise.all([
        preview.boundingBox(),
        controls.boundingBox(),
      ])
      if (!previewBounds || !controlsBounds) return Number.POSITIVE_INFINITY
      return Math.abs(previewBounds.width - controlsBounds.width)
    })
    .toBeLessThan(2)
  const previewContent = page.locator('[data-slot="portrait-preview-content"]')
  expect(
    await previewContent.evaluate((content) => content.scrollHeight <= content.clientHeight + 1),
  ).toBe(true)

  await page.getByRole('button', { name: 'Expand details panel' }).click()
  await expect
    .poll(async () => Math.abs((await measurePreview(page)).previewWidth - before.previewWidth))
    .toBeLessThan(2)

  const [restoredPreviewBounds, restoredControlsBounds, previewContentBounds] = await Promise.all([
    preview.boundingBox(),
    controls.boundingBox(),
    previewContent.boundingBox(),
  ])
  expect(restoredPreviewBounds).not.toBeNull()
  expect(restoredControlsBounds).not.toBeNull()
  expect(previewContentBounds).not.toBeNull()
  expect(
    Math.abs((restoredPreviewBounds?.y ?? 0) - ((previewContentBounds?.y ?? 0) + 16)),
  ).toBeLessThan(2)
  expect(
    Math.abs(
      (restoredControlsBounds?.y ?? 0) -
        ((restoredPreviewBounds?.y ?? 0) + (restoredPreviewBounds?.height ?? 0) + 16),
    ),
  ).toBeLessThan(2)

  await page.setViewportSize({ width: 1024, height: 720 })
  await expect(page.getByRole('tab', { name: 'Portrait library' })).toBeVisible()
  await expect
    .poll(async () => {
      const { previewHeight, previewWidth } = await measurePreview(page)
      return Math.abs(previewHeight - (previewWidth * 2) / 3)
    })
    .toBeLessThan(2)
  await expect(preview).toBeInViewport({ ratio: 1 })
  await resetView.scrollIntoViewIfNeeded()
  await expect(resetView).toBeInViewport({ ratio: 1 })

  await page.goto('/#/details/characteristics')
  for (const name of ['Character Name', 'Player Name', 'Experience Points']) {
    const input = page.getByRole('textbox', { name, exact: true })
    const label = page.locator('label').filter({ hasText: name })
    const icon = label.locator('svg')
    await expect(icon).toBeVisible()
    const labelBounds = await label.boundingBox()
    const iconBounds = await icon.boundingBox()
    const inputBounds = await input.boundingBox()
    expect(iconBounds!.y).toBeGreaterThanOrEqual(labelBounds!.y)
    expect(iconBounds!.y + iconBounds!.height).toBeLessThanOrEqual(inputBounds!.y)
  }
})

test('portrait PDF framing survives save and is embedded separately from the card framing', async ({
  page,
}) => {
  const character = JSON.parse(
    fs.readFileSync(path.resolve('tests/fixtures/equipment-e2e.tbc'), 'utf-8'),
  )
  character.portrait = 'assets/images/characters/placeholder_char_card.jpg'
  delete character.pdfPortraitTransform
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-portrait-pdf-framing',
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/details/portrait')
  const zoom = page.getByRole('slider', { name: 'Zoom' })
  const cardZoom = await zoom.getAttribute('aria-valuenow')
  const portraitView = page.getByRole('tab', { name: 'PDF Portrait', exact: true })
  const cardView = page.getByRole('tab', { name: 'Character Card', exact: true })
  const previewHeading = page.getByRole('heading', { name: 'Preview', exact: true })
  await expect(previewHeading).toBeVisible()
  await expect(cardView).toHaveAttribute('aria-selected', 'true')
  await cardView.focus()
  await cardView.press('ArrowRight')
  await expect(portraitView).toBeFocused()
  await expect(portraitView).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('img', { name: 'Portrait PDF preview' })).toBeVisible()
  await expect(zoom).toHaveAttribute('aria-valuenow', '100')
  await zoom.press('ArrowRight')
  await page.getByRole('slider', { name: 'Pan X' }).press('ArrowRight')
  await page.goto('/#/details/characteristics')
  await expect(page.getByRole('tab', { name: 'Identity' })).toBeVisible()
  await page.goto('/#/details/portrait')
  await expect(previewHeading).toBeVisible()
  await expect(portraitView).toHaveAttribute('aria-selected', 'true')
  await expect(zoom).toHaveAttribute('aria-valuenow', '105')
  await cardView.click()
  await expect(zoom).toHaveAttribute('aria-valuenow', cardZoom!)
  await page.getByRole('button', { name: 'Save character' }).click()
  await expect
    .poll(async () => (await readPersistedCharacters(page))[0])
    .toMatchObject({
      pdfPortraitTransform: { zoom: 105, panX: 5, panY: 0 },
    })
  await page.screenshot({ path: test.info().outputPath('portrait-workspace-tabs.png') })
  await page.getByRole('button', { name: 'Character Sheet', exact: true }).click()
  await page
    .getByRole('complementary', { name: 'Character Sheet navigation' })
    .getByRole('link', { name: 'Official 2014', exact: true })
    .click()
  await page.getByRole('button', { name: 'Generate preview' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF', exact: true }).click({ timeout: 45_000 })
  const filename = await (await download).path()
  const output = await PDFDocument.load(fs.readFileSync(filename!))
  expect(
    output.getForm().getButton('CHARACTER IMAGE').acroField.getWidgets()[0].getRectangle().width,
  ).toBe(0)
  const images = output.context
    .enumerateIndirectObjects()
    .map(([, object]) => object)
    .filter((object): object is PDFRawStream => object instanceof PDFRawStream)
    .filter((image) => image.dict.get(PDFName.of('Subtype'))?.toString() === '/Image')
  expect(
    images.some(
      ({ dict }) =>
        dict.get(PDFName.of('Width'))?.toString() === '651' &&
        dict.get(PDFName.of('Height'))?.toString() === '872',
    ),
  ).toBe(true)
})
