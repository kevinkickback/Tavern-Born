import { expect, test } from '@playwright/test'
import {
  makeClassFixture,
  makeGameDataFixture,
  makeSpellFixture,
} from '../fixtures/gameDataFixtures'
import { homebrewPackFixture } from '../fixtures/homebrewPackFixture'
import { seedAppState } from './helpers/startup'

test('previews a local homebrew file, installs it across reload, and removes it from the Compendium', async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 700 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'homebrew-settings-test',
    gameData: makeGameDataFixture({
      classes: [makeClassFixture({ source: 'XPHB' })],
      spells: [makeSpellFixture({ source: 'XPHB' })],
      itemTypes: [{ abbreviation: 'G', source: 'XPHB', name: 'Adventuring Gear' }],
      sources: [{ abbreviation: 'XPHB', group: 'core', name: 'Player’s Handbook' }],
    }),
  })
  await page.evaluate(() => history.replaceState(null, '', '#/settings?section=data'))
  await page.reload()
  const panel = page.getByRole('region', { name: 'Homebrew', exact: true })
  const importButton = panel.getByRole('button', { name: 'Import JSON pack' })
  const preview = page.getByRole('dialog', { name: 'Preview homebrew pack' })
  const list = panel.getByRole('list', { name: 'Installed homebrew packs' })

  async function choose(document: string) {
    const picked = page.waitForEvent('filechooser')
    await importButton.click()
    await (await picked).setFiles({
      name: 'oakfield.json',
      mimeType: 'application/json',
      buffer: Buffer.from(document),
    })
  }

  await choose('{ invalid')
  await expect(panel.getByRole('alert')).toContainText('Expected a valid JSON document')
  await expect(panel.getByText('No homebrew packs installed.')).toBeVisible()
  await choose(JSON.stringify(homebrewPackFixture))
  await expect(preview).toContainText('Oakfield Workshop')
  await expect(preview).toContainText('1 spell')
  await expect(preview).toContainText('1 item')
  await expect(preview.getByRole('list', { name: 'Pack contents' })).toContainText(
    'Cinder Signal · OakfieldWorkshop',
  )
  await preview.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(importButton).toBeFocused()
  await expect(list).toHaveCount(0)

  await choose(JSON.stringify(homebrewPackFixture))
  await preview.getByRole('button', { name: 'Install pack', exact: true }).click()
  await expect(list).toContainText('Oakfield Workshop')
  await page.reload()
  await expect(list).toContainText('Oakfield Workshop')
  await choose(JSON.stringify(homebrewPackFixture))
  await expect(panel.getByRole('alert')).toContainText(
    'Source OakfieldWorkshop is reserved or already in use.',
  )
  await expect(list.getByRole('listitem')).toHaveCount(1)

  await page.goto('/#/compendium')
  const search = page.getByRole('searchbox', { name: 'Search compendium' })
  await search.fill('Canvas Wrap')
  await expect(page.getByRole('button').filter({ hasText: 'Canvas Wrap' })).toBeVisible()
  await search.fill('Cinder Signal')
  await expect(page.getByRole('button').filter({ hasText: 'Cinder Signal' })).toBeVisible()

  await page.goto('/#/settings?section=data')
  const remove = panel.getByRole('button', { name: 'Remove Oakfield Workshop' })
  const confirmation = page.getByRole('alertdialog', { name: 'Remove Oakfield Workshop?' })
  await remove.click()
  await confirmation.getByRole('button', { name: 'Keep pack' }).click()
  await expect(list).toContainText('Oakfield Workshop')
  await remove.click()
  await confirmation.getByRole('button', { name: 'Remove pack' }).click()
  await expect(panel.getByText('No homebrew packs installed.')).toBeVisible()
  await page.reload()
  await expect(panel.getByText('No homebrew packs installed.')).toBeVisible()
  await page.goto('/#/compendium')
  await search.fill('Canvas Wrap')
  await expect(page.getByRole('button').filter({ hasText: 'Canvas Wrap' })).toHaveCount(0)
})
