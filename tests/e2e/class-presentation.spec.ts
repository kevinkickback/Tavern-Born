import { readFileSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import type { Class5e, ClassFeature } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCannyFixture } from '../fixtures/cannyFixtures'
import { makeOptionalClassSourceData } from '../fixtures/optionalClassFeatureFixtures'
import {
  failNextCharacterWrite,
  readPersistedCharacters,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

function makePresentationFixture() {
  const fixture = makeCannyFixture(6)
  const { data } = makeOptionalClassSourceData()
  data.skills = fixture.data.skills
  data.languages = fixture.data.languages
  const ranger = data.classes.find((row) => row.name === 'Ranger' && row.source === 'PHB')!
  ranger.subclasses = fixture.classData.subclasses
  const subclass = ranger.subclasses!.find((row) => row.source === 'PHB')!
  const parsedFighter = parseClassDocument(
    JSON.parse(readFileSync('resources/srd/data/class/class-fighter.json', 'utf8')),
  )
  data.classes.push(...(parsedFighter.classes as Class5e[]))
  data.classFeatures.push(...(parsedFighter.classFeatures as ClassFeature[]))
  data.lookups = buildGameDataLookups(data)
  const character = {
    ...fixture.character,
    name: 'Class Presentation',
    optionalClassFeatureAdoptions: [],
    classProgression: [
      {
        name: 'Ranger',
        source: 'PHB',
        levels: 6,
        subclass: subclass.name,
        subclassSource: subclass.source,
      },
      { name: 'Fighter', source: 'PHB', levels: 1 },
    ],
  }
  const capped = {
    ...character,
    id: 'class-presentation-level-cap',
    name: 'Class at Level Cap',
    classProgression: [
      { ...character.classProgression[0], levels: 19 },
      character.classProgression[1],
    ],
  }
  const level20Ranger = {
    ...capped,
    id: 'class-presentation-level-20-ranger',
    name: 'Level 20 Ranger',
    classProgression: [{ ...capped.classProgression[0], levels: 20 }],
  }
  const singleClass = {
    ...character,
    id: 'class-presentation-single-class',
    name: 'Single Class Presentation',
    classProgression: [character.classProgression[0]],
  }
  return { data, character, capped, level20Ranger, singleClass, subclass }
}

async function openPresentation(page: Page) {
  await page.setViewportSize({ width: 2560, height: 1440 })
  const fixture = makePresentationFixture()
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-class-presentation',
    gameData: fixture.data,
    characters: [fixture.character, fixture.capped, fixture.level20Ranger, fixture.singleClass],
    activeCharacterId: fixture.character.id,
  })
  await page.reload()
  return fixture
}

test('@focused Class caps and keyboard access preserve class navigation', async ({ page }) => {
  const { capped, level20Ranger, singleClass } = await openPresentation(page)
  const switcherHint = page.getByRole('button', { name: 'Dismiss class switcher hint' })
  const switcherTip = page.getByRole('status').filter({ has: switcherHint })
  const multiclassHint = page.getByRole('button', { name: 'Dismiss multiclass hint' })
  await selectCharacterFromHome(page, singleClass.name)
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Multiclass', exact: true })).toBeEnabled()
  await expect(page.getByRole('combobox', { name: 'Switch class' })).toHaveCount(0)
  await expect(page.getByRole('status').filter({ has: multiclassHint })).toContainText(
    /select multiclass to add a level/i,
  )
  await page.getByRole('button', { name: 'Characters', exact: true }).click()
  await selectCharacterFromHome(page, capped.name)
  await page.getByRole('button', { name: 'Level up character' }).click()
  const wizard = page.getByRole('dialog', { name: 'Level up', exact: true })
  await expect(
    wizard.getByText(
      'This character has reached level 20. To remove a level, use the level controls on the Class page.',
    ),
  ).toBeVisible()
  await wizard.press('Escape')
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Multiclass', exact: true })).toBeDisabled()
  await expect(switcherTip).toContainText(/switch between your classes/i)
  await page.getByRole('button', { name: 'Characters', exact: true }).click()
  await selectCharacterFromHome(page, level20Ranger.name)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  const level20Features = page.getByRole('region', { name: 'Class features', exact: true })
  const jumpToOptions = level20Features.getByRole('button', { name: 'Jump to Class Options' })
  const level20Options = page.getByRole('region', { name: 'Class Options', exact: true })
  const level20Filter = level20Options.getByRole('combobox', {
    name: 'Filter class options by level',
  })
  const classRoute = page.url()
  const removeLevel = page.getByRole('button', { name: 'Remove a level from Ranger' })
  const jumpWidth = () => jumpToOptions.evaluate((button) => button.getBoundingClientRect().width)
  await expect.poll(jumpWidth).toBeLessThanOrEqual(1)
  await removeLevel.focus()
  await page.keyboard.press('Tab')
  await expect(jumpToOptions).toBeFocused()
  await expect(jumpToOptions).toBeInViewport()
  await expect.poll(jumpWidth).toBeGreaterThan(1)
  await page.keyboard.press('Tab')
  await expect(level20Features.getByRole('button', { name: 'Starting equipment' })).toBeFocused()
  await expect.poll(jumpWidth).toBeLessThanOrEqual(1)
  await page.keyboard.press('Shift+Tab')
  await expect(jumpToOptions).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(level20Filter).toBeFocused()
  await expect.poll(jumpWidth).toBeLessThanOrEqual(1)
  await expect(page).toHaveURL(classRoute)
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('option', { name: 'Level 1', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(level20Filter).toBeFocused()
})

test('@focused Class replacements preserve independent owners through failed save and reopen', async ({
  page,
}) => {
  const { character } = await openPresentation(page)
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  const header = page.getByRole('region', { name: 'Selected class' })
  const options = page.getByRole('region', { name: 'Class Options' })
  const level = options.getByRole('region', { name: 'Level 1 options' })
  const switcher = page.getByRole('combobox', { name: 'Switch class' })
  const choose = async (label: string, name: string) => {
    const group = level.getByRole('group', { name: label })
    await group.getByRole('combobox').click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  const natural = 'Natural Explorer replacement'
  const enemy = 'Favored Enemy replacement'
  await choose(natural, 'Deft Explorer')
  await expect(level.getByRole('combobox', { name: enemy })).toBeVisible()
  const canny = level.getByRole('region', { name: 'Deft Explorer', exact: true })
  await expect(canny.getByRole('group', { name: 'Canny expertise' })).toBeVisible()
  await expect(canny.getByRole('group', { name: 'Canny languages' })).toBeVisible()
  await canny
    .getByRole('group', { name: 'Canny expertise' })
    .getByRole('button', { name: 'Choose', exact: true })
    .click()
  const modal = page.getByRole('dialog')
  await expect(modal.getByText('0/1 selections')).toBeVisible()
  await expect(modal.getByText(/You can leave this pending|Ranger \(PHB\) · Level/)).toHaveCount(0)
  await modal.getByRole('textbox').fill('Survival')
  await modal.getByText('Survival', { exact: true }).click()
  await expect(modal.getByText('Survival', { exact: true })).toHaveCount(2)
  await expect(modal.getByText('proficiency:expertise:survival', { exact: true })).toHaveCount(0)
  await page.screenshot({ path: '.tmp/optional38/class-compact-expertise-modal-v1.png' })
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(level.getByText(/pending choices?/i)).toHaveCount(0)
  const naturalPicker = level.getByRole('combobox', { name: natural })
  await expect(naturalPicker).toHaveText('Deft Explorer')
  await naturalPicker.press('Enter')
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(naturalPicker).toBeFocused()
  await expect(canny).toBeVisible()
  await choose(enemy, 'Favored Foe')
  await choose(natural, 'Natural Explorer')
  await expect(level.getByRole('combobox', { name: enemy })).toHaveText('Favored Foe')
  const read = async () =>
    characterPersistenceSchema
      .array()
      .parse(await readPersistedCharacters(page))
      .find(({ id }) => id === character.id)
  const prior = await read()
  await failNextCharacterWrite(page)
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(page.getByText('Could not save character', { exact: true })).toBeVisible()
  expect(await read()).toEqual(prior)
  await save.click()
  await expect
    .poll(async () => {
      const stored = (await readPersistedCharacters(page)).find(
        (row) => (row as { id: string }).id === character.id,
      ) as { optionalClassFeatureAdoptions?: Array<{ target: string }> }
      return stored?.optionalClassFeatureAdoptions?.map((row) => row.target)
    })
    .toEqual(['class-feature|favored foe|ranger|phb|1|tce'])
  const saved = await read()
  const events = saved?.history?.entries ?? []
  expect(events).toMatchObject([
    {
      kind: 'class-feature-adoption',
      owner: ['class', 'ranger', 'phb'],
      target: 'class-feature|deft explorer|ranger|phb|1|tce',
      level: 1,
      before: false,
      after: true,
    },
    { target: 'class-feature|favored foe|ranger|phb|1|tce', before: false, after: true },
    { target: 'class-feature|deft explorer|ranger|phb|1|tce', before: true, after: false },
  ])
  expect(new Set(events.map(({ operationId }) => operationId)).size).toBe(3)
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  expect(await read()).toEqual(saved)
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await expect(level.getByRole('combobox', { name: natural })).toBeVisible()
  await expect(level.getByRole('combobox', { name: enemy })).toHaveText('Favored Foe')
  await switcher.click()
  await page.getByRole('option', { name: 'Fighter · Level 1' }).click()
  await expect(header.getByRole('heading', { name: 'Fighter', exact: true })).toBeVisible()
  await switcher.click()
  await page.getByRole('option', { name: 'Ranger · Level 6' }).click()
  await expect(header.getByRole('heading', { name: 'Ranger', exact: true })).toBeVisible()
  await choose(natural, 'Deft Explorer')
})

test('@focused Class header, filters and responsive panes retain their layout', async ({
  page,
}, info) => {
  const { character, subclass } = await openPresentation(page)
  const switcherHint = page.getByRole('button', { name: 'Dismiss class switcher hint' })
  const switcherTip = page.getByRole('status').filter({ has: switcherHint })
  const multiclassHint = page.getByRole('button', { name: 'Dismiss multiclass hint' })
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  const header = page.getByRole('region', { name: 'Selected class' })
  await expect(header.getByRole('heading', { name: 'Ranger', exact: true })).toBeVisible()
  await expect(header.locator('img')).toHaveAttribute('src', /ranger\.svg/)
  await expect(header.getByRole('link')).toHaveCount(0)
  await expect(header.getByRole('button', { name: 'Add a level to Ranger' })).toBeVisible()
  const paneHeading = page.getByRole('heading', { name: 'Current class', exact: true })
  const paneHeader = paneHeading.locator('..')
  const multiclass = paneHeader.getByRole('button', { name: 'Multiclass', exact: true })
  const switcher = paneHeader.getByRole('combobox', { name: 'Switch class' })
  await expect(multiclass).toBeEnabled()
  await expect(switcher).toBeVisible()
  await expect(switcherTip).toContainText(/switch between your classes/i)
  await expect(multiclassHint).toHaveCount(0)
  await multiclass.click()
  const multiclassDialog = page.getByRole('dialog', { name: 'Multiclass', exact: true })
  await expect(multiclassDialog).toBeVisible()
  await expect(switcherHint).toHaveCount(0)
  await multiclassDialog.press('Escape')
  await expect(multiclassDialog).toBeHidden()
  await expect(header.getByText('PHB', { exact: true })).toBeVisible()
  await expect(header.getByText(subclass.name, { exact: true })).toHaveCount(0)
  await expect(header.getByRole('status', { name: 'Class level' })).toHaveText('Level 6')
  const options = page.getByRole('region', { name: 'Class Options' })
  const height = () => options.evaluate((section) => section.getBoundingClientRect().height)
  const combinedHeight = () => options.evaluate((section) => section.parentElement!.clientHeight)
  const initial = await height()
  expect(initial / (await combinedHeight())).toBeGreaterThanOrEqual(0.15)
  expect(initial / (await combinedHeight())).toBeLessThanOrEqual(0.5)
  const resize = options.getByRole('separator', { name: 'Resize Class Options' })
  const grip = (await resize.boundingBox())!
  const gripX = grip.x + grip.width / 2
  const gripY = grip.y + grip.height / 2
  await page.mouse.move(gripX, gripY)
  await page.mouse.down()
  await page.mouse.move(gripX, gripY - 64, { steps: 4 })
  await page.mouse.up()
  await expect.poll(height).toBeCloseTo(initial + 64, 0)
  const manualHeight = await height()
  const filter = options.getByRole('combobox', { name: 'Filter class options by level' })
  const level = options.getByRole('region', { name: 'Level 1 options' })
  const levelTwo = options.getByRole('region', { name: 'Level 2 options' })
  await expect(filter).toHaveText('All levels')
  await expect(level).toBeVisible()
  await expect(levelTwo).toBeVisible()
  await filter.click()
  await page.getByRole('option', { name: 'Level 2', exact: true }).click()
  await expect(level).toHaveCount(0)
  await expect(levelTwo).toBeVisible()
  expect(await height()).toBe(manualHeight)
  await resize.dblclick()
  await expect.poll(height).toBeLessThan(manualHeight)
  const bodyId = await resize.getAttribute('aria-controls')
  const optionBody = options.locator(`[id="${bodyId}"]`)
  await expect
    .poll(() => optionBody.evaluate((body) => body.scrollHeight - body.clientHeight))
    .toBe(0)
  const features = page.getByRole('region', { name: 'Class features', exact: true })
  const equipment = features.getByRole('button', { name: 'Starting equipment', exact: true })
  await expect(equipment.getByText('Lvl 1', { exact: true })).toBeVisible()
  expect(
    await equipment.evaluate((button) =>
      Number.parseFloat(getComputedStyle(button.parentElement!).rowGap),
    ),
  ).toBeGreaterThan(0)
  const feature = features.getByRole('button', { name: 'Spellcasting', exact: true })
  await expect(feature.getByText('Lvl 2', { exact: true })).toBeVisible()
  await feature.click()
  await expect(
    page.getByRole('heading', { level: 3, name: 'Spellcasting', exact: true }),
  ).toBeVisible()
  await header.getByRole('button', { name: 'Ranger', exact: true }).locator('img').click()
  await expect(page.getByRole('heading', { name: 'Class details', exact: true })).toBeVisible()
  await filter.click()
  await page.getByRole('option', { name: 'All levels', exact: true }).click()
  await expect(level).toBeVisible()
  const addFocus = levelTwo.getByRole('button', { name: 'Add Spellcasting Focus', exact: true })
  const removeFocus = levelTwo.getByRole('button', {
    name: 'Remove Spellcasting Focus',
    exact: true,
  })
  const focusDetails = levelTwo.getByRole('button', { name: 'Spellcasting Focus', exact: true })
  await focusDetails.click()
  await expect(
    page.getByRole('heading', { level: 3, name: 'Spellcasting Focus', exact: true }),
  ).toBeVisible()
  await expect(addFocus).toBeVisible()
  await addFocus.click()
  await expect(removeFocus).toBeVisible()
  await focusDetails.focus()
  await page.keyboard.press('Enter')
  await expect(removeFocus).toBeVisible()
  await removeFocus.click()
  await expect(addFocus).toBeVisible()
  const viewport = options.locator('div.overflow-y-auto').first()
  const originalTop = await header.evaluate((element) => element.getBoundingClientRect().top)
  await viewport.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await expect(header).toBeVisible()
  expect(await header.evaluate((element) => element.getBoundingClientRect().top)).toBe(originalTop)
  await focusDetails.scrollIntoViewIfNeeded()
  await page.screenshot({
    path: '.tmp/optional38/optional-card-details-selected-v1.png',
    fullPage: true,
  })
  await viewport.evaluate((element) => {
    element.scrollTop = 0
  })
  await page.screenshot({
    path: '.tmp/optional38/optional-card-details-desktop-v1.png',
    fullPage: true,
  })
  await page.screenshot({ path: '.tmp/optional38/class-presentation-desktop.png', fullPage: true })
  await page.screenshot({ path: info.outputPath('class-1440p.png') })

  await page.setViewportSize({ width: 1280, height: 720 })
  await expect
    .poll(async () => (await height()) / (await combinedHeight()))
    .toBeLessThanOrEqual(0.5)
  await expect(multiclass).toBeVisible()
  await expect(switcher).toBeVisible()
  const [headingBox, multiclassBox, switcherBox, paneBox] = await Promise.all([
    paneHeading.boundingBox(),
    multiclass.boundingBox(),
    switcher.boundingBox(),
    paneHeader.boundingBox(),
  ])
  expect(headingBox!.x + headingBox!.width).toBeLessThanOrEqual(multiclassBox!.x)
  expect(multiclassBox!.width).toBe(switcherBox!.width)
  expect(multiclassBox!.height).toBe(switcherBox!.height)
  expect(multiclassBox!.x + multiclassBox!.width).toBeLessThanOrEqual(switcherBox!.x)
  expect(switcherBox!.x + switcherBox!.width).toBeLessThanOrEqual(paneBox!.x + paneBox!.width)
  const [selectedClassBox, levelControlsBox] = await Promise.all([
    header.boundingBox(),
    header.getByRole('group', { name: 'Class level controls' }).boundingBox(),
  ])
  expect(levelControlsBox!.x + levelControlsBox!.width).toBeCloseTo(
    selectedClassBox!.x + selectedClassBox!.width,
    0,
  )

  await page.screenshot({ path: info.outputPath('class-minimum-window.png') })
  await resize.press('End')
  expect((await height()) / (await combinedHeight())).toBeGreaterThan(0.5)
  const optionBottom = await options.evaluate((section) => {
    return (
      section.getBoundingClientRect().bottom - section.parentElement!.getBoundingClientRect().bottom
    )
  })
  expect(optionBottom).toBeCloseTo(0, 0)
  expect(
    await features.evaluate((section) => section.parentElement!.clientHeight),
  ).toBeGreaterThanOrEqual(72)
  await resize.press('Home')

  await page.setViewportSize({ width: 900, height: 760 })
  await page.getByRole('tab', { name: 'Class and options' }).click()
  await expect(header.getByRole('status', { name: 'Class level' })).toHaveText('Level 6')
  await expect(
    options.getByRole('combobox', { name: 'Filter class options by level' }),
  ).toBeVisible()
  await expect(options.getByRole('heading', { name: 'Class Options', exact: true })).toBeVisible()
  await header.getByRole('button', { name: 'Ranger', exact: true }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Class details', exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Class and options' }).click()
  await page.screenshot({ path: info.outputPath('class-compact.png') })

  for (const origin of ['Race', 'Background']) {
    await page.getByRole('link', { name: origin, exact: true }).click()
    await expect(page.getByRole('region', { name: `${origin} Options` })).toHaveCount(0)
  }
})
