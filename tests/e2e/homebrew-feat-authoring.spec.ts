import { expect, type Page, test } from '@playwright/test'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeClassFixture, makeGameDataFixture } from '../fixtures/gameDataFixtures'
import {
  applyHomebrewEntry,
  createHomebrewBundle,
  newHomebrewEntry,
  saveHomebrewDraft,
  waitForHomebrewWork,
} from './helpers/homebrew'
import { chooseSelectOption } from './helpers/select'
import { openCharacterFromHome, readPersistedCharacters, seedAppState } from './helpers/startup'

async function openFeatWorkspace(page: Page) {
  await page.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({ contentType: 'text/css', body: '' }),
  )
  const character = makeCharacterFixture({
    name: 'Workshop Feat Tester',
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
    originSystem: '2024',
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'authored-feats',
    characters: [character],
    gameData: makeGameDataFixture({
      classes: [makeClassFixture({ name: 'Fighter', source: 'XPHB' })],
      items: [{ name: 'Longbow', source: 'XPHB', type: 'R', weaponCategory: 'martial' }],
      sources: [{ name: 'Player’s Handbook', abbreviation: 'XPHB', group: 'core' }],
    }),
  })
  await page.reload()
  const nav = page.getByRole('navigation', { name: 'Primary workspaces' })
  await nav.getByRole('button', { name: 'Homebrew', exact: true }).click()
  await createHomebrewBundle(page, 'Workshop Feats', 'WF', '2024')
  const homebrewNav = page.getByRole('complementary', { name: 'Homebrew navigation' })
  await homebrewNav.getByRole('link', { name: 'Feats', exact: true }).click()
  const workspace = page.getByRole('region', { name: 'Homebrew editor' })
  const editor = workspace.locator('[data-slot=split-pane-left]')
  const preview = workspace.locator('[data-slot=split-pane-right]')

  return { character, nav, editor, preview }
}

async function fillWorkshopFocus(page: Page, invalidDraft = false) {
  const editor = page
    .getByRole('region', { name: 'Homebrew editor' })
    .locator('[data-slot=split-pane-left]')
  await newHomebrewEntry(page, 'New feat')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Workshop Focus')
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Feat category' }), 'General')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Increase type' }),
    'Choose one ability',
  )
  await editor.getByLabel('Increase amount').fill('2')
  await editor.getByLabel('Minimum character level').fill('1')
  await editor.getByRole('checkbox', { name: 'Grant skills', exact: true }).check()
  await editor.getByRole('checkbox', { name: 'Grant armor training', exact: true }).check()
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Add armor training', exact: true }),
    'Heavy',
  )
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Add armor training', exact: true }),
    'Shield',
  )
  await editor.getByRole('checkbox', { name: 'Grant weapon training', exact: true }).check()
  await editor.getByLabel('Fixed weapon names', { exact: true }).fill('Longbow')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Add weapon category', exact: true }),
    'Martial',
  )

  await editor.getByLabel('Number of skills to choose').fill('1')
  await editor.getByLabel('Eligible skills (empty allows any skill)').fill('arcana\nhistory')
  await editor.getByLabel('Minimum Intelligence').fill(invalidDraft ? '31' : '10')
  await editor
    .getByRole('textbox', { name: 'Rules text' })
    .fill('Keep your {@b focus} under pressure.')

  if (!invalidDraft) {
    await editor.getByRole('checkbox', { name: 'Intelligence', exact: true }).check()
    await editor.getByRole('checkbox', { name: 'Wisdom', exact: true }).check()
  }
}

test('validates feat choices and restores exact durable draft JSON', async ({ page }) => {
  const { editor, preview } = await openFeatWorkspace(page)
  await fillWorkshopFocus(page, true)
  await saveHomebrewDraft(page)
  await expect(preview.getByRole('alert')).toContainText('select the abilities')
  await editor.getByRole('checkbox', { name: 'Intelligence', exact: true }).check()
  await editor.getByRole('checkbox', { name: 'Wisdom', exact: true }).check()
  await saveHomebrewDraft(page)
  await expect(preview.getByRole('alert')).toContainText('minimum ability score as a whole number')
  await editor.getByLabel('Minimum Intelligence').fill('10')
  await expect(preview.getByRole('heading', { name: 'Workshop Focus' })).toBeVisible()
  await expect(preview.getByText('focus', { exact: true })).toHaveJSProperty('tagName', 'STRONG')
  await expect(preview.getByText(/Level 1\+ and Intelligence 10\+/)).toBeVisible()
  await expect(preview.getByText(/\+2 to one of Intelligence, Wisdom/)).toBeVisible()

  await waitForHomebrewWork(page)
  await page.reload()
  await expect(editor.getByRole('checkbox', { name: 'Wisdom', exact: true })).toBeChecked()
  await preview.getByRole('tab', { name: 'JSON' }).click()
  const json = JSON.parse(
    await preview.getByRole('textbox', { name: 'Entry JSON text' }).inputValue(),
  )
  const homebrewSourceId = json._meta.sources[0].json
  expect(json.feat).toEqual([
    {
      name: 'Workshop Focus',
      source: homebrewSourceId,
      category: 'G',
      prerequisite: [{ level: 1, ability: [{ int: 10 }] }],
      ability: [{ choose: { from: ['int', 'wis'], amount: 2 } }],
      entries: ['Keep your {@b focus} under pressure.'],
      skillProficiencies: [{ choose: { from: ['arcana', 'history'], count: 1 } }],
      armorProficiencies: [{ heavy: true, shield: true }],
      weaponProficiencies: [{ Longbow: true, martial: true }],
    },
  ])
})

test('authors a playable feat, installs it, and keeps its exact selected bonus after reopening', async ({
  page,
}) => {
  const { character, nav, editor, preview } = await openFeatWorkspace(page)
  await fillWorkshopFocus(page)
  await preview.getByRole('tab', { name: 'JSON' }).click()
  const json = JSON.parse(
    await preview.getByRole('textbox', { name: 'Entry JSON text' }).inputValue(),
  )
  const homebrewSourceId = json._meta.sources[0].json
  await applyHomebrewEntry(page, 'Add feat')
  await expect(editor.getByRole('textbox', { name: 'Name', exact: true })).toBeDisabled()
  await expect(editor.getByText(/Installed feat mechanics are locked/)).toBeVisible()

  await page.goto('/#/')
  await openCharacterFromHome(page, character.name)
  await nav.getByRole('button', { name: 'Rules', exact: true }).click()
  await page.getByRole('link', { name: 'Additional Content', exact: true }).click()
  await page.getByRole('tab', { name: 'Homebrew', exact: true }).click()
  await page
    .getByRole('region', { name: 'Homebrew content packs for this character' })
    .getByRole('button', { name: /Workshop Feats/ })
    .click()

  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: 'Feats', exact: true }).click()
  const addFeat = page.getByRole('button', { name: 'Add feat', exact: true })
  if (await addFeat.isVisible()) {
    await addFeat.click()
    await page
      .getByRole('dialog', { name: 'Add feat', exact: true })
      .getByRole('button', { name: 'Add bonus feats' })
      .click()
  } else {
    await page.getByRole('button', { name: 'Add bonus feats' }).click()
  }
  const picker = page.getByRole('dialog', { name: 'Add bonus feats', exact: true })
  await picker.getByRole('textbox', { name: /search/i }).fill('Workshop Focus')
  await picker.locator('button[aria-pressed]').filter({ hasText: 'Workshop Focus' }).click()
  await picker.getByRole('button', { name: 'Confirm', exact: true }).click()

  const options = page.getByRole('dialog', { name: 'Configure: Workshop Focus' })
  if (!(await options.isVisible()))
    await page.getByRole('button', { name: 'Complete setup' }).click()
  await options.getByRole('button', { name: 'Wisdom', exact: true }).click()
  await options.getByRole('button', { name: 'Next', exact: true }).click()
  await options.getByRole('checkbox', { name: 'Arcana', exact: true }).check()
  await options.getByRole('button', { name: 'Finish', exact: true }).click()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect
    .poll(async () => {
      const characters = characterPersistenceSchema
        .array()
        .parse(await readPersistedCharacters(page))
      return characters.find(({ id }) => id === character.id)?.specialFeats
    })
    .toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Workshop Focus',
          source: homebrewSourceId,
          options: expect.objectContaining({
            abilityScore: 'wis',
            deriveAbilityFromHomebrew: true,
            skills: ['arcana'],
            deriveGrantsFromHomebrew: true,
          }),
        }),
      ]),
    )

  await nav.getByRole('button', { name: 'Homebrew', exact: true }).click()
  await page
    .getByRole('list', { name: 'Homebrew entries' })
    .getByRole('button', { name: 'Edit Workshop Focus', exact: true })
    .click()
  await editor.getByRole('textbox', { name: 'Rules text' }).fill('Keep your focus under pressure.')
  await applyHomebrewEntry(page, 'Save changes')

  await page.goto('/#/')
  await page.reload()
  await openCharacterFromHome(page, character.name)
  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: /^Overview\b/ }).click()
  const proficiencies = page.getByRole('region', { name: 'Skills and saving throws' })
  await expect(proficiencies).toContainText(/heavy/i)
  await expect(proficiencies).toContainText(/martial/i)
  await page.getByRole('link', { name: 'Ability Scores', exact: true }).click()
  const wisdom = page.getByRole('button', { name: 'Show wisdom details', exact: true })
  await expect(wisdom.getByText('Total 12', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Feats', exact: true }).click()
  await page.getByRole('button', { name: 'Select Workshop Focus' }).click()
  await expect(page.getByText('Keep your focus under pressure.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Edit feat options' }).click()
  await page
    .getByRole('alertdialog', { name: 'Edit feat setup?' })
    .getByRole('button', { name: 'Continue', exact: true })
    .click()
  await expect(options.getByRole('button', { name: 'Wisdom', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})
