import { expect, test } from '@playwright/test'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'
import { applyHomebrewEntry, createHomebrewBundle, newHomebrewEntry } from './helpers/homebrew'
import { chooseSelectOption } from './helpers/select'
import { seedAppState } from './helpers/startup'

test('authors class-option progression and round-trips its levels through the JSON editor', async ({
  page,
}) => {
  test.setTimeout(60_000)
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'declared-progression',
    characters: [],
    gameData: makeGameDataFixture(),
  })
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Primary workspaces' })
    .getByRole('button', { name: 'Homebrew', exact: true })
    .click()
  await createHomebrewBundle(page, 'Field Manual', 'FM', '2024')
  await page.getByRole('link', { name: 'Classes', exact: true }).click()
  await newHomebrewEntry(page, 'New class')
  const workspace = page.getByRole('region', { name: 'Homebrew editor' }),
    editor = workspace.locator('[data-slot=split-pane-left]'),
    preview = workspace.locator('[data-slot=split-pane-right]')
  await editor.getByLabel('Name', { exact: true }).fill('Field Scholar')
  await editor.getByRole('checkbox', { name: 'Intelligence saving throw', exact: true }).check()
  await editor.getByRole('checkbox', { name: 'Wisdom saving throw', exact: true }).check()
  await editor.getByRole('button', { name: 'Add feature', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add class feature' })
  await expect(
    dialog.getByRole('heading', { name: 'Add class feature', exact: true }),
  ).toBeFocused()
  await dialog.getByLabel('Feature name').fill('Techniques')
  await chooseSelectOption(dialog.getByRole('combobox', { name: 'Feature level' }), '1')
  await dialog.getByRole('button', { name: 'Save feature', exact: true }).click()
  await editor.getByLabel('Feature rules text').fill('Choose techniques from your field manual.')
  await editor.getByRole('button', { name: 'Add option progression', exact: true }).click()
  await editor.getByLabel('Choice name').fill('Techniques')
  await editor.getByLabel('Option type codes (comma separated)').fill('FM:T')
  await editor.getByLabel('Total options at level 1').fill('1')
  await editor.getByRole('button', { name: 'Add progression level', exact: true }).click()
  await editor.getByLabel('Total options at level 2').fill('2')
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const json = preview.getByRole('textbox', { name: 'Entry JSON text' })
  const document = JSON.parse(await json.inputValue())
  expect(document.class[0].proficiency).toEqual(['int', 'wis'])
  expect(document.class[0].optionalfeatureProgression).toEqual([
    { name: 'Techniques', featureType: ['FM:T'], progression: { '1': 1, '2': 2 } },
  ])
  document.class[0].optionalfeatureProgression[0].progression = { '1': 1, '3': 2 }
  await json.fill(JSON.stringify(document, null, 2))
  await expect(editor.getByLabel('Total options at level 3')).toHaveValue('2')
  await preview.getByRole('tab', { name: 'Preview', exact: true }).click()
  await applyHomebrewEntry(page, 'Add class')
})
