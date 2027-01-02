import { expect, type Page, test } from '@playwright/test'
import { composeGameDataLayers } from '@/lib/5etools/contentLayers'
import { parseSpells } from '@/lib/5etools/parsers/spells'
import type { GameData } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeBundledClassCastingLayer } from '../fixtures/classCastingFixtures'
import { makeRaceFixture, makeSpellFixture } from '../fixtures/gameDataFixtures'
import { homebrewSource } from '../fixtures/homebrewPackFixture'
import {
  applyHomebrewEntry,
  createHomebrewBundle,
  newHomebrewEntry,
  saveHomebrewDraft,
  waitForHomebrewWork,
} from './helpers/homebrew'
import { chooseSelectOption } from './helpers/select'
import { openCharacterFromHome, readPersistedCharacters, seedAppState } from './helpers/startup'

test('feature limit and removal keep keyboard focus while preserving exact subclass features after reload', async ({
  page,
}) => {
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'subclass-feature-limit',
    currentCache: true,
    characters: [],
    gameData: {
      ...makeBundledClassCastingLayer('class/class-cleric.json'),
      sources: [{ name: 'Player’s Handbook', abbreviation: 'XPHB', group: 'core' }],
    },
  })
  await page.goto('/#/homebrew/subclasses')
  await page.reload()
  await newHomebrewEntry(page, 'New subclass')
  const workspace = page.getByRole('region', { name: 'Homebrew editor' })
  const editor = workspace.locator('[data-slot=split-pane-left]')
  const preview = workspace.locator('[data-slot=split-pane-right]')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Boundary Domain')
  await editor.getByLabel('Short name').fill('Boundary')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Parent class printing' }),
    'Cleric (XPHB)',
  )
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const input = preview.getByRole('textbox', { name: 'Entry JSON text' })
  const document = JSON.parse(await input.inputValue())
  const owner = document.subclass[0]
  document.subclassFeature = Array.from({ length: 31 }, (_, index) => ({
    name: `Boundary ${index + 1}`,
    source: owner.source,
    className: owner.className,
    classSource: owner.classSource,
    subclassShortName: owner.shortName,
    subclassSource: owner.source,
    level: 3,
    entries: [`Retained ${index + 1}`],
  }))
  owner.subclassFeatures = document.subclassFeature.map((feature: Record<string, unknown>) =>
    [
      feature.name,
      feature.className,
      feature.classSource,
      feature.subclassShortName,
      feature.subclassSource,
      feature.level,
      feature.source,
    ].join('|'),
  )
  await input.fill(JSON.stringify(document, null, 2))
  const add = editor.getByRole('button', { name: 'Add feature', exact: true })
  const edit = editor.getByRole('button', { name: 'Edit feature details', exact: true })
  const addLast = async () => {
    await add.click()
    const modal = page.getByRole('dialog', { name: 'Add subclass feature', exact: true })
    await modal.getByLabel('Feature name').fill('Boundary 32')
    await modal.getByRole('button', { name: 'Save feature', exact: true }).click()
    await expect(add).toBeDisabled()
    await expect(edit).toBeFocused()
    await expect(editor.getByRole('combobox', { name: 'Feature', exact: true })).toContainText(
      'Boundary 32',
    )
  }
  await addLast()
  await editor.getByRole('button', { name: 'Remove feature', exact: true }).click()
  await expect(add).toBeEnabled()
  await expect(add).toBeFocused()
  await expect
    .poll(async () => JSON.parse(await input.inputValue()).subclassFeature.length)
    .toBe(31)
  await addLast()
  await editor.getByLabel('Feature rules text').fill('Retained 32')
  await applyHomebrewEntry(page, 'Add subclass')
  await page.reload()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const saved = JSON.parse(await input.inputValue())
  expect(saved.subclassFeature).toHaveLength(32)
  expect(saved.subclass[0].subclassFeatures).toHaveLength(32)
  expect(saved.subclass[0]).toMatchObject({
    name: owner.name,
    source: owner.source,
    className: 'Cleric',
    classSource: 'XPHB',
  })
  expect(saved.subclassFeature[0]).toMatchObject({ name: 'Boundary 1', entries: ['Retained 1'] })
  expect(saved.subclassFeature[31]).toMatchObject({ name: 'Boundary 32', entries: ['Retained 32'] })
})

test('existing subclass JSON cannot change its parent and remains recoverable through save and discard', async ({
  page,
}) => {
  const character = makeCharacterFixture({
    name: 'Identity Keeper',
    originSystem: '2024',
    raceSource: 'XPHB',
    backgroundSource: 'XPHB',
    classProgression: [
      {
        name: 'Cleric',
        source: 'XPHB',
        levels: 6,
      },
    ],
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'subclass-identity-recovery',
    currentCache: true,
    characters: [character],
    gameData: {
      ...composeGameDataLayers([
        makeBundledClassCastingLayer('class/class-cleric.json'),
        makeBundledClassCastingLayer('class/class-wizard.json'),
      ]),
      races: [makeRaceFixture({ source: 'XPHB' })],
      backgrounds: [{ name: character.background, source: 'XPHB', edition: 'one' }],
    },
  })
  await page.evaluate(() => history.replaceState(null, '', '#/homebrew/library'))
  await page.reload()
  const nav = page.getByRole('navigation', { name: 'Primary workspaces' })
  const sourceDocument = {
    _tavernBorn: { bundle: { version: 1, name: 'Identity Workshop', description: '' } },
    _meta: {
      sources: [
        { json: homebrewSource, full: 'Identity Workshop', abbreviation: 'IW', version: '1' },
      ],
      edition: 'one',
    },
    subclass: [
      {
        name: 'Prismatic Domain',
        shortName: 'Prismatic',
        source: homebrewSource,
        className: 'Cleric',
        classSource: 'XPHB',
        subclassFeatures: [
          `Prism Ward|Cleric|XPHB|Prismatic|${homebrewSource}|3|${homebrewSource}`,
        ],
      },
    ],
    subclassFeature: [
      {
        name: 'Prism Ward',
        source: homebrewSource,
        className: 'Cleric',
        classSource: 'XPHB',
        subclassShortName: 'Prismatic',
        subclassSource: homebrewSource,
        level: 3,
        entries: ['Your original prism remains.'],
      },
    ],
  }
  const picked = page.waitForEvent('filechooser')
  await page
    .getByRole('region', { name: 'My homebrew' })
    .getByRole('button', { name: 'Import', exact: true })
    .click()
  await (await picked).setFiles({
    name: 'identity.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(sourceDocument)),
  })
  const review = page.getByRole('dialog', { name: 'Review homebrew import' })
  await review.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(page.getByRole('list', { name: 'Homebrew content packs' })).toContainText(
    'Identity Workshop',
  )
  await page.getByRole('tab', { name: 'Individual Entries', exact: true }).click()
  const entries = page.getByRole('list', { name: 'Homebrew entries' })
  await expect(
    entries.getByRole('button', { name: 'Edit Prismatic Domain', exact: true }),
  ).toBeVisible()
  await nav.getByRole('button', { name: 'Characters', exact: true }).click()
  await openCharacterFromHome(page, character.name)
  await page.goto('/#/sources?view=homebrew')
  await page
    .getByRole('region', { name: 'Homebrew content packs for this character' })
    .getByRole('button', { name: /Identity Workshop/ })
    .click()
  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await page
    .getByRole('region', { name: 'Level 3 options' })
    .getByRole('button', { name: 'Choose cleric subclass', exact: true })
    .click()
  const picker = page.getByRole('dialog')
  await picker.getByRole('button', { name: /^Prismatic Domain/ }).click()
  await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Prismatic Domain', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await nav.getByRole('button', { name: 'Homebrew', exact: true }).click()
  await entries.getByRole('button', { name: 'Edit Prismatic Domain', exact: true }).click()
  const workspace = page.getByRole('region', { name: 'Homebrew editor' })
  const editor = workspace.locator('[data-slot=split-pane-left]')
  const preview = workspace.locator('[data-slot=split-pane-right]')
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const input = preview.getByRole('textbox', { name: 'Entry JSON text', exact: true })
  const baseline = JSON.parse(await input.inputValue())
  const changed = structuredClone(baseline)
  changed.subclass[0].className = 'Wizard'
  changed.subclass[0].subclassFeatures = changed.subclass[0].subclassFeatures.map((ref: string) =>
    ref.replace('|Cleric|', '|Wizard|'),
  )
  changed.subclassFeature[0].className = 'Wizard'
  const rejected = JSON.stringify(changed, null, 2)
  await input.fill(rejected)
  await expect(editor.getByRole('combobox', { name: 'Parent class printing' })).toHaveText(/Cleric/)
  await saveHomebrewDraft(page)
  await page.reload()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  await expect(input).toHaveValue(rejected)
  await workspace.getByRole('button', { name: 'Entry actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Discard changes', exact: true }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes', exact: true })
    .click()
  await expect(editor.getByRole('combobox', { name: 'Parent class printing' })).toHaveText(/Cleric/)
  baseline.subclassFeature[0].entries = ['Your updated prism remains.']
  await input.fill(JSON.stringify(baseline, null, 2))
  await applyHomebrewEntry(page, 'Save changes')
  await nav.getByRole('button', { name: 'Characters', exact: true }).click()
  await page.reload()
  await openCharacterFromHome(page, character.name)
  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await page
    .getByRole('region', { name: 'Level 3 options' })
    .getByRole('button', { name: 'Prismatic Domain', exact: true })
    .click()
  await expect(page.getByText('Your updated prism remains.', { exact: true })).toBeVisible()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.classProgression[0]).toMatchObject({
    name: 'Cleric',
    subclass: 'Prismatic Domain',
    subclassSource: homebrewSource,
  })
})

async function openSubclassAuthoring(
  page: Page,
  sourcePath: string,
  character?: ReturnType<typeof makeCharacterFixture>,
) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath,
    characters: character ? [character] : [],
    gameData: {
      ...makeBundledClassCastingLayer('class/class-cleric.json'),
      races: [makeRaceFixture({ source: 'XPHB', size: ['M'], speed: 30 })],
      backgrounds: character
        ? [{ name: character.background, source: 'XPHB', edition: 'one' }]
        : [],
      spells: parseSpells([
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
        makeSpellFixture({ name: 'Fireball', source: 'XPHB', level: 3 }),
      ]) as GameData['spells'],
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
  return { nav, workspace, editor, preview, addFeature }
}

test('subclass validation links restore exact feature focus and repair compact JSON through reload', async ({
  page,
}) => {
  const { workspace, editor, preview, addFeature } = await openSubclassAuthoring(
    page,
    'subclass-validation-recovery',
  )
  await saveHomebrewDraft(page)
  await expect(preview.getByRole('alert')).toContainText('Enter a name for this entry.')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Prismatic Domain')
  await editor.getByLabel('Short name').fill('Prismatic')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Parent class printing' }),
    'Cleric (XPHB)',
  )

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
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const featureJson = preview.getByRole('textbox', { name: 'Entry JSON text', exact: true })
  const invalidFeature = JSON.parse(await featureJson.inputValue())
  invalidFeature.subclassFeature[1].level = 21
  invalidFeature.subclass[0].subclassFeatures[1] =
    invalidFeature.subclass[0].subclassFeatures[1].replace('|6|', '|21|')
  await featureJson.fill(JSON.stringify(invalidFeature, null, 2))
  await chooseSelectOption(featureSelector, 'Prism Ward · Level 3')
  await saveHomebrewDraft(page)
  const levelIssue = editor.getByRole('alert').getByRole('button').filter({ hasText: /level/i })
  await editor
    .locator('summary')
    .filter({ hasText: /^Subclass features$/ })
    .click()
  await levelIssue.click()
  const details = page.getByRole('dialog', { name: 'Edit subclass feature', exact: true })
  await expect(details.getByRole('combobox', { name: 'Feature level' })).toBeFocused()
  await expect(details.getByLabel('Feature name')).toHaveValue('Luminous Beacon')
  await page.keyboard.press('Escape')
  await expect(editor.getByRole('button', { name: 'Edit feature details' })).toBeFocused()
  await levelIssue.click()
  await chooseSelectOption(details.getByRole('combobox', { name: 'Feature level' }), '6')
  await details.getByRole('button', { name: 'Save feature', exact: true }).click()
  await expect(editor.getByRole('button', { name: 'Edit feature details' })).toBeFocused()
  const opaqueFeature = JSON.parse(await featureJson.inputValue())
  opaqueFeature.subclassFeature[1].entries = [{ type: 'unsupported' }]
  await featureJson.fill(JSON.stringify(opaqueFeature, null, 2))
  await chooseSelectOption(featureSelector, 'Prism Ward · Level 3')
  await saveHomebrewDraft(page)
  await preview.getByRole('tab', { name: 'Preview', exact: true }).click()
  await page.setViewportSize({ width: 760, height: 900 })
  await workspace.getByRole('tab', { name: 'Editor', exact: true }).click()
  const opaqueIssue = editor.getByRole('alert').getByRole('button').first()
  await opaqueIssue.click()
  await expect(featureJson).toBeVisible()
  await expect(featureJson).toBeFocused()
  expect(JSON.parse(await featureJson.inputValue()).subclassFeature[1].entries).toEqual([
    { type: 'unsupported' },
  ])
  await workspace.getByRole('tab', { name: 'Editor', exact: true }).click()
  await opaqueIssue.click()
  await expect(featureJson).toBeFocused()
  opaqueFeature.subclassFeature[1].entries = ['Your beacon marks a way home.']
  await featureJson.fill(JSON.stringify(opaqueFeature, null, 2))
  await page.setViewportSize({ width: 1280, height: 720 })
  await preview.getByRole('tab', { name: 'Preview', exact: true }).click()
  await applyHomebrewEntry(page, 'Add subclass')
  await page.reload()
  await expect(preview.getByRole('heading', { name: 'Luminous Beacon · Level 6' })).toBeVisible()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const recovered = JSON.parse(
    await preview.getByRole('textbox', { name: 'Entry JSON text', exact: true }).inputValue(),
  )
  expect(recovered.subclassFeature[1]).toMatchObject({
    name: 'Luminous Beacon',
    level: 6,
    entries: ['Your beacon marks a way home.'],
  })
})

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
  const { nav, editor, preview, addFeature } = await openSubclassAuthoring(
    page,
    'authored-subclasses',
    character,
  )
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Prismatic Domain')
  await editor.getByLabel('Short name').fill('Prismatic')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Parent class printing' }),
    'Cleric (XPHB)',
  )

  await addFeature('Prism Ward', '3', 'You bend {@b light} into a protective veil.')
  await addFeature('Luminous Beacon', '6', 'Your beacon marks a way home.')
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
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Spell grant', exact: true }),
    'Expanded spell list',
  )
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Expanded list availability', exact: true }),
    'At a class level',
  )
  await editor.getByLabel('Spell class level').fill('5')
  const addExpansion = async () => {
    await spellInput.fill('Fireball')
    await page.getByRole('option', { name: 'Fireball (XPHB)', exact: true }).click()
    await editor.getByRole('button', { name: 'Add spell', exact: true }).click()
  }
  await addExpansion()
  await expect(
    preview.getByText('Fireball (XPHB) · Expanded spell list · Class level 5'),
  ).toBeVisible()
  await editor.getByRole('button', { name: 'Remove Fireball (XPHB)', exact: true }).click()
  await expect(
    editor.getByText('Misty Step (XPHB) · Always prepared · Class level 5'),
  ).toBeVisible()
  await addExpansion()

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
      additionalSpells: [
        {
          prepared: { 3: ['Magic Missile|XPHB'], 5: ['Misty Step|XPHB'] },
          expanded: { 5: ['Fireball|XPHB'] },
        },
      ],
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
