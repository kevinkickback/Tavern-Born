import { expect, test } from '@playwright/test'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import {
  makeClassFixture,
  makeGameDataFixture,
  makeRaceFixture,
  makeSpellFixture,
} from '../fixtures/gameDataFixtures'
import {
  applyHomebrewEntry,
  createHomebrewBundle,
  newHomebrewEntry,
  waitForHomebrewWork,
} from './helpers/homebrew'
import { chooseSelectOption } from './helpers/select'
import { openCharacterFromHome, readPersistedCharacters, seedAppState } from './helpers/startup'

test('authors a species and retains its traits and exact grants after reopening', async ({
  page,
}) => {
  const character = makeCharacterFixture({
    name: 'River Guide',
    variantRules: { abilityScoreMethod: 'custom' },
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'authored-species',
    characters: [character],
    gameData: makeGameDataFixture({
      classes: [makeClassFixture({ name: 'Fighter', source: 'PHB' })],
      races: [makeRaceFixture({ name: 'Human', source: 'PHB' })],
      spells: [makeSpellFixture({ name: 'Light', source: 'PHB', level: 0 })],
      sources: [{ name: 'Player’s Handbook', abbreviation: 'PHB', group: 'core' }],
    }),
  })
  await page.reload()
  const nav = page.getByRole('navigation', { name: 'Primary workspaces' })
  await nav.getByRole('button', { name: 'Homebrew', exact: true }).click()
  await createHomebrewBundle(page, 'River Stories', 'RS', '2014')
  const homebrewNav = page.getByRole('complementary', { name: 'Homebrew navigation' })
  await homebrewNav.getByRole('link', { name: 'Species', exact: true }).click()
  const workspace = page.getByRole('region', { name: 'Homebrew editor' })
  const editor = workspace.locator('[data-slot=split-pane-left]')
  const preview = workspace.locator('[data-slot=split-pane-right]')

  await newHomebrewEntry(page, 'New species')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Reedfolk')
  await editor.getByRole('checkbox', { name: 'Medium', exact: true }).uncheck()
  await editor.getByLabel('Walking speed (ft.)').fill('25')
  await editor.getByLabel('Swimming speed (ft.)').fill('35')
  await editor.getByLabel('Darkvision (ft.)').fill('60')
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Add damage resistance' }), 'Cold')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Add skill proficiency' }),
    'Perception',
  )
  await editor.getByLabel('Tool proficiencies').fill("Navigator's Tools")
  await editor.getByLabel('Languages', { exact: true }).fill('Aquan')
  await editor.getByLabel('Constitution adjustment').fill('2')
  await editor.getByRole('button', { name: 'Add trait', exact: true }).click()
  await editor.getByLabel('Trait name').fill('Placeholder trait')
  await editor
    .getByRole('textbox', { name: 'Trait rules text' })
    .fill('Placeholders are temporary.')
  await editor.getByRole('button', { name: 'Add trait', exact: true }).click()
  await editor.getByLabel('Trait name').fill('Reed Whispers')
  await editor
    .getByRole('textbox', { name: 'Trait rules text' })
    .fill('You recognize the {@b songs} of river birds.')

  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Trait', exact: true }),
    'Placeholder trait',
  )
  await editor.getByRole('button', { name: 'Remove trait', exact: true }).click()
  await expect(editor.getByRole('textbox', { name: 'Trait rules text' })).toHaveValue(
    'You recognize the {@b songs} of river birds.',
  )
  await editor.getByRole('button', { name: 'Add trait', exact: true }).click()
  await editor.getByLabel('Trait name').fill('   ')
  await editor
    .getByRole('textbox', { name: 'Trait rules text' })
    .fill('You leave no tracks on riverbanks.')

  await workspace.getByRole('button', { name: 'Add species' }).click()
  await expect(preview.getByRole('alert')).toContainText('Enter a name for trait 2.')
  await editor.getByLabel('Trait name').fill('Speed')
  await workspace.getByRole('button', { name: 'Add species' }).click()
  await expect(preview.getByRole('alert')).toContainText('Choose at least one size')
  await editor.getByRole('checkbox', { name: 'Medium', exact: true }).check()
  await editor.getByRole('checkbox', { name: 'Small', exact: true }).check()
  await expect(preview.getByRole('heading', { name: 'Reedfolk', exact: true })).toBeVisible()
  await expect(preview.getByText('Reed Whispers', { exact: true })).toBeVisible()
  await expect(preview.getByText('songs', { exact: true })).toHaveJSProperty('tagName', 'STRONG')
  await expect(preview.getByText('25 ft., swim 35 ft.', { exact: true })).toBeVisible()

  await waitForHomebrewWork(page)
  await page.reload()
  await expect(editor.getByLabel('Trait name')).toHaveValue('Reed Whispers')
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Trait', exact: true }), 'Speed')
  await expect(editor.getByLabel('Trait rules text')).toHaveValue(
    'You leave no tracks on riverbanks.',
  )
  await preview.getByRole('tab', { name: 'JSON' }).click()
  const json = JSON.parse(
    await preview.getByRole('textbox', { name: 'Entry JSON text' }).inputValue(),
  )
  const homebrewSourceId = json._meta.sources[0].json
  expect(json.race).toEqual([
    {
      name: 'Reedfolk',
      source: homebrewSourceId,
      size: ['M', 'S'],
      speed: { walk: 25, swim: 35 },
      darkvision: 60,
      resist: ['cold'],
      skillProficiencies: [{ perception: true }],
      toolProficiencies: [{ "navigator's tools": true }],
      languageProficiencies: [{ aquan: true }],
      ability: [{ con: 2 }],
      entries: [
        {
          type: 'entries',
          name: 'Reed Whispers',
          entries: ['You recognize the {@b songs} of river birds.'],
          data: { isFeature: true },
        },
        {
          type: 'entries',
          name: 'Speed',
          entries: ['You leave no tracks on riverbanks.'],
          data: { isFeature: true },
        },
      ],
    },
  ])
  await preview.getByRole('tab', { name: 'Preview' }).click()
  await applyHomebrewEntry(page, 'Add species')
  await homebrewNav.getByRole('link', { name: 'Subspecies', exact: true }).click()
  await newHomebrewEntry(page, 'New subspecies')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Tide Pool')
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Parent species' }), 'Reedfolk')
  await editor.getByRole('checkbox', { name: 'Small', exact: true }).check()
  await editor.getByRole('checkbox', { name: 'Small', exact: true }).uncheck()
  await editor.getByLabel('Walking speed (ft.)').fill('30')
  await editor.getByRole('button', { name: 'Use parent movement speeds' }).click()
  await editor.getByRole('button', { name: 'Add trait', exact: true }).click()
  await editor.getByLabel('Trait name').fill('Shell Lantern')
  await editor.getByLabel('Trait rules text').fill('Your shell sheds a soft light.')
  const spellInput = editor.getByRole('combobox', { name: 'Spell printing' })
  await spellInput.fill('Light')
  await page.getByRole('option', { name: 'Light (PHB)', exact: true }).click()
  await editor.getByRole('button', { name: 'Add spell', exact: true }).click()
  await expect(preview.getByText('Light', { exact: true })).toBeVisible()
  await applyHomebrewEntry(page, 'Add subspecies')
  await expect(editor.getByText(/Existing species grants are locked/)).toBeVisible()

  await page.goto('/#/')
  await openCharacterFromHome(page, character.name)
  await nav.getByRole('button', { name: 'Rules', exact: true }).click()
  await page.getByRole('link', { name: 'Additional Content', exact: true }).click()
  await page.getByRole('tab', { name: 'Homebrew', exact: true }).click()
  await page
    .getByRole('region', { name: 'Homebrew content packs for this character' })
    .getByRole('button', { name: /River Stories/ })
    .click()
  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  const raceLink = page.getByRole('link', { name: 'Race', exact: true })
  await raceLink.click()
  const species = page.getByRole('button', { name: 'Reedfolk', exact: true })
  await species.click()
  const size = page.getByRole('combobox', { name: 'Racial size', exact: true })
  await chooseSelectOption(size, 'Small')

  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved).toMatchObject({
    race: 'Reedfolk',
    raceSource: homebrewSourceId,
    subrace: 'Tide Pool',
    subraceSource: homebrewSourceId,
    raceSize: 'S',
    movement: {
      speeds: { walk: 25, swim: 35 },
      source: { kind: 'race', name: 'Reedfolk', source: homebrewSourceId },
    },
    visions: [{ type: 'darkvision', range: 60 }],
    racialDefenses: {
      context: { parent: { name: 'Reedfolk', source: homebrewSourceId } },
      resist: { ownerType: 'race', values: ['cold'] },
    },
    proficiencies: {
      skills: expect.arrayContaining(['perception']),
      tools: expect.arrayContaining(["navigator's tools"]),
      languages: expect.arrayContaining(['aquan']),
    },
  })

  await nav.getByRole('button', { name: 'Homebrew', exact: true }).click()
  await page
    .getByRole('list', { name: 'Homebrew entries' })
    .getByRole('button', { name: 'Edit Reedfolk', exact: true })
    .click()
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Trait', exact: true }), 'Speed')
  await expect(editor.getByLabel('Trait name')).toBeDisabled()
  await editor.getByLabel('Trait rules text').fill('You leave no tracks on muddy riverbanks.')
  await applyHomebrewEntry(page, 'Save changes')

  await page.goto('/#/')
  await page.reload()
  await openCharacterFromHome(page, character.name)
  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  await raceLink.click()
  await expect(species).toHaveAttribute('aria-pressed', 'true')
  await expect(size).toHaveText('Small')
  const details = page.locator('[data-slot=split-pane-right]')
  await expect(details.getByText('Reed Whispers', { exact: true })).toBeVisible()
  await expect(
    details.getByText('You leave no tracks on muddy riverbanks.', { exact: true }),
  ).toBeVisible()
  await expect(details.getByText('Shell Lantern', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Spells', exact: true }).click()
  await page.getByRole('tab', { name: /^Racial/ }).click()
  await expect(page.getByText('Light', { exact: true })).toBeVisible()
  await raceLink.click()
  await expect(details.getByText('songs', { exact: true })).toHaveJSProperty('tagName', 'STRONG')
  await expect(details.getByText('25 ft., swim 35 ft.', { exact: true })).toBeVisible()
  await expect(details.getByText('60 ft.', { exact: true }).first()).toBeVisible()
  await expect(details.getByText('Cold', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Ability Scores', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Show constitution details' })).toContainText(
    'Total 12',
  )
})
