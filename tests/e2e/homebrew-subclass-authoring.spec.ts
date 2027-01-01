import { expect, test } from '@playwright/test'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeBundledClassCastingLayer } from '../fixtures/classCastingFixtures'
import { makeRaceFixture, makeSpellFixture } from '../fixtures/gameDataFixtures'
import {
  applyHomebrewEntry,
  createHomebrewBundle,
  newHomebrewEntry,
  saveHomebrewDraft,
  waitForHomebrewWork,
} from './helpers/homebrew'
import { chooseSelectOption } from './helpers/select'
import { openCharacterFromHome, readPersistedCharacters, seedAppState } from './helpers/startup'

test('authors a subclass and restores its exact features and prepared spells after a full reload', async ({
  page,
}) => {
  const character = makeCharacterFixture({
    name: 'Harbor Curate',
    originSystem: '2024',
    raceSource: 'XPHB',
    backgroundSource: 'XPHB',
    classProgression: [{ name: 'Cleric', source: 'XPHB', levels: 6 }],
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'authored-subclasses',
    characters: [character],
    gameData: {
      ...makeBundledClassCastingLayer('class/class-cleric.json'),
      races: [makeRaceFixture({ source: 'XPHB', size: ['M'], speed: 30 })],
      backgrounds: [{ name: character.background, source: 'XPHB', edition: 'one' }],
      spells: [
        makeSpellFixture({
          name: 'Magic Missile',
          source: 'XPHB',
          entries: ['Missiles of force.'],
        }),
        makeSpellFixture({
          name: 'Misty Step',
          source: 'XPHB',
          level: 2,
          entries: ['Teleport a short distance.'],
        }),
      ],
      sources: [{ name: 'Player’s Handbook', abbreviation: 'XPHB', group: 'core' }],
    },
  })
  await page.reload()
  const nav = page.getByRole('navigation', { name: 'Primary workspaces' })
  await nav.getByRole('button', { name: 'Homebrew', exact: true }).click()
  await createHomebrewBundle(page, 'Harbor Domains', 'HD', '2024')
  const homebrewNav = page.getByRole('complementary', { name: 'Homebrew navigation' })
  await homebrewNav.getByRole('link', { name: 'Subclasses', exact: true }).click()
  const workspace = page.getByRole('region', { name: 'Homebrew editor' })
  const editor = workspace.locator('[data-slot=split-pane-left]')
  const preview = workspace.locator('[data-slot=split-pane-right]')
  await newHomebrewEntry(page, 'New subclass')
  await saveHomebrewDraft(page)
  await expect(preview.getByRole('alert')).toContainText('Enter a name for this entry.')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Prismatic Domain')
  await editor.getByLabel('Short name').fill('Prismatic')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Parent class printing' }),
    'Cleric (XPHB)',
  )

  const addFeature = async (name: string, level: string, rules: string) => {
    await editor.getByRole('button', { name: 'Add feature', exact: true }).click()
    const feature = page.getByRole('dialog', { name: 'Add subclass feature', exact: true })
    await expect(
      feature.getByRole('heading', { name: 'Add subclass feature', exact: true }),
    ).toBeFocused()
    await feature.getByLabel('Feature name').fill(name)
    const selector = feature.getByRole('combobox', { name: 'Feature level' })
    await chooseSelectOption(selector, level)
    await feature.getByRole('button', { name: 'Save feature', exact: true }).click()
    await editor.getByLabel('Feature rules text').fill(rules)
  }
  const addFeatureButton = editor.getByRole('button', { name: 'Add feature', exact: true })
  await addFeatureButton.focus()
  await page.keyboard.press('Enter')
  const cancelled = page.getByRole('dialog', { name: 'Add subclass feature', exact: true })
  await expect(
    cancelled.getByRole('heading', { name: 'Add subclass feature', exact: true }),
  ).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(cancelled.getByLabel('Feature name')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(addFeatureButton).toBeFocused()
  await addFeature('Prism Ward', '3', 'You bend {@b light} into a protective veil.')
  await addFeature('Luminous Beacon', '6', '')
  const featureSelector = editor.getByRole('combobox', { name: 'Feature', exact: true })
  await chooseSelectOption(featureSelector, 'Prism Ward · Level 3')
  await saveHomebrewDraft(page)
  await editor
    .locator('summary')
    .filter({ hasText: /^Subclass features$/ })
    .click()
  const featureIssue = editor.getByRole('button', {
    name: 'Add rules text for subclass feature 2.',
    exact: true,
  })
  await featureIssue.click()
  await expect(featureSelector).toContainText('Luminous Beacon · Level 6')
  await expect(editor.getByLabel('Feature rules text')).toBeFocused()
  await expect(editor.getByLabel('Feature rules text')).toHaveValue('')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).focus()
  await featureIssue.click()
  await expect(editor.getByLabel('Feature rules text')).toBeFocused()
  await editor.getByLabel('Feature rules text').fill('Your beacon marks a way home.')
  const spellInput = editor.getByRole('combobox', { name: 'Spell printing' })
  await spellInput.fill('Magic Missile')
  await page.getByRole('option', { name: 'Magic Missile (XPHB)', exact: true }).click()
  await editor.getByRole('button', { name: 'Add spell', exact: true }).click()
  await editor.getByLabel('Spell class level').fill('2')
  await spellInput.fill('Misty Step')
  await page.getByRole('option', { name: 'Misty Step (XPHB)', exact: true }).click()
  await editor.getByRole('button', { name: 'Add spell', exact: true }).click()
  await expect(editor.getByRole('alert')).toContainText(
    'Enter a class level from the subclass selection level',
  )
  await editor.getByLabel('Spell class level').fill('5')
  await editor.getByRole('button', { name: 'Add spell', exact: true }).click()
  await expect(preview.getByRole('heading', { name: 'Prism Ward · Level 3' })).toBeVisible()
  await expect(preview.getByText('light', { exact: true })).toHaveJSProperty('tagName', 'STRONG')
  await expect(
    preview.getByText('Misty Step (XPHB) · Always prepared · Class level 5'),
  ).toBeVisible()

  await waitForHomebrewWork(page)
  await page.reload()
  await expect(preview.getByRole('heading', { name: 'Luminous Beacon · Level 6' })).toBeVisible()
  await preview.getByRole('tab', { name: 'JSON' }).click()
  const json = JSON.parse(
    await preview.getByRole('textbox', { name: 'Entry JSON text' }).inputValue(),
  )
  const homebrewSourceId = json._meta.sources[0].json
  expect(json.subclass).toEqual([
    {
      name: 'Prismatic Domain',
      shortName: 'Prismatic',
      source: homebrewSourceId,
      className: 'Cleric',
      classSource: 'XPHB',
      subclassFeatures: [
        `Prism Ward|Cleric|XPHB|Prismatic|${homebrewSourceId}|3|${homebrewSourceId}`,
        `Luminous Beacon|Cleric|XPHB|Prismatic|${homebrewSourceId}|6|${homebrewSourceId}`,
      ],
      additionalSpells: [{ prepared: { 3: ['Magic Missile|XPHB'], 5: ['Misty Step|XPHB'] } }],
    },
  ])
  expect(json.subclassFeature).toContainEqual({
    name: 'Luminous Beacon',
    source: homebrewSourceId,
    className: 'Cleric',
    classSource: 'XPHB',
    subclassShortName: 'Prismatic',
    subclassSource: homebrewSourceId,
    level: 6,
    entries: ['Your beacon marks a way home.'],
  })
  await applyHomebrewEntry(page, 'Add subclass')
  await expect(editor.getByRole('combobox', { name: 'Parent class printing' })).toBeDisabled()

  await page.goto('/#/')
  await openCharacterFromHome(page, character.name)
  await nav.getByRole('button', { name: 'Rules', exact: true }).click()
  await page.getByRole('link', { name: 'Additional Content', exact: true }).click()
  await page.getByRole('tab', { name: 'Homebrew', exact: true }).click()
  await page
    .getByRole('region', { name: 'Homebrew content packs for this character' })
    .getByRole('button', { name: /Harbor Domains/ })
    .click()
  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  const classLink = page.getByRole('link', { name: 'Class', exact: true })
  await classLink.click()
  await page
    .getByRole('region', { name: 'Level 3 options' })
    .getByRole('button', { name: 'Choose cleric subclass', exact: true })
    .click()
  const subclassPicker = page.getByRole('dialog')
  await subclassPicker.getByRole('button', { name: /^Prismatic Domain/ }).click()
  await subclassPicker.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Prismatic Domain', exact: true })).toBeVisible()

  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.classProgression).toMatchObject([
    {
      name: 'Cleric',
      source: 'XPHB',
      subclass: 'Prismatic Domain',
      subclassSource: homebrewSourceId,
    },
  ])

  await page.goto('/#/')
  await page.reload()
  await openCharacterFromHome(page, character.name)
  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  await classLink.click()
  await page
    .getByRole('region', { name: 'Level 3 options' })
    .getByRole('button', { name: 'Prismatic Domain', exact: true })
    .click()
  await expect(page.getByRole('heading', { name: 'Prismatic Domain', exact: true })).toBeVisible()
  await expect(page.getByText(/You bend light into a protective veil/)).toBeVisible()
  await page
    .getByRole('region', { name: 'Class features' })
    .getByRole('button', { name: 'Luminous Beacon', exact: true })
    .click()
  await expect(page.getByText('Your beacon marks a way home.', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Spells', exact: true }).click()
  for (const name of ['Magic Missile', 'Misty Step']) {
    const spell = page.getByRole('listitem').filter({ hasText: name })
    await expect(
      spell.getByRole('img', { name: /Always prepared, exempt from the preparation limit/ }),
    ).toBeVisible()
  }
})
