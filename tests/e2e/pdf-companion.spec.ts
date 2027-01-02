import fs from 'node:fs'
import path from 'node:path'
import { PDFDocument } from '@cantoo/pdf-lib'
import { expect, type Locator, test } from '@playwright/test'
import {
  getClassFeatureIdentity,
  getSubclassFeatureIdentity,
} from '@/lib/5etools/classFeatureIdentity'
import { composeGameDataLayers } from '@/lib/5etools/contentLayers'
import { buildGameDataLookups } from '@/lib/5etools/lookups'
import { parseOptionalFeatures } from '@/lib/5etools/parsers/basic'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import { parseSpells } from '@/lib/5etools/parsers/spells'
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
import type { Class5e, ClassFeature, Creature5e, Race5e, Spell5e } from '@/types/5etools'
import { characterPersistenceSchema, readSavedCharacter } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeClassCastingLayer } from '../fixtures/classCastingFixtures'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'
import { authorManagedClassSpellFixture } from '../fixtures/managedClassSpellFixtures'
import {
  addRangerArchetypeGain,
  type OptionalDeclarationDocument,
  optionalDeclarationSources,
} from '../fixtures/optionalClassDeclarationFixtures'
import {
  ensureStartupPromptResolved,
  MINIMAL_GAME_DATA,
  openCharacterFromHome,
  readPersistedCharacters,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

const tinyCover = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=',
  'base64',
)

async function addCompanionRule(dialog: Locator, type: string) {
  await dialog.getByRole('button', { name: 'Add rule', exact: true }).click()
  await dialog.page().getByRole('menuitem', { name: type, exact: true }).click()
}

async function filterCompanionRules(dialog: Locator, type: string) {
  await dialog.getByRole('combobox', { name: 'Filter rules', exact: true }).click()
  await dialog.page().getByRole('option', { name: type, exact: true }).click()
}

test('groups companion rules and opens tag help only if it fits', async ({ page }) => {
  const character = makeCharacterFixture({ id: 'tag-help-sizing', name: 'Tag help sizing' })
  await page.setViewportSize({ width: 1440, height: 1100 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-tag-help-sizing',
    gameData: MINIMAL_GAME_DATA,
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-tag-help-sizing')
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Companions', exact: true }).click()
  await page.getByRole('button', { name: 'Add companion', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Add companion' })
  await setup.getByRole('textbox', { name: 'Name', exact: true }).fill('Scout')
  await setup.getByRole('combobox', { name: 'Companion type' }).click()
  await page.getByRole('option', { name: 'Pet', exact: true }).click()
  const next = setup.getByRole('button', { name: 'Next', exact: true })
  await next.click()
  const dividerStyle = (heading: Locator) =>
    heading.evaluate((node) => {
      const text = getComputedStyle(node)
      const line = getComputedStyle(node, '::after')
      return [text.fontSize, text.fontWeight, text.color, line.height, line.backgroundColor]
    })
  const statsHeading = setup
    .getByRole('navigation', { name: 'Stat sections' })
    .getByRole('heading', { name: 'Stats', exact: true })
  const statsStyle = await dividerStyle(statsHeading)
  await next.click()
  const rail = setup.getByRole('navigation', { name: 'Companion rules' })
  const addRule = rail.getByRole('button', { name: 'Add rule', exact: true })
  const typeFilter = rail.getByRole('combobox', { name: 'Filter rules', exact: true })
  const actionsHeading = rail.getByRole('heading', { name: 'Actions', exact: true })
  await expect(rail.getByRole('heading')).toHaveText([
    'Actions',
    'Traits',
    'Bonus actions',
    'Reactions',
  ])
  expect(await dividerStyle(actionsHeading)).toEqual(statsStyle)
  await expect(rail.getByRole('heading').locator('svg')).toHaveCount(4)
  await expect(typeFilter).toHaveText('All types')
  await expect(typeFilter.locator('svg').first()).toBeVisible()
  const [addBox, filterBox, headingBox] = await Promise.all([
    addRule.boundingBox(),
    typeFilter.boundingBox(),
    actionsHeading.boundingBox(),
  ])
  if (!addBox || !filterBox || !headingBox) throw new Error('Expected the rule controls and list')
  expect(Math.abs(addBox.y - filterBox.y)).toBeLessThan(2)
  expect(addBox.x + addBox.width).toBeLessThan(filterBox.x)
  expect(filterBox.y + filterBox.height).toBeLessThan(headingBox.y)
  await addRule.press('Enter')
  await page.getByRole('menuitem', { name: 'Action', exact: true }).press('Enter')
  const editor = setup.getByRole('region', { name: 'Rule editor' })
  const firstName = editor.getByRole('textbox', { name: 'Action name' })
  await expect(firstName).toBeFocused()
  await expect(editor.getByRole('heading', { name: 'Action', exact: true })).toBeVisible()
  await expect(editor.getByText('Custom', { exact: true })).toBeVisible()
  const toggle = setup.getByText('Tag help', { exact: true })
  const help = toggle.locator('..')
  await expect(help).toHaveAttribute('open', '')
  await toggle.click()
  await expect(help).not.toHaveAttribute('open')
  await firstName.fill('First action')
  const firstDescription = editor.getByRole('textbox', { name: 'Description editor', exact: true })
  await firstDescription.fill('Searches the area.')
  await expect(firstDescription.locator('..').getByText('Tag help', { exact: true })).toBeVisible()
  await expect(editor.getByRole('heading', { name: 'Preview Action', exact: true })).toBeVisible()
  await expect(editor.getByRole('region', { name: 'Rule preview' })).toContainText(
    'Searches the area.',
  )
  await expect(help).not.toHaveAttribute('open')

  await page.setViewportSize({ width: 1024, height: 640 })
  await addCompanionRule(setup, 'Bonus action')
  await expect(help).not.toHaveAttribute('open')
  await toggle.click()
  await expect(help).toHaveAttribute('open', '')
  await expect(help.getByRole('button', { name: /Damage/ })).toBeVisible()
  await filterCompanionRules(setup, 'Traits')
  await expect(rail.getByRole('heading')).toHaveText(['Traits'])
  await setup.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(editor.getByRole('textbox', { name: 'Bonus action name' })).toHaveValue(
    'New bonus action',
  )
  const description = editor.getByRole('textbox', { name: 'Description' })
  await expect(description).toBeFocused()
  await expect(description).toHaveAccessibleDescription(
    'Replace the starter text with a description.',
  )
  await expect(typeFilter).toHaveText('All types')
  await expect(rail.getByRole('button', { name: /^New bonus action/ })).toBeInViewport()
  await editor.getByRole('textbox', { name: 'Bonus action name' }).fill('Quick Step')
  await description.fill('Moves without provoking opportunity attacks.')
  for (const [type, name, text] of [
    ['Trait', 'Keen Hearing', 'Has advantage on checks that rely on hearing.'],
    ['Reaction', 'Warning Cry', 'Alerts its owner when surprised.'],
  ]) {
    await addCompanionRule(setup, type)
    await editor.getByRole('textbox', { name: `${type} name` }).fill(name)
    await description.fill(text)
  }
  await setup.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(setup).toBeHidden()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = (await readPersistedCharacters(page)).map((row) =>
    characterPersistenceSchema.parse(row),
  )
  expect(saved.customCompanions?.[0]?.rules).toMatchObject({
    actions: { added: [{ name: 'First action' }] },
    traits: { added: [{ name: 'Keen Hearing' }] },
    bonusActions: { added: [{ name: 'Quick Step' }] },
    reactions: { added: [{ name: 'Warning Cry' }] },
  })
})

test('keeps companion rosters character-specific and prints saved edits in both forms', async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000)
  const bestiaryPath = 'data/bestiary'
  const rangerPath = 'data/class/class-ranger.json'
  test.skip(
    ![
      rangerPath,
      `${bestiaryPath}/bestiary-tce.json`,
      `${bestiaryPath}/bestiary-ftd.json`,
      `${bestiaryPath}/bestiary-mm.json`,
    ].every((file) => fs.existsSync(path.resolve(file))),
    'Requires the external 5etools corpus',
  )
  const admitted = readSavedCharacter(
    JSON.parse(
      fs.readFileSync(path.resolve('tests/fixtures/companion-choice-character-2014.tbc'), 'utf8'),
    ),
  )
  if (!admitted.success) throw admitted.error
  let character = characterPersistenceSchema.parse(admitted.data)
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
  const { monster: monsters } = JSON.parse(
    fs.readFileSync(`${bestiaryPath}/bestiary-mm.json`, 'utf8'),
  ) as { monster: Creature5e[] }
  const catalogForms = monsters
    .filter(
      ({ name, source, ...row }) =>
        source === 'MM' &&
        /^[A-D]/u.test(name) &&
        !['Bat', 'Blood Hawk', 'Cat', 'Commoner'].includes(name) &&
        !('_copy' in row),
    )
    .slice(0, 85)
  gameData.creatures = [
    creature('Beast of the Land', 'TCE'),
    creature('Drake Companion', 'FTD'),
    creature('Blood Hawk', 'MM'),
    ...catalogForms,
  ]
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
  const rosterHeader = page.locator('header').filter({
    has: page.getByRole('heading', { name: 'Roster', exact: true }),
  })
  const roster = page.getByRole('list', { name: 'Companion roster' })
  const addCompanion = roster.getByRole('button', { name: 'Add companion' })
  const editCard = (name: string) =>
    roster.getByRole('button', { name: `Edit ${name}`, exact: true })
  const coverPicker = page.getByRole('dialog', { name: /^Edit / })
  const editName = coverPicker.getByRole('textbox', { name: 'Name', exact: true })
  const editNotes = coverPicker.getByRole('textbox', { name: 'Notes', exact: true })
  const nextStep = async (heading: string, dialog = coverPicker) => {
    await dialog.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(dialog.getByRole('heading', { name: heading, exact: true })).toBeFocused()
  }
  const statSection = (name: string, dialog = coverPicker) =>
    dialog
      .getByRole('navigation', { name: 'Stat sections' })
      .getByRole('button', { name, exact: true })
  const editRole = async (role: string) => {
    await coverPicker.getByRole('combobox', { name: 'Companion type' }).click()
    await page.getByRole('option', { name: role, exact: true }).click()
  }
  const finishEdit = async (name: string) => {
    await coverPicker.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(coverPicker).toBeHidden()
    await expect(editCard(name)).toBeFocused()
  }
  await expect(rosterHeader).toBeVisible()
  await expect(page.getByRole('tablist', { name: 'Companion editor sections' })).toHaveCount(0)
  await expect(rosterHeader.getByRole('button', { name: 'Add companion' })).toHaveCount(0)
  await expect(addCompanion).toBeVisible()
  await expect(roster.getByRole('button').first()).toHaveAccessibleName('Add companion')
  const primalCard = roster.getByRole('button', {
    name: 'Beast of the Land Primal Companion',
    exact: true,
  })
  await expect(primalCard.locator('img')).toHaveAttribute('src', /\/land\.webp$/)
  await page.getByRole('button', { name: 'Collapse details panel' }).click()
  await expect(
    roster.getByRole('button', { name: 'Beast of the Land Primal Companion', exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Expand details panel' }).click()
  await addCompanion.click()
  const setup = page.getByRole('dialog', { name: 'Add companion' })
  await expect(setup.getByRole('heading', { name: 'Add companion' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(setup.getByLabel('Name', { exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(setup.getByRole('button', { name: 'About companion type' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(setup.getByRole('combobox', { name: 'Companion type' })).toBeFocused()
  const stepStatus = setup.getByRole('status').filter({ hasText: 'Step' })
  await expect(stepStatus).toHaveText('Step 1 of 3. Type')
  const addName = setup.getByLabel('Name', { exact: true })
  const companionType = setup.getByRole('combobox', { name: 'Companion type' })
  const next = setup.getByRole('button', { name: 'Next', exact: true })
  await next.press('Enter')
  await expect(addName).toBeFocused()
  await expect(addName).toHaveAttribute('aria-invalid', 'true')
  await addName.fill('Cinder')
  await next.press('Enter')
  await expect(companionType).toBeFocused()
  await expect(companionType).toHaveAttribute('aria-required', 'true')
  await expect(companionType).toHaveAccessibleDescription('Select a companion type.')
  await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(addCompanion).toBeFocused()
  await addCompanion.press('Enter')
  await expect(setup.getByRole('heading', { name: 'Add companion' })).toBeFocused()
  await expect(setup.getByRole('heading', { name: 'Type', exact: true })).toHaveCount(0)
  await expect(setup.getByRole('combobox', { name: 'Size' })).toHaveCount(0)
  await expect(setup.getByRole('textbox', { name: 'Notes' })).toHaveCount(0)
  await expect(setup.getByRole('spinbutton')).toHaveCount(0)
  await expect(setup.getByRole('combobox', { name: 'Class feature' })).toHaveCount(0)
  await expect(setup.getByRole('link', { name: 'Open Class setup' })).toHaveCount(0)
  const statBlock = setup.getByRole('button', { name: 'Preset', exact: true })
  const statBlockSearch = page.getByRole('combobox', { name: 'Search presets' })
  const statBlockList = page.getByRole('listbox', { name: 'Available presets' })
  const recommendedStatBlocks = page
    .getByRole('radiogroup', { name: 'Show presets' })
    .getByRole('radio', { name: 'Recommended', exact: true })
  const allStatBlocks = page.getByRole('radio', { name: 'All creatures', exact: true })
  const chooseStatBlock = async (field: Locator, search: string, label: string) => {
    await field.click()
    await allStatBlocks.click()
    await statBlockSearch.fill(search)
    await statBlockList.getByRole('option', { name: label, exact: true }).click()
  }
  await expect(statBlock).toHaveText('No preset')
  await expect(statBlock).toBeDisabled()
  await expect(setup.getByRole('button', { name: 'Choose from Bestiary' })).toHaveCount(0)
  await expect(setup.getByRole('combobox', { name: 'Companion type' })).toHaveText('Select a type')
  const presetStats = setup.getByRole('region', { name: 'Details preview' })
  const previewSheet = presetStats.getByRole('article', { name: 'Companion sheet' })
  const challengeFact = presetStats
    .getByText('Challenge', { exact: true })
    .locator('..')
    .locator('dd')
  const coverLibrary = setup.getByRole('region', { name: 'Cover library' })
  const coverPreview = setup.getByRole('img', { name: 'Selected companion cover' })
  const previewFade = setup.locator('[data-slot="card-artwork-fade"]')
  const zoom = setup.getByRole('slider', { name: 'Zoom' })
  const horseThumbnail = coverLibrary.getByRole('button', { name: 'Horse', exact: true })
  const placeholderCover = coverLibrary.getByRole('button', {
    name: 'Mystery companion',
    exact: true,
  })
  await expect(placeholderCover).toHaveAttribute('aria-pressed', 'true')
  const coverTiles = coverLibrary.locator('.companion-cover-options > button')
  await expect(coverTiles.nth(0)).toHaveAccessibleName('Upload image')
  await expect(coverTiles.nth(1)).toHaveAccessibleName('Mystery companion')
  const galleryNames = await coverTiles.evaluateAll((tiles) =>
    tiles.map((tile) => tile.getAttribute('aria-label')),
  )
  expect(galleryNames.indexOf('Pseudodragon')).toBe(galleryNames.indexOf('Drake') + 1)
  await expect(coverPreview).toHaveCount(0)
  await expect(setup.getByRole('button', { name: /Remove cover|Use default cover/ })).toHaveCount(0)
  const typeBounds = await setup.getByRole('combobox', { name: 'Companion type' }).boundingBox()
  const statBlockBounds = await statBlock.boundingBox()
  if (!typeBounds || !statBlockBounds) throw new Error('Expected type and stat-block controls')
  expect(Math.abs(typeBounds.y - statBlockBounds.y)).toBeLessThan(2)
  expect(statBlockBounds.x).toBeGreaterThan(typeBounds.x)
  await expect(previewSheet).toBeVisible()
  const displayOnlyRemovedFacts =
    /^(Damage Vulnerabilities|Damage Resistances|Damage Immunities|Condition Immunities|Current HP|Temporary HP|Ruleset)$/
  await expect(previewSheet.getByText(displayOnlyRemovedFacts)).toHaveCount(0)
  const abilitiesPreview = previewSheet.getByLabel('Ability scores')
  await expect(abilitiesPreview.locator('dt')).toHaveText([
    'STR',
    'DEX',
    'CON',
    'INT',
    'WIS',
    'CHA',
  ])
  await expect(challengeFact).toHaveText('—')
  await expect(
    presetStats.getByText('Senses', { exact: true }).locator('..').locator('dd'),
  ).toHaveText('—')
  await expect(presetStats.getByRole('heading', { name: 'Actions', exact: true })).toBeVisible()
  await expect(presetStats.getByRole('heading', { name: 'Traits', exact: true })).toBeVisible()
  await page.screenshot({
    path: testInfo.outputPath('companion-setup-placeholder.png'),
    animations: 'disabled',
  })
  const initialSetupBounds = await setup.boundingBox()
  const initialStatsBounds = await presetStats.boundingBox()
  await setup.getByRole('combobox', { name: 'Companion type' }).click()
  await page.getByRole('option', { name: 'Mount', exact: true }).click()
  await statBlock.click()
  await expect(statBlockSearch).toBeFocused()
  await expect(statBlockSearch).toHaveValue('')
  await expect(
    statBlockList.getByRole('option', { name: 'No preset', exact: true }),
  ).toBeInViewport()
  await expect(
    page.getByRole('dialog', { name: 'Choose preset' }).getByRole('checkbox'),
  ).toHaveCount(0)
  await statBlockSearch.press('Tab')
  await expect(setup.getByRole('button', { name: 'Adjust cover' })).toBeFocused()
  await statBlock.click()
  await statBlockSearch.press('Shift+Tab')
  await expect(recommendedStatBlocks).toBeFocused()
  await recommendedStatBlocks.press('Shift+Tab')
  await expect(setup.getByRole('button', { name: 'About preset' })).toBeFocused()
  await statBlock.click()
  await expect(recommendedStatBlocks).toBeChecked()
  await allStatBlocks.click()
  await statBlockSearch.press('ArrowUp')
  const lastStatBlock = statBlockList.getByRole('option', { name: 'Wolf · SRD 5.1', exact: true })
  await expect(lastStatBlock).toBeInViewport()
  const completeStatBlockCount = await lastStatBlock.getAttribute('aria-setsize')
  expect(Number(completeStatBlockCount)).toBeGreaterThan(80)
  await expect(lastStatBlock).toHaveAttribute('aria-posinset', completeStatBlockCount!)
  await expect(statBlockSearch).toBeInViewport()
  await statBlockSearch.fill('Blood Hawk')
  await expect(statBlock).toHaveText('No preset')
  await expect(statBlockList.getByRole('option')).toHaveCount(1)
  await statBlockSearch.press('ArrowDown')
  await statBlockSearch.press('Enter')
  await expect(statBlock).toHaveText('Blood Hawk · MM')
  await expect(statBlock).toBeFocused()
  await expect(presetStats).toContainText('Beak')
  await expect(presetStats).toContainText('Keen Sight')
  await expect(addName).toHaveValue('')
  await addName.fill('Cinder')
  await nextStep('Stats', setup)
  await expect(setup.getByRole('spinbutton', { name: 'Armor Class', exact: true })).toHaveValue(
    '12',
  )
  await expect(setup.getByRole('spinbutton', { name: 'Max HP', exact: true })).toHaveValue('7')
  await setup.getByRole('button', { name: 'Back', exact: true }).click()
  await addName.clear()
  await chooseStatBlock(statBlock, 'Riding Horse', 'Riding Horse · SRD 5.1')
  await expect(addName).toHaveValue('')
  await addName.fill('Cinder')
  const setupHeader = setup.locator('[data-slot="dialog-header"]')
  const setupCaption = setupHeader.locator('[data-slot="companion-header-caption"]')
  await expect(setupCaption).toHaveText('Cinder · Mount · Riding Horse')
  const setupBanner = setupHeader.locator('[data-slot="companion-header-banner"]')
  await expect(setupBanner).toBeVisible()
  await expect(setupBanner.locator('img')).toHaveAttribute('src', /\/placeholder\.webp$/)
  await expect(
    presetStats.getByRole('heading', { name: 'Details preview', exact: true }),
  ).toBeVisible()
  await expect(presetStats.getByText('Saving Throws', { exact: true })).toBeVisible()
  await expect(presetStats.getByText('Languages', { exact: true })).toBeVisible()
  await expect(presetStats.getByRole('heading', { name: 'Cinder', exact: true })).toBeVisible()
  await expect(
    presetStats.getByText('Armor class', { exact: true }).locator('..').locator('dd'),
  ).toHaveText('10')
  await expect(presetStats).toContainText('60 ft.')
  await expect(presetStats).toContainText('Hooves')
  await expect(presetStats).toContainText('2d4 + 3')
  await expect(presetStats).not.toContainText('{@damage')
  await expect(challengeFact).toHaveText('1/4')
  await expect(previewSheet.getByText(displayOnlyRemovedFacts)).toHaveCount(0)
  expect(await setup.boundingBox()).toEqual(initialSetupBounds)
  expect(await presetStats.boundingBox()).toEqual(initialStatsBounds)
  await expect(coverLibrary.getByRole('button', { name: 'Automatic' })).toHaveCount(0)
  for (const [name, cover] of [
    ['Cat', 'cat'],
    ['Raven', 'raven'],
    ['Armored guard', 'guard'],
  ]) {
    const art = coverLibrary.getByRole('button', { name, exact: true }).locator('img')
    await art.scrollIntoViewIfNeeded()
    await expect(art).toHaveAttribute('src', new RegExp(`/${cover}\\.webp$`))
    await expect
      .poll(() => art.evaluate((node) => (node as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0)
  }
  await horseThumbnail.scrollIntoViewIfNeeded()
  expect((await horseThumbnail.boundingBox())?.width).toBeGreaterThanOrEqual(100)
  const gallery = coverLibrary.locator('.companion-cover-options')
  const measureGallery = () =>
    gallery.evaluate((grid) => {
      const tiles = [...grid.querySelectorAll(':scope > button')].map((tile) =>
        tile.getBoundingClientRect(),
      )
      const first = tiles[0]
      const nextRow = tiles.find((tile) => tile.top > first.top + 1)
      return {
        height: grid.clientHeight,
        content: grid.scrollHeight,
        tileHeight: first.height,
        rowGap: nextRow ? nextRow.top - first.bottom : undefined,
      }
    })
  const tallGallery = await measureGallery()
  const previewPane = await setup.locator('.companion-add-preview').boundingBox()
  const wizardFooter = await setup.locator('[data-slot="dialog-footer"]').boundingBox()
  if (!previewPane || !wizardFooter) throw new Error('Expected a preview pane and wizard footer')
  expect(previewPane.y + previewPane.height).toBeCloseTo(wizardFooter.y, 0)
  await page.setViewportSize({ width: 1280, height: 690 })
  const shortGallery = await measureGallery()
  expect(tallGallery.height).toBeGreaterThan(shortGallery.height + 100)
  expect(shortGallery.content).toBeGreaterThan(shortGallery.height)
  expect(shortGallery.rowGap).toBeGreaterThanOrEqual(0)
  const shortPreviewPane = await setup.locator('.companion-add-preview').boundingBox()
  const shortWizardFooter = await setup.locator('[data-slot="dialog-footer"]').boundingBox()
  if (!shortPreviewPane || !shortWizardFooter) throw new Error('Expected the shorter modal panes')
  expect(shortPreviewPane.y + shortPreviewPane.height).toBeCloseTo(shortWizardFooter.y, 0)
  await page.setViewportSize({ width: 1440, height: 1040 })
  await expect(placeholderCover).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => setup.boundingBox()).toEqual(initialSetupBounds)
  await page.screenshot({
    path: testInfo.outputPath('companion-setup.png'),
    animations: 'disabled',
  })
  await coverLibrary.getByRole('button', { name: 'Adjust cover' }).click()
  await expect(coverPreview).toHaveAttribute('src', /\/placeholder\.webp$/)
  await expect(previewFade).toHaveCSS('transform', 'matrix(-1, 0, 0, 1, 0, 0)')
  expect(
    await previewFade
      .locator(':scope > *')
      .evaluateAll((layers) => layers.map((layer) => getComputedStyle(layer).backgroundImage)),
  ).toEqual(characterGradients)
  await expect(setup.locator('.companion-preview-card .companion-roster-card-source')).toHaveText(
    'Mount',
  )
  await zoom.press('ArrowRight')
  await expect(coverPreview).toHaveCSS('transform', 'matrix(1.05, 0, 0, 1.05, 0, 0)')
  await setup.getByRole('button', { name: 'Reset view' }).click()
  await expect(zoom).toHaveAttribute('aria-valuenow', '100')
  await zoom.press('ArrowRight')
  await coverLibrary.getByRole('button', { name: 'Back to images' }).click()
  await expect(setup.getByRole('combobox', { name: 'Ruleset' })).toHaveCount(0)
  const typeHeaderHeight = await setupHeader.evaluate((element) => element.clientHeight)
  await nextStep('Stats', setup)
  expect(await setupHeader.evaluate((element) => element.clientHeight)).toBe(typeHeaderHeight)
  await expect(setup.getByRole('combobox', { name: 'Size' })).toHaveText('Large')
  await expect(setup.getByRole('combobox', { name: 'Creature type' })).toHaveValue('beast')
  await expect(setup.getByRole('textbox', { name: 'Hit Dice' })).toHaveValue('2d10 + 2')
  await expect(setup.getByRole('spinbutton', { name: 'Current HP' })).toHaveValue('13')
  await expect(setup.getByRole('spinbutton', { name: 'Temporary HP' })).toHaveValue('0')
  await page.screenshot({
    path: testInfo.outputPath('companion-banner.png'),
    animations: 'disabled',
  })
  const creationAc = setup.getByRole('spinbutton', { name: 'Armor Class' })
  await expect(creationAc).toHaveValue('10')
  await creationAc.fill('13')
  const back = setup.getByRole('button', { name: 'Back', exact: true })
  await back.click()
  await expect(
    presetStats.getByText('Armor class', { exact: true }).locator('..').locator('dd'),
  ).toHaveText('13')
  await statBlock.click()
  await allStatBlocks.click()
  await statBlockSearch.press('ArrowUp')
  await expect(lastStatBlock).toBeInViewport()
  await statBlockSearch.press('Escape')
  await setup.getByRole('combobox', { name: 'Companion type' }).click()
  await page.getByRole('option', { name: 'Familiar', exact: true }).click()
  await expect(setupCaption).toHaveText('Cinder · Familiar · Riding Horse')
  await expect(statBlock).toHaveText('Riding Horse · SRD 5.1')
  await statBlock.click()
  await expect(recommendedStatBlocks).toBeChecked()
  await expect(
    statBlockList.getByRole('option', { name: 'No preset', exact: true }),
  ).toBeInViewport()
  await statBlockSearch.fill('arbitrary text')
  await statBlockSearch.press('Enter')
  await expect(presetStats).toBeVisible()
  await statBlockSearch.fill('Cat')
  await statBlockSearch.press('ArrowDown')
  await statBlockSearch.press('Escape')
  await expect(statBlock).toHaveText('Riding Horse · SRD 5.1')
  await expect(statBlock).toBeFocused()
  await statBlock.click()
  await expect(statBlockSearch).toHaveValue('')
  await statBlockSearch.press('Enter')
  await expect(statBlock).toHaveText('Riding Horse · SRD 5.1')
  await statBlockSearch.press('Escape')
  await chooseStatBlock(statBlock, 'Cat', 'Cat · SRD 5.1')
  await chooseStatBlock(statBlock, 'No preset', 'No preset')
  await expect(presetStats.getByRole('heading', { name: 'Cinder', exact: true })).toBeVisible()
  await expect(
    presetStats.getByText('Armor class', { exact: true }).locator('..').locator('dd'),
  ).toHaveText('—')
  await expect(presetStats.getByText('Hooves', { exact: true })).toHaveCount(0)
  await expect(abilitiesPreview).toBeVisible()
  await expect(challengeFact).toHaveText('—')
  await expect(presetStats.getByRole('heading', { name: 'Actions', exact: true })).toBeVisible()
  await expect(addName).toHaveValue('Cinder')
  await setup.getByRole('combobox', { name: 'Companion type' }).click()
  await page.getByRole('option', { name: 'Mount', exact: true }).click()
  await chooseStatBlock(statBlock, 'Riding Horse', 'Riding Horse · SRD 5.1')
  await expect(
    presetStats.getByText('Armor class', { exact: true }).locator('..').locator('dd'),
  ).toHaveText('13')
  await page.setViewportSize({ width: 520, height: 760 })
  const compactGallery = await measureGallery()
  expect(compactGallery.height).toBeGreaterThanOrEqual(compactGallery.tileHeight)
  expect(compactGallery.rowGap).toBeGreaterThanOrEqual(0)
  await expect(coverLibrary.getByRole('button', { name: 'Travel camp', exact: true })).toHaveCount(
    0,
  )
  const lastCover = coverLibrary.getByRole('button', { name: 'Specter', exact: true })
  await lastCover.scrollIntoViewIfNeeded()
  await expect(lastCover).toBeInViewport()
  await coverLibrary.getByRole('button', { name: 'Adjust cover' }).click()
  await expect(coverPreview).toHaveAttribute('src', /\/placeholder\.webp$/)
  await expect(zoom).toHaveAttribute('aria-valuenow', '105')
  await coverPreview.scrollIntoViewIfNeeded()
  await expect(coverPreview).toBeInViewport()
  await setup.getByRole('button', { name: 'Cancel' }).click()
  await page.setViewportSize({ width: 1440, height: 1040 })
  await expect(addCompanion).toBeFocused()

  const sheet = page.getByRole('article', { name: 'Companion sheet' })
  await expect(sheet).toBeVisible()
  const editorBounds = await page.locator('[data-slot="split-pane-left"]').boundingBox()
  const sheetBounds = await page.locator('[data-slot="split-pane-right"]').boundingBox()
  if (!editorBounds || !sheetBounds) throw new Error('Expected both companion panes on desktop')
  expect(editorBounds.x).toBeLessThan(sheetBounds.x)
  expect(editorBounds.width).toBeCloseTo(sheetBounds.width, 0)
  await expect(sheet.getByLabel('Ability scores')).toBeVisible()
  const movement = sheet.getByText('Movement', { exact: true }).locator('..').locator('dd')
  await expect.poll(() => movement.innerText()).toBe('40 ft.\nclimb 40 ft.')
  await expect(sheet.getByRole('heading', { name: 'Beast of the Land', exact: true })).toBeVisible()
  await expect(sheet).toContainText(/Melee Weapon Attack:\s*\+4 to hit/)
  await expect(sheet.getByRole('textbox')).toHaveCount(0)
  await editCard('Beast of the Land').press('Enter')
  const profileSize = await coverPicker.evaluate((dialog) => [
    dialog.clientWidth,
    dialog.clientHeight,
  ])
  expect(profileSize[0]).toBeGreaterThan(1100)
  await expect(coverPicker.getByRole('region', { name: 'Cover library' })).toBeVisible()
  await expect(editNotes).toHaveCount(0)
  await editName.fill('Temporary name')
  await expect(
    coverPicker
      .getByRole('region', { name: 'Details preview' })
      .getByRole('heading', { name: 'Temporary name', exact: true }),
  ).toBeVisible()
  await coverPicker.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(editCard('Beast of the Land')).toBeFocused()
  await expect(sheet.getByRole('heading', { name: 'Beast of the Land', exact: true })).toBeVisible()
  await editCard('Beast of the Land').press('Enter')
  await expect(editName).toHaveValue('')
  await editName.fill('Sable')
  await nextStep('Stats')
  const earnedAC = coverPicker.getByRole('spinbutton', { name: 'Armor Class', exact: true })
  await expect(earnedAC).toHaveValue('15')
  await earnedAC.fill('-1')
  await coverPicker.getByRole('button', { name: 'Next', exact: true }).press('Enter')
  await expect(earnedAC).toBeFocused()
  await expect(earnedAC).toHaveAttribute('aria-invalid', 'true')
  await earnedAC.evaluate((element) => {
    element.addEventListener(
      'focus',
      () => {
        element.dataset.invalidWhenFocused = element.getAttribute('aria-invalid') ?? 'unset'
      },
      { once: true },
    )
  })
  await coverPicker.getByRole('button', { name: 'Reset Armor Class', exact: true }).press('Enter')
  await expect(earnedAC).toBeFocused()
  await expect(earnedAC).toHaveAttribute('data-invalid-when-focused', 'unset')
  await expect(earnedAC).toHaveValue('15')
  await statSection('Defenses & notes').click()
  const notesRegion = coverPicker.getByRole('region', { name: 'Companion notes' })
  const notesHeadingBounds = await notesRegion.getByRole('heading', { name: 'Notes' }).boundingBox()
  const notesInputBounds = await editNotes.boundingBox()
  expect(notesInputBounds?.width).toBeCloseTo(notesHeadingBounds?.width ?? 0)
  await editNotes.fill('Waits by the old oak.')
  await nextStep('Actions & Traits')
  await finishEdit('Sable')
  await expect(sheet.getByRole('heading', { name: 'Sable', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  const persistedDetails = async () => {
    const characters = (await readPersistedCharacters(page)) as (typeof character)[]
    const saved = characters.find((record) => record.id === character.id)
    return saved ? Object.values(saved.companionDetails ?? {}) : undefined
  }
  await expect
    .poll(persistedDetails)
    .toMatchObject([{ name: 'Sable', notes: 'Waits by the old oak.' }])
  await page.goto('/')
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-pdf-companion')
  await openCharacterFromHome(page, character.name)
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await manageCompanions.click()
  await expect(sheet.getByRole('heading', { name: 'Sable', exact: true })).toBeVisible()
  await expect(sheet.getByText('Waits by the old oak.', { exact: true })).toBeVisible()
  await expect(
    sheet.getByText('Armor class', { exact: true }).locator('..').locator('dd'),
  ).toHaveText(/^15.*natural armor/u)
  await expect(sheet.getByRole('heading', { name: 'Traits', exact: true })).toBeVisible()
  await expect(sheet.getByRole('heading', { name: 'Actions', exact: true })).toBeVisible()
  await expect(sheet).toContainText('Maul')
  await expect(page.getByRole('button', { name: 'Save character', exact: true })).toBeDisabled()
  await page.screenshot({
    path: testInfo.outputPath('companion-roster-details.png'),
    animations: 'disabled',
  })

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
  await chooseStatBlock(statBlock, 'Blood Hawk', 'Blood Hawk · MM')
  await expect(presetStats).toContainText('Beak')
  await chooseStatBlock(statBlock, 'Owl', 'Owl · SRD 5.1')
  await expect(setup.getByLabel('Name', { exact: true })).toHaveValue('Sable')
  await expect(presetStats).toContainText('Flyby')
  await presetStats.getByRole('button', { name: 'Perception', exact: true }).hover()
  await expect(page.getByRole('dialog', { name: 'Perception preview', exact: true })).toBeVisible()
  await addName.hover()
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
  await coverLibrary.getByRole('button', { name: 'Adjust cover' }).click()
  await expect(coverPreview).toHaveAttribute('src', /^data:image\/jpeg;base64,/)
  await zoom.press('ArrowRight')
  await setup.getByRole('slider', { name: 'Pan X' }).press('ArrowRight')
  await setup.getByRole('slider', { name: 'Pan Y' }).press('ArrowLeft')
  const previewTransform = await coverPreview.evaluate((node) => node.style.transform)
  const previewArtBounds = await coverPreview.locator('..').boundingBox()
  const previewCardBounds = await coverPreview.locator('../..').boundingBox()
  await nextStep('Stats', setup)
  await nextStep('Actions & Traits', setup)
  await expect(stepStatus).toHaveText('Step 3 of 3. Actions & Traits')
  expect(await setupHeader.evaluate((element) => element.clientHeight)).toBe(typeHeaderHeight)
  await expect(setupBanner.locator('img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/)
  const talonsTag = '{@atk mw} {@hit 3} to hit, reach 5 ft., one target. {@h}1 slashing damage.'
  await expect(
    setup
      .getByRole('group', { name: 'Preset action: Talons' })
      .getByRole('textbox', { name: 'Description' }),
  ).toHaveValue(talonsTag)
  await addCompanionRule(setup, 'Action')
  const actionRows = setup
    .getByRole('region', { name: 'Actions', exact: true })
    .getByRole('listitem')
  const firstRule = actionRows.first()
  const [firstRuleBox, nextRuleBox] = await Promise.all([
    firstRule.boundingBox(),
    actionRows.nth(1).boundingBox(),
  ])
  if (!firstRuleBox || !nextRuleBox) throw new Error('Expected two action rows')
  expect(nextRuleBox.y).toBeGreaterThan(firstRuleBox.y + firstRuleBox.height)
  expect(await firstRule.evaluate((row) => getComputedStyle(row, '::after').content)).toBe('none')
  const firstRuleButton = firstRule.getByRole('button')
  const restingColor = await firstRuleButton.evaluate(
    (row) => getComputedStyle(row).backgroundColor,
  )
  await firstRuleButton.hover()
  await expect(firstRuleButton).not.toHaveCSS('background-color', restingColor)
  const dustCloud = setup.getByRole('group', { name: /^Custom action/ })
  const dustName = dustCloud.getByRole('textbox', { name: 'Action name' })
  await expect(dustName).toBeFocused()
  await expect(dustName).toHaveValue('New action')
  const livePreview = setup.getByRole('region', { name: 'Rule preview' })
  const dustDescription = dustCloud.getByRole('textbox', { name: 'Description' })
  await expect(livePreview).toBeVisible()
  await expect(dustDescription).toHaveValue('Describe what this action does.')
  await expect(livePreview).toContainText('New action')
  await expect(livePreview).toContainText('Describe what this action does.')
  await setup.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(dustDescription).toBeFocused()
  await expect(dustDescription).toHaveAccessibleDescription(
    'Replace the starter text with a description.',
  )
  const tagHelp = dustCloud.getByText('Tag help', { exact: true })
  if ((await tagHelp.locator('..').getAttribute('open')) === null) await tagHelp.click()
  await dustCloud.getByRole('button', { name: /Condition.*prone/ }).click()
  await expect(dustDescription).toBeFocused()
  await expect(dustDescription).not.toHaveAttribute('aria-invalid', 'true')
  await dustName.fill('Dust Cloud')
  await dustDescription.fill('The target is blinded.')
  await dustDescription.evaluate((input) => {
    if (input instanceof HTMLTextAreaElement) input.setSelectionRange(14, 21)
  })
  await dustCloud.getByRole('button', { name: /Condition.*prone/ }).click()
  await expect(dustDescription).toBeFocused()
  await expect(dustDescription).toHaveValue('The target is {@condition prone|PHB}.')
  await expect(livePreview.getByRole('button', { name: 'prone', exact: true })).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 1100 })
  const descriptionBounds = await dustDescription.boundingBox()
  const helpBounds = await tagHelp.locator('..').boundingBox()
  const previewBox = await livePreview.boundingBox()
  if (!descriptionBounds || !helpBounds || !previewBox) throw new Error('Missing rule editor')
  expect(descriptionBounds.height).toBeGreaterThan(140)
  const helpGap = Math.round(previewBox.y - helpBounds.y - helpBounds.height)
  expect(helpGap).toBeGreaterThanOrEqual(16)
  expect(helpGap).toBeLessThanOrEqual(24)
  const editorOverflow = await tagHelp.evaluate((summary) =>
    Math.max(
      ...['.companion-inspector-body', '.companion-edit-body'].map((selector) => {
        const body = summary.closest(selector)!
        return body.scrollHeight - body.clientHeight
      }),
    ),
  )
  expect(editorOverflow).toBeLessThanOrEqual(1)
  expect(
    await livePreview.evaluate((node) => node.scrollHeight - node.clientHeight),
  ).toBeLessThanOrEqual(1)
  const previewLines = await livePreview.evaluate((node) => {
    const style = getComputedStyle(node)
    const heading = node.querySelector('h5')!
    const headingGap =
      heading.nextElementSibling!.getBoundingClientRect().top -
      heading.getBoundingClientRect().bottom
    const available =
      node.clientHeight -
      parseFloat(style.paddingTop) -
      parseFloat(style.paddingBottom) -
      heading.getBoundingClientRect().height -
      headingGap
    return available / parseFloat(style.lineHeight) - 1
  })
  expect(previewLines).toBeCloseTo(3, 1)
  await dustDescription.fill('The companion scatters a cloud of dust.\n\n'.repeat(12))
  await expect
    .poll(() => livePreview.evaluate((node) => node.scrollHeight > node.clientHeight))
    .toBe(true)
  await dustDescription.fill('The target is {@condition prone|PHB}.')
  const footer = setup.locator('[data-slot="dialog-footer"]')
  const previewBounds = await livePreview.boundingBox()
  const footerBounds = await footer.boundingBox()
  if (!previewBounds || !footerBounds)
    throw new Error('Expected the rule preview and wizard footer')
  const previewInset = footerBounds.y - previewBounds.y - previewBounds.height
  expect(previewInset).toBeGreaterThan(0)
  expect(previewInset).toBeLessThanOrEqual(24)
  await tagHelp.scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath('companion-tags.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 1440, height: 1040 })
  await tagHelp.click()
  await expect(tagHelp.locator('..')).not.toHaveAttribute('open', '')
  await dustDescription.fill('   ')
  await expect(
    livePreview.getByText('The preview appears when you enter a description.'),
  ).toBeVisible()
  await filterCompanionRules(setup, 'Traits')
  await setup.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(setup.getByRole('combobox', { name: 'Filter rules' })).toHaveText('All types')
  await expect(dustCloud.getByRole('textbox', { name: 'Description' })).toBeFocused()
  await expect(dustDescription).toHaveAccessibleDescription('Enter a description.')
  await dustCloud
    .getByRole('textbox', { name: 'Description' })
    .fill('Scatters dust with a flap of its wings.')
  await expect(dustDescription).not.toHaveAttribute('aria-invalid', 'true')
  await setup.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(setup).toBeHidden()
  await expect(addCompanion).toBeFocused()
  await expect(roster).toBeVisible()
  const sableCard = roster.getByRole('button', { name: 'Sable Familiar', exact: true })
  await expect(sableCard).toHaveAttribute('aria-pressed', 'true')
  await expect(sableCard).toHaveAccessibleDescription('Manually added companion')
  const manualOriginIcon = await sableCard.locator('svg').innerHTML()
  await expect(sheet.getByText('Familiar', { exact: true })).toBeVisible()
  await expect(sheet.getByText('Dust Cloud', { exact: true })).toBeVisible()
  await expect(
    sheet.getByText('Armor class', { exact: true }).locator('..').locator('dd'),
  ).toHaveText('11')
  const createdArt = sableCard.locator('img')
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
  const earnedTag = overviewCompanions.getByRole('button', {
    name: 'Sable, Primal Companion',
    exact: true,
  })
  await expect(earnedTag).toHaveAccessibleDescription('Feature-granted companion')
  await expect(earnedTag.locator('svg')).toBeVisible()
  await expect(overviewCompanions.getByRole('link')).toHaveCount(0)
  await expect(overviewCompanions.getByText(/\bManual\b/)).toHaveCount(0)
  const manualTag = overviewCompanions.getByRole('button', { name: 'Sable, Familiar', exact: true })
  await expect(manualTag).toHaveAccessibleDescription('Manually added companion')
  expect(await manualTag.locator('svg').innerHTML()).toBe(manualOriginIcon)
  await manualTag.hover()
  const sablePreview = page.getByRole('dialog', { name: 'Sable preview', exact: true })
  await expect(sablePreview).toContainText('Flyby')
  await expect(page).toHaveURL(/\/build\/overview$/)
  await page.screenshot({
    path: testInfo.outputPath('companion-overview-preview.png'),
    animations: 'disabled',
  })
  await page.keyboard.press('Escape')
  await manageCompanions.click()
  await roster.getByRole('button', { name: 'Sable Familiar', exact: true }).click()
  await expect(sheet.getByText('Familiar', { exact: true })).toBeVisible()
  const editManualSable = roster
    .getByRole('listitem')
    .filter({
      has: page.getByRole('button', { name: 'Sable Familiar', exact: true }),
    })
    .getByRole('button', { name: 'Edit Sable', exact: true })
  await editManualSable.press('Enter')
  await expect(coverPicker.getByRole('heading', { name: 'Type', exact: true })).toHaveCount(0)
  await editName.fill('Pebble')
  await expect(coverPicker.getByRole('heading', { name: 'Edit Pebble', exact: true })).toBeVisible()
  await editRole('Pet')
  await expect(coverPicker.locator('[data-slot="companion-header-caption"]')).toHaveText(
    'Pet · Owl',
  )
  const editStatBlock = coverPicker.getByRole('button', { name: 'Preset', exact: true })
  await expect(editStatBlock).toHaveText('Owl · SRD 5.1')
  await chooseStatBlock(editStatBlock, 'No preset', 'No preset')
  await chooseStatBlock(editStatBlock, 'Owl', 'Owl · SRD 5.1')
  await page.screenshot({
    path: testInfo.outputPath('companion-edit-profile.png'),
    animations: 'disabled',
  })
  await coverPicker.getByRole('button', { name: 'Adjust cover' }).click()
  await expect(coverPicker.getByRole('img', { name: 'Selected companion cover' })).toHaveAttribute(
    'src',
    /^data:image\/jpeg;base64,/,
  )
  await coverPicker.getByRole('slider', { name: 'Zoom' }).press('ArrowRight')
  const editedTransform = await coverPicker
    .getByRole('img', { name: 'Selected companion cover' })
    .evaluate((node) => node.style.transform)
  await nextStep('Stats')
  const customSize = coverPicker.getByRole('combobox', { name: 'Size' })
  await expect(customSize).toHaveText('Tiny')
  await customSize.click()
  await page.getByRole('option', { name: 'Small', exact: true }).click()
  expect(await coverPicker.evaluate((dialog) => [dialog.clientWidth, dialog.clientHeight])).toEqual(
    profileSize,
  )
  const customHp = coverPicker.getByRole('spinbutton', { name: 'Max HP', exact: true })
  const currentHp = coverPicker.getByRole('spinbutton', { name: 'Current HP', exact: true })
  const temporaryHp = coverPicker.getByRole('spinbutton', { name: 'Temporary HP', exact: true })
  await expect(customHp).toHaveValue('1')
  await expect(currentHp).toHaveValue('1')
  await expect(temporaryHp).toHaveValue('0')
  await coverPicker.getByRole('spinbutton', { name: 'Armor Class', exact: true }).fill('12')
  await customHp.fill('-1')
  await statSection('Movement').click()
  const walkInput = coverPicker.getByRole('spinbutton', { name: 'Walk (ft.)', exact: true })
  await expect(walkInput).toHaveValue('5')
  await walkInput.fill('0')
  await coverPicker.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(customHp).toBeFocused()
  await customHp.fill('11')
  await expect(currentHp).toHaveValue('11')
  await currentHp.fill('0')
  await expect(currentHp).toHaveValue('0')
  await currentHp.fill('7')
  await temporaryHp.fill('3')
  await expect(coverPicker.getByRole('region', { name: 'Owner scaling' })).toHaveCount(0)
  await expect(coverPicker.getByLabel('Spellcasting notes for the sheet')).toHaveCount(0)
  const creatureType = coverPicker.getByRole('combobox', { name: 'Creature type', exact: true })
  await creatureType.fill('con')
  await page.getByRole('option', { name: 'Construct', exact: true }).click()
  await expect(creatureType).toHaveValue('construct')
  const gear = coverPicker.getByRole('textbox', { name: 'Gear', exact: true })
  expect(await gear.evaluate((input) => getComputedStyle(input).resize)).toBe('vertical')
  await gear.fill('Rope, 50 ft.\nSmall bell')
  const dexterity = coverPicker.getByRole('region', { name: 'Dexterity', exact: true })
  await expect(dexterity.getByRole('spinbutton', { name: 'Dexterity score' })).toHaveValue('13')
  const dexteritySave = dexterity.getByLabel('Dexterity save', { exact: true })
  const trainedDexterity = dexterity.getByRole('checkbox', {
    name: 'Proficient in Dexterity saving throws',
  })
  await expect(dexteritySave).toHaveText('+1', { useInnerText: true })
  await dexterity.getByRole('spinbutton', { name: 'Dexterity score' }).fill('14')
  await expect(dexteritySave).toHaveText('+2', { useInnerText: true })
  await trainedDexterity.check()
  await expect(dexteritySave).toHaveText('+4', { useInnerText: true })
  await coverPicker.getByRole('spinbutton', { name: 'Wisdom score', exact: true }).fill('14')
  await statSection('Skills & senses').click()
  const perception = coverPicker.getByRole('checkbox', {
    name: 'Proficient in Perception',
    exact: true,
  })
  const perceptionBonus = coverPicker.getByLabel('Perception bonus', { exact: true })
  await expect(perception).toBeChecked()
  await expect(perceptionBonus).toHaveText('+4')
  await perception.uncheck()
  await expect(perceptionBonus).toHaveText('+2')
  await perception.check()
  const insight = coverPicker.getByRole('checkbox', { name: 'Proficient in Insight', exact: true })
  const insightBonus = coverPicker.getByLabel('Insight bonus', { exact: true })
  await expect(insightBonus).toHaveText('+2')
  await insight.check()
  await expect(insightBonus).toHaveText('+4')
  await coverPicker.getByRole('button', { name: /remove sense darkvision 120 ft/i }).click()
  const senses = coverPicker.getByRole('combobox', { name: 'Sense', exact: true })
  await senses.fill('darkvi')
  await page.getByRole('option', { name: 'Darkvision', exact: true }).click()
  const senseRange = coverPicker.getByRole('textbox', { name: 'Range (ft.)', exact: true })
  const addSense = coverPicker.getByRole('button', { name: 'Add sense', exact: true })
  await senseRange.fill('-1')
  await expect(addSense).toBeDisabled()
  expect(await senseRange.evaluate((input: HTMLInputElement) => input.validity.valid)).toBe(true)
  await senseRange.fill('100')
  await expect(addSense).toHaveText('Add')
  await addSense.click()
  await senses.fill('Echo sight, underwater')
  await expect(senseRange).toBeVisible()
  await senseRange.fill('30')
  await senseRange.press('Enter')
  await senses.fill('Can hear ghosts')
  await expect(senseRange).toHaveValue('')
  await addSense.click()
  const language = coverPicker.getByRole('combobox', { name: 'Language', exact: true })
  await language.fill('elv')
  await page.getByRole('option', { name: 'Elvish', exact: true }).click()
  const addLanguage = coverPicker.getByRole('button', { name: 'Add language', exact: true })
  await expect(addLanguage).toHaveText('Add')
  await addLanguage.click()
  await language.fill('River Cant, quiet dialect')
  await addLanguage.click()
  await statSection('Defenses & notes').click()
  await editNotes.fill('Made from river stones.')
  const defenses = coverPicker.getByRole('region', { name: 'Defenses', exact: true })
  for (const { field, label, name } of [
    { field: 'Damage vulnerabilities', label: 'damage vulnerability', name: 'Cold' },
    { field: 'Damage resistances', label: 'damage resistance', name: 'Lightning' },
    { field: 'Damage immunities', label: 'damage immunity', name: 'Force' },
    { field: 'Condition immunities', label: 'condition immunity', name: 'Poisoned' },
  ]) {
    await defenses.getByRole('combobox', { name: field, exact: true }).fill(name.toLowerCase())
    await page.getByRole('option', { name, exact: true }).click()
    const addDefense = defenses.getByRole('button', { name: `Add ${label}`, exact: true })
    await expect(addDefense).toHaveText('Add')
    await addDefense.click()
    await expect(
      defenses.getByRole('button', { name: `Remove ${label} ${name}`, exact: true }),
    ).toBeVisible()
  }
  const resistance = defenses.getByRole('combobox', { name: 'Damage resistances' })
  await resistance.fill('Fire, except sunlight')
  await resistance.press('Enter')
  await defenses.getByRole('button', { name: 'Remove damage resistance Lightning' }).click()
  await expect(
    defenses.getByRole('button', { name: 'Remove damage resistance Fire, except sunlight' }),
  ).toBeVisible()
  await page.screenshot({
    path: testInfo.outputPath('companion-defenses.png'),
    animations: 'disabled',
  })
  await statSection('Core stats').click()
  await coverPicker.getByRole('textbox', { name: 'Challenge rating' }).fill('5')
  await expect(dexteritySave).toHaveText('+5', { useInnerText: true })
  await coverPicker.getByRole('heading', { name: 'Stats', exact: true }).scrollIntoViewIfNeeded()
  const coverBanner = coverPicker.locator('[data-slot="companion-header-banner"]')
  await expect(coverBanner).toBeVisible()
  const statsRail = coverPicker.getByRole('navigation', { name: 'Stat sections' })
  const statsRailWidth = await statsRail.evaluate((rail) => rail.getBoundingClientRect().width)
  await page.screenshot({
    path: testInfo.outputPath('companion-stats.png'),
    animations: 'disabled',
  })
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(coverBanner).toBeHidden()
  await expect(coverPicker.getByRole('button', { name: 'Next', exact: true })).toBeInViewport()
  await expect(dexteritySave).toBeInViewport()
  const coreStats = coverPicker.getByRole('region', { name: 'Combat', exact: true })
  const acWidth = await coreStats
    .getByRole('spinbutton', { name: 'Armor Class' })
    .evaluate((input) => input.getBoundingClientRect().width)
  const coreWidth = await coreStats.evaluate((panel) => panel.getBoundingClientRect().width)
  expect(acWidth).toBeLessThan(coreWidth / 4)
  await statSection('Skills & senses').click()
  await expect(perceptionBonus).toHaveText('+5')
  await expect(insightBonus).toHaveText('+5')
  await expect(
    coverPicker.getByRole('button', {
      name: 'Remove language River Cant, quiet dialect',
      exact: true,
    }),
  ).toBeVisible()
  await page.screenshot({
    path: testInfo.outputPath('companion-skills.png'),
    animations: 'disabled',
  })
  await statSection('Core stats').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(dexterity.getByText('Modifier', { exact: true })).toBeVisible()
  await expect(dexterity.getByText('Save', { exact: true })).toBeVisible()
  await statSection('Defenses & notes').click()
  await expect(defenses).toBeVisible()
  expect(await defenses.evaluate((panel) => panel.scrollWidth <= panel.clientWidth)).toBe(true)
  const resistancePicker = defenses.getByRole('region', { name: 'Damage resistances' })
  await expect(resistancePicker).toHaveCSS('border-top-width', '0px')
  await expect(
    resistancePicker.getByRole('heading', { name: 'Damage resistances', level: 4 }),
  ).toHaveClass('companion-section-heading')
  await statSection('Movement').press('Enter')
  await expect(walkInput).toHaveValue('0')
  const movementGrid = coverPicker.getByRole('region', { name: 'Movement', exact: true })
  expect(await movementGrid.evaluate((panel) => panel.scrollWidth <= panel.clientWidth)).toBe(true)
  await expect(coverPicker.getByRole('button', { name: 'Next', exact: true })).toBeInViewport()
  await page.setViewportSize({ width: 1440, height: 1040 })
  await statSection('Core stats').click()
  await nextStep('Actions & Traits')
  await coverPicker.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(customHp).toHaveValue('11')
  await expect(trainedDexterity).toBeChecked()
  await expect(dexteritySave).toHaveText('+5', { useInnerText: true })
  await nextStep('Actions & Traits')
  await expect(coverBanner).toBeVisible()
  const rulesRail = coverPicker.getByRole('navigation', { name: 'Companion rules' })
  const rulesRailWidth = await rulesRail.evaluate((rail) => rail.getBoundingClientRect().width)
  expect(rulesRailWidth).toBeCloseTo(statsRailWidth, 0)
  const actionsPanel = rulesRail.getByRole('region', { name: 'Actions', exact: true })
  const traitsPanel = rulesRail.getByRole('region', { name: 'Traits', exact: true })
  const actionRow = actionsPanel.getByRole('button', { name: /^Talons.*Owl preset/ })
  const addRule = rulesRail.getByRole('button', { name: 'Add rule', exact: true })
  expect((await addRule.boundingBox())!.y).toBeLessThan((await actionRow.boundingBox())!.y)
  await expect(traitsPanel).toBeVisible()
  await actionRow.click()
  const editedTalons = coverPicker.getByRole('group', { name: 'Preset action: Talons' })
  const inheritedActionTemplate = editedTalons.getByRole('combobox', { name: 'Action template' })
  await expect(inheritedActionTemplate).toHaveText('Talons')
  await expect(inheritedActionTemplate).toHaveAccessibleDescription(
    'Replaces this rule’s name and description.',
  )
  await inheritedActionTemplate.click()
  await expect(
    page
      .getByRole('listbox')
      .getByText('Replaces this rule’s name and description.', { exact: true }),
  ).toBeInViewport()
  await page.getByRole('option', { name: 'Multiattack', exact: true }).click()
  await expect(editedTalons.getByRole('textbox', { name: 'Action name' })).toHaveValue(
    'Multiattack',
  )
  await expect(editedTalons.getByRole('textbox', { name: 'Description' })).not.toHaveValue(
    talonsTag,
  )
  await expect(actionsPanel.getByText('Edited from Owl preset', { exact: true })).toBeVisible()
  await inheritedActionTemplate.click()
  await page.getByRole('option', { name: 'Talons', exact: true }).click()
  await expect(editedTalons.getByRole('textbox', { name: 'Description' })).toHaveValue(talonsTag)
  await editedTalons.getByRole('textbox', { name: 'Action name' }).fill('Hooked Talons')
  await expect(actionsPanel.getByText('Edited from Owl preset', { exact: true })).toBeVisible()
  await editedTalons.getByRole('button', { name: 'Restore preset', exact: true }).click()
  await expect(editedTalons.getByRole('textbox', { name: 'Action name' })).toHaveValue('Talons')
  await editedTalons.getByRole('textbox', { name: 'Action name' }).fill('Hooked Talons')
  await editedTalons
    .getByRole('textbox', { name: 'Description' })
    .fill(talonsTag.replace('{@hit 3}', '{@hit 4}'))
  await filterCompanionRules(coverPicker, 'Traits')
  await expect(actionsPanel).toBeHidden()
  await traitsPanel.getByRole('button', { name: /^Keen Hearing and Sight.*Owl preset/ }).click()
  const inheritedTrait = coverPicker.getByRole('group', {
    name: 'Preset trait: Keen Hearing and Sight',
  })
  const inheritedTraitTemplate = inheritedTrait.getByRole('combobox', { name: 'Trait template' })
  await expect(inheritedTraitTemplate).toHaveText('Keen Hearing and Sight · Owl')
  await inheritedTraitTemplate.click()
  await page.getByRole('option', { name: 'Pack Tactics', exact: true }).click()
  await expect(
    coverPicker
      .getByRole('region', { name: 'Rule preview' })
      .getByRole('button', { name: 'incapacitated', exact: true }),
  ).toBeVisible()
  await inheritedTrait.getByRole('button', { name: 'Restore preset', exact: true }).click()
  await coverPicker
    .getByRole('button', { name: 'Remove Keen Hearing and Sight', exact: true })
    .click()
  await filterCompanionRules(coverPicker, 'All types')
  await actionsPanel.getByRole('button', { name: /^Dust Cloud.*Custom/ }).click()
  const actionName = coverPicker
    .getByRole('group', { name: /^Custom action/ })
    .getByRole('textbox', { name: 'Action name' })
  await expect(actionName).toHaveValue('Dust Cloud')
  await actionName.fill('Dust Burst')
  await expect(coverPicker.getByRole('combobox', { name: 'Action template' })).toHaveCount(0)
  await addCompanionRule(coverPicker, 'Trait')
  const watchful = coverPicker.getByRole('group', { name: /^Custom trait/ })
  await watchful.getByRole('textbox', { name: 'Trait name' }).fill('Watchful')
  await watchful
    .getByRole('textbox', { name: 'Description' })
    .fill(
      'You can add your proficiency bonus to any ability check or saving throw in our house rules.',
    )
  await addCompanionRule(coverPicker, 'Action')
  const ruleEditor = coverPicker.getByRole('region', { name: 'Rule editor' })
  await ruleEditor.getByRole('combobox', { name: 'Action template' }).click()
  await expect(page.getByRole('option', { name: /SRD/ })).toHaveCount(0)
  await page.getByRole('option', { name: 'Multiattack', exact: true }).click()
  await expect(actionName).toHaveValue('Multiattack')
  await addCompanionRule(coverPicker, 'Trait')
  await ruleEditor.getByRole('combobox', { name: 'Trait template' }).click()
  await expect(
    page.getByRole('option', { name: 'Keen Hearing and Sight · Owl', exact: true }),
  ).toBeVisible()
  await page.getByRole('option', { name: 'Pack Tactics', exact: true }).click()
  await expect(ruleEditor.getByRole('combobox', { name: 'Trait template' })).toHaveText(
    'Pack Tactics',
  )
  await expect(watchful.getByRole('textbox', { name: 'Trait name' })).toHaveValue('Pack Tactics')
  const packTactics = coverPicker.getByRole('region', { name: 'Rule preview' })
  await expect(
    packTactics.getByRole('heading', { name: 'Preview Trait', exact: true }),
  ).toBeVisible()
  await expect(
    packTactics.getByRole('button', { name: 'incapacitated', exact: true }),
  ).toBeVisible()
  await coverPicker
    .getByRole('heading', { name: 'Actions & Traits', exact: true })
    .scrollIntoViewIfNeeded()
  await coverPicker.locator('.companion-rule-layout').screenshot({
    path: testInfo.outputPath('companion-actions-traits.png'),
    animations: 'disabled',
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await addCompanionRule(coverPicker, 'Action')
  await expect(coverPicker.getByRole('textbox', { name: 'Action name' })).toBeFocused()
  expect(
    await rulesRail
      .locator('.companion-rule-list')
      .evaluate((list) => list.scrollHeight > list.clientHeight),
  ).toBe(true)
  await coverPicker.getByRole('button', { name: 'Remove New action', exact: true }).click()
  await traitsPanel.getByRole('button', { name: /^Pack Tactics.*From template/ }).press('Enter')
  const packName = coverPicker.getByRole('textbox', { name: 'Trait name' })
  await expect(packName).toBeFocused()
  await expect(packName).toHaveValue('Pack Tactics')
  await expect(coverPicker.getByRole('combobox', { name: 'Trait template' })).toBeInViewport()
  await expect(coverPicker.getByRole('button', { name: 'Done', exact: true })).toBeInViewport()
  await page.screenshot({
    path: testInfo.outputPath('companion-rules-compact.png'),
    animations: 'disabled',
  })
  await packTactics.scrollIntoViewIfNeeded()
  await expect(packTactics).toBeInViewport()
  await page.setViewportSize({ width: 1440, height: 1040 })
  for (const { label, template } of [
    { label: 'Bonus action', template: 'Nimble Escape' },
    { label: 'Reaction', template: 'Parry' },
  ]) {
    await addCompanionRule(coverPicker, label)
    await coverPicker.getByRole('combobox', { name: `${label} template`, exact: true }).click()
    await page.getByRole('option', { name: template, exact: true }).click()
    await expect(
      coverPicker.getByRole('textbox', { name: `${label} name`, exact: true }),
    ).toHaveValue(template)
  }
  await finishEdit('Pebble')
  await expect(roster.getByRole('button', { name: 'Pebble Pet', exact: true })).toBeVisible()
  await expect(sheet.getByRole('heading', { name: 'Pebble', exact: true })).toBeVisible()
  await expect(sheet.getByText('Flyby', { exact: true })).toBeVisible()
  await expect(sheet.getByText('Watchful', { exact: true })).toBeVisible()
  await expect(sheet.getByText('Keen Hearing and Sight', { exact: true })).toHaveCount(0)
  await expect(sheet.getByText('Hooked Talons', { exact: true })).toBeVisible()
  await expect(sheet.getByText('Pack Tactics', { exact: true })).toBeVisible()
  await expect(sheet.getByText('Max HP', { exact: true }).locator('..').locator('dd')).toHaveText(
    '11',
  )
  await expect(movement).toContainText('fly 60 ft.')
  await expect(sheet.getByText(/^(Current HP|Temporary HP|Ruleset)$/)).toHaveCount(0)
  await expect(
    sheet.getByText('Condition Immunities', { exact: true }).locator('..').locator('dd'),
  ).toHaveText('Poisoned')
  await expect(sheet).toContainText('Perception +5')
  await expect(sheet).toContainText('Darkvision 100 ft.')
  await expect(sheet).toContainText('River Cant, quiet dialect')
  await expect(sheet).toContainText('Rope, 50 ft.')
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
      creatureType: 'construct',
      statistics: {
        challenge: '5',
        currentHp: 7,
        temporaryHp: 3,
        abilities: { dex: 14, wis: 14 },
        saveTraining: { dex: { proficient: true } },
        skillTraining: { insight: true },
        senses: ['Darkvision 100 ft.', 'Echo sight, underwater 30 ft.', 'Can hear ghosts'],
        languages: ['Elvish', 'River Cant, quiet dialect'],
        gear: ['Rope, 50 ft.', 'Small bell'],
        vulnerable: ['Cold'],
        resist: ['Fire, except sunlight'],
        immune: ['Force'],
        conditionImmune: ['Poisoned'],
      },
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
  expect(imported.customCompanions?.[0]?.formEdits).toBeUndefined()
  const savedRules = imported.customCompanions?.[0]?.rules
  expect(savedRules?.actions?.added?.[0]?.name).toBe('Dust Burst')
  expect(savedRules?.traits?.added?.[0]?.name).toBe('Watchful')
  expect(savedRules?.bonusActions?.added?.[0]?.name).toBe('Nimble Escape')
  expect(savedRules?.reactions?.added?.[0]?.name).toBe('Parry')
  expect(savedRules?.actions?.edits).toEqual([
    {
      originalName: 'Talons',
      replacement: {
        name: 'Hooked Talons',
        description: talonsTag.replace('{@hit 3}', '{@hit 4}'),
      },
    },
  ])
  expect(savedRules?.traits?.edits).toEqual([
    { originalName: 'Keen Hearing and Sight', replacement: null },
  ])
  expect(imported.customCompanions?.[0]?.statistics?.currentHp).toBe(7)
  expect(imported.customCompanions?.[0]?.statistics?.skillTraining).toEqual({ insight: true })
  expect(imported.companionCovers?.[`custom:${manualId}`]).toEqual(savedAssignment)
  await page.goto('/')
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-pdf-companion')
  await openCharacterFromHome(page, character.name)
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await manageCompanions.click()
  await expect(roster.getByRole('searchbox')).toHaveCount(0)
  await expect(roster.getByRole('button', { name: 'List', exact: true })).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: 'Sort companions' })).toHaveCount(0)
  const pebbleCard = roster.getByRole('button', { name: 'Pebble Pet', exact: true })
  await expect(pebbleCard.locator('img')).toHaveAttribute('src', savedAssignment.cover)
  await expect
    .poll(() => pebbleCard.locator('img').evaluate((node) => node.style.transform))
    .toBe(editedTransform)
  await pebbleCard.click()
  await expect(sheet.getByRole('heading', { name: 'Pebble' })).toBeVisible()
  await expect(sheet.getByText('Made from river stones.')).toBeVisible()
  await expect(sheet.getByText('Pet', { exact: true })).toBeVisible()
  await expect(sheet.getByText('Dex +5', { exact: true })).toBeVisible()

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
  expect(form.getTextField('Companion2__P4.AScomp.Comp.Use.HP.Current').getText()).toBe('7')
  expect(form.getTextField('Companion2__P4.AScomp.Comp.Use.HP.Temp').getText()).toBe('3')
  const printedManualNotes = form.getTextField('Companion2__P4.AScomp.Cnote.Left').getText()
  expect(printedManualNotes).toContain('Companion type: Pet')
  expect(printedManualNotes).toContain('Made from river stones.')
  expect(printedManualNotes).toContain('Saving Throws: Dex +5')
  expect(form.getTextField('Companion2__P4.AScomp.Comp.Use.Traits').getText()).toContain('Flyby')

  await page.getByRole('button', { name: 'Customize PDF' }).click()
  const customize = page.getByRole('dialog', { name: 'Customize PDF' })
  await customize.getByRole('button', { name: /^Companion sheets/ }).click()
  const companionChoices = customize.getByRole('region', { name: 'Companion sheets' })
  await companionChoices.getByRole('checkbox', { name: /^Sable/ }).uncheck()
  await expect(companionChoices.getByRole('checkbox', { name: /^Pebble/ })).toBeChecked()
  await customize.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Generate preview' }).click()
  await expect(page.getByRole('button', { name: 'Regenerate' })).toBeEnabled({ timeout: 30_000 })
  const customDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF' }).click()
  const customPath = testInfo.outputPath('2014-companion-selected.pdf')
  await (await customDownload).saveAs(customPath)
  const customForm = (await PDFDocument.load(fs.readFileSync(customPath))).getForm()
  expect(customForm.getTextField('P4.AScomp.Comp.Desc.Name').getText()).toBe('Pebble')
  expect(customForm.getTextField('P4.AScomp.Comp.Use.HP.Max').getText()).toBe('11')
  expect(customForm.getFieldMaybe('Companion2__P4.AScomp.Comp.Desc.Name')).toBeUndefined()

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
  expect(officialForm.getTextField('Companion2__Attacks.3').getText()).toContain('Hooked Talons')
  expect(officialForm.getTextField('Companion2__Attacks.3').getText()).toContain('Dust Burst')
  expect(officialForm.getTextField('Companion2__Attacks.3').getText()).toContain('Multiattack')
  expect(officialForm.getTextField('Companion2__Feats & Traits').getText()).toContain('Watchful')
  expect(officialForm.getTextField('Companion2__Feats & Traits').getText()).toContain(
    'Pack Tactics',
  )
  expect(officialForm.getTextField('Companion2__Feats & Traits').getText()).not.toContain(
    'Keen Hearing and Sight',
  )
  expect(officialForm.getTextField('Companion2__passive wisdom (perception)').getText()).toBe('15')
  expect(officialForm.getTextField('Companion2__saves number.1').getText()).toBe('+5')
  expect(officialForm.getCheckBox('Companion2__saves.1').isChecked()).toBe(true)
  expect(officialForm.getCheckBox('Companion2__irv.2.7.1').isChecked()).toBe(true)
  expect(officialForm.getTextField('Companion2__Attacks.0.0.2').getText()).toBe('1 slashing')
  expect(officialForm.getTextField('Companion2__AC').getText()).toBe('12')
  expect(officialForm.getTextField('Companion2__MAX HP').getText()).toBe('11')
  expect(officialForm.getTextField('Companion2__current hit points').getText()).toBe('7')
  expect(officialForm.getTextField('Companion2__temporary hit points').getText()).toBe('3')
  expect(officialForm.getTextField('Companion2__personality').getText()).toBe(
    'Companion type: Pet\n\nMade from river stones.',
  )
  expect(officialForm.getTextField('P5.ASnotes.Notes.Left')).toBeDefined()

  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await editorNav.getByRole('link', { name: 'Companions', exact: true }).click()
  await page.setViewportSize({ width: 610, height: 800 })
  const [gridBox, addBox] = await Promise.all([roster.boundingBox(), addCompanion.boundingBox()])
  expect(gridBox!.width).toBeGreaterThan(addBox!.width)
  expect(Math.abs(addBox!.x - gridBox!.x - (gridBox!.width - addBox!.width) / 2)).toBeLessThan(1)
  await page.setViewportSize({ width: 460, height: 760 })
  await expect(roster).toBeVisible()
  await expect(sheet).toBeHidden()
  await page.getByRole('tab', { name: 'Details', exact: true }).click()
  await expect(sheet).toBeVisible()
  await expect(roster).toBeHidden()
  await expect(addCompanion).toBeHidden()
  await expect(sheet.getByRole('heading', { name: 'Actions', exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Roster', exact: true }).click()
  await expect(roster).toBeVisible()
  await expect(addCompanion).toBeVisible()
  await roster.getByRole('button', { name: 'Pebble Pet', exact: true }).press('Enter')
  await expect(sheet.getByRole('heading', { name: 'Pebble', exact: true })).toBeFocused()
  await page.getByRole('tab', { name: 'Roster', exact: true }).click()
  const deletePebble = roster.getByRole('button', { name: 'Delete Pebble', exact: true })
  await expect(roster.getByRole('button', { name: 'Delete Sable', exact: true })).toHaveCount(1)
  await deletePebble.press('Enter')
  const removeDialog = page.getByRole('alertdialog', { name: 'Remove Pebble?' })
  await removeDialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(deletePebble).toBeFocused()
  await deletePebble.press('Enter')
  await removeDialog.getByRole('button', { name: 'Remove companion' }).click()
  await expect(
    roster.getByRole('button', { name: 'Sable Primal Companion', exact: true }),
  ).toBeVisible()
  await expect(addCompanion).toBeFocused()
  await editCard('Sable').press('Enter')
  await editName.clear()
  await nextStep('Stats')
  await statSection('Defenses & notes').click()
  await expect(editNotes).toHaveValue('Waits by the old oak.')
  await editNotes.clear()
  await nextStep('Actions & Traits')
  await finishEdit('Beast of the Land')
  await page.getByRole('tab', { name: 'Details', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Beast of the Land', exact: true })).toBeVisible()
  await expect(sheet.getByText('Waits by the old oak.', { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect.poll(persistedDetails).toEqual([{ isProfile: true }])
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
  const previousCompanionTag = overviewCompanions.getByRole('button', {
    name: 'Beast of the Land, Primal Companion',
    exact: true,
  })
  await expect(previousCompanionTag).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 1040 })
  await manageCompanions.click()
  await roster.getByRole('button', { name: 'Delete Beast of the Land', exact: true }).press('Enter')
  const removeEarned = page.getByRole('alertdialog', { name: 'Remove Beast of the Land?' })
  await expect(removeEarned).toContainText('dependent choices')
  await removeEarned.getByRole('button', { name: 'Remove companion', exact: true }).click()
  await expect(
    roster.getByRole('button', { name: 'Beast of the Land Primal Companion', exact: true }),
  ).toHaveCount(0)
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect
    .poll(async () => (await savedCharacter())?.classChoiceSelections ?? [])
    .toEqual((character.classChoiceSelections ?? []).filter((row) => row.choiceId !== choice.id))
  expect((await savedCharacter())?.optionalClassFeatureAdoptions).toEqual(
    character.optionalClassFeatureAdoptions,
  )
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
  await expect(drakePreview).toContainText('Creature • FTD')
  await expect(drakePreview).toContainText('Max HP')
  await expect(drakePreview.getByText('Saving Throws', { exact: true })).toHaveCount(1)
  await expect(drakePreview.getByRole('table')).toHaveCount(0)
  await expect(page).toHaveURL(/\/build\/overview$/)
  await page.screenshot({
    path: testInfo.outputPath('drake-overview-popover.png'),
    animations: 'disabled',
  })
  await manageCompanions.click()
  await expect(drakePreview).toBeHidden()
  await overviewLink.click()
  await companionOverviewTab.click()
  await overviewCompanions
    .getByRole('button', { name: 'River Wren, Familiar', exact: true })
    .hover()
  const familiarPreview = page.getByRole('dialog', { name: 'River Wren preview', exact: true })
  await expect(familiarPreview).toContainText(travelerNotes)
  await expect(familiarPreview.getByRole('button', { name: 'Light', exact: true })).toHaveCount(0)
  await manageCompanions.click()
  const drakeHeading = sheet.getByRole('heading', { name: 'Drake Companion', exact: true })
  await expect(drakeHeading).toBeVisible()
  const drakeCard = roster.getByRole('button', { name: 'Drake Companion', exact: true })
  const familiarCard = roster.getByRole('button', { name: 'River Wren Familiar', exact: true })
  await expect(drakeCard.locator('.companion-roster-card-source')).toHaveText('Drake Companion')
  await expect(drakeCard.locator('img')).toHaveAttribute('src', /\/drake\.webp$/)
  await expect(familiarCard.locator('img')).toHaveAttribute('src', /\/placeholder\.webp$/)
  const legacyCard = roster.getByRole('button', { name: 'Ash Companion', exact: true })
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
  await familiarCard.click()
  await expect(sheet.getByRole('heading', { name: 'River Wren', exact: true })).toBeVisible()
  await expect(sheet.getByLabel('Ability scores')).toBeVisible()
  const wrenDetails = (await sheet.textContent()) ?? ''
  await editCard('River Wren').press('Enter')
  await expect(
    coverPicker
      .getByRole('region', { name: 'Details preview' })
      .getByRole('article', { name: 'Companion sheet' }),
  ).toHaveText(wrenDetails)
  await coverPicker.getByRole('button', { name: 'Horse', exact: true }).click()
  await coverPicker.getByRole('button', { name: 'Adjust cover' }).click()
  await expect(coverPicker.getByRole('img', { name: 'Selected companion cover' })).toHaveAttribute(
    'src',
    /\/horse\.webp$/,
  )
  await nextStep('Stats')
  await nextStep('Actions & Traits')
  await finishEdit('River Wren')
  await expect(familiarCard.locator('img')).toHaveAttribute('src', /\/horse\.webp$/)
  await editCard('Drake Companion').press('Enter')
  await expect(coverPicker.getByRole('combobox', { name: 'Companion type' })).toHaveCount(0)
  await expect(
    roster.getByRole('button', {
      name: 'Delete Drake Companion',
      exact: true,
      includeHidden: true,
    }),
  ).toHaveCount(0)
  await coverPicker.getByRole('button', { name: 'Steel defender', exact: true }).click()
  await nextStep('Stats')
  await expect(earnedAC).toHaveValue('16')
  await earnedAC.fill('18')
  await nextStep('Actions & Traits')
  await filterCompanionRules(coverPicker, 'Reactions')
  const infusedStrikes = coverPicker.getByRole('group', {
    name: 'Preset reaction: Infused Strikes',
  })
  await infusedStrikes.getByRole('textbox', { name: 'Reaction name' }).fill('Infused Strike')
  await finishEdit('Drake Companion')
  await expect(drakeCard.locator('img')).toHaveAttribute('src', /\/defender\.webp$/)
  await editCard('Drake Companion').press('Enter')
  await page.screenshot({
    path: testInfo.outputPath('companion-card-edit.png'),
    animations: 'disabled',
  })
  await coverPicker.getByRole('button', { name: 'Drake', exact: true }).click()
  const drakeDraft = coverPicker.getByRole('region', { name: 'Details preview' })
  await expect(
    drakeDraft.getByText('Armor class', { exact: true }).locator('..').locator('dd'),
  ).toHaveText(/18/)
  await expect(drakeDraft.getByText('Infused Strike', { exact: true })).toBeVisible()
  await nextStep('Stats')
  await coverPicker.getByRole('button', { name: 'Reset Armor Class', exact: true }).click()
  await expect(earnedAC).toHaveValue('16')
  await nextStep('Actions & Traits')
  await filterCompanionRules(coverPicker, 'Reactions')
  await infusedStrikes.getByRole('button', { name: 'Restore source', exact: true }).click()
  await expect(infusedStrikes.getByRole('textbox', { name: 'Reaction name' })).toHaveValue(
    'Infused Strikes',
  )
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
  await expect(drakeCard.locator('img')).toHaveAttribute('src', /\/drake\.webp$/)
  await legacyCard.click()
  await expect(sheet.getByRole('heading', { name: 'Equipment' })).toBeVisible()
  await expect(sheet).toContainText(/chain shirt/i)
  await editCard('Ash').press('Enter')
  await expect(coverPicker.getByRole('combobox', { name: 'Companion type' })).toHaveText(
    'Select a type',
  )
  await expect(editStatBlock).toHaveText('Guard · SRD 5.2.1')
  await editStatBlock.click()
  await statBlockList.getByRole('option', { name: 'No preset', exact: true }).click()
  await expect(editStatBlock).toHaveText('No preset')
  await coverPicker.getByRole('button', { name: 'Cancel', exact: true }).click()
  await editCard('Ash').press('Enter')
  await editRole('NPC Companion')
  await expect(editStatBlock).toHaveText('Guard · SRD 5.2.1')
  await chooseStatBlock(editStatBlock, 'Guard', 'Guard · SRD 5.1')
  const legacyCaption = coverPicker.locator('[data-slot="companion-header-caption"]')
  await expect(legacyCaption).toHaveText('NPC Companion · Guard · 2014')
  const legacyPreview = coverPicker.getByRole('region', { name: 'Details preview' })
  const guardArmor = legacyPreview.getByText('Armor class', { exact: true }).locator('..')
  await expect(guardArmor.getByRole('button', { name: 'chain shirt', exact: true })).toBeVisible()
  await expect(guardArmor.getByRole('button', { name: 'shield', exact: true })).toBeVisible()
  await chooseStatBlock(editStatBlock, 'Guard', 'Guard · SRD 5.2.1')
  await expect(legacyCaption).toHaveText('NPC Companion · Guard · 2024')
  await coverPicker.getByRole('button', { name: 'Traveler', exact: true }).click()
  await nextStep('Stats')
  await statSection('Defenses & notes').click()
  await editNotes.fill('Travels quietly.')
  await nextStep('Actions & Traits')
  await finishEdit('Ash')
  await expect(sheet.getByText('Travels quietly.')).toBeVisible()
  const npcCard = roster.getByRole('button', { name: 'Ash NPC Companion', exact: true })
  await expect(npcCard.locator('img')).toHaveAttribute('src', /\/human\.webp$/)
  await expect(npcCard.locator('img')).toHaveCSS('transform', 'matrix(1.25, 0, 0, 1.25, 0, 0)')
  await expect(sheet).toContainText('Spear')
  await editCard('Ash').press('Enter')
  await coverPicker.getByRole('button', { name: 'Dog', exact: true }).click()
  await nextStep('Stats')
  await nextStep('Actions & Traits')
  await finishEdit('Ash')
  await expect(npcCard.locator('img')).toHaveAttribute('src', /\/dog\.webp$/)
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

test('scrolls revised companion presets on first open and preserves a saved legacy printing', async ({
  page,
}) => {
  const previous = {
    id: '255acb48-e1a2-4346-8e8b-81b56f6d5606',
    name: 'Captain Finch',
    companionType: 'follower',
    size: 'M',
    bestiary: { name: 'Pirate Captain', source: 'GoS' },
    rulesBasis: '2014',
    statistics: { ruleset: '2014', currentHp: 19 },
    maxHp: 31,
  } as const
  const character = makeCharacterFixture({
    name: 'Revised companion keeper',
    originSystem: '2024',
    allowedSources: ['XPHB', 'GoS', 'MPMM'],
    customCompanions: [previous],
  })
  const sourcePath = 'e2e-companion-preset-scroll'
  await page.goto('/')
  await seedAppState(page, {
    sourcePath,
    characters: [character],
    gameData: makeGameDataFixture({
      creatures: [
        ...Array.from({ length: 220 }, (_, index) => ({
          name: `Test Beast ${String(index).padStart(3, '0')}`,
          source: 'XMM',
          type: 'beast',
          size: ['T'],
          cr: '0',
        })),
        { ...previous.bestiary, type: 'humanoid', reprintedAs: ['Pirate Captain|XMM'] },
        { name: 'Pirate Captain', source: 'XMM', type: 'humanoid' },
        { name: 'Abjurer Wizard', source: 'MPMM', type: 'humanoid' },
      ],
    }),
  })
  await page.reload()
  await ensureStartupPromptResolved(page, sourcePath)
  await openCharacterFromHome(page, character.name)
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: 'Companions', exact: true }).click()
  await page.getByRole('button', { name: 'Add companion', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Add companion' })
  await expect(setup.getByRole('combobox', { name: 'Ruleset' })).toHaveCount(0)

  await setup.getByRole('button', { name: 'About companion type' }).hover()
  await expect(page.getByRole('tooltip')).toContainText('Steel Defender')
  const presetHelp = setup.getByRole('button', { name: 'About preset' })
  await presetHelp.focus()
  await expect(presetHelp).toHaveAccessibleDescription(
    'Presets fill in a creature’s stats, traits, and actions.',
  )
  await setup.getByRole('combobox', { name: 'Companion type' }).click()
  await page.getByRole('option', { name: 'Pet', exact: true }).click()
  const preset = setup.getByRole('button', { name: 'Preset', exact: true })
  await preset.click()
  await expect(page.getByRole('radio', { name: 'Recommended', exact: true })).toBeChecked()
  const list = page.getByRole('listbox', { name: 'Available presets' })
  const firstPreset = list.getByRole('option', { name: 'No preset', exact: true })
  await expect(firstPreset).toBeInViewport()
  expect(Number(await firstPreset.getAttribute('aria-setsize'))).toBeGreaterThan(200)
  await list.hover()
  await page.mouse.wheel(0, 1700)
  await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBeGreaterThan(1400)
  await expect
    .poll(() =>
      list.getByRole('option').evaluateAll(
        (rows) =>
          rows.filter((row) => {
            const viewport = row.closest('[role=listbox]')?.getBoundingClientRect()
            const bounds = row.getBoundingClientRect()
            return viewport && bounds.bottom > viewport.top && bounds.top < viewport.bottom
          }).length,
      ),
    )
    .toBeGreaterThan(3)

  const search = page.getByRole('combobox', { name: 'Search presets' })
  await search.press('ArrowUp')
  await expect(list.getByRole('option', { name: 'Wolf · SRD 5.2.1', exact: true })).toBeInViewport()
  await search.press('Enter')
  await expect(preset).toHaveText('Wolf · SRD 5.2.1')
  await preset.click()
  await search.fill('Cat')
  await expect(list.getByRole('option', { name: 'Cat · SRD 5.2.1', exact: true })).toBeInViewport()
  await search.press('Escape')
  await setup.getByRole('button', { name: 'Cancel', exact: true }).click()

  await page.getByRole('button', { name: 'Edit Captain Finch', exact: true }).press('Enter')
  const edit = page.getByRole('dialog', { name: 'Edit Captain Finch' })
  await expect(edit.getByRole('combobox', { name: 'Ruleset' })).toHaveCount(0)
  const editPreset = edit.getByRole('button', { name: 'Preset', exact: true })
  await expect(editPreset).toHaveText('Pirate Captain · GoS')
  await editPreset.click()
  await search.fill('Pirate Captain')
  await expect(
    list.getByRole('option', { name: 'Pirate Captain · XMM', exact: true }),
  ).toBeInViewport()
  await expect(list.getByRole('option', { name: 'Pirate Captain · GoS', exact: true })).toHaveCount(
    0,
  )
  await page.getByRole('radio', { name: 'All creatures', exact: true }).click()
  await expect(
    list.getByRole('option', { name: 'Pirate Captain · GoS', exact: true }),
  ).toBeInViewport()
  await page.getByRole('radio', { name: 'Recommended', exact: true }).click()
  await search.fill('Abjurer Wizard')
  await expect(
    list.getByRole('option', { name: 'Abjurer Wizard · MPMM', exact: true }),
  ).toBeInViewport()
  await search.press('Escape')
  await expect(editPreset).toHaveText('Pirate Captain · GoS')
  await edit.getByRole('textbox', { name: 'Name', exact: true }).fill('Captain Finch Jr.')
  for (const name of ['Next', 'Next', 'Done']) {
    await edit.getByRole('button', { name, exact: true }).click()
  }
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const persisted = (await readPersistedCharacters(page))
    .map((row) => characterPersistenceSchema.parse(row))
    .find(({ id }) => id === character.id)
  expect(persisted?.customCompanions?.[0]).toMatchObject({ ...previous, name: 'Captain Finch Jr.' })
})

test('edits, removes, and restores the Abjurer Wizard spellcasting action', async ({ page }) => {
  const file = 'data/bestiary/bestiary-mpmm.json'
  const spellFiles = ['data/spells/spells-phb.json', 'data/spells/spells-xphb.json']
  test.skip(
    ![file, ...spellFiles].every((path) => fs.existsSync(path)),
    'Requires the external catalog',
  )
  const { monster } = JSON.parse(fs.readFileSync(file, 'utf8')) as { monster: Creature5e[] }
  const abjurer = monster.find(({ name, source }) => name === 'Abjurer Wizard' && source === 'MPMM')
  if (!abjurer) throw new Error('Missing Abjurer Wizard|MPMM in the configured catalog')
  const spells = spellFiles
    .flatMap((path) => (JSON.parse(fs.readFileSync(path, 'utf8')) as { spell: Spell5e[] }).spell)
    .filter(({ name }) => name === 'Mage Hand')
  expect(spells.map(({ source }) => source)).toEqual(['PHB', 'XPHB'])
  const character = makeCharacterFixture({
    name: 'Spellcasting companion keeper',
    originSystem: '2024',
    allowedSources: ['XPHB', 'MPMM'],
    customCompanions: [
      {
        id: '255acb48-e1a2-4346-8e8b-81b56f6d5606',
        name: 'Basil',
        companionType: 'follower',
        size: 'M',
        bestiary: { name: abjurer.name, source: abjurer.source },
      },
    ],
  })
  const sourcePath = 'e2e-companion-spellcasting'
  await page.goto('/')
  await seedAppState(page, {
    sourcePath,
    characters: [character],
    gameData: makeGameDataFixture({ creatures: [abjurer], spells }),
  })
  await page.reload()
  await ensureStartupPromptResolved(page, sourcePath)
  await openCharacterFromHome(page, character.name)
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: 'Companions', exact: true }).click()

  const setup = page.getByRole('dialog', { name: 'Edit Basil' })
  const sheet = page.getByRole('article', { name: 'Companion sheet' })
  const editRules = async () => {
    await page.getByRole('button', { name: 'Edit Basil', exact: true }).press('Enter')
    for (const step of ['Next', 'Next']) {
      await setup.getByRole('button', { name: step, exact: true }).click()
    }
  }
  await editRules()
  const ruleRail = setup.getByRole('navigation', { name: 'Companion rules' })
  await expect(ruleRail.getByRole('region', { name: 'Actions', exact: true })).toBeVisible()
  await expect(ruleRail.getByRole('region', { name: 'Reactions', exact: true })).toBeVisible()
  await filterCompanionRules(setup, 'Reactions')
  const ward = setup.getByRole('button', { name: /^Arcane Ward/ })
  const reactionName = setup.getByRole('textbox', { name: 'Reaction name', exact: true })
  const reactionTemplate = setup.getByRole('combobox', { name: 'Reaction template', exact: true })
  const rulePreview = setup.getByRole('region', { name: 'Rule preview' })
  await expect(ward).toHaveText('Arcane WardAbjurer Wizard source')
  await expect(reactionName).toHaveValue('Arcane Ward')
  await expect(reactionTemplate).toHaveText('Arcane Ward · Abjurer Wizard')
  await expect(rulePreview).toContainText('Recharge 4-6')
  await reactionName.fill('Greater')
  await reactionName.press('End')
  await reactionName.pressSequentially(' Arcane Ward')
  await expect(reactionName).toHaveValue('Greater Arcane Ward')
  await expect(rulePreview).toContainText('Greater Arcane Ward')
  await reactionName.fill('Renamed Ward {@recharge 4}')
  await expect(reactionName).toHaveValue('Renamed Ward')
  await expect(rulePreview.getByText('(Recharge 4-6)', { exact: true })).toHaveCount(1)
  await setup.getByRole('button', { name: 'Restore source', exact: true }).click()
  await expect(reactionName).toHaveValue('Arcane Ward')
  await addCompanionRule(setup, 'Reaction')
  await reactionTemplate.click()
  await page.getByRole('option', { name: 'Arcane Ward · Abjurer Wizard', exact: true }).click()
  await expect(reactionName).toHaveValue('Arcane Ward')
  await expect(rulePreview).toContainText('Recharge 4-6')
  await setup.getByRole('button', { name: 'Remove Arcane Ward', exact: true }).click()
  await expect(ward).toHaveCount(1)
  await reactionName.fill('Renamed Ward {@recharge 4}')
  await filterCompanionRules(setup, 'Traits')
  await expect(setup.getByRole('button', { name: /^Spellcasting/ })).toHaveCount(0)
  await filterCompanionRules(setup, 'Actions')
  await setup.getByRole('button', { name: /^Spellcasting/ }).click()
  await expect(setup.getByRole('textbox', { name: 'Action name' })).toBeFocused()
  const description = setup.getByRole('textbox', { name: 'Description' })
  const authoredTags = /\{@spell mage hand\}[\s\S]*\{@spell wall of force\}/
  await expect(description).toHaveValue(authoredTags)
  const mageHand = page.getByRole('dialog', { name: 'Mage Hand preview', exact: true })
  await setup
    .getByRole('region', { name: 'Rule preview' })
    .getByRole('button', { name: 'mage hand', exact: true })
    .press('Enter')
  await expect(mageHand.getByRole('button', { name: 'Unpin tooltip' })).toBeFocused()
  await expect(mageHand).toContainText('Casting Time:')
  await expect(mageHand).toContainText('PHB p. 256')
  await page.keyboard.press('Escape')
  await expect(mageHand).toBeHidden()
  await setup.getByRole('textbox', { name: 'Action name' }).fill('Abjuration')
  await setup.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(sheet.getByText('Abjuration', { exact: true })).toBeVisible()
  await expect(sheet.locator('[data-hover-name="wall of force"]')).toBeVisible()
  await sheet.getByRole('button', { name: 'mage hand', exact: true }).press('Enter')
  await expect(mageHand).toContainText('PHB p. 256')
  await page.keyboard.press('Escape')
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const saved = (await readPersistedCharacters(page))
    .map((row) => characterPersistenceSchema.parse(row))
    .find(({ id }) => id === character.id)
  expect(saved?.customCompanions?.[0].rules?.actions?.edits).toEqual([
    {
      originalName: 'Spellcasting',
      replacement: { name: 'Abjuration' },
      sourceKey: expect.stringMatching(/^spell:/),
    },
  ])

  expect(saved?.customCompanions?.[0].rules?.reactions?.edits).toEqual([
    {
      originalName: 'Arcane Ward {@recharge 4}',
      replacement: { name: 'Renamed Ward {@recharge 4}' },
    },
  ])
  await editRules()
  await filterCompanionRules(setup, 'Reactions')
  await expect(reactionName).toHaveValue('Renamed Ward')
  await expect(rulePreview.getByText('(Recharge 4-6)', { exact: true })).toHaveCount(1)
  await filterCompanionRules(setup, 'Actions')
  await setup.getByRole('button', { name: /^Abjuration/ }).click()
  await setup.getByRole('button', { name: 'Remove Abjuration', exact: true }).click()
  await setup.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(sheet.getByText('wall of force', { exact: true })).toHaveCount(0)
  await editRules()
  await setup.getByText('Removed rules', { exact: true }).click()
  await setup.getByRole('button', { name: 'Restore Spellcasting', exact: true }).click()
  const actionName = setup.getByRole('textbox', { name: 'Action name' })
  await expect(actionName).toBeFocused()
  await expect(actionName).toHaveValue('Spellcasting')
  await expect(description).toHaveValue(authoredTags)
  await setup.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(sheet.getByText('Spellcasting', { exact: true })).toBeVisible()

  await page.getByRole('link', { name: /^Overview\b/ }).click()
  await page.getByRole('tab', { name: 'Companions', exact: true }).click()
  await page.getByRole('button', { name: 'Basil, NPC Companion', exact: true }).press('Enter')
  const basil = page.getByRole('dialog', { name: 'Basil preview', exact: true })
  await basil.getByRole('button', { name: 'mage hand', exact: true }).press('Enter')
  await expect(mageHand).toContainText('PHB p. 256')
})

test('checks mount size without blocking save and archives only actual size edits', async ({
  page,
}) => {
  const file = 'data/bestiary/bestiary-mm.json'
  test.skip(!fs.existsSync(file), 'Requires the external Bestiary')
  const { monster } = JSON.parse(fs.readFileSync(file, 'utf8')) as { monster: Creature5e[] }
  const bloodHawk = monster.find(({ name, source }) => name === 'Blood Hawk' && source === 'MM')
  if (!bloodHawk) throw new Error('Missing Blood Hawk|MM in the configured catalog')
  const bestiary = { name: bloodHawk.name, source: bloodHawk.source }
  const id = '8d3ee562-5bb3-4572-93b5-1ef1d7a0ab88'
  const character = makeCharacterFixture({
    name: 'Stat block form edits',
    allowedSources: ['PHB', 'MM'],
    raceSize: 'M',
    customCompanions: [{ id, name: 'Scout', companionType: 'mount', size: 'S', bestiary }],
  })
  const sourcePath = 'e2e-companion-stat-block-forms'
  const openRoster = async () => {
    await openCharacterFromHome(page, character.name)
    await page.getByRole('button', { name: 'Editor', exact: true }).click()
    await page.getByRole('link', { name: 'Companions', exact: true }).click()
  }
  const editor = page.getByRole('dialog', { name: 'Edit Scout' })
  const field = editor.getByRole('button', { name: 'Preset', exact: true })
  const choose = async (name: string, source = 'SRD 5.1') => {
    await page.getByRole('button', { name: 'Edit Scout', exact: true }).press('Enter')
    await field.click()
    await expect(page.getByRole('radio', { name: 'Recommended', exact: true })).toBeChecked()
    await expect(page.getByRole('radio', { name: 'Compatible', exact: true })).toHaveCount(0)
    if (source === 'MM') {
      await expect(
        page.getByRole('option', { name: `${name} · ${source}`, exact: true }),
      ).toHaveCount(0)
    }
    await page.getByRole('radio', { name: 'All creatures', exact: true }).click()
    await page.getByRole('combobox', { name: 'Search presets' }).fill(name)
    await page.getByRole('option', { name: `${name} · ${source}`, exact: true }).click()
    await editor.getByRole('button', { name: 'Next', exact: true }).click()
  }
  const save = async () => {
    await editor.getByRole('button', { name: 'Next', exact: true }).click()
    await editor.getByRole('button', { name: 'Done', exact: true }).click()
    await page.getByRole('button', { name: 'Save character', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Save character', exact: true })).toBeDisabled()
    const saved = (await readPersistedCharacters(page)).map((row) =>
      characterPersistenceSchema.parse(row),
    )
    return saved.find(({ id }) => id === character.id)?.customCompanions?.[0]
  }
  await page.goto('/')
  await seedAppState(page, {
    sourcePath,
    characters: [character],
    gameData: makeGameDataFixture({ creatures: [bloodHawk] }),
  })
  await page.reload()
  await ensureStartupPromptResolved(page, sourcePath)
  await openRoster()
  const sheet = page.getByRole('article', { name: 'Companion sheet' })
  await expect(sheet.getByRole('status')).toContainText(
    'This mount is Small and the rider is Medium',
  )
  await choose('Riding Horse')
  const size = editor.getByRole('combobox', { name: 'Size' })
  await expect(size).toHaveText('Large')
  await expect(editor.getByText('Mount size warning')).toHaveCount(0)
  const liveWarning = editor.locator('[data-slot="companion-mount-warning"]')
  await expect(liveWarning).toBeEmpty()
  await liveWarning.evaluate((element) => {
    element.dataset.observed = 'true'
  })
  await size.click()
  await page.getByRole('option', { name: 'Medium', exact: true }).click()
  await expect(editor.getByRole('status').filter({ hasText: 'Mount size warning' })).toContainText(
    'This mount is Medium and the rider is Medium',
  )
  await expect(liveWarning).toHaveAttribute('data-observed', 'true')
  const rider = await save()
  expect(rider).toMatchObject({ preset: '2014:riding-horse', size: 'M' })
  expect(rider?.formEdits).toBeUndefined()
  await expect(sheet.getByRole('status')).toContainText(
    'This mount is Medium and the rider is Medium',
  )
  await page.goto('/')
  await page.reload()
  await openRoster()
  await choose('Blood Hawk', 'MM')
  const hawk = await save()
  expect(hawk).toMatchObject({ bestiary, size: 'S' })
  expect(hawk?.formEdits).toEqual({ 'preset:2014:riding-horse': { size: 'M' } })
  await choose('Riding Horse')
  await expect(size).toHaveText('Medium')
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click()
  const savedCharacter = (await readPersistedCharacters(page))
    .map((row) => characterPersistenceSchema.parse(row))
    .find(({ id }) => id === character.id)
  if (!savedCharacter?.customCompanions?.[0]) throw new Error('Missing saved rider')
  const legacyStatistics = {
    ownerScaling: { maxHp: 'character-level' },
    spellcastingText: 'A previously saved note for the hawk.',
  } as const
  await page.goto('/')
  await seedAppState(page, {
    sourcePath,
    characters: [
      {
        ...savedCharacter,
        raceSize: 'T',
        customCompanions: [{ ...savedCharacter.customCompanions[0], statistics: legacyStatistics }],
      },
    ],
    gameData: makeGameDataFixture({ creatures: [bloodHawk] }),
  })
  await page.reload()
  await openRoster()
  await expect(sheet.getByRole('heading', { name: 'Scout', exact: true })).toBeVisible()
  await expect(sheet.getByText('Mount size warning')).toHaveCount(0)
  await choose('Riding Horse')
  await expect(size).toHaveText('Medium')
  const restored = await save()
  expect(restored?.statistics).toBeUndefined()
  expect(restored?.formEdits?.['bestiary:["blood hawk","mm"]']?.statistics).toEqual(
    legacyStatistics,
  )
})

test('saves a Wild Companion form and prints a frozen saved-character Simulacrum', async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000)
  const required = [
    'class/class-druid.json',
    'class/class-wizard.json',
    'class/class-fighter.json',
    'spells/spells-xphb.json',
    'spells/spells-au.json',
    'generated/gendata-spell-source-lookup.json',
    'bestiary/bestiary-xmm.json',
    'bestiary/bestiary-xphb.json',
    'bestiary/bestiary-au.json',
    'races.json',
  ]
  test.skip(
    !required.every((path) => fs.existsSync(`data/${path}`)),
    'Requires 5etools source declarations',
  )
  const read = (file: string) => JSON.parse(fs.readFileSync(`data/${file}`, 'utf8'))
  const classLayers = required
    .filter((path) => path.startsWith('class/'))
    .map((file) => {
      const parsed = parseClassDocument(read(file), file)
      return makeGameDataFixture({
        classes: parsed.classes as Class5e[],
        classFeatures: parsed.classFeatures as ClassFeature[],
        optionalClassFeatureSources: parsed.optionalClassFeatureSources,
        classCastingSources: parsed.classCastingSources,
      })
    })
  const spellNames = ['Find Familiar', 'Simulacrum', 'Summon Beast', 'Summon Fey', 'Create Undead']
  const spells = parseSpells(
    [
      ...read('spells/spells-xphb.json').spell.filter(({ name }: Spell5e) =>
        spellNames.includes(name),
      ),
      ...read('spells/spells-au.json').spell.filter(
        ({ name }: Spell5e) => name === 'Battle Familiar',
      ),
    ],
    { sourceLookup: read('generated/gendata-spell-source-lookup.json') },
  ) as Spell5e[]
  const gameData = composeGameDataLayers([
    ...classLayers,
    makeGameDataFixture({
      spells,
      races: read('races.json').race.filter(
        ({ name, source }: Race5e) =>
          (name === 'Human' && source === 'XPHB') || (name === 'Fairy' && source === 'MPMM'),
      ),
      creatures: [
        ...read('bestiary/bestiary-xmm.json').monster.filter(({ name }: Creature5e) =>
          ['Octopus', 'Owl', 'Ghoul', 'Wight'].includes(name),
        ),
        ...read('bestiary/bestiary-xphb.json').monster.filter(
          ({ name }: Creature5e) => name === 'Bestial Spirit',
        ),
        ...read('bestiary/bestiary-au.json').monster.filter(
          ({ name }: Creature5e) => name === 'Battle Familiar',
        ),
      ],
    }),
  ])
  const saved = makeCharacterFixture()
  const wizard = {
    name: 'Wizard',
    source: 'XPHB',
    levels: 13,
    subclass: 'Illusionist',
    subclassSource: 'XPHB',
  }
  const lookups = buildGameDataLookups(gameData)
  const catalogs = buildClassChoiceFeatureCatalogs(gameData)
  const caster = authorManagedClassSpellFixture(
    makeCharacterFixture({
      id: 'spell-companion-caster',
      name: 'Nature and Illusion',
      originSystem: '2024',
      allowedSources: ['XPHB', 'XMM', 'AU'],
      raceSource: 'XPHB',
      classProgression: [wizard, { name: 'Druid', source: 'XPHB', levels: 3 }],
    }),
    {
      data: gameData,
      spells,
      context: { catalogs, spellsByKey: lookups.spellsByKey },
      lookups: {
        ...lookups,
        classChoiceClasses: gameData.classes,
        classChoiceFeatureCatalogs: catalogs,
      },
    },
    [
      {
        owner: wizard,
        domain: 'class-spellbook',
        gain: 1,
        targets: [{ name: 'Find Familiar', source: 'XPHB' }],
      },
      {
        owner: wizard,
        domain: 'class-spellbook',
        gain: 3,
        targets: [{ name: 'Battle Familiar', source: 'AU', prepare: true }],
      },
      {
        owner: wizard,
        domain: 'class-spellbook',
        gain: 13,
        targets: [{ name: 'Simulacrum', source: 'XPHB', prepare: true }],
      },
      {
        owner: wizard,
        domain: 'class-spellbook',
        gain: 11,
        targets: [{ name: 'Create Undead', source: 'XPHB', prepare: true }],
      },
    ],
    [{ profileId: 'class:Druid|XPHB', reference: 'Summon Beast|XPHB' }],
  )
  const subject = characterPersistenceSchema.parse(
    makeCharacterFixture({
      id: 'spell-companion-subject',
      name: 'Cairn',
      originSystem: '2024',
      allowedSources: ['XPHB'],
      raceSource: 'XPHB',
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 9 }],
      abilityScores: { ...saved.abilityScores, strength: 18 },
      proficiencies: { ...saved.proficiencies, savingThrows: ['strength', 'constitution'] },
      maxHitPointsOverride: 77,
      manualActions: [
        {
          id: 'cairn-sand-throw',
          name: 'Sand Throw',
          kind: 'bonus-action',
          description: 'The target has {@condition blinded|XPHB}.',
          source: { kind: 'manual', name: 'Sand Throw' },
          active: true,
          attackBonus: 8,
          range: '10 ft.',
          damage: [{ dice: '1d4', bonus: 4, damageType: 'bludgeoning' }],
        },
      ],
    }),
  )
  const ineligible = characterPersistenceSchema.parse(
    makeCharacterFixture({
      id: 'spell-companion-fey',
      name: 'Rejected Fairy',
      originSystem: '2024',
      race: 'Fairy',
      raceSource: 'MPMM',
      allowedSources: ['XPHB', 'MPMM'],
    }),
  )
  const sourcePath = 'e2e-pdf-companion-spell-forms'
  const openRoster = async () => {
    await openCharacterFromHome(page, caster.name)
    await page.getByRole('button', { name: 'Editor', exact: true }).click()
    await page.getByRole('link', { name: 'Companions', exact: true }).click()
  }
  await page.goto('/')
  await seedAppState(page, {
    sourcePath,
    characters: [caster, subject, ineligible],
    gameData: { ...gameData, lookups: undefined },
  })
  await page.reload()
  await ensureStartupPromptResolved(page, sourcePath)
  await openCharacterFromHome(page, caster.name)
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: /^Overview\b/ }).click()
  const attention = page.getByTestId('overview-attention')
  await attention.getByRole('button', { name: /^View all / }).click()
  const setupActions = page.getByRole('dialog', { name: 'Character setup' })
  const suggestion = setupActions.getByRole('link', { name: /^Add a companion from Find Familiar/ })
  await expect(suggestion).toContainText('Suggestion')
  await expect(suggestion.locator('..')).not.toHaveAttribute('data-required', 'true')
  await expect(
    setupActions.getByRole('link', { name: /^Add a companion from Simulacrum/ }),
  ).toContainText('Suggestion')
  await expect(page.getByRole('link', { name: /^Add a companion from Summon Beast/ })).toHaveCount(
    0,
  )
  await suggestion.click()
  const spellRoster = page.getByRole('list', { name: 'Companion roster' })
  const familiarCard = spellRoster.getByRole('button', {
    name: 'Add companion from Find Familiar',
    exact: true,
  })
  const firstRosterActions = spellRoster.getByRole('listitem')
  await expect(
    firstRosterActions.nth(0).getByRole('button', { name: 'Add companion', exact: true }),
  ).toBeVisible()
  await expect(
    firstRosterActions
      .nth(1)
      .getByRole('button', { name: 'Add companion from Create Undead', exact: true }),
  ).toBeVisible()
  await expect(familiarCard).toHaveCSS('border-top-style', 'dashed')
  await expect(familiarCard.locator('img')).toHaveAttribute('src', /placeholder\.webp$/)
  await expect
    .poll(() =>
      familiarCard.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0)
  const mysteryArt = familiarCard.locator('img')
  await page.mouse.move(0, 0)
  await expect(mysteryArt).toHaveCSS('filter', 'grayscale(0.8)')
  await familiarCard.screenshot({
    path: testInfo.outputPath('companion-spell-card.png'),
    animations: 'disabled',
  })
  await familiarCard.hover()
  await expect(mysteryArt).toHaveCSS('filter', 'none')
  await familiarCard.press('Enter')
  const familiarWizard = page.getByRole('dialog', { name: 'Add companion' })
  await expect(familiarWizard.getByRole('combobox', { name: 'Casting source' })).toHaveCount(0)
  await expect(familiarWizard.locator('[data-slot="companion-header-caption"]')).toContainText(
    'Find Familiar · XPHB',
  )
  await expect(familiarWizard.getByRole('combobox', { name: 'Spell level for sheet' })).toHaveCount(
    0,
  )
  const familiarPreview = familiarWizard.getByRole('region', { name: 'Details preview' })
  const familiarForm = familiarWizard.getByRole('combobox', { name: 'Familiar form' })
  await familiarWizard.getByRole('textbox', { name: 'Name', exact: true }).fill('Ink')
  await familiarWizard.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(familiarForm).toBeFocused()
  await expect(familiarForm).toHaveAttribute('aria-invalid', 'true')
  await familiarForm.press('Enter')
  await page.getByRole('option', { name: 'Octopus · XMM', exact: true }).click()
  await expect(familiarForm).not.toHaveAttribute('aria-invalid', 'true')
  await expect(familiarPreview).toContainText('Water Breathing')
  await expect(familiarPreview).toContainText(/swim 30 ft\./i)
  const spiritField = familiarWizard.getByRole('combobox', { name: 'Spirit type' })
  const [formBox, spiritBox] = await Promise.all([
    familiarForm.boundingBox(),
    spiritField.boundingBox(),
  ])
  expect(formBox?.y).toBe(spiritBox?.y)
  expect(formBox?.width ?? 0).toBeGreaterThan(190)
  expect(spiritBox?.width ?? 0).toBeGreaterThan(190)
  const library = familiarWizard.getByRole('region', { name: 'Cover library' })
  await expect(library.getByRole('button', { name: 'Octopus', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(familiarWizard.locator('[data-slot="companion-header-banner"] img')).toHaveAttribute(
    'src',
    /octopus\.webp$/,
  )
  await library.getByRole('button', { name: 'Octopus', exact: true }).click()
  await familiarForm.press('Enter')
  await page.getByRole('option', { name: 'Owl · XMM', exact: true }).click()
  await expect(library.getByRole('button', { name: 'Octopus', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await library.getByRole('button', { name: 'Use default cover', exact: true }).click()
  await expect(library.getByRole('button', { name: 'Adjust cover', exact: true })).toBeFocused()
  await expect(library.getByRole('button', { name: 'Magical owl', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(familiarWizard.locator('[data-slot="companion-header-banner"] img')).toHaveAttribute(
    'src',
    /familiar\.webp$/,
  )
  await familiarWizard.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(familiarCard).toBeFocused()
  await spellRoster
    .getByRole('button', { name: 'Add companion from Create Undead', exact: true })
    .click()
  const creationWizard = page.getByRole('dialog', { name: 'Add companion', exact: true })
  await creationWizard.getByRole('combobox', { name: 'Spell level for sheet' }).click()
  await page.getByRole('option', { name: '8', exact: true }).click()
  const bestiary = page.getByRole('dialog', { name: 'Choose from Bestiary' })
  await creationWizard.getByRole('button', { name: 'Choose creature form' }).click()
  await bestiary.getByRole('button', { name: 'Ghoul XMM', exact: true }).click()
  await bestiary.getByRole('button', { name: 'Confirm', exact: true }).click()
  const quantity = creationWizard.getByRole('combobox', { name: 'Creatures represented' })
  await quantity.click()
  await page.getByRole('option', { name: '5', exact: true }).click()
  await creationWizard.getByRole('button', { name: 'Ghoul · XMM' }).click()
  await bestiary.getByRole('button', { name: 'Wight XMM', exact: true }).click()
  await bestiary.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(quantity).toHaveText('2')
  await expect(
    creationWizard.getByRole('region', { name: 'Details preview', exact: true }),
  ).toContainText(/Wight/i)
  await creationWizard
    .getByRole('textbox', { name: 'Name', exact: true })
    .fill('Undead detail check')
  await creationWizard.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(creationWizard.getByRole('spinbutton', { name: 'Armor Class' })).toBeVisible()
  await creationWizard.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Wild Companion · Owl' }).click()
  const wildPicker = page.getByRole('dialog', { name: 'Choose Wild Companion form' })
  await wildPicker.getByRole('button', { name: 'Octopus · XMM' }).click()
  await wildPicker.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Wild Companion · Octopus' })).toBeFocused()
  await page
    .getByRole('button', { name: 'Edit Wild Companion (Octopus)', exact: true })
    .press('Enter')
  const wildEditor = page.getByRole('dialog')
  const wildNext = wildEditor.getByRole('button', { name: 'Next', exact: true })
  const wildBack = wildEditor.getByRole('button', { name: 'Back', exact: true })
  const wildArmor = wildEditor.getByRole('spinbutton', { name: 'Armor Class', exact: true })
  const chooseWild = async (name: string) => {
    await wildEditor.getByRole('button', { name: 'Wild Companion form', exact: true }).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  await wildNext.click()
  await wildArmor.fill('19')
  await wildBack.click()
  await chooseWild('Octopus · XMM')
  await wildNext.click()
  await expect(wildArmor).toHaveValue('19')
  await wildBack.click()
  await chooseWild('Owl (bundled)')
  await chooseWild('Octopus · XMM')
  await wildNext.click()
  await expect(wildArmor).toHaveValue('19')
  await wildEditor.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Edit Wild Companion (Octopus)', exact: true }).click()
  await wildNext.click()
  await expect(wildArmor).not.toHaveValue('19')
  await wildBack.click()
  await wildEditor.getByRole('textbox', { name: 'Name', exact: true }).fill('Ink Spot')
  await wildEditor.getByText('Battle Familiar PDF presentation', { exact: true }).click()
  await wildEditor.getByRole('combobox', { name: 'Battle Familiar source', exact: true }).click()
  await page.getByRole('option', { name: /Wizard/ }).click()
  await wildEditor.getByRole('combobox', { name: 'Battle Familiar form', exact: true }).click()
  await page.getByRole('option', { name: 'Flyer', exact: true }).click()
  await expect(
    wildEditor.getByRole('region', { name: 'Details preview', exact: true }),
  ).toContainText('Rend')
  await wildEditor.getByRole('button', { name: 'Next', exact: true }).click()
  const resetLabel = 'Reset stats and rules to source'
  const wildReset = wildEditor.getByRole('button', { name: resetLabel, exact: true })
  const resetPrompt = page.getByRole('alertdialog', { name: `${resetLabel}?`, exact: true })
  const skipResetPrompt = resetPrompt.getByRole('checkbox', { name: 'Do not ask again' })
  const wildHp = wildEditor.getByRole('spinbutton', { name: 'Current HP', exact: true })
  await expect(wildReset).toHaveCount(0)
  await wildHp.fill('0')
  await wildReset.press('Enter')
  await expect(resetPrompt.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await skipResetPrompt.check()
  await resetPrompt.getByRole('button', { name: 'Cancel' }).click()
  await expect(wildReset).toBeFocused()
  await expect(wildHp).toHaveValue('0')
  await wildReset.press('Enter')
  await expect(skipResetPrompt).not.toBeChecked()
  await page.keyboard.press('Escape')
  await expect(resetPrompt).toBeHidden()
  await wildEditor.getByRole('button', { name: 'Defenses & notes', exact: true }).click()
  await wildEditor
    .getByRole('textbox', { name: 'Notes', exact: true })
    .fill('Saved reference notes')
  await wildEditor.getByRole('button', { name: 'Next', exact: true }).click()
  await wildEditor.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(
    page
      .getByRole('list', { name: 'Companion roster' })
      .getByRole('button', { name: 'Ink Spot Wild Companion', exact: true }),
  ).toHaveAccessibleDescription('Optional companion PDF reference')

  await page
    .getByRole('button', { name: 'Edit Battle Familiar PDF for Ink Spot', exact: true })
    .press('Enter')
  const battleEditor = page.getByRole('dialog', { name: 'Edit Battle Familiar PDF for Ink Spot' })
  await battleEditor.getByRole('button', { name: 'Next', exact: true }).click()
  await battleEditor.getByRole('spinbutton', { name: 'Armor Class', exact: true }).fill('17')
  await battleEditor.getByRole('button', { name: 'Next', exact: true }).click()
  await battleEditor.getByRole('button', { name: 'Done', exact: true }).click()

  // A saved override can be reset, and the confirmed preference applies to the next draft reset.
  await page
    .getByRole('button', { name: 'Edit Battle Familiar PDF for Ink Spot', exact: true })
    .press('Enter')
  await battleEditor.getByRole('button', { name: 'Next', exact: true }).click()
  const battleAc = battleEditor.getByRole('spinbutton', { name: 'Armor Class', exact: true })
  const battleReset = battleEditor.getByRole('button', { name: resetLabel, exact: true })
  await expect(battleAc).toHaveValue('17')
  await battleReset.press('Enter')
  await skipResetPrompt.check()
  await resetPrompt.getByRole('button', { name: 'Reset', exact: true }).click()
  await expect(battleEditor.getByRole('button', { name: 'Core stats' })).toBeFocused()
  await expect(battleAc).toHaveValue('13')
  await expect(battleReset).toHaveCount(0)
  await battleAc.fill('18')
  await battleReset.press('Enter')
  await expect(resetPrompt).toBeHidden()
  await expect(battleAc).toHaveValue('13')
  await battleAc.fill('17')
  await battleEditor.getByRole('button', { name: 'Next', exact: true }).click()
  await battleEditor.getByRole('button', { name: 'Done', exact: true }).click()

  const simulacrumCard = spellRoster.getByRole('button', {
    name: 'Add companion from Simulacrum',
    exact: true,
  })
  await simulacrumCard.click()
  const setup = page.getByRole('dialog', { name: 'Add companion' })
  await expect(setup.getByRole('combobox', { name: 'Casting source' })).toHaveCount(0)
  await expect(setup.locator('[data-slot="companion-header-caption"]')).toContainText(
    'Simulacrum · XPHB',
  )
  await setup.getByRole('textbox', { name: 'Name', exact: true }).fill('Snow Cairn')
  await setup.getByRole('button', { name: 'Choose saved character' }).click()
  const subjectPicker = page.getByRole('dialog', { name: 'Choose a saved character' })
  await expect(subjectPicker.getByText('Rejected Fairy')).toHaveCount(0)
  await subjectPicker.getByRole('button', { name: /^Cairn Human/ }).click({ timeout: 5_000 })
  await subjectPicker.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(setup.getByRole('button', { name: 'Cairn · Saved character' })).toBeFocused()
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(setup.getByRole('spinbutton', { name: 'Max HP', exact: true })).toHaveValue('38')
  await expect(setup.getByLabel('Strength save', { exact: true })).toHaveText(/\+8$/)
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await setup.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(
    page.getByRole('list', { name: 'Companion roster' }).getByRole('button', {
      name: 'Snow Cairn Simulacrum',
      exact: true,
    }),
  ).toHaveAccessibleDescription('Spell companion')

  await expect(simulacrumCard).toHaveCount(0)
  await expect(
    spellRoster.getByRole('button', { name: 'Add companion', exact: true }),
  ).toBeFocused()
  const summonCard = spellRoster.getByRole('button', {
    name: 'Add companion from Summon Beast',
    exact: true,
  })
  await expect(summonCard).toHaveCount(1)
  await summonCard.press('Enter')
  await setup.getByRole('textbox', { name: 'Name', exact: true }).fill('Moon Owl')
  const castingSource = setup.getByRole('combobox', { name: 'Casting source' })
  await expect(castingSource).toContainText('Summon Beast · XPHB')
  const [nameBox, castingBox] = await Promise.all([
    setup.getByRole('textbox', { name: 'Name', exact: true }).boundingBox(),
    castingSource.boundingBox(),
  ])
  expect(nameBox?.y).toBe(castingBox?.y)
  expect(castingBox?.width ?? 0).toBeGreaterThan(250)
  await castingSource.press('Enter')
  await expect(page.getByRole('option')).toHaveText([
    /Summon Beast · XPHB · Phantasmal Creatures/,
    /Summon Beast · XPHB · .*Druid/,
  ])
  await page.getByRole('option', { name: /Phantasmal Creatures/ }).click()
  const summonPreview = setup.getByRole('region', { name: 'Details preview', exact: true })
  await expect(setup.getByRole('checkbox', { name: 'Spectral Illusion · half HP' })).toBeDisabled()
  await expect(summonPreview).toContainText('half its normal hit points')
  await expect(setup.getByRole('combobox', { name: 'Spell level for sheet' })).toHaveCount(0)
  await setup.getByRole('combobox', { name: 'Casting mode' }).press('Enter')
  await page.getByRole('option', { name: 'Spellcasting slot', exact: true }).click()
  await setup.getByRole('combobox', { name: 'Spell level for sheet' }).press('Enter')
  await page.getByRole('option', { name: '4', exact: true }).click()
  await setup.getByRole('checkbox', { name: 'Cast as a spectral Illusion' }).press('Space')
  await expect(summonPreview).toContainText('Level 4 with a Spellcasting slot')
  await expect(summonPreview).not.toContainText('half its normal hit points')
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(setup.getByRole('spinbutton', { name: 'Max HP', exact: true })).toHaveValue('30')
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await setup.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'Moon Owl Summon Beast', exact: true }),
  ).toHaveAccessibleDescription('Optional companion PDF reference')
  await expect(summonCard).toBeVisible()
  await expect(
    spellRoster.getByRole('button', { name: 'Moon Owl Summon Beast', exact: true }).locator('img'),
  ).toHaveAttribute('src', /placeholder\.webp$/)
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Save character', exact: true })).toBeDisabled()
  const rows = (await readPersistedCharacters(page)).map((row) =>
    characterPersistenceSchema.parse(row),
  )
  const savedCaster = rows.find(({ id }) => id === caster.id)!
  expect(savedCaster.wildCompanionForms).toEqual({ XPHB: { name: 'Octopus', source: 'XMM' } })
  expect(savedCaster.customCompanions?.[0]).toMatchObject({
    snapshotCharacterId: subject.id,
    snapshot: {
      name: subject.name,
      hp: { average: 77 },
      pb: 4,
      save: { str: '+8' },
      bonus: expect.arrayContaining([
        expect.objectContaining({
          name: 'Sand Throw',
          entries: [
            '{@hit 8} to hit; 10 ft; 1d4 +4 bludgeoning',
            'The target has {@condition blinded|XPHB}.',
          ],
        }),
      ]),
    },
  })
  expect(savedCaster.spells.spellSlots).toEqual(caster.spells.spellSlots)
  expect(
    savedCaster.companionCovers?.[`custom:${savedCaster.customCompanions?.[1]?.id}`],
  ).toBeUndefined()
  expect(savedCaster.customCompanions?.[1]?.spellSetup).toMatchObject({
    summonForm: 'Air',
    summonVariant: true,
    level: 4,
    castMode: 'shared',
  })

  // Reopen without the subject to verify the saved capture remains authoritative.
  await seedAppState(page, {
    sourcePath,
    characters: [savedCaster],
    gameData: { ...gameData, lookups: undefined },
  })
  await page.reload()
  await ensureStartupPromptResolved(page, sourcePath)
  await openRoster()
  await page.getByRole('button', { name: 'Snow Cairn Simulacrum', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Snow Cairn', exact: true })).toBeVisible()
  await page
    .getByRole('complementary', { name: 'Editor navigation' })
    .getByRole('link', { name: /^Overview\b/ })
    .click()
  await page
    .getByRole('region', { name: 'Character Details', exact: true })
    .getByRole('tab', { name: 'Companions', exact: true })
    .click()
  const overviewTag = page
    .getByRole('tabpanel', { name: 'Companions', exact: true })
    .getByRole('button', { name: 'Snow Cairn, Simulacrum', exact: true })
  await expect(overviewTag).toHaveAccessibleDescription('Spell companion')
  await overviewTag.press('Enter')
  const overviewPreview = page.getByRole('dialog', { name: 'Snow Cairn preview', exact: true })
  await expect(overviewPreview.getByRole('button', { name: 'Unpin tooltip' })).toBeFocused()
  await expect(overviewPreview).toContainText('Sand Throw')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Character Sheet' }).click()
  await page.getByRole('link', { name: 'MorePurpleMoreBetter' }).click()
  await page.getByRole('button', { name: 'Optional pages', exact: true }).click()
  const referenceOption = page.getByRole('menuitemcheckbox', {
    name: 'Companion feature references',
  })
  await expect(referenceOption).toHaveAttribute('aria-checked', 'false')
  await referenceOption.click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Generate preview' }).click()
  await expect(page.getByRole('button', { name: 'Regenerate' })).toBeEnabled({ timeout: 30_000 })
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF' }).click()
  const output = testInfo.outputPath('frozen-companion-and-reference.pdf')
  await (await downloadPromise).saveAs(output)
  const form = (await PDFDocument.load(fs.readFileSync(output))).getForm()
  expect(form.getTextField('P4.AScomp.Comp.Desc.Name').getText()).toBe('Ink Spot')
  expect(form.getTextField('P4.AScomp.Comp.Use.Traits').getText()).toContain('Wild Companion')
  expect(form.getTextField('P4.AScomp.Comp.Use.HP.Current').getText()).toBe('0')
  expect(form.getTextField('P4.AScomp.Comp.Use.HP.Temp').getText()).toBe('20')
  expect(form.getTextField('P4.AScomp.Comp.Use.AC').getText()).toBe('17')
  expect(form.getTextField('P4.AScomp.Cnote.Left').getText()).toContain('Saved reference notes')
  expect(form.getTextField('P4.AScomp.Cnote.Left').getText()).toContain(
    'Short-lived spell reference',
  )
  expect(form.getTextField('Companion2__P4.AScomp.Comp.Use.HP.Max').getText()).toBe('38')
  expect(form.getTextField('Companion2__P4.AScomp.Cnote.Left').getText()).toContain('Str +8')
  expect(form.getTextField('Companion3__P4.AScomp.Comp.Desc.Name').getText()).toBe('Moon Owl')
  expect(form.getTextField('Companion3__P4.AScomp.Comp.Use.HP.Max').getText()).toBe('30')

  // A saved slot level can become invalid when only a feature cast is available.
  const savedSummon = savedCaster.customCompanions?.[1]
  if (!savedSummon?.spellSetup) throw new Error('Expected a saved summon setup')
  const staleSummon = {
    ...savedSummon,
    spellSetup: { ...savedSummon.spellSetup, castMode: 'feature' as const },
  }
  await seedAppState(page, {
    sourcePath,
    characters: [{ ...savedCaster, customCompanions: [staleSummon] }],
    gameData: { ...gameData, lookups: undefined },
  })
  await page.reload()
  await ensureStartupPromptResolved(page, sourcePath)
  await openRoster()
  await page.getByRole('button', { name: 'Edit Moon Owl', exact: true }).press('Enter')
  const repair = page.getByRole('dialog', { name: 'Edit Moon Owl', exact: true })
  const repairLevel = repair.getByRole('combobox', { name: 'Spell level for sheet' })
  await repairLevel.press('Enter')
  await expect(page.getByRole('option')).toHaveText(['2'])
  await page.getByRole('option', { name: '2', exact: true }).click()
  await expect(repairLevel).toHaveCount(0)
  await expect(repair.getByRole('combobox', { name: 'Casting mode' })).toBeFocused()
  await expect(repair.getByRole('region', { name: 'Details preview' })).toContainText(
    'half its normal hit points',
  )
})

test('sets up earned modifications and links familiar source rules outside traits', async ({
  page,
}) => {
  test.setTimeout(60_000)
  const files = [
    'class/class-artificer.json',
    'class/class-warlock.json',
    'optionalfeatures.json',
    'spells/spells-xphb.json',
    'generated/gendata-spell-source-lookup.json',
    'bestiary/bestiary-rhw.json',
    'bestiary/bestiary-efa.json',
    'bestiary/bestiary-xmm.json',
  ]
  test.skip(
    !files.every((file) => fs.existsSync(`data/${file}`)),
    'Requires 5etools source declarations',
  )
  const read = (file: string) => JSON.parse(fs.readFileSync(`data/${file}`, 'utf8'))
  const classLayers = files
    .filter((file) => file.startsWith('class/'))
    .map((file) => {
      const parsed = parseClassDocument(read(file), file)
      return makeGameDataFixture({
        classes: parsed.classes as Class5e[],
        classFeatures: parsed.classFeatures as ClassFeature[],
        optionalClassFeatureSources: parsed.optionalClassFeatureSources,
        classCastingSources: parsed.classCastingSources,
      })
    })
  const spells = parseSpells(
    {
      spell: read('spells/spells-xphb.json').spell.filter(
        ({ name }: Spell5e) => name === 'Find Familiar',
      ),
    },
    { sourceLookup: read('generated/gendata-spell-source-lookup.json') },
  ) as Spell5e[]
  const gameData = composeGameDataLayers([
    ...classLayers,
    makeGameDataFixture({
      spells,
      optionalfeatures: parseOptionalFeatures(read('optionalfeatures.json')).filter(
        (row) => (row as { name?: string }).name === 'Pact of the Chain',
      ),
      creatures: [
        ...read('bestiary/bestiary-rhw.json').monster.filter(
          ({ name }: Creature5e) => name === 'Reanimated Companion',
        ),
        ...read('bestiary/bestiary-efa.json').monster.filter(
          ({ name }: Creature5e) => name === 'Steel Defender',
        ),
        ...read('bestiary/bestiary-xmm.json').monster.filter(
          ({ name }: Creature5e) => name === 'Octopus',
        ),
      ],
    }),
  ])
  const artificer = makeCharacterFixture({
    id: crypto.randomUUID(),
    name: 'Reanimator',
    originSystem: '2024',
    allowedSources: ['XPHB', 'EFA', 'RHW'],
    classProgression: [
      {
        name: 'Artificer',
        source: 'EFA',
        levels: 9,
        subclass: 'Reanimator',
        subclassSource: 'RHW',
      },
    ],
  })
  const smith = makeCharacterFixture({
    id: crypto.randomUUID(),
    name: 'Defender Smith',
    originSystem: '2024',
    allowedSources: ['XPHB', 'EFA'],
    classProgression: [
      {
        name: 'Artificer',
        source: 'EFA',
        levels: 3,
        subclass: 'Battle Smith',
        subclassSource: 'EFA',
      },
    ],
  })
  const warlock = makeCharacterFixture({
    id: crypto.randomUUID(),
    name: 'Chain Warlock',
    originSystem: '2024',
    allowedSources: ['XPHB', 'XMM'],
    classProgression: [{ name: 'Warlock', source: 'XPHB', levels: 1 }],
    customCompanions: [
      {
        id: crypto.randomUUID(),
        name: 'Ink',
        size: 'S',
        companionType: 'familiar',
        bestiary: { name: 'Octopus', source: 'XMM' },
        traits: [{ name: 'Pact of the Chain', description: 'Ink tracks messages in a shell.' }],
        spellSetup: {
          spell: { name: 'Find Familiar', source: 'XPHB' },
          profileId: 'class:Warlock|XPHB',
          level: 1,
          spirit: 'fey',
        },
      },
    ],
  })
  const catalogs = buildClassChoiceFeatureCatalogs(gameData)
  const warlockClass = gameData.classes.find(
    ({ name, source }) => name === 'Warlock' && source === 'XPHB',
  )!
  const invocation = getCharacterClassChoices(
    warlockClass,
    undefined,
    createOptionalClassFeatureActivity(warlock, catalogs),
    catalogs,
  ).find(({ label }) => label === 'Eldritch Invocations')!
  const chainKeeper = characterPersistenceSchema.parse({
    ...warlock,
    classChoiceSelections: [
      {
        choiceId: invocation.id,
        label: invocation.label,
        kind: invocation.kind,
        className: 'Warlock',
        classSource: 'XPHB',
        classLevel: 1,
        selected: [
          {
            entityType: 'optionalFeature',
            name: 'Pact of the Chain',
            source: 'XPHB',
            slotLevel: 1,
          },
        ],
      },
    ],
  })
  const sourcePath = 'e2e-pdf-companion-setup-and-sources'
  await page.goto('/')
  await seedAppState(page, {
    sourcePath,
    characters: [artificer, chainKeeper, smith],
    gameData: { ...gameData, lookups: undefined },
  })
  await page.reload()
  await ensureStartupPromptResolved(page, sourcePath)
  const openRoster = async (name: string) => {
    await openCharacterFromHome(page, name)
    await page.getByRole('button', { name: 'Editor', exact: true }).click()
    await page.getByRole('link', { name: 'Companions', exact: true }).click()
  }
  const overviewLink = page.getByRole('link', { name: /^Overview\b/ })
  const buildLink = page.getByRole('link', { name: 'Build', exact: true })
  const attention = page.getByTestId('overview-attention')
  const reanimatedAction = page.getByRole('link', {
    name: /^Choose Reanimated Companion modifications/,
  })
  const roster = page.getByRole('list', { name: 'Companion roster' })
  const pending = roster.getByRole('button', { name: 'Set up Reanimated Companion', exact: true })
  const wizard = page.getByRole('dialog', { name: 'Set up Reanimated Companion', exact: true })
  const buildModifications = page.getByRole('link', {
    name: 'Review Reanimated Companion modifications',
    exact: true,
  })
  async function showCompanionChoice() {
    await buildLink.click()
    const group = page
      .getByRole('region', { name: 'Build selections' })
      .getByRole('button', { name: /^Features\b/ })
    if ((await group.getAttribute('aria-expanded')) === 'false') await group.click()
    return page.getByRole('listitem').filter({ has: buildModifications })
  }

  await openRoster(artificer.name)
  await overviewLink.click()
  if (!(await reanimatedAction.isVisible())) {
    await attention.getByRole('button', { name: /^View all .* actions$/ }).click()
  }
  await expect(reanimatedAction).toHaveCount(1)
  await expect(reanimatedAction).toContainText('0 of 2 required modifications selected')
  await reanimatedAction.click()
  await expect(wizard.getByRole('heading', { name: 'Set up Reanimated Companion' })).toBeFocused()
  await wizard.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(pending).toBeFocused()

  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await page.getByRole('button', { name: /Macabre Modifications/ }).click()
  await page.getByRole('link', { name: 'Choose companion modifications', exact: true }).click()
  await expect(wizard).toBeVisible()
  await wizard.getByRole('button', { name: 'Cancel', exact: true }).click()

  await expect(await showCompanionChoice()).toContainText('0 / 2 selected')
  await buildModifications.click()
  await expect(wizard.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('')
  await wizard.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(wizard.getByRole('group', { name: 'Modifications (0/2)' })).toBeFocused()
  await wizard.getByRole('checkbox', { name: 'Gaunt', exact: true }).check()
  await wizard.getByRole('checkbox', { name: 'Ferocity', exact: true }).check()
  await expect(wizard.getByRole('region', { name: 'Details preview' })).toContainText(
    /climb 45 ft\./i,
  )
  await wizard.getByRole('button', { name: 'Next', exact: true }).click()
  await wizard.getByRole('button', { name: 'Next', exact: true }).click()
  await wizard.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(pending).toHaveCount(0)
  const configured = roster.getByRole('button', { name: 'Reanimated Companion', exact: true })
  await expect(configured).toBeFocused()
  await expect(configured).toHaveAttribute('aria-pressed', 'true')

  await overviewLink.click()
  if (await attention.getByRole('button', { name: /^View all .* actions$/ }).isVisible()) {
    await attention.getByRole('button', { name: /^View all .* actions$/ }).click()
    await expect(reanimatedAction).toHaveCount(0)
    await page.keyboard.press('Escape')
  }
  await expect(reanimatedAction).toHaveCount(0)
  await expect(await showCompanionChoice()).toContainText('2 / 2 selected')
  await buildModifications.click()
  const edit = page.getByRole('dialog', { name: 'Edit Reanimated Companion', exact: true })
  await edit.getByRole('checkbox', { name: 'Gaunt', exact: true }).uncheck()
  await edit.getByRole('button', { name: 'Next', exact: true }).click()
  await edit.getByRole('button', { name: 'Next', exact: true }).click()
  await edit.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(pending).toBeFocused()
  await expect(await showCompanionChoice()).toContainText('1 / 2 selected')
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Save character', exact: true })).toBeDisabled()
  await page.goto('/')
  await openRoster(chainKeeper.name)
  await overviewLink.click()
  await expect(attention).toBeVisible()
  const allChainActions = attention.getByRole('button', { name: /^View all / })
  if (await allChainActions.isVisible()) await allChainActions.click()
  await expect(page.getByRole('link', { name: /^Add a companion from Find Familiar/ })).toHaveCount(
    0,
  )
  if (await page.getByRole('dialog', { name: 'Character setup' }).isVisible()) {
    await page.keyboard.press('Escape')
  }
  await page.getByRole('link', { name: 'Companions', exact: true }).click()
  const ink = roster.getByRole('button', { name: 'Ink Find Familiar', exact: true })
  await expect(ink.locator('img')).toHaveAttribute('src', /octopus\.webp$/)
  await ink.click()
  const sheet = page.getByRole('article', { name: 'Companion sheet' })
  await expect(sheet).toContainText('Water Breathing')
  await expect(sheet).toContainText('Ink tracks messages in a shell.')
  await expect(sheet).not.toContainText('You gain the service of a familiar')
  await expect(sheet).not.toContainText('without expending a spell slot')
  const featureSource = sheet.getByRole('button', { name: 'Pact of the Chain', exact: true })
  await expect(featureSource).toBeVisible()
  await sheet.getByRole('button', { name: 'Find Familiar', exact: true }).hover()
  await expect(page.locator('[data-rules-preview-layer]')).toContainText(
    'You gain the service of a familiar',
  )
  await page.goto('/')
  await openRoster(smith.name)
  const defender = roster.getByRole('button', { name: 'Steel Defender', exact: true })
  await expect(defender.locator('img')).toHaveAttribute('src', /defender\.webp$/)
  await expect(
    roster.getByRole('button', { name: 'Set up Steel Defender', exact: true }),
  ).toHaveCount(0)
  await defender.click()
  await roster.getByRole('button', { name: 'Edit Steel Defender', exact: true }).press('Enter')
  const defenderEditor = page.getByRole('dialog', { name: 'Edit Steel Defender', exact: true })
  const grantNotice = defenderEditor.getByRole('note').filter({ hasText: 'Granted by' })
  await expect(grantNotice).toContainText('Granted by Battle Smith · EFA')
  await expect(grantNotice).toContainText('You can override the default stats, actions, and traits')
  await defenderEditor.getByRole('button', { name: 'Cancel', exact: true }).click()
  await overviewLink.click()
  await expect(reanimatedAction).toHaveCount(0)
})
