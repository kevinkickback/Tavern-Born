import { expect, test } from '@playwright/test'
import { makeClassFixture, makeGameDataFixture } from '../fixtures/gameDataFixtures'
import { applyHomebrewEntry, openHomebrewSections, waitForHomebrewWork } from './helpers/homebrew'
import { seedAppState } from './helpers/startup'

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'homebrew-navigation',
    currentCache: true,
    characters: [],
    gameData: makeGameDataFixture({ classes: [makeClassFixture({ source: 'XPHB' })] }),
  })
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Primary workspaces' })
    .getByRole('button', { name: 'Homebrew', exact: true })
    .click()
  await page.getByRole('button', { name: 'New spell', exact: true }).click()
  const editor = page.getByRole('region', { name: 'Homebrew editor' })
  await editor.getByRole('combobox', { name: 'Search class printings' }).fill('Wizard')
  await page.getByRole('option', { name: 'Wizard (XPHB)', exact: true }).click()
  await editor.getByRole('button', { name: 'Add class', exact: true }).click()
})

test('saves incomplete work before leaving, promotes repaired content and discards only pending edits', async ({
  page,
}) => {
  const editor = page.getByRole('region', { name: 'Homebrew editor' })
  const name = editor.getByRole('textbox', { name: 'Name', exact: true })
  const navigation = page.getByRole('complementary', { name: 'Homebrew navigation' })
  const leave = page.getByRole('alertdialog', { name: 'Save this spell before leaving?' })
  await name.fill('Navigation Light')
  await navigation.getByRole('link', { name: 'Items', exact: true }).click()
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: 'Keep editing', exact: true }).click()
  await expect(name).toHaveValue('Navigation Light')
  await navigation.getByRole('link', { name: 'Items', exact: true }).click()
  await leave.getByRole('button', { name: 'Save & leave', exact: true }).click()
  await expect(leave).toBeHidden()
  await expect(page.getByRole('button', { name: 'New item', exact: true })).toBeVisible()
  await navigation.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await expect(page.getByRole('list', { name: 'Homebrew entries' })).toContainText('Draft')
  await page.getByRole('button', { name: 'Continue Navigation Light', exact: true }).click()
  await editor
    .getByRole('textbox', { name: 'Rules text', exact: true })
    .fill('The saved library text.')
  await navigation.getByRole('link', { name: 'Items', exact: true }).click()
  await leave.getByRole('button', { name: 'Save & leave', exact: true }).click()
  await expect(page.getByRole('button', { name: 'New item', exact: true })).toBeVisible()
  await navigation.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await page.getByRole('button', { name: 'Edit Navigation Light', exact: true }).click()
  const rules = editor.getByRole('textbox', { name: 'Rules text', exact: true })
  await rules.fill('Unapplied changes.')
  await navigation.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await leave.getByRole('button', { name: 'Discard changes', exact: true }).click()
  await page.getByRole('button', { name: 'Edit Navigation Light', exact: true }).click()
  await expect(rules).toHaveValue('The saved library text.')
  await editor.getByRole('button', { name: 'New spell', exact: true }).click()
  await name.fill('Discarded replacement')
  await editor.getByRole('button', { name: 'New spell', exact: true }).click()
  await expect(leave).toBeVisible()
  await leave.getByRole('button', { name: 'Discard draft', exact: true }).click()
  await expect(name).toHaveValue('')
  await navigation.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await leave.getByRole('button', { name: 'Discard draft', exact: true }).click()
  const entries = page
    .getByRole('region', { name: 'My homebrew' })
    .getByRole('list', { name: 'Homebrew entries' })
  await expect(entries.getByRole('listitem')).toHaveCount(1)
  await expect(entries.getByRole('button', { name: /Navigation Light In library/ })).toBeVisible()
  await expect(entries.getByText('Discarded replacement', { exact: true })).toHaveCount(0)
})

test('holds navigation through source review and failed discard, then retries safely', async ({
  page,
}) => {
  const editor = page.getByRole('region', { name: 'Homebrew editor' })
  const navigation = page.getByRole('complementary', { name: 'Homebrew navigation' })
  const leave = page.getByRole('alertdialog', { name: 'Save this spell before leaving?' })
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Reviewed Light')
  await editor.getByRole('textbox', { name: 'Rules text', exact: true }).fill('Reviewed rules.')
  await openHomebrewSections(page, ['Authors and credits'])
  await editor.getByRole('textbox', { name: 'Authors', exact: true }).fill('Workshop author')
  await navigation.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await leave.getByRole('button', { name: 'Save & leave', exact: true }).click()
  const review = page.getByRole('alertdialog', { name: 'Add this spell?' })
  await expect(review).toBeVisible()
  await review.getByRole('button', { name: 'Keep editing', exact: true }).click()
  await expect(editor.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
    'Reviewed Light',
  )
  await navigation.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await expect(leave).toBeHidden()
  await expect(page.getByRole('list', { name: 'Homebrew entries' })).toContainText('Needs review')
  await page.getByRole('button', { name: 'Continue Reviewed Light', exact: true }).click()
  await applyHomebrewEntry(page, 'Add spell')
  await navigation.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await page.getByRole('button', { name: 'Edit Reviewed Light', exact: true }).click()
  await editor
    .getByRole('textbox', { name: 'Rules text', exact: true })
    .fill('Keep this work until discard succeeds.')
  await waitForHomebrewWork(page)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'tb:homebrew-editor-drafts') {
        IDBObjectStore.prototype.put = put
        throw new DOMException('Injected discard failure', 'QuotaExceededError')
      }
      return put.call(this, value, key)
    }
  })
  await navigation.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await leave.getByRole('button', { name: 'Discard changes', exact: true }).click()
  await expect(leave).toBeVisible()
  await expect(page.getByText('Could not discard changes', { exact: true })).toBeVisible()
  await leave.getByRole('button', { name: 'Keep editing', exact: true }).click()
  await expect(editor.getByRole('textbox', { name: 'Rules text', exact: true })).toHaveValue(
    'Keep this work until discard succeeds.',
  )
  await navigation.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await leave.getByRole('button', { name: 'Discard changes', exact: true }).click()
  await page.getByRole('button', { name: 'Edit Reviewed Light', exact: true }).click()
  await expect(editor.getByRole('textbox', { name: 'Rules text', exact: true })).toHaveValue(
    'Reviewed rules.',
  )
})
