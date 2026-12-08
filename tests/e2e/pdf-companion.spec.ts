import fs from 'node:fs'
import path from 'node:path'
import { PDFDocument } from '@cantoo/pdf-lib'
import { expect, test } from '@playwright/test'
import {
  getClassFeatureIdentity,
  getSubclassFeatureIdentity,
} from '@/lib/5etools/classFeatureIdentity'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { decodeCharacterImport, prepareCharacterDownload } from '@/lib/character/characterTransfer'
import {
  buildClassChoiceFeatureCatalogs,
  scopeClassChoiceFeatureCatalogs,
} from '@/lib/character/classChoiceFeatureCatalogs'
import { getFeatureOwnerKey } from '@/lib/character/classChoiceIdentity'
import {
  createClassChoiceCatalogs,
  getCharacterClassChoices,
  resolveClassChoiceOptions,
} from '@/lib/character/classChoiceOptions'
import { applyClassChoiceSelectionWithGrantsCommand } from '@/lib/character/commands/classChoiceCommands'
import { setOptionalClassAdoptionCommand } from '@/lib/character/commands/optionalClassFeatureCommands'
import { createOptionalClassFeatureActivity } from '@/lib/character/optionalClassFeatureActivity'
import { companionDetailsPath } from '@/lib/navigation/companionNavigation'
import type { Creature5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeClassCastingLayer } from '../fixtures/classCastingFixtures'
import {
  addRangerArchetypeGain,
  type OptionalDeclarationDocument,
  optionalDeclarationSources,
} from '../fixtures/optionalClassDeclarationFixtures'
import {
  ensureStartupPromptResolved,
  openCharacterFromHome,
  readPersistedCharacters,
  seedAppState,
} from './helpers/startup'

const tinyCover = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=',
  'base64',
)

test('keeps companion rosters character-specific and prints saved edits in both forms', async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000)
  const bestiaryPath = 'data/bestiary'
  const rangerPath = 'data/class/class-ranger.json'
  test.skip(
    ![rangerPath, `${bestiaryPath}/bestiary-tce.json`, `${bestiaryPath}/bestiary-ftd.json`].every(
      (file) => fs.existsSync(path.resolve(file)),
    ),
    'Requires the external 5etools corpus',
  )
  let character = characterPersistenceSchema.parse(
    JSON.parse(
      fs.readFileSync(path.resolve('tests/fixtures/companion-choice-character-2014.tbc'), 'utf8'),
    ),
  )
  const creature = (name: string, source: string) => {
    const raw = JSON.parse(
      fs.readFileSync(
        path.resolve(`${bestiaryPath}/bestiary-${source.toLowerCase()}.json`),
        'utf8',
      ),
    ) as { monster: Creature5e[] }
    const exact = raw.monster.find((row) => row.name === name && row.source === source)
    if (!exact) throw new Error(`Missing ${name}|${source} in the configured catalog`)
    return exact
  }
  const rangerDocument = JSON.parse(
    fs.readFileSync(path.resolve(rangerPath), 'utf8'),
  ) as OptionalDeclarationDocument
  const optional = optionalDeclarationSources.documents.find(
    (row) => row.file === 'class/class-ranger.json',
  )!.data
  const gameData = makeClassCastingLayer('class/class-ranger.json', (document) => {
    expect(document.class).toEqual(optional.class)
    expect(document.subclass).toEqual([])
    document.subclass = structuredClone(optional.subclass)
    for (const [field, identity] of [
      ['classFeature', getClassFeatureIdentity],
      ['subclassFeature', getSubclassFeatureIdentity],
    ] as const) {
      const combined = [...document[field], ...structuredClone(optional[field])]
      const identities = combined.map(identity)
      expect(identities.every(Boolean)).toBe(true)
      expect(new Set(identities).size).toBe(combined.length)
      document[field] = combined
    }
    addRangerArchetypeGain(document)
    document.subclass.push(
      ...rangerDocument.subclass.filter(
        (row) => row.name === 'Drakewarden' && row.source === 'FTD' && row.classSource === 'PHB',
      ),
    )
    document.subclassFeature.push(
      ...rangerDocument.subclassFeature.filter(
        (row) =>
          row.subclassShortName === 'Drakewarden' &&
          row.source === 'FTD' &&
          row.classSource === 'PHB',
      ),
    )
  })
  gameData.optionalfeatures = optionalDeclarationSources.optionalfeatures ?? []
  gameData.creatures = [creature('Beast of the Land', 'TCE'), creature('Drake Companion', 'FTD')]
  gameData.lookups = buildGameDataLookups(gameData)
  const catalogs = scopeClassChoiceFeatureCatalogs(
    buildClassChoiceFeatureCatalogs(gameData),
    getFeatureOwnerKey('ranger', 'phb', 'beast master', 'phb'),
  )
  const currentCatalogs = { ...createClassChoiceCatalogs(catalogs), creatures: gameData.creatures }
  // The shared fixture deliberately has no adoption. Establish this test's active companion
  // through the same source-qualified commands as Class, then strictly reopen the saved result.
  const adoption = setOptionalClassAdoptionCommand(
    character,
    character.provenance,
    currentCatalogs,
    {
      owner: ['subclass', 'ranger', 'phb', 'beast master', 'phb'],
      target: 'subclass-feature|primal companion|ranger|phb|beast master|phb|3|tce',
      earnedLevel: 3,
    },
    true,
    [],
  )
  character = characterPersistenceSchema.parse({
    ...character,
    ...adoption.characterPatch,
    provenance: adoption.provenanceUpdate,
  })
  const ranger = gameData.classes.find((row) => row.name === 'Ranger' && row.source === 'PHB')!
  const subclass = ranger.subclasses!.find(
    (row) => row.name === 'Beast Master' && row.source === 'PHB',
  )!
  const choice = getCharacterClassChoices(
    ranger,
    subclass,
    createOptionalClassFeatureActivity(character, currentCatalogs),
    currentCatalogs,
  ).find((row) => row.label === 'Primal Companion')!
  const option = resolveClassChoiceOptions(choice, currentCatalogs, [], 3, character).find(
    (row) =>
      row.reference.name === 'Beast of the Land' &&
      row.reference.source === 'TCE' &&
      row.availability === 'eligible',
  )!
  const selection = applyClassChoiceSelectionWithGrantsCommand(
    character,
    character.provenance,
    choice,
    [option.reference],
    { classes: gameData.classes, catalogs: currentCatalogs },
  )
  character = characterPersistenceSchema.parse({
    ...character,
    ...selection.characterPatch,
    provenance: selection.provenanceUpdate,
  })

  const travelerCompanionId = crypto.randomUUID()
  const legacyCompanionId = crypto.randomUUID()
  const travelerNotes = 'Looks <b>bright</b> near {@spell Light}.'
  const traveler = characterPersistenceSchema.parse({
    ...character,
    id: crypto.randomUUID(),
    name: 'Drakewarden traveler',
    allowedSources: [...new Set([...(character.allowedSources ?? []), 'FTD'])],
    classProgression: [
      { name: 'Ranger', source: 'PHB', levels: 3, subclass: 'Drakewarden', subclassSource: 'FTD' },
    ],
    optionalClassFeatureAdoptions: [],
    classChoiceSelections: character.classChoiceSelections?.filter(
      (row) => row.kind !== 'creature',
    ),
    customCompanions: [
      {
        id: travelerCompanionId,
        name: 'River Wren',
        size: 'T',
        companionType: 'familiar',
        notes: travelerNotes,
      },
      {
        id: legacyCompanionId,
        name: 'Ash',
        size: 'M',
        companionType: 'sidekick',
        preset: '2024:guard',
      },
    ],
    companionCovers: {
      [`custom:${travelerCompanionId}`]: {
        transform: { zoom: 100, panX: 0, panY: 0, rotation: 0 },
      },
      [`custom:${legacyCompanionId}`]: {
        cover: 'human',
        transform: { zoom: 125, panX: 0, panY: 0, rotation: 0 },
      },
    },
  })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-pdf-companion',
    characters: [character, traveler],
    // Playwright's argument transport does not preserve Maps. Rebuild runtime indexes in-app.
    gameData: { ...gameData, lookups: undefined },
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-pdf-companion')
  const characterFade = page.locator('[data-slot="card-artwork-fade"]').first()
  await expect(characterFade).toHaveCSS('transform', 'none')
  const characterGradients = await characterFade
    .locator(':scope > *')
    .evaluateAll((layers) => layers.map((layer) => getComputedStyle(layer).backgroundImage))
  expect(characterGradients).toHaveLength(3)
  await openCharacterFromHome(page, character.name)
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.setViewportSize({ width: 1440, height: 1040 })
  const editorNav = page.getByRole('complementary', { name: 'Editor navigation' })
  const manageCompanions = editorNav.getByRole('link', { name: 'Companions', exact: true })
  await manageCompanions.click()
  const editorHeader = page.locator('header').filter({
    has: page.getByRole('heading', { name: 'Companion editor', exact: true }),
  })
  const sections = editorHeader.getByRole('tablist', { name: 'Companion editor sections' })
  const selectSection = async (name: string) => {
    const tab = sections.getByRole('tab', { name, exact: true })
    await tab.click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    return page.getByRole('tabpanel', { name, exact: true })
  }
  const roster = page.getByRole('list', { name: 'Companion roster' })
  const addCompanion = page
    .getByRole('tabpanel', { name: 'Roster', exact: true })
    .getByRole('button', { name: 'Add companion' })
  await expect(sections.getByRole('tab').first()).toHaveText('Roster')
  await expect(sections.getByRole('tab', { name: 'Roster' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(editorHeader.getByRole('button', { name: 'Add companion' })).toHaveCount(0)
  await expect(editorHeader.getByRole('combobox')).toHaveCount(0)
  await expect(addCompanion).toBeVisible()
  await expect(roster.getByRole('button').first()).toHaveAccessibleName('Add companion')
  const primalCard = roster.getByRole('button', { name: /Beast of the Land.*TCE/ })
  await expect(primalCard.locator('img')).toHaveAttribute('src', /\/land\.webp$/)
  await page.getByRole('button', { name: 'Collapse details panel' }).click()
  await expect(roster.getByRole('button', { name: /Beast of the Land.*TCE/ })).toBeVisible()
  await page.getByRole('button', { name: 'Expand details panel' }).click()
  await addCompanion.click()
  const setup = page.getByRole('dialog', { name: 'Add companion' })
  await expect(setup.getByRole('heading', { name: 'Add companion' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(setup.getByLabel('Name', { exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(setup.getByRole('combobox', { name: 'Companion type' })).toBeFocused()
  await expect(setup.getByRole('combobox', { name: 'Size' })).toHaveCount(0)
  await expect(setup.getByLabel('Notes')).toHaveCount(0)
  await expect(setup.getByRole('spinbutton')).toHaveCount(0)
  await expect(setup.getByRole('combobox', { name: 'Class feature' })).toHaveCount(0)
  await expect(setup.getByRole('link', { name: 'Open Class setup' })).toHaveCount(0)
  const preset = setup.getByRole('combobox', { name: 'Preset' })
  await expect(preset).toBeDisabled()
  await expect(setup.getByRole('combobox', { name: 'Companion type' })).toHaveText('Select a type')
  const presetStats = setup.getByRole('region', { name: 'Preset statistics' })
  const statsPlaceholder = presetStats.getByText('Choose a preset to preview its stats.')
  const coverLibrary = setup.getByRole('region', { name: 'Cover library' })
  const coverPreview = setup.getByRole('img', { name: 'Selected companion cover' })
  const previewFade = setup.locator('[data-slot="card-artwork-fade"]')
  const zoom = setup.getByRole('slider', { name: 'Zoom' })
  await expect(coverPreview).toHaveCount(0)
  await expect(setup.getByRole('button', { name: 'Reset view' })).toBeDisabled()
  await expect(coverLibrary.getByRole('button', { name: 'Automatic' })).toHaveCount(0)
  await expect(coverLibrary).not.toContainText('Horse')
  for (const [name, cover] of [
    ['Cat', 'cat'],
    ['Raven', 'raven'],
    ['Armored guard', 'guard'],
  ]) {
    const art = coverLibrary.getByRole('button', { name, exact: true }).locator('img')
    await expect(art).toHaveAttribute('src', new RegExp(`/${cover}\\.webp$`))
    await expect
      .poll(() => art.evaluate((node) => (node as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0)
  }
  await expect(statsPlaceholder).toBeVisible()
  await expect(presetStats.locator('dd')).toHaveText(['—', '—', '—'])
  await page.screenshot({
    path: testInfo.outputPath('companion-setup-placeholder.png'),
    animations: 'disabled',
  })
  const initialSetupBounds = await setup.boundingBox()
  const initialStatsBounds = await presetStats.boundingBox()
  await setup.getByRole('combobox', { name: 'Companion type' }).click()
  await page.getByRole('option', { name: 'Mount', exact: true }).click()
  await preset.click()
  await expect(page.getByRole('option')).toHaveText([
    'No preset',
    'Riding Horse',
    'Pony',
    'Mule',
    'Warhorse',
  ])
  await page.getByRole('option', { name: 'Riding Horse', exact: true }).click()
  const addName = setup.getByLabel('Name', { exact: true })
  await expect(addName).toHaveValue('')
  await addName.fill('Cinder')
  await expect(coverPreview).toHaveCount(0)
  await coverLibrary.getByRole('button', { name: 'Horse', exact: true }).click()
  await expect(coverPreview).toHaveAttribute('src', /\/horse\.webp$/)
  await expect(previewFade).toHaveCSS('transform', 'matrix(-1, 0, 0, 1, 0, 0)')
  expect(
    await previewFade
      .locator(':scope > *')
      .evaluateAll((layers) => layers.map((layer) => getComputedStyle(layer).backgroundImage)),
  ).toEqual(characterGradients)
  await expect(coverLibrary.getByRole('button', { name: 'Horse', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(presetStats.getByText('Armor Class').locator('..').locator('dd')).toHaveText('10')
  await expect(presetStats).toContainText('60 ft.')
  await expect(presetStats).not.toContainText(/Riding Horse|SRD/)
  await expect(statsPlaceholder).toBeHidden()
  expect(await setup.boundingBox()).toEqual(initialSetupBounds)
  expect(await presetStats.boundingBox()).toEqual(initialStatsBounds)
  await expect(setup.getByText('Mount · Manual', { exact: true })).toBeVisible()
  await zoom.press('ArrowRight')
  await expect(coverPreview).toHaveCSS('transform', 'matrix(1.05, 0, 0, 1.05, 0, 0)')
  await setup.getByRole('button', { name: 'Reset view' }).click()
  await expect(zoom).toHaveAttribute('aria-valuenow', '100')
  await page.screenshot({
    path: testInfo.outputPath('companion-setup.png'),
    animations: 'disabled',
  })
  await coverLibrary.getByRole('button', { name: 'Dog', exact: true }).click()
  await expect(coverPreview).toHaveAttribute('src', /\/dog\.webp$/)
  await zoom.press('ArrowRight')
  await setup.getByRole('combobox', { name: 'Companion type' }).click()
  await page.getByRole('option', { name: 'Familiar', exact: true }).click()
  await expect(coverPreview).toHaveAttribute('src', /\/dog\.webp$/)
  await expect(zoom).toHaveAttribute('aria-valuenow', '105')
  await preset.click()
  await page.getByRole('option', { name: 'Cat', exact: true }).click()
  await expect(coverPreview).toHaveAttribute('src', /\/dog\.webp$/)
  await expect(addName).toHaveValue('Cinder')
  await coverLibrary.getByRole('button', { name: 'Cat', exact: true }).click()
  await expect(coverPreview).toHaveAttribute('src', /\/cat\.webp$/)
  await zoom.press('ArrowRight')
  expect(await setup.boundingBox()).toEqual(initialSetupBounds)
  expect(await presetStats.boundingBox()).toEqual(initialStatsBounds)
  await preset.click()
  await page.getByRole('option', { name: 'No preset', exact: true }).click()
  await expect(statsPlaceholder).toBeVisible()
  await expect(addName).toHaveValue('Cinder')
  await expect(coverPreview).toHaveAttribute('src', /\/cat\.webp$/)
  await expect(zoom).toHaveAttribute('aria-valuenow', '105')
  expect(await setup.boundingBox()).toEqual(initialSetupBounds)
  expect(await presetStats.boundingBox()).toEqual(initialStatsBounds)
  await page.setViewportSize({ width: 520, height: 760 })
  await coverPreview.scrollIntoViewIfNeeded()
  await expect(coverPreview).toBeInViewport()
  await setup.getByRole('button', { name: 'Cancel' }).click()
  await page.setViewportSize({ width: 1440, height: 1040 })
  await expect(addCompanion).toBeFocused()
  await selectSection('Profile')

  const profile = page.getByRole('region', { name: 'Companion profile', exact: true })
  const sheet = page.getByRole('article', { name: 'Companion sheet' })
  const name = profile.getByLabel('Name', { exact: true })
  const notes = profile.getByLabel('Notes', { exact: true })
  await expect(profile).toBeVisible()
  await expect(sheet).toBeVisible()
  const editorBounds = await page.locator('[data-slot="split-pane-left"]').boundingBox()
  const sheetBounds = await page.locator('[data-slot="split-pane-right"]').boundingBox()
  if (!editorBounds || !sheetBounds) throw new Error('Expected both companion panes on desktop')
  expect(editorBounds.x).toBeLessThan(sheetBounds.x)
  expect(editorBounds.width).toBeCloseTo(sheetBounds.width, 0)
  await expect(sheet.getByLabel('Ability scores')).toBeVisible()
  const movement = sheet.getByText('Movement', { exact: true }).locator('..').locator('dd')
  await expect.poll(() => movement.innerText()).toBe('40 ft.\nclimb 40 ft.')
  await expect(page.getByRole('heading', { name: 'Beast of the Land', exact: true })).toBeVisible()
  await expect(sheet).toContainText(/Melee Weapon Attack:\s*\+4 to hit/)
  await expect(sheet.getByRole('textbox')).toHaveCount(0)
  await name.fill('Temporary name')
  await expect(sheet.getByRole('heading', { name: 'Temporary name' })).toBeVisible()
  await expect(profile.getByRole('button', { name: 'Apply changes' })).toHaveCount(0)
  await selectSection('Roster')
  await addCompanion.click()
  await expect(profile).toBeHidden()
  await setup.getByRole('button', { name: 'Cancel' }).click()
  await expect(addCompanion).toBeFocused()
  await selectSection('Profile')
  await expect(name).toHaveValue('Temporary name')
  await name.clear()
  await expect(sheet.getByRole('heading', { name: 'Beast of the Land', exact: true })).toBeVisible()
  await name.fill('Sable')
  await notes.fill('Waits by the old oak.')
  await expect(page.getByRole('heading', { name: 'Sable', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  const persistedDetails = async () => {
    const characters = (await readPersistedCharacters(page)) as (typeof character)[]
    const saved = characters.find((record) => record.id === character.id)
    return saved ? Object.values(saved.companionDetails ?? {}) : undefined
  }
  await expect.poll(persistedDetails).toEqual([{ name: 'Sable', notes: 'Waits by the old oak.' }])
  await page.goto('/')
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-pdf-companion')
  await openCharacterFromHome(page, character.name)
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await manageCompanions.click()
  await selectSection('Profile')
  await expect(sheet.getByRole('heading', { name: 'Sable', exact: true })).toBeVisible()
  await expect(sheet.getByText('Waits by the old oak.', { exact: true })).toBeVisible()
  await expect(notes).toHaveValue('Waits by the old oak.')
  await page.screenshot({
    path: testInfo.outputPath('companion-editor.png'),
    animations: 'disabled',
  })

  const stats = await selectSection('Stats')
  await expect(
    stats.getByText('Armor class', { exact: true }).locator('..').locator('dd'),
  ).toHaveText('15')
  await expect(stats.getByRole('spinbutton')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Save character', exact: true })).toBeDisabled()
  await page.screenshot({
    path: testInfo.outputPath('companion-stats.png'),
    animations: 'disabled',
  })
  const rules = await selectSection('Rules')
  await expect(rules.getByRole('heading', { name: 'Traits', exact: true })).toBeVisible()
  await expect(rules).toContainText('Maul')
  await expect(rules.getByRole('textbox')).toHaveCount(0)
  await expect(sheet.getByRole('heading', { name: 'Traits', exact: true })).toBeHidden()
  await page.screenshot({
    path: testInfo.outputPath('companion-rules.png'),
    animations: 'disabled',
  })
  await selectSection('Roster')

  await addCompanion.click()
  // Match the earned companion’s nickname to exercise independent selection and editing.
  await setup.getByLabel('Name', { exact: true }).fill('Sable')
  await setup.getByRole('combobox', { name: 'Companion type' }).click()
  await expect(page.getByRole('option')).toHaveText(['Familiar', 'Mount', 'Pet', 'NPC Companion'])
  await page.screenshot({
    path: testInfo.outputPath('companion-types.png'),
    animations: 'disabled',
  })
  await page.getByRole('option', { name: 'Familiar', exact: true }).click()
  await preset.click()
  await expect(page.getByRole('option', { name: 'Riding Horse', exact: true })).toHaveCount(0)
  await page.getByRole('option', { name: 'Owl', exact: true }).click()
  await expect(setup.getByLabel('Name', { exact: true })).toHaveValue('Sable')
  await expect(presetStats).toContainText('Flyby')
  const coverInput = setup.locator('input[type="file"]')
  await coverInput.setInputFiles({
    name: 'invalid.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
  })
  await expect(setup.getByRole('alert')).toHaveText('Choose a PNG or JPEG cover image.')
  await coverInput.setInputFiles({
    name: 'companion.png',
    mimeType: 'image/png',
    buffer: tinyCover,
  })
  await expect(coverPreview).toHaveAttribute('src', /^data:image\/jpeg;base64,/)
  await zoom.press('ArrowRight')
  await setup.getByRole('slider', { name: 'Pan X' }).press('ArrowRight')
  await setup.getByRole('slider', { name: 'Pan Y' }).press('ArrowLeft')
  const previewTransform = await coverPreview.evaluate((node) => node.style.transform)
  const previewArtBounds = await coverPreview.locator('..').boundingBox()
  const previewCardBounds = await coverPreview.locator('../..').boundingBox()
  await setup.getByRole('button', { name: 'Add companion', exact: true }).click()
  await expect(setup).toBeHidden()
  await expect(addCompanion).toBeFocused()
  await expect(sections.getByRole('tab', { name: 'Roster' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(roster.getByRole('button', { name: /Sable.*Familiar.*Manual/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(sheet.getByText('Familiar', { exact: true })).toBeVisible()
  await expect(
    sheet.getByText('Armor class', { exact: true }).locator('..').locator('dd'),
  ).toHaveText('11')
  const createdArt = roster.getByRole('button', { name: /Sable.*Familiar.*Manual/ }).locator('img')
  await expect
    .poll(() => createdArt.evaluate((node) => node.style.transform))
    .toBe(previewTransform)
  const rosterArtBounds = await createdArt.locator('..').boundingBox()
  const rosterCardBounds = await createdArt.locator('../..').boundingBox()
  if (!previewArtBounds || !previewCardBounds || !rosterArtBounds || !rosterCardBounds) {
    throw new Error('Expected both cover frames and cards')
  }
  expect(previewArtBounds.x).toBeLessThanOrEqual(previewCardBounds.x + 1)
  expect(rosterArtBounds.x).toBeLessThanOrEqual(rosterCardBounds.x + 1)
  expect(rosterArtBounds.width / rosterArtBounds.height).toBeCloseTo(
    previewArtBounds.width / previewArtBounds.height,
    3,
  )

  const overviewLink = editorNav.getByRole('link', { name: /^Overview\b/ })
  const companionOverviewTab = page
    .getByRole('region', { name: 'Character Details', exact: true })
    .getByRole('tab', { name: 'Companions', exact: true })
  const overviewCompanions = page.getByRole('tabpanel', { name: 'Companions', exact: true })
  await overviewLink.click()
  await companionOverviewTab.click()
  await expect(
    overviewCompanions.getByRole('button', { name: /Sable.*Beast Master/ }),
  ).toBeVisible()
  await expect(overviewCompanions.getByRole('link')).toHaveCount(0)
  await overviewCompanions.getByRole('button', { name: /Sable.*Manual.*Familiar/ }).hover()
  const sablePreview = page.getByRole('dialog', { name: 'Sable preview', exact: true })
  await expect(sablePreview).toContainText('Flyby')
  await expect(page).toHaveURL(/\/build\/overview$/)
  await page.screenshot({
    path: testInfo.outputPath('companion-overview-preview.png'),
    animations: 'disabled',
  })
  await page.keyboard.press('Escape')
  await manageCompanions.click()
  await roster.getByRole('button', { name: /Sable.*Familiar.*Manual/ }).click()
  await selectSection('Profile')
  await expect(sheet.getByText('Familiar', { exact: true })).toBeVisible()

  const customProfile = page.getByRole('region', { name: 'Custom companion profile' })
  const customSize = customProfile.getByRole('combobox', { name: 'Size' })
  await expect(customSize).toHaveText('Tiny')
  await customSize.click()
  await page.getByRole('option', { name: 'Small', exact: true }).click()
  await customProfile.getByLabel('Notes', { exact: true }).fill('Made from river stones.')
  await customProfile.getByLabel('Name', { exact: true }).fill('Pebble')
  await expect(sheet.getByRole('heading', { name: 'Pebble' })).toBeVisible()
  await expect(customProfile.getByRole('combobox', { name: 'Companion type' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Change cover' })).toHaveCount(0)
  const editCard = (name: string) =>
    roster.getByRole('button', { name: `Edit ${name}`, exact: true })
  const coverPicker = page.getByRole('dialog', { name: /^Edit / })
  const editRole = async (role: string) => {
    await coverPicker.getByRole('combobox', { name: 'Companion type' }).click()
    await page.getByRole('option', { name: role, exact: true }).click()
  }
  const finishEdit = async (name: string) => {
    await coverPicker.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(coverPicker).toBeHidden()
    await expect(editCard(name)).toBeFocused()
  }
  await selectSection('Roster')
  await editCard('Pebble').press('Enter')
  await editRole('Pet')
  await expect(coverPicker.getByRole('img', { name: 'Selected companion cover' })).toHaveAttribute(
    'src',
    /^data:image\/jpeg;base64,/,
  )
  await coverPicker.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(roster.getByRole('button', { name: /Pebble.*Familiar.*Manual/ })).toBeVisible()
  await editCard('Pebble').press('Enter')
  await editRole('Pet')
  await coverPicker.getByRole('slider', { name: 'Zoom' }).press('ArrowRight')
  const editedTransform = await coverPicker
    .getByRole('img', { name: 'Selected companion cover' })
    .evaluate((node) => node.style.transform)
  await page.screenshot({
    path: testInfo.outputPath('companion-card-edit-manual.png'),
    animations: 'disabled',
  })
  await finishEdit('Pebble')
  await expect(roster.getByRole('button', { name: /Pebble.*Pet.*Manual/ })).toBeVisible()
  const presetRules = await selectSection('Rules')
  await expect(presetRules.getByText('Flyby', { exact: true })).toBeVisible()
  await selectSection('Stats')
  const customStats = page.getByRole('region', { name: 'Custom companion stats' })
  const customHp = customStats.getByLabel('Max HP', { exact: true })
  await customStats.getByLabel('Armor Class', { exact: true }).fill('12')
  await customStats.getByLabel('Walk (ft.)', { exact: true }).fill('0')
  await customHp.fill('11')
  await expect(sheet.getByText('11', { exact: true })).toBeVisible()
  await expect(
    sheet.getByText('Movement', { exact: true }).locator('..').locator('dd'),
  ).toContainText('fly 60 ft.')
  await expect(customStats.getByRole('button', { name: 'Apply changes' })).toHaveCount(0)
  await customHp.fill('-1')
  await expect(customHp).toHaveAttribute('aria-invalid', 'true')
  await expect(sheet.getByText('11', { exact: true })).toBeVisible()
  await customHp.press('Tab')
  await expect(customHp).toHaveValue('11')
  await customHp.press('ControlOrMeta+A')
  await customHp.press('Minus')
  await expect(customHp).toHaveAttribute('aria-invalid', 'true')
  await expect(sheet.getByText('11', { exact: true })).toBeVisible()
  await customHp.press('Backspace')
  await expect(sheet.getByText('Max HP', { exact: true }).locator('..').locator('dd')).toHaveText(
    '1',
  )
  await customHp.fill('11')
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  const savedCharacter = async () =>
    ((await readPersistedCharacters(page)) as (typeof character)[]).find(
      (item) => item.id === character.id,
    )
  await expect
    .poll(async () => (await savedCharacter())?.customCompanions?.[0])
    .toMatchObject({
      name: 'Pebble',
      notes: 'Made from river stones.',
      size: 'S',
      companionType: 'pet',
      preset: '2014:owl',
      armorClass: 12,
      maxHp: 11,
      walkingSpeed: 0,
    })
  expect((await savedCharacter())?.classChoiceSelections).toEqual(character.classChoiceSelections)
  const manualId = (await savedCharacter())?.customCompanions?.[0]?.id
  const savedAssignment = (await savedCharacter())?.companionCovers?.[`custom:${manualId}`]
  if (typeof savedAssignment !== 'object' || !savedAssignment.cover) {
    throw new Error('Expected the uploaded cover and framing to be saved together')
  }
  expect(savedAssignment.cover).toMatch(/^data:image\/jpeg;base64,/)
  expect(savedAssignment.transform).toEqual({ zoom: 110, panX: 5, panY: -5, rotation: 0 })
  const downloadFile = prepareCharacterDownload((await savedCharacter())!)
  const decoded = decodeCharacterImport(downloadFile.text, downloadFile.filename)
  const imported = characterPersistenceSchema.parse(decoded.characters[0]?.character)
  expect(imported.customCompanions?.[0]?.preset).toBe('2014:owl')
  expect(imported.companionCovers?.[`custom:${manualId}`]).toEqual(savedAssignment)
  await page.goto('/')
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-pdf-companion')
  await openCharacterFromHome(page, character.name)
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await manageCompanions.click()
  await expect(page.getByRole('tabpanel', { name: 'Roster' }).getByRole('searchbox')).toHaveCount(0)
  await expect(
    page
      .getByRole('tabpanel', { name: 'Roster' })
      .getByRole('button', { name: 'List', exact: true }),
  ).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Sort companions' })).toHaveCount(0)
  const pebbleCard = roster.getByRole('button', { name: /Pebble.*Pet.*Manual/ })
  await expect(pebbleCard.locator('img')).toHaveAttribute('src', savedAssignment.cover)
  await expect
    .poll(() => pebbleCard.locator('img').evaluate((node) => node.style.transform))
    .toBe(editedTransform)
  await pebbleCard.click()
  await expect(sheet.getByRole('heading', { name: 'Pebble' })).toBeVisible()
  await expect(sheet.getByText('Made from river stones.')).toBeVisible()
  await expect(sheet.getByText('Pet', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Character Sheet' }).click()
  await page.getByRole('link', { name: 'MorePurpleMoreBetter' }).click()
  await expect(page.getByText('MorePurpleMoreBetter (2014)', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Generate preview' }).click()
  await expect(page.getByRole('button', { name: 'Regenerate' })).toBeEnabled({ timeout: 30_000 })

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF' }).click()
  const download = await downloadPromise
  const outputPath = testInfo.outputPath('2014-companion.pdf')
  await download.saveAs(outputPath)

  const form = (await PDFDocument.load(fs.readFileSync(outputPath))).getForm()
  expect(form.getTextField('P4.AScomp.Comp.Desc.Name').getText()).toBe('Sable')
  const mpmbNotes = form.getTextField('P4.AScomp.Cnote.Left').getText()
  expect(mpmbNotes).toContain('Beast of the Land (TCE)')
  expect(mpmbNotes).toContain('Waits by the old oak.')
  expect(form.getTextField('P4.AScomp.Comp.Use.AC').getText()).toBe('15')
  expect(form.getTextField('P4.AScomp.Comp.Use.HP.Max').getText()).toBe('20')
  expect(form.getDropdown('P4.AScomp.Comp.Use.Attack.1.Weapon Selection').getSelected()).toEqual([
    'Maul',
  ])
  expect(form.getTextField('Companion2__P4.AScomp.Comp.Desc.Name').getText()).toBe('Pebble')
  expect(form.getTextField('Companion2__P4.AScomp.Comp.Use.AC').getText()).toBe('12')
  expect(form.getTextField('Companion2__P4.AScomp.Comp.Use.HP.Max').getText()).toBe('11')
  const printedManualNotes = form.getTextField('Companion2__P4.AScomp.Cnote.Left').getText()
  expect(printedManualNotes).toContain('Companion type: Pet')
  expect(printedManualNotes).toContain('Made from river stones.')
  expect(form.getTextField('Companion2__P4.AScomp.Comp.Use.Traits').getText()).toContain('Flyby')

  await page.getByRole('link', { name: 'Official 2014' }).click()
  await expect(page.getByTitle('Official 2014', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Optional pages', exact: true }).click()
  await expect(page.getByRole('menuitemcheckbox', { name: 'Companion page' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await page.getByRole('menuitemcheckbox', { name: 'Notes page' }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Generate preview' }).click()
  await expect(page.getByRole('button', { name: 'Regenerate' })).toBeEnabled({ timeout: 30_000 })
  const officialDownloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF' }).click()
  const officialDownload = await officialDownloadPromise
  const officialPath = testInfo.outputPath('2014-official-companion-notes.pdf')
  await officialDownload.saveAs(officialPath)
  const officialDoc = await PDFDocument.load(fs.readFileSync(officialPath))
  // Core (2), class and custom companions, Ranger and High Elf spell pages, and notes.
  expect(officialDoc.getPageCount()).toBe(7)
  const officialForm = officialDoc.getForm()
  expect(officialForm.getTextField('Spellcasting Class 2').getText()).toBe('Ranger')
  expect(officialForm.getTextField('SpellcastingAbility 2').getText()).toBe('Wisdom')
  expect(officialForm.getTextField('SpellSaveDC  2').getText()).toBe('12')
  expect(officialForm.getTextField('SpellAtkBonus 2').getText()).toBe('+4')
  expect(officialForm.getTextField('SpellPage2__Spellcasting Class 2').getText()).toBe('Elf (High)')
  expect(officialForm.getTextField('SpellPage2__SpellcastingAbility 2').getText()).toBe(
    'Intelligence',
  )
  expect(officialForm.getTextField('SpellPage2__SpellSaveDC  2').getText()).toBe('10')
  expect(officialForm.getTextField('SpellPage2__SpellAtkBonus 2').getText()).toBe('+2')
  expect(officialForm.getFields().some((field) => field.getName().includes('Continuation'))).toBe(
    false,
  )
  expect(officialForm.getTextField('Companion1__companion name').getText()).toBe('Sable')
  expect(officialForm.getTextField('Companion1__companion.0.0').getText()).toBe('Beast of the Land')
  expect(officialForm.getTextField('Companion1__personality').getText()).toBe(
    'Waits by the old oak.',
  )
  expect(officialForm.getTextField('Companion1__AC').getText()).toBe('15')
  expect(officialForm.getTextField('Companion1__MAX HP').getText()).toBe('20')
  expect(officialForm.getTextField('Companion1__Attacks.3').getText()).toContain('Maul')
  expect(officialForm.getTextField('Companion2__companion name').getText()).toBe('Pebble')
  expect(officialForm.getTextField('Companion2__companion.0.0').getText()).toBe('Owl')
  expect(officialForm.getTextField('Companion2__Attacks.3').getText()).toContain('Talons')
  expect(officialForm.getTextField('Companion2__Attacks.0.0.2').getText()).toBe('1 slashing')
  expect(officialForm.getTextField('Companion2__AC').getText()).toBe('12')
  expect(officialForm.getTextField('Companion2__MAX HP').getText()).toBe('11')
  expect(officialForm.getTextField('Companion2__personality').getText()).toBe(
    'Companion type: Pet\n\nMade from river stones.',
  )
  expect(officialForm.getTextField('P5.ASnotes.Notes.Left')).toBeDefined()

  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await editorNav.getByRole('link', { name: 'Companions', exact: true }).click()
  await page.setViewportSize({ width: 610, height: 800 })
  const companionTabsRight = editorHeader.getByRole('button', {
    name: 'Scroll companion tabs right',
  })
  const [gridBox, addBox] = await Promise.all([roster.boundingBox(), addCompanion.boundingBox()])
  expect(gridBox!.width).toBeGreaterThan(addBox!.width)
  expect(Math.abs(addBox!.x - gridBox!.x - (gridBox!.width - addBox!.width) / 2)).toBeLessThan(1)
  await page.setViewportSize({ width: 460, height: 760 })
  await sections.getByRole('tab', { name: 'Roster' }).press('End')
  const rulesTab = sections.getByRole('tab', { name: 'Rules', exact: true })
  await expect(rulesTab).toBeFocused()
  await expect
    .poll(() =>
      rulesTab.evaluate((tab) => {
        const viewport = tab.closest('[data-slot="tab-scroll-viewport"]')!.getBoundingClientRect()
        const bounds = tab.getBoundingClientRect()
        return bounds.left >= viewport.left - 1 && bounds.right <= viewport.right + 1
      }),
    )
    .toBe(true)
  await rulesTab.press('Home')
  await expect(roster).toBeVisible()
  await expect(sheet).toBeHidden()
  await page.getByRole('tab', { name: 'Details', exact: true }).click()
  await expect(sheet).toBeVisible()
  await expect(roster).toBeHidden()
  await expect(addCompanion).toBeHidden()
  await expect(profile).toBeHidden()
  await page.getByRole('tab', { name: 'Editor', exact: true }).click()
  await expect(roster).toBeVisible()
  await expect(addCompanion).toBeVisible()
  await roster.getByRole('button', { name: /Pebble.*Pet.*Manual/ }).press('Enter')
  await expect(sheet.getByRole('heading', { name: 'Pebble', exact: true })).toBeFocused()
  await page.getByRole('tab', { name: 'Editor', exact: true }).click()
  const deletePebble = roster.getByRole('button', { name: 'Delete Pebble', exact: true })
  await expect(roster.getByRole('button', { name: 'Delete Sable', exact: true })).toHaveCount(0)
  await deletePebble.press('Enter')
  const removeDialog = page.getByRole('alertdialog', { name: 'Remove Pebble?' })
  await removeDialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(deletePebble).toBeFocused()
  await deletePebble.press('Enter')
  await removeDialog.getByRole('button', { name: 'Remove companion' }).click()
  await expect(roster.getByRole('button', { name: /^Sable.*Beast Master/ })).toBeVisible()
  await expect(addCompanion).toBeFocused()
  const narrowStats = await selectSection('Stats')
  await expect(narrowStats.getByRole('region', { name: 'Source statistics' })).toBeVisible()
  await selectSection('Profile')
  await name.clear()
  await notes.clear()
  await page.getByRole('tab', { name: 'Details', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Beast of the Land', exact: true })).toBeVisible()
  await expect(sheet.getByText('Waits by the old oak.', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect.poll(persistedDetails).toEqual([])
  await expect.poll(async () => (await savedCharacter())?.customCompanions).toBeUndefined()
  await expect.poll(async () => (await savedCharacter())?.companionCovers).toBeUndefined()

  await page.setViewportSize({ width: 610, height: 800 })
  await overviewLink.click()
  const detailsTabsLeft = page.getByRole('button', { name: 'Scroll character detail tabs left' })
  await expect(detailsTabsLeft).toBeDisabled()
  await page.getByRole('button', { name: 'Scroll character detail tabs right' }).click()
  await expect(detailsTabsLeft).toBeEnabled()
  await detailsTabsLeft.click()
  await expect(detailsTabsLeft).toBeDisabled()
  await companionOverviewTab.click()
  const previousCompanionTag = overviewCompanions.getByRole('button', { name: 'Beast of the Land' })
  await expect(previousCompanionTag).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 1040 })
  await page.goto('/')
  await openCharacterFromHome(page, traveler.name)
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await overviewLink.click()
  await companionOverviewTab.click()
  await expect(previousCompanionTag).toHaveCount(0)
  await overviewCompanions
    .getByRole('button', { name: 'Drake Companion', exact: true })
    .press('Enter')
  const drakePreview = page.getByRole('dialog', { name: 'Drake Companion preview', exact: true })
  await expect(drakePreview.getByRole('button', { name: 'Unpin tooltip' })).toBeFocused()
  await expect(drakePreview).toContainText('Saving Throws')
  await expect(drakePreview).toContainText('darkvision 60 ft.')
  await expect(drakePreview.getByRole('table').first()).toContainText('Max HP')
  await expect(drakePreview.getByRole('listitem').filter({ hasText: 'Saving Throws' })).toHaveCount(
    1,
  )
  await expect(page).toHaveURL(/\/build\/overview$/)
  await page.screenshot({
    path: testInfo.outputPath('drake-overview-popover.png'),
    animations: 'disabled',
  })
  await manageCompanions.click()
  await expect(drakePreview).toBeHidden()
  await overviewLink.click()
  await companionOverviewTab.click()
  await overviewCompanions.getByRole('button', { name: 'River Wren', exact: true }).hover()
  const familiarPreview = page.getByRole('dialog', { name: 'River Wren preview', exact: true })
  await expect(familiarPreview).toContainText(travelerNotes)
  await expect(familiarPreview.getByRole('button', { name: 'Light', exact: true })).toHaveCount(0)
  await manageCompanions.click()
  const drakeHeading = sheet.getByRole('heading', { name: 'Drake Companion', exact: true })
  await expect(drakeHeading).toBeVisible()
  const drakeCard = roster.getByRole('button', { name: /Drake Companion.*FTD/ })
  const familiarCard = roster.getByRole('button', { name: /River Wren.*Familiar.*Manual/ })
  await expect(drakeCard.locator('img')).toHaveAttribute('src', /\/drake\.webp$/)
  await expect(familiarCard.locator('img')).toHaveCount(0)
  const legacyCard = roster.getByRole('button', { name: /Ash.*Companion.*Manual/ })
  await expect(legacyCard.locator('img')).toHaveAttribute('src', /\/human\.webp$/)
  await expect(legacyCard.locator('[data-slot="card-artwork-fade"]')).toHaveCSS(
    'transform',
    'matrix(-1, 0, 0, 1, 0, 0)',
  )
  const coverCards = [addCompanion, legacyCard, drakeCard, familiarCard]
  const boxes = await Promise.all(coverCards.map((card) => card.boundingBox()))
  expect(new Set(boxes.map((box) => box?.y)).size).toBe(2)
  expect(new Set(boxes.map((box) => box?.x)).size).toBe(2)
  for (const box of boxes) {
    expect(box?.width).toBe(220)
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(144)
  }
  await expect
    .poll(() =>
      drakeCard.locator('img').evaluate((element: HTMLImageElement) => element.naturalWidth),
    )
    .toBeGreaterThan(0)
  await page.setViewportSize({ width: 1728, height: 1040 })
  await expect(companionTabsRight).toHaveCount(0)
  const wideBoxes = await Promise.all(coverCards.slice(0, 3).map((card) => card.boundingBox()))
  expect(new Set(wideBoxes.map((box) => box?.x)).size).toBe(3)
  expect(new Set(wideBoxes.map((box) => box?.y)).size).toBe(1)
  await page.setViewportSize({ width: 1920, height: 1040 })
  await page.screenshot({
    path: testInfo.outputPath('companion-roster.png'),
    animations: 'disabled',
  })
  await page.setViewportSize({ width: 1440, height: 1040 })
  await expect(page.getByRole('button', { name: 'Save character', exact: true })).toBeDisabled()
  await editCard('River Wren').press('Enter')
  await finishEdit('River Wren')
  await expect(page.getByRole('button', { name: 'Save character', exact: true })).toBeDisabled()
  await editCard('Drake Companion').press('Enter')
  await expect(coverPicker.getByRole('combobox', { name: 'Companion type' })).toHaveCount(0)
  await coverPicker.getByRole('button', { name: 'Steel defender', exact: true }).click()
  await finishEdit('Drake Companion')
  await expect(drakeCard.locator('img')).toHaveAttribute('src', /\/defender\.webp$/)
  await editCard('Drake Companion').press('Enter')
  await page.screenshot({
    path: testInfo.outputPath('companion-card-edit.png'),
    animations: 'disabled',
  })
  await coverPicker.getByRole('button', { name: 'Use default cover', exact: true }).click()
  await finishEdit('Drake Companion')
  await expect(drakeCard.locator('img')).toHaveAttribute('src', /\/drake\.webp$/)
  await editCard('Drake Companion').press('Enter')
  const releaseDecode = await page.evaluateHandle(() => {
    const original = HTMLImageElement.prototype.decode
    let resume: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      resume = resolve
    })
    let pending: Promise<void> | undefined
    HTMLImageElement.prototype.decode = function () {
      if (!this.src.startsWith('data:image/png;base64,')) return original.call(this)
      pending = gate.then(() => original.call(this))
      return pending
    }
    return async () => {
      HTMLImageElement.prototype.decode = original
      resume()
      await pending
    }
  })
  await coverPicker.getByRole('button', { name: 'Upload image', exact: true }).focus()
  await coverPicker.locator('input[type="file"]').setInputFiles({
    name: 'cancelled.png',
    mimeType: 'image/png',
    buffer: tinyCover,
  })
  await expect(coverPicker.getByRole('button', { name: 'Uploading…' })).toBeFocused()
  await page.keyboard.press('Escape')
  await releaseDecode.evaluate((release) => release())
  await expect(coverPicker).toBeHidden()
  await selectSection('Roster')
  await expect(drakeCard.locator('img')).toHaveAttribute('src', /\/drake\.webp$/)
  await legacyCard.click()
  const guardRules = await selectSection('Rules')
  await expect(guardRules.getByRole('heading', { name: 'Equipment' })).toBeVisible()
  await expect(guardRules).toContainText(/chain shirt/i)
  await selectSection('Profile')
  const legacyProfile = page.getByRole('region', { name: 'Custom companion profile' })
  await legacyProfile.getByLabel('Notes').fill('Travels quietly.')
  await expect(sheet.getByText('Travels quietly.')).toBeVisible()
  await selectSection('Roster')
  await editCard('Ash').press('Enter')
  await expect(coverPicker.getByRole('combobox', { name: 'Companion type' })).toHaveText(
    'Select a type',
  )
  await coverPicker.getByRole('button', { name: 'Traveler', exact: true }).click()
  await editRole('NPC Companion')
  await finishEdit('Ash')
  const npcCard = roster.getByRole('button', { name: /Ash.*NPC Companion.*Manual/ })
  await expect(npcCard.locator('img')).toHaveAttribute('src', /\/human\.webp$/)
  await expect(npcCard.locator('img')).toHaveCSS('transform', 'matrix(1.25, 0, 0, 1.25, 0, 0)')
  await expect(sheet).toContainText('Spear')
  await editCard('Ash').press('Enter')
  await coverPicker.getByRole('button', { name: 'Remove cover', exact: true }).click()
  await finishEdit('Ash')
  await expect(npcCard.locator('img')).toHaveCount(0)
  await familiarCard.click()
  await expect(sheet.getByRole('heading', { name: 'River Wren', exact: true })).toBeVisible()
  await roster.getByRole('button', { name: 'Delete Ash', exact: true }).press('Enter')
  await page
    .getByRole('alertdialog', { name: 'Remove Ash?' })
    .getByRole('button', { name: 'Remove companion' })
    .click()
  await expect(npcCard).toHaveCount(0)
  await expect(familiarCard).toHaveAttribute('aria-pressed', 'true')
  await expect(sheet.getByRole('heading', { name: 'River Wren', exact: true })).toBeVisible()
  await page.evaluate(
    (stalePath) => {
      window.location.hash = stalePath
    },
    companionDetailsPath(character.id, `custom:${travelerCompanionId}`),
  )
  await expect(drakeHeading).toBeVisible()
  await expect(sheet.getByRole('heading', { name: 'River Wren', exact: true })).toHaveCount(0)
})
