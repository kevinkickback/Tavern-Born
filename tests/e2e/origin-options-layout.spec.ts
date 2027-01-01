import { expect, test } from '@playwright/test'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeRaceFixture } from '../fixtures/gameDataFixtures'
import { MINIMAL_GAME_DATA, seedAppState, selectCharacterFromHome } from './helpers/startup'

test('keeps the selected Race and Background in view when Options grow', async ({ page }) => {
  const labels = Array.from({ length: 18 }, (_, index) => String(index + 1).padStart(2, '0'))
  const target = labels[12]
  const character = makeCharacterFixture({
    name: 'Origin Options Layout',
    race: 'Lineage 01',
    raceSource: 'PHB',
    background: 'Upbringing 01',
    backgroundSource: 'PHB',
    allowedSources: ['PHB'],
  })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-origin-options-layout',
    gameData: {
      ...MINIMAL_GAME_DATA,
      races: labels.map((number) =>
        makeRaceFixture({
          name: `Lineage ${number}`,
          source: 'PHB',
          ...(number === target
            ? {
                size: ['S', 'M'],
                ability: [{ choose: { from: ['str', 'dex'], count: 1, amount: 1 } }],
              }
            : { size: ['M'], ability: undefined }),
        }),
      ),
      backgrounds: labels.map((number) => ({
        name: `Upbringing ${number}`,
        source: 'PHB',
        startingEquipment: number === target ? [{ a: [{ value: 100 }], b: [{ value: 200 }] }] : [],
      })),
    },
    characters: [character],
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)

  for (const [pageName, prefix] of [
    ['Race', 'Lineage'],
    ['Background', 'Upbringing'],
  ]) {
    await page.getByRole('link', { name: pageName, exact: true }).click()
    const options = page.getByRole('region', { name: `${pageName} Options` })
    await expect(options).toHaveCount(0)

    const selected = page.getByRole('button', { name: `${prefix} ${target}`, exact: true })
    const row = selected.locator('..')
    const initialScroll = await row.evaluate((element) => {
      const list = element.closest<HTMLElement>('[data-slot="scroll-area-viewport"]')!
      list.scrollTop +=
        element.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom + 4
      return list.scrollTop
    })

    // The source badge and padded edge belong to the same selection target as the label.
    const bounds = await row.boundingBox()
    if (!bounds) throw new Error('Origin row is not visible')
    await page.mouse.click(bounds.x + bounds.width - 4, bounds.y + bounds.height / 2)
    await expect(selected).toHaveAttribute('aria-pressed', 'true')
    await expect(options).toBeVisible()
    await expect
      .poll(() =>
        row.evaluate((element, beforeScroll) => {
          const { top, bottom } = element.getBoundingClientRect()
          const list = element.closest<HTMLElement>('[data-slot="scroll-area-viewport"]')!
          const visible = list.getBoundingClientRect()
          return (
            list.scrollTop > beforeScroll && top >= visible.top - 1 && bottom <= visible.bottom + 1
          )
        }, initialScroll),
      )
      .toBe(true)
  }
})
