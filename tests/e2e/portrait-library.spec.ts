import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { MINIMAL_GAME_DATA, seedAppState, selectCharacterFromHome } from './helpers/startup'

const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=',
  'base64',
)

test('the bundled portrait library loads and can assign the newest entry', async ({ page }) => {
  const character = makeCharacterFixture({ id: 'bundled-portraits', name: 'Bundled Portraits' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-bundled-portraits',
    gameData: MINIMAL_GAME_DATA,
    characters: [character],
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.setViewportSize({ width: 1024, height: 720 })
  await page.goto('/#/details/portrait')
  await page.getByRole('tab', { name: 'Portrait library' }).click()

  const portraits = page.getByRole('img', { name: /^Placeholder \d+$/ })
  await expect(portraits).toHaveCount(15)
  await expect
    .poll(() =>
      portraits.evaluateAll((tiles) =>
        tiles.every((tile) => (tile as HTMLImageElement).naturalWidth > 0),
      ),
    )
    .toBe(true)
  const tileBounds = await portraits.evaluateAll((images) =>
    images.map((image) => {
      const { top, bottom, width, height } = image.getBoundingClientRect()
      return { top, bottom, width, height }
    }),
  )
  expect(new Set(tileBounds.map(({ top }) => top)).size).toBeGreaterThan(1)
  expect(tileBounds.every(({ width, height }) => Math.abs(width - height) < 2)).toBe(true)
  expect(
    tileBounds.every(({ top, bottom }, index) =>
      tileBounds.slice(index + 1).every((next) => next.top === top || next.top > bottom),
    ),
  ).toBe(true)

  const newest = page.getByRole('button', { name: 'Placeholder 15', exact: true })
  const source = await newest.getByRole('img').getAttribute('src')
  await newest.click()
  await expect(newest).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('tab', { name: 'Preview', exact: true }).click()
  await expect(page.getByRole('img', { name: 'Character portrait card preview' })).toHaveAttribute(
    'src',
    source!,
  )
})

test('uploaded portraits survive reload, can be reused, and remain assigned after gallery deletion', async ({
  page,
}) => {
  const first = makeCharacterFixture({ id: 'portrait-first', name: 'First Portrait' })
  const second = makeCharacterFixture({ id: 'portrait-second', name: 'Second Portrait' })

  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-saved-portraits',
    gameData: MINIMAL_GAME_DATA,
    characters: [first, second],
  })
  await page.reload()
  await selectCharacterFromHome(page, first.name)
  await page.goto('/#/details/portrait')

  await page.locator('input[type="file"][accept="image/*"]').setInputFiles({
    name: 'portrait.png',
    mimeType: 'image/png',
    buffer: image,
  })
  const savedTile = page.getByRole('button', { name: 'Choose uploaded portrait 1' })
  await expect(savedTile).toBeVisible()
  const imageSrc = await page.getByRole('img', { name: 'Uploaded portrait 1' }).getAttribute('src')
  expect(imageSrc).toMatch(/^data:image\/png;base64,/)
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles({
    name: 'invalid.png',
    mimeType: 'image/png',
    buffer: Buffer.from('This is not a PNG.'),
  })
  await expect(page.getByText('Choose an image this app can open.')).toBeVisible()
  await expect(page.getByRole('img', { name: 'Character portrait card preview' })).toHaveAttribute(
    'src',
    imageSrc!,
  )
  await page.getByRole('button', { name: 'Save character' }).click()

  await page.reload()
  await page.getByRole('button', { name: 'Characters' }).click()
  await selectCharacterFromHome(page, second.name)
  await page.goto('/#/details/portrait')
  await expect(savedTile).toBeVisible()
  await savedTile.click()
  await expect(page.getByRole('img', { name: 'Character portrait card preview' })).toHaveAttribute(
    'src',
    imageSrc!,
  )

  await page.getByRole('button', { name: 'Delete uploaded portrait 1' }).click()
  await expect(savedTile).toHaveCount(0)
  await expect(page.getByRole('img', { name: 'Character portrait card preview' })).toHaveAttribute(
    'src',
    imageSrc!,
  )
})

test('a JPEG upload preserves the original image bytes', async ({ page }) => {
  const character = makeCharacterFixture({ id: 'jpeg-portrait', name: 'JPEG Portrait' })
  const imagePath = 'public/assets/images/characters/placeholder_char_card.jpg'
  const expected = `data:image/jpeg;base64,${readFileSync(imagePath).toString('base64')}`

  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-jpeg-portrait',
    gameData: MINIMAL_GAME_DATA,
    characters: [character],
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/details/portrait')
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles(imagePath)
  await expect(page.getByRole('img', { name: 'Character portrait card preview' })).toHaveAttribute(
    'src',
    expected,
  )
})
