import { expect, test } from '@playwright/test'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeClassFixture, makeGameDataFixture } from '../fixtures/gameDataFixtures'
import {
  applyHomebrewEntry,
  createHomebrewBundle,
  newHomebrewEntry,
  waitForHomebrewWork,
} from './helpers/homebrew'
import { chooseSelectOption } from './helpers/select'
import { openCharacterFromHome, readPersistedCharacters, seedAppState } from './helpers/startup'

test('authors a 2024 background and retains its exact origin grants after reopening', async ({
  page,
}) => {
  const character = makeCharacterFixture({
    name: 'Archive Apprentice',
    originSystem: '2024',
    variantRules: { abilityScoreMethod: 'custom' },
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'authored-backgrounds',
    characters: [character],
    gameData: makeGameDataFixture({
      classes: [makeClassFixture({ name: 'Fighter', source: 'XPHB' })],
      feats: [{ name: 'Alert', source: 'XPHB', category: 'O', entries: ['Stay ready.'] }],
      items: [{ name: 'Rope', source: 'XPHB', type: 'G|XPHB', weight: 5 }],
      itemTypes: [{ abbreviation: 'G', source: 'XPHB', name: 'Adventuring gear' }],
      sources: [{ name: 'Player’s Handbook', abbreviation: 'XPHB', group: 'core' }],
    }),
  })
  await page.reload()
  const nav = page.getByRole('navigation', { name: 'Primary workspaces' })
  await nav.getByRole('button', { name: 'Homebrew', exact: true }).click()
  await createHomebrewBundle(page, 'Harbor Origins', 'HO', '2024')
  const homebrewNav = page.getByRole('complementary', { name: 'Homebrew navigation' })
  await homebrewNav.getByRole('link', { name: 'Backgrounds', exact: true }).click()
  const workspace = page.getByRole('region', { name: 'Homebrew editor' })
  const editor = workspace.locator('[data-slot=split-pane-left]')
  const preview = workspace.locator('[data-slot=split-pane-right]')

  await newHomebrewEntry(page, 'New background')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Harbor Archivist')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Add skill proficiency' }),
    'Investigation',
  )
  await editor.getByLabel('Tool proficiencies').fill("Calligrapher's Supplies")
  await editor.getByRole('checkbox', { name: 'Intelligence', exact: true }).check()
  await editor.getByRole('checkbox', { name: 'Wisdom', exact: true }).check()
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Origin feat' }), 'Alert (XPHB)')
  await editor.getByLabel('Starting items').fill('Rope|XPHB')
  await editor.getByLabel('Starting money (cp)').fill('300')
  await editor
    .getByRole('textbox', { name: 'Rules text' })
    .fill('Keep {@b accurate} harbor records.')

  await workspace.getByRole('button', { name: 'Add background' }).click()
  await expect(preview.getByRole('alert')).toContainText('Choose at least three abilities')
  await editor.getByRole('checkbox', { name: 'Charisma', exact: true }).check()
  await expect(preview.getByRole('heading', { name: 'Harbor Archivist' })).toBeVisible()
  await expect(preview.getByText('accurate', { exact: true })).toHaveJSProperty('tagName', 'STRONG')
  await expect(preview.getByText('Rope, 3 gp', { exact: true })).toBeVisible()

  await waitForHomebrewWork(page)
  await page.reload()
  await expect(editor.getByLabel('Starting items')).toHaveValue('Rope|XPHB')
  await preview.getByRole('tab', { name: 'JSON' }).click()
  const json = JSON.parse(
    await preview.getByRole('textbox', { name: 'Entry JSON text' }).inputValue(),
  )
  const homebrewSourceId = json._meta.sources[0].json
  expect(json.background).toEqual([
    {
      name: 'Harbor Archivist',
      source: homebrewSourceId,
      skillProficiencies: [{ investigation: true }],
      toolProficiencies: [{ "calligrapher's supplies": true }],
      ability: [
        { choose: { weighted: { from: ['int', 'wis', 'cha'], weights: [2, 1] } } },
        { choose: { weighted: { from: ['int', 'wis', 'cha'], weights: [1, 1, 1] } } },
      ],
      feats: [{ 'Alert|XPHB': true }],
      startingEquipment: [{ _: ['Rope|XPHB', { value: 300 }] }],
      entries: ['Keep {@b accurate} harbor records.'],
    },
  ])
  await applyHomebrewEntry(page, 'Add background')
  await expect(editor.getByText(/Installed background grants are locked/)).toBeVisible()

  await page.goto('/#/')
  await openCharacterFromHome(page, character.name)
  await nav.getByRole('button', { name: 'Rules', exact: true }).click()
  await page.getByRole('link', { name: 'Additional Content', exact: true }).click()
  await page.getByRole('tab', { name: 'Homebrew', exact: true }).click()
  await page
    .getByRole('region', { name: 'Homebrew content packs for this character' })
    .getByRole('button', { name: /Harbor Origins/ })
    .click()

  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  const backgroundLink = page.getByRole('link', { name: 'Background', exact: true })
  await backgroundLink.click()
  const background = page.getByRole('button', { name: 'Harbor Archivist', exact: true })
  await background.click()
  const options = page.getByRole('region', { name: 'Background Options' })
  await chooseSelectOption(
    options.getByRole('combobox', { name: 'Background ability bonus +2', exact: true }),
    'INT',
  )
  await chooseSelectOption(
    options.getByRole('combobox', { name: 'Background ability bonus +1', exact: true }),
    'WIS',
  )
  const applyEquipment = options.getByRole('button', { name: 'Apply current package' })
  if (await applyEquipment.isVisible()) await applyEquipment.click()

  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved).toMatchObject({
    background: 'Harbor Archivist',
    backgroundSource: homebrewSourceId,
    backgroundAsiChoices: ['intelligence', 'wisdom'],
    currency: { gp: 3 },
    proficiencies: {
      skills: expect.arrayContaining(['investigation']),
      tools: expect.arrayContaining(["calligrapher's supplies"]),
    },
    provenance: {
      feats: {
        alert: expect.arrayContaining([
          expect.objectContaining({
            sourceType: 'background',
            sourceRef: homebrewSourceId,
            grantSource: 'XPHB',
          }),
        ]),
      },
    },
    startingEquipmentGrants: {
      background: { items: [{ reference: { kind: 'item', name: 'Rope', source: 'XPHB' } }] },
    },
  })

  await page.goto('/#/')
  await page.reload()
  await openCharacterFromHome(page, character.name)
  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  await backgroundLink.click()
  await expect(background).toHaveAttribute('aria-pressed', 'true')
  await expect(
    options.getByRole('combobox', { name: 'Background ability bonus +2', exact: true }),
  ).toContainText('INT')
  await page.getByRole('link', { name: 'Ability Scores', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Show intelligence details' })).toContainText(
    'Total 12',
  )
  await expect(page.getByRole('button', { name: 'Show wisdom details' })).toContainText('Total 11')
  await page.getByRole('link', { name: 'Feats', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Select Alert' })).toBeVisible()
  await page.getByRole('link', { name: 'Equipment', exact: true }).click()
  await expect(page.getByText('Rope', { exact: true }).first()).toBeVisible()
})
