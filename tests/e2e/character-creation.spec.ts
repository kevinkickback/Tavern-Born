import { existsSync, readFileSync } from 'node:fs'
import { PDFDocument, PDFTextField } from '@cantoo/pdf-lib'
import { expect, type Locator, type Page, test } from '@playwright/test'
import { parseBackgrounds, parseFeats, parseItems } from '@/lib/5etools/parsers/basic'
import { parseRaces } from '@/lib/5etools/parsers/races'
import { parseSpells } from '@/lib/5etools/parsers/spells'
import { prepareToolProficiencySources } from '@/lib/5etools/toolProficiencySource'
import { ALL_SKILLS } from '@/lib/calculations/skills'
import { prepareCharacterDownload, prepareLibraryDownload } from '@/lib/character/characterTransfer'
import type { GameData, Race5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeSpellFixture } from '../fixtures/gameDataFixtures'
import { prepareCharacterImport } from '../fixtures/validatedCharacterTransfer'
import { chooseSelectOption } from './helpers/select'
import {
  ensureStartupPromptResolved,
  MINIMAL_GAME_DATA,
  readPersistedCharacters,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

const SOURCE_GROUPS = ['core', 'supplement', 'setting', 'adventure', 'playtest', 'other']

const GAME_DATA_WITH_MANY_SOURCES: GameData = {
  ...MINIMAL_GAME_DATA,
  sources: Array.from({ length: 30 }, (_, index) => ({
    abbreviation: `TEST${index + 1}`,
    name: `Test Source ${index + 1}`,
    group: SOURCE_GROUPS[Math.floor(index / 5)],
    year: 2024,
  })),
}

const CHARACTER_CREATION_GAME_DATA: GameData = {
  ...MINIMAL_GAME_DATA,
  races: [
    {
      name: 'Human',
      source: 'PHB',
      size: ['M'],
      speed: 30,
      ability: [{ str: 1, dex: 1, con: 1, int: 1, wis: 1, cha: 1 }],
      entries: ['Humans are adaptable and ambitious.'],
    },
  ],
  classes: [
    {
      name: 'Fighter',
      source: 'PHB',
      hd: { faces: 10, number: 1 },
      proficiency: ['str', 'con'],
      startingProficiencies: {
        armor: ['light armor', 'medium armor', 'heavy armor', 'shields'],
        weapons: ['simple weapons', 'martial weapons'],
        skills: [],
      },
      classFeatures: [],
      classFeatureRefs: [],
    },
  ],
  backgrounds: parseBackgrounds([
    {
      name: 'Acolyte',
      source: 'PHB',
      entries: ['You spent your life in service to a temple.'],
      languageProficiencies: [{ anyStandard: 2 }],
    },
  ]) as GameData['backgrounds'],
  languages: [{ name: 'Elvish', source: 'PHB', type: 'standard' }],
  sources: [{ abbreviation: 'PHB', name: "Player's Handbook", group: 'core', year: 2014 }],
}

test.use({ viewport: { width: 1280, height: 720 } })

test('Ruleset artwork keeps its size through a modest vertical resize', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 })
  await page.goto('/')
  await ensureStartupPromptResolved(
    page,
    'e2e-creator-ruleset-resize',
    CHARACTER_CREATION_GAME_DATA,
  )
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const creator = page.getByRole('dialog', { name: 'Create new character' })
  const next = creator.getByRole('button', { name: 'Next', exact: true })
  const legacy = creator.getByRole('button', { name: /5e Legacy/ })
  const revised = creator.getByRole('button', { name: /5.5e Revised/ })
  const artwork = creator.locator('img[src$="/wizard-rules-art.webp"]')
  await creator.getByLabel('Character Name').fill('Resize Preview')
  await next.click()

  await expect(artwork).toBeInViewport({ ratio: 1 })
  const fullSize = (await artwork.boundingBox())!

  // The exact window height for gutter overlap depends on the height of the controls above it.
  let gutterOverlap = 0
  for (let height = 992; height >= 800; height -= 8) {
    await page.setViewportSize({ width: 1280, height })
    gutterOverlap = await artwork.evaluate((image) => {
      const art = image.getBoundingClientRect()
      return art.height ? art.bottom - image.parentElement!.getBoundingClientRect().bottom : 0
    })
    if (gutterOverlap > 0) break
  }
  expect(gutterOverlap).toBeGreaterThan(0)
  await expect(artwork).toBeInViewport({ ratio: 1 })
  const compactArt = (await artwork.boundingBox())!
  expect(compactArt.width).toBeCloseTo(fullSize.width)
  expect(compactArt.height).toBeCloseTo(fullSize.height)
  await expect
    .poll(() => artwork.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0)

  await page.setViewportSize({ width: 1280, height: 500 })
  await expect(artwork).toBeHidden()
  await legacy.click()
  await expect(legacy).toHaveAttribute('aria-pressed', 'true')
  await revised.click()
  await expect(revised).toHaveAttribute('aria-pressed', 'true')
  await expect(next).toBeInViewport()

  await page.setViewportSize({ width: 1280, height: 1000 })
  await expect(artwork).toBeInViewport({ ratio: 1 })
  await expect(revised).toHaveAttribute('aria-pressed', 'true')
})

test('an exact Skilled origin feat survives Creator, Editor, Save retry and official PDF', async ({
  page,
}) => {
  const gameData: GameData = {
    ...CHARACTER_CREATION_GAME_DATA,
    races: CHARACTER_CREATION_GAME_DATA.races.map((race) => ({
      ...race,
      source: 'XPHB',
      edition: 'one',
    })),
    classes: CHARACTER_CREATION_GAME_DATA.classes.map((entry) => ({
      ...entry,
      source: 'XPHB',
      edition: 'one',
    })),
    skills: ALL_SKILLS.map((name) => ({ name, source: 'XPHB' })),
    feats: parseFeats(
      JSON.parse(readFileSync('tests/fixtures/skilledFeatSources.json', 'utf8')),
    ) as GameData['feats'],
    backgrounds: parseBackgrounds([
      {
        name: 'Sage',
        source: 'XPHB',
        edition: 'one',
        entries: ['A lifetime of study.'],
        skillProficiencies: [{ history: true, investigation: true }],
        feats: [{ 'skilled|xphb': true }],
      },
    ]) as GameData['backgrounds'],
    sources: [
      { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
    ],
  }
  const name = 'Skilled Origin Journey'
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-skilled-origin-history', gameData)
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const creator = page.getByRole('dialog', { name: 'Create new character' })
  const next = creator.getByRole('button', { name: 'Next', exact: true })
  await creator.getByLabel('Character Name').fill(name)
  await next.click()
  await creator.getByRole('button', { name: /5.5e Revised/ }).click()
  for (const heading of [
    'Choose sourcebooks',
    'Choose a race',
    'Choose a class',
    'Choose a background',
  ]) {
    await next.click()
    await expect(creator.getByRole('heading', { name: heading, exact: true })).toBeVisible()
  }
  await creator.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Configure: Skilled', exact: true })
  for (const skill of ['Arcana', 'Medicine', 'Stealth']) {
    await setup.getByRole('checkbox', { name: skill, exact: true }).check()
  }
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await next.click()
  await creator.getByRole('tab', { name: 'Standard Array' }).click()
  await next.click()
  await creator.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(creator).toBeHidden()
  const read = async () =>
    characterPersistenceSchema.array().parse(await readPersistedCharacters(page))[0]
  await expect.poll(async () => (await read())?.name).toBe(name)
  const created = await read()
  expect(created.fixedFeatOptions?.['skilled|xphb|']?.skills).toEqual([
    'arcana',
    'medicine',
    'stealth',
  ])
  const address = {
    actor: 'player',
    kind: 'skilled-skills',
    feat: { name: 'Skilled', source: 'XPHB' },
    owner: 'fixed:',
    ownerLabel: 'background: Sage',
  }
  const createdSkilled = created.history?.entries.filter(({ kind }) => kind === 'skilled-skills')
  expect(createdSkilled).toEqual([
    expect.objectContaining({
      ...address,
      before: [],
      after: ['arcana', 'medicine', 'stealth'],
    }),
  ])

  await page.reload()
  await selectCharacterFromHome(page, name)
  await page.goto('/#/feats')
  await page.getByRole('button', { name: 'Edit feat options', exact: true }).click()
  await page
    .getByRole('alertdialog', { name: 'Edit feat setup?' })
    .getByRole('button', { name: 'Continue', exact: true })
    .click()
  await setup.getByRole('checkbox', { name: 'Arcana', exact: true }).uncheck()
  await setup.getByRole('checkbox', { name: 'Survival', exact: true }).check()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'character-storage') {
        IDBObjectStore.prototype.put = put
        throw new DOMException('Injected write failure', 'QuotaExceededError')
      }
      return put.call(this, value, key)
    }
  })
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(page.getByText('Could not save character', { exact: true })).toBeVisible()
  expect(await read()).toEqual(created)
  await save.click()
  await expect(save).toBeDisabled()
  const edited = await read()
  const editedSkilled = edited.history?.entries.filter(({ kind }) => kind === 'skilled-skills')
  expect(editedSkilled).toEqual([
    createdSkilled?.[0],
    expect.objectContaining({
      ...address,
      before: ['arcana', 'medicine', 'stealth'],
      after: ['medicine', 'stealth', 'survival'],
    }),
  ])
  expect(new Set(editedSkilled?.map(({ id }) => id)).size).toBe(2)
  expect(edited.fixedFeatOptions?.['skilled|xphb|']?.skills).toEqual([
    'medicine',
    'stealth',
    'survival',
  ])
  expect(edited.proficiencies.skills).toEqual(
    expect.arrayContaining(['history', 'investigation', 'medicine', 'stealth', 'survival']),
  )
  expect(edited.proficiencies.skills).not.toContain('arcana')
  expect(edited.provenance.proficiencies.skills.history).toEqual(
    created.provenance.proficiencies.skills.history,
  )

  await page.reload()
  await selectCharacterFromHome(page, name)
  expect((await read()).history).toEqual(edited.history)
  const validateTransfer = (value: unknown) =>
    characterPersistenceSchema.safeParse(value).error?.message ?? null
  for (const file of [prepareCharacterDownload(edited), prepareLibraryDownload([edited])]) {
    const imported = prepareCharacterImport(file.text, file.filename, validateTransfer)
    expect(imported.failures).toEqual([])
    expect(imported.characters[0].character.history).toEqual(edited.history)
  }
  const malformed = structuredClone(edited)
  const modified = malformed.history?.entries.find(
    (entry) => entry.kind === 'skilled-skills' && entry.before.includes('arcana'),
  )
  if (modified?.kind !== 'skilled-skills') throw new Error('Expected saved Skilled edit')
  modified.after = ['medicine', 'medicine']
  const rejected = prepareCharacterImport(
    JSON.stringify(malformed),
    'invalid.tbc',
    validateTransfer,
  )
  expect(rejected.characters).toEqual([])
  expect(rejected.failures[0]?.reason).toContain('unique skills in canonical order')
  await page.getByRole('tab', { name: 'Skills', exact: true }).click()
  const skills = page.getByRole('tabpanel', { name: 'Skills', exact: true })
  await expect(skills).toContainText('● Survival +2')
  await expect(skills).toContainText('● History +3')
  await expect(skills).toContainText('○ Arcana +1')
  await page.goto('/#/character-sheet/2024/official')
  await page.getByRole('button', { name: 'Generate preview' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
  const output = await PDFDocument.load(readFileSync(await (await download).path()))
  expect(output.getForm().getCheckBox('Checkbox_18').isChecked()).toBe(true)
  expect(output.getForm().getCheckBox('Checkbox_20').isChecked()).toBe(true)
  expect(output.getForm().getCheckBox('Checkbox_19').isChecked()).toBe(false)
})

test('Creator keeps Skilled history in order through Race replay and mirrored overlap replacement', async ({
  page,
}) => {
  const gameData: GameData = {
    ...CHARACTER_CREATION_GAME_DATA,
    races: parseRaces({
      race: [
        {
          name: 'Human',
          source: 'PHB',
          size: ['M'],
          speed: 30,
          feats: [{ any: 1 }, { 'Field Scholar|PHB': true }],
        },
        { name: 'Wayfarer', source: 'PHB', size: ['M'], speed: 30 },
      ],
    }) as Race5e[],
    skills: ALL_SKILLS.map((name) => ({ name, source: 'PHB' })),
    feats: parseFeats([
      ...JSON.parse(readFileSync('tests/fixtures/skilledFeatSources.json', 'utf8')),
      { name: 'Alert', source: 'PHB', entries: ['You are always on the lookout for danger.'] },
      {
        name: 'Field Scholar',
        source: 'PHB',
        skillProficiencies: [{ choose: { from: ['animal handling', 'perception'], count: 1 } }],
      },
    ]) as GameData['feats'],
    backgrounds: parseBackgrounds([
      { name: 'Sage', source: 'PHB' },
      {
        name: 'Scholar',
        source: 'PHB',
        skillProficiencies: [{ stealth: true, 'animal handling': true }],
      },
    ]) as GameData['backgrounds'],
  }
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-skilled-race-history', gameData)
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const creator = page.getByRole('dialog', { name: 'Create new character' })
  const next = creator.getByRole('button', { name: 'Next', exact: true })
  const setup = page.getByRole('dialog', { name: 'Configure: Skilled', exact: true })
  const finish = setup.getByRole('button', { name: 'Finish', exact: true })
  await creator.getByLabel('Character Name').fill('Racial Skilled Timeline')
  await next.click()
  await creator.getByRole('button', { name: /5e Legacy/ }).click()
  await next.click()
  await next.click()
  const chooseFeat = async (name: string, action = 'Choose feat') => {
    const picker = page.getByRole('dialog', {
      name: action === 'Change feat' ? 'Change feat' : 'Choose a feat',
      exact: true,
    })
    await creator.getByRole('button', { name: action, exact: true }).click()
    await picker
      .getByRole('button')
      .filter({ has: page.getByText(name, { exact: true }) })
      .click()
    await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
  }
  const chooseSkills = async (skills: string[], action?: string) => {
    await chooseFeat('Skilled', action)
    await configureSkills(skills)
  }
  const configureSkills = async (skills: string[]) => {
    for (const skill of skills)
      await setup.getByRole('checkbox', { name: skill, exact: true }).check()
    await finish.click()
  }
  await chooseSkills(['Acrobatics', 'Athletics', 'Deception'])
  await next.click()
  await expect(creator.getByRole('heading', { name: 'Choose a class' })).toBeVisible()
  await creator.getByRole('button', { name: 'Race, completed' }).click()
  await creator.getByRole('button', { name: /^Wayfarer\s+PHB/ }).click()
  await expect(creator.getByRole('heading', { name: 'Wayfarer', exact: true })).toBeVisible()
  await creator.getByRole('button', { name: /^Human\s+PHB/ }).click()
  const fieldScholar = creator
    .getByRole('heading', { name: 'Field Scholar', exact: true })
    .locator('xpath=ancestor::section[1]')
  await fieldScholar.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const scholarSetup = page.getByRole('dialog', { name: 'Configure: Field Scholar' })
  await scholarSetup.getByRole('checkbox', { name: /^animal handling$/i }).check()
  await scholarSetup.getByRole('button', { name: 'Finish', exact: true }).click()
  await chooseSkills(['Athletics', 'Deception', 'Nature'])
  await chooseFeat('Alert', 'Change feat')
  await chooseFeat('Skilled', 'Change feat')
  await setup.getByRole('button', { name: 'Close', exact: true }).click()
  await next.click()
  await expect(creator.getByRole('heading', { name: 'Choose a class' })).toBeVisible()
  await creator.getByRole('button', { name: 'Race, completed' }).click()
  const skilledRow = creator
    .getByRole('heading', { name: 'Skilled', exact: true })
    .locator('xpath=ancestor::section[1]')
  await skilledRow.getByRole('button', { name: 'Edit feat options', exact: true }).click()
  await configureSkills(['Arcana', 'Medicine', 'Stealth'])
  await next.click()
  await next.click()
  await creator.getByRole('button', { name: /^Sage\s+PHB/ }).click()
  await creator.getByRole('button', { name: 'Race, completed' }).click()
  await skilledRow.getByRole('button', { name: 'Edit feat options', exact: true }).click()
  await setup.getByRole('checkbox', { name: 'Arcana', exact: true }).uncheck()
  await setup.getByRole('checkbox', { name: 'Survival', exact: true }).check()
  await finish.click()
  await next.click()
  await next.click()
  await creator.getByRole('button', { name: /^Scholar\s+PHB/ }).click()
  await next.click()
  const overlap = page.getByRole('alertdialog', { name: 'Replace overlapping proficiencies' })
  await overlap.getByRole('combobox', { name: /Replace Stealth.*Skilled/ }).click()
  await page.getByRole('option', { name: 'History', exact: true }).click()
  await overlap.getByRole('combobox', { name: /Replace Animal Handling.*Field Scholar/i }).click()
  await page.getByRole('option', { name: 'Perception', exact: true }).click()
  await overlap.getByRole('button', { name: 'Save & continue' }).click()
  await expect(creator.getByRole('heading', { name: 'Set ability scores' })).toBeVisible()
  await creator.getByRole('button', { name: 'Race, completed' }).click()
  await next.click()
  await next.click()
  await next.click()
  await creator.getByRole('tab', { name: 'Standard Array' }).click()
  await next.click()
  await creator.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(creator).toBeHidden()
  const [created] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  const entries = created.history?.entries.filter((entry) => entry.kind === 'skilled-skills')
  expect(entries).toHaveLength(3)
  expect(new Set(entries?.map(({ id }) => id)).size).toBe(3)
  const general = created.history?.entries.filter(({ kind }) => kind === 'feat-setup') ?? []
  const fieldScholarRef = { name: 'Field Scholar', source: 'PHB' }
  expect(general).toMatchObject([
    { feat: fieldScholarRef, owner: 'fixed:', before: {}, after: { skills: ['animal handling'] } },
    {
      feat: fieldScholarRef,
      owner: 'fixed:',
      before: { skills: ['animal handling'] },
      after: { skills: ['perception'] },
    },
  ])
  expect(general[1].operationId).toBe(entries?.[2].operationId)
  const origin = { type: 'race', name: 'Human', source: 'PHB' }
  const owner = { type: 'origin', origin, choiceId: 'race:human:feats:any:0' }
  const skilled = { name: 'Skilled', source: 'PHB' }
  const alert = { name: 'Alert', source: 'PHB' }
  expect(created.history?.entries.filter((entry) => entry.kind === 'feat-selection')).toMatchObject(
    [
      { owner, before: [], after: [skilled] },
      { owner, before: [skilled], after: [alert] },
      { owner, before: [alert], after: [skilled] },
    ],
  )
  expect(entries).toEqual([
    expect.objectContaining({
      origin,
      before: [],
      after: ['arcana', 'medicine', 'stealth'],
    }),
    expect.objectContaining({
      origin,
      before: ['arcana', 'medicine', 'stealth'],
      after: ['medicine', 'stealth', 'survival'],
    }),
    expect.objectContaining({
      origin,
      before: ['medicine', 'stealth', 'survival'],
      after: ['history', 'medicine', 'survival'],
    }),
  ])
  const mixed = structuredClone(created)
  const mixedEvent = mixed.history?.entries.find((entry) => entry.kind === 'skilled-skills')
  if (mixedEvent?.kind !== 'skilled-skills') throw new Error('Expected saved Skilled origin edit')
  mixedEvent.origin = { type: 'background', name: 'Scholar', source: 'PHB' }
  expect(characterPersistenceSchema.safeParse(mixed).success).toBe(false)
})

test('Creator starting equipment gives independent offers room beside included gear', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1366, height: 1000 })
  await page.goto('/')
  const sourcePath = 'e2e-creator-equipment-columns'
  await seedAppState(page, {
    sourcePath,
    gameData: {
      ...CHARACTER_CREATION_GAME_DATA,
      classes: CHARACTER_CREATION_GAME_DATA.classes.map((entry) => ({
        ...entry,
        startingEquipment: {
          defaultData: [
            { _: [{ value: 100 }] },
            { a: [{ value: 200 }], b: [{ value: 300 }] },
            { a: [{ value: 400 }], b: [{ value: 500 }] },
            { a: [{ value: 600 }], b: [{ value: 700 }], c: [{ value: 800 }] },
          ],
        },
      })),
    },
  })
  await page.reload()
  await ensureStartupPromptResolved(page, sourcePath)
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Create new character' })
  const next = dialog.getByRole('button', { name: 'Next', exact: true })
  await dialog.getByLabel('Character Name').fill('Equipment layout')
  for (const heading of ['Choose a ruleset', 'Choose sourcebooks', 'Choose a race']) {
    await next.click()
    await expect(dialog.getByRole('heading', { name: heading })).toBeVisible()
  }
  await dialog.getByRole('button', { name: /Human\s+PHB/ }).click()
  await next.click()
  await dialog.getByRole('button', { name: /Fighter\s+PHB/ }).click()

  const equipment = dialog.getByRole('region', { name: 'Starting Equipment' })
  const included = equipment.getByRole('heading', { name: 'Included', exact: true })
  const choices = equipment.getByRole('heading', { name: 'Choose one', exact: true })
  await expect(choices).toHaveCount(3)
  await expect(included.locator('..').getByRole('listitem')).toHaveText(['1 gp'])
  const alternatives = [
    ['2 gp', '3 gp'],
    ['4 gp', '5 gp'],
    ['6 gp', '7 gp', '8 gp'],
  ]
  for (const [index, labels] of alternatives.entries()) {
    await expect(choices.nth(index).locator('..').getByRole('listitem')).toHaveText(labels)
  }

  const headings = [included, choices.nth(0), choices.nth(1), choices.nth(2)]
  const wide = await Promise.all(headings.map((heading) => heading.boundingBox()))
  expect(wide.map((box) => box!.y)).toEqual(Array(4).fill(wide[0]!.y))
  for (const [index, box] of wide.slice(1).entries()) {
    expect(box!.x).toBeGreaterThan(wide[index]!.x)
  }
  await page.screenshot({ path: testInfo.outputPath('creator-equipment-offer-columns.png') })

  await page.setViewportSize({ width: 650, height: 900 })
  await expect
    .poll(async () => (await choices.last().boundingBox())!.y - (await included.boundingBox())!.y)
    .toBeGreaterThan(0)
  await expect
    .poll(() => equipment.evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBeLessThanOrEqual(1)
})

test('the Included SRD message and Next are reachable in a compact Creator', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 440 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'srd/core',
    gameData: CHARACTER_CREATION_GAME_DATA,
    dataSourceConfig: {
      type: 'bundled',
      path: 'srd/core',
      packId: 'tavern-born-srd-core',
      packVersion: '1.0.0',
      isValid: true,
    },
  })
  await page.evaluate(() => localStorage.setItem('tb:bundled-srd-intro:v1', '1'))
  await page.reload()
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const wizard = page.getByRole('dialog', { name: 'Create new character' })
  const next = wizard.getByRole('button', { name: 'Next', exact: true })
  await next.press('Enter')
  const nameError = wizard.getByRole('alert').filter({ hasText: 'Character name is required' })
  await expect(nameError).toBeVisible()
  await expect(next).toBeFocused()
  await wizard.getByLabel('Character Name').fill('SRD Explorer')
  await next.press('Enter')
  const progress = wizard.locator('footer').getByRole('status')
  await expect(progress).toHaveText('Step 2 of 8. Choose a ruleset')
  await expect(next).toBeFocused()
  await wizard.getByRole('button', { name: /5e Legacy/ }).click()
  await next.press('Enter')
  await expect(progress).toHaveText('Step 3 of 8. Choose sourcebooks')

  const message = wizard.getByText('Using the included SRD', { exact: true })
  await expect(message).toBeInViewport()
  await expect(next).toBeInViewport()
  await next.press('Enter')
  await expect(wizard.getByRole('heading', { name: 'Choose a race' })).toBeVisible()
  await expect(progress).toHaveText('Step 4 of 8. Choose a race')
})

test('outside clicks retain wizard input and portalled choices remain usable', async ({ page }) => {
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-wizard-dismissal', CHARACTER_CREATION_GAME_DATA)
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Create new character' })
  await dialog.getByLabel('Character Name').fill('Retained Wizard Hero')

  await dialog.getByRole('combobox', { name: 'Gender' }).click()
  await page.getByRole('option', { name: 'Non-binary', exact: true }).click()
  await expect(dialog.getByRole('combobox', { name: 'Gender' })).toHaveText('Non-binary')
  await dialog.getByRole('button', { name: 'Next' }).click()
  const progress = dialog.getByRole('navigation', { name: 'Character creation progress' })
  const currentStep = progress.locator('[aria-current=step]')
  await expect(currentStep).toHaveText('Rules')
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0)
  await expect(progress.getByRole('button', { name: 'Basics, completed' })).toBeVisible()
  await expect(progress.getByRole('button', { name: 'Sourcebooks' })).toHaveCount(0)

  const dialogBounds = await dialog.boundingBox()
  if (!dialogBounds || dialogBounds.x <= 1) throw new Error('Expected space outside the wizard')
  await page.mouse.click(dialogBounds.x / 2, 10)

  await expect(dialog).toBeVisible()
  await expect(currentStep).toHaveText('Rules')
  await progress.getByRole('button', { name: 'Basics, completed' }).click()
  await expect(currentStep).toHaveText('Basics')
  await expect(dialog.getByLabel('Character Name')).toHaveValue('Retained Wizard Hero')
  await expect(dialog.getByRole('combobox', { name: 'Gender' })).toHaveText('Non-binary')

  await dialog.getByRole('button', { name: 'Close' }).click()
  await page
    .getByRole('alertdialog', { name: 'Discard character creation?' })
    .getByRole('button', { name: 'Discard changes' })
    .click()
  await expect(dialog).toBeHidden()
  await page.getByRole('button', { name: 'Create character' }).first().click()
  await expect(dialog.getByLabel('Character Name')).toHaveValue('')
  await expect(currentStep).toHaveText('Basics')
})

test('wizard exit confirmation keeps focus and input until discard is confirmed', async ({
  page,
}) => {
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-wizard-discard', CHARACTER_CREATION_GAME_DATA)
  const intermediateDialog = await page.evaluateHandle(() => {
    const result = { shown: false }
    const observer = new MutationObserver(() => {
      if (
        Array.from(document.querySelectorAll('[role="dialog"]')).some((dialog) =>
          dialog.textContent?.includes('Opening Character Creator…'),
        )
      ) {
        result.shown = true
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return { result, stop: () => observer.disconnect() }
  })
  const newCharacter = page.getByRole('button', { name: 'Create character' }).first()
  await newCharacter.click()
  const wizard = page.getByRole('dialog', { name: 'Create new character' })
  const title = wizard.getByRole('heading', { name: 'Create new character' })
  const name = wizard.getByLabel('Character Name')
  await expect(title).toBeFocused()
  expect(
    await intermediateDialog.evaluate(({ result, stop }) => {
      stop()
      return result.shown
    }),
  ).toBe(false)
  await page.keyboard.press('Tab')
  await expect(name).toBeFocused()
  await name.fill('Temporary name')
  await name.fill('')
  await wizard.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(wizard).toBeHidden()
  await expect(newCharacter).toBeFocused()
  await newCharacter.press('Enter')
  await expect(title).toBeFocused()

  const gender = wizard.getByRole('combobox', { name: 'Gender' })
  await gender.click()
  await page.getByRole('option', { name: 'Non-binary', exact: true }).click()
  await gender.click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(gender).toBeFocused()
  await page.keyboard.press('Escape')

  const confirmation = page.getByRole('alertdialog', { name: 'Discard character creation?' })
  const keepEditing = confirmation.getByRole('button', { name: 'Keep editing' })
  const discard = confirmation.getByRole('button', { name: 'Discard changes' })
  await expect(keepEditing).toBeFocused()
  await expect(wizard).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect(discard).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(keepEditing).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(confirmation).toBeHidden()
  await expect(gender).toBeFocused()
  await expect(gender).toHaveText('Non-binary')
  await expect(wizard.getByLabel('Character Name')).toHaveValue('')

  const close = wizard.getByRole('button', { name: 'Close', exact: true })
  await close.click()
  await page.mouse.click(5, 5)
  await expect(confirmation).toBeVisible()
  await keepEditing.click()
  await expect(close).toBeFocused()
  await wizard.getByRole('button', { name: 'Close', exact: true }).click()
  await discard.click()
  await expect(wizard).toBeHidden()
  await expect(newCharacter).toBeFocused()
  await newCharacter.click()
  await expect(gender).toHaveText('Female')
  await expect(wizard.getByLabel('Character Name')).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(wizard).toBeHidden()
  await expect(confirmation).toHaveCount(0)
})

test('reverted source choices adopt late recommended defaults without losing draft input', async ({
  page,
}) => {
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-wizard-late-sources', {
    ...CHARACTER_CREATION_GAME_DATA,
    sources: [
      ...CHARACTER_CREATION_GAME_DATA.sources,
      { abbreviation: 'HB', name: 'Test additional content', group: 'other' },
    ],
  })
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const wizard = page.getByRole('dialog', { name: 'Create new character' })
  await wizard.getByLabel('Character Name').fill('Temporary name')
  await wizard.getByRole('button', { name: 'Next' }).click()
  await wizard.getByRole('button', { name: /5e Legacy/ }).click()
  await wizard.getByRole('button', { name: 'Next' }).click()
  const additionalSource = wizard.getByRole('button', { name: /Test additional content/ })
  await additionalSource.click()
  await additionalSource.click()
  await wizard.getByRole('button', { name: 'Back' }).click()
  await wizard.getByRole('button', { name: 'Back' }).click()
  await page.evaluate(async () => {
    const modulePath = '/src/store/gameDataStore.ts'
    const { useGameDataStore } = await import(modulePath)
    const gameData = useGameDataStore.getState().gameData
    useGameDataStore.setState({
      gameData: {
        ...gameData,
        sources: [
          ...gameData.sources,
          { abbreviation: 'XGE', name: 'Late recommended source', group: 'supplement' },
        ],
      },
    })
  })
  await wizard.getByRole('button', { name: 'Close' }).click()
  const confirmation = page.getByRole('alertdialog', { name: 'Discard character creation?' })
  await expect(confirmation).toBeVisible()
  await confirmation.getByRole('button', { name: 'Keep editing' }).click()
  await expect(wizard.getByLabel('Character Name')).toHaveValue('Temporary name')
  await wizard.getByRole('button', { name: 'Next' }).click()
  await wizard.getByRole('button', { name: 'Next' }).click()
  await expect(wizard.locator('[data-allowed-sources-count]')).toHaveText('1')
  await expect(wizard.getByRole('button', { name: /Late recommended source/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})

test('empty source selection survives refresh under discard confirmation', async ({ page }) => {
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-wizard-empty-sources', {
    ...CHARACTER_CREATION_GAME_DATA,
    sources: [
      ...CHARACTER_CREATION_GAME_DATA.sources,
      { abbreviation: 'XGE', name: 'Recommended source', group: 'supplement' },
    ],
  })
  const newCharacter = page.getByRole('button', { name: 'Create character' }).first()
  await newCharacter.click()
  const wizard = page.getByRole('dialog', { name: 'Create new character' })
  await wizard.getByLabel('Character Name').fill('Preserved empty sources')
  await wizard.getByRole('button', { name: 'Next' }).click()
  await wizard.getByRole('button', { name: /5e Legacy/ }).click()
  await wizard.getByRole('button', { name: 'Next' }).click()
  await expect(wizard.locator('[data-allowed-sources-count]')).toHaveText('1')
  await wizard.getByRole('button', { name: 'None', exact: true }).click()
  await expect(wizard.locator('[data-allowed-sources-count]')).toHaveCount(0)
  await wizard.getByRole('button', { name: 'Close' }).click()
  const confirmation = page.getByRole('alertdialog', { name: 'Discard character creation?' })
  await expect(confirmation).toBeVisible()
  await page.evaluate(async () => {
    const modulePath = '/src/store/gameDataStore.ts'
    const { useGameDataStore } = await import(modulePath)
    const gameData = useGameDataStore.getState().gameData
    useGameDataStore.setState({
      gameData: {
        ...gameData,
        sources: [
          ...gameData.sources,
          { abbreviation: 'HB', name: 'Refresh additional content', group: 'other' },
        ],
      },
    })
  })
  await confirmation.getByRole('button', { name: 'Keep editing' }).click()
  await expect(wizard.getByRole('button', { name: /Refresh additional content/ })).toBeVisible()
  await expect(wizard.locator('[data-allowed-sources-count]')).toHaveCount(0)
  await wizard.getByRole('button', { name: 'Close' }).click()
  await confirmation.getByRole('button', { name: 'Discard changes' }).click()
  await newCharacter.click()
  await wizard.getByLabel('Character Name').fill('New wizard lifetime')
  await wizard.getByRole('button', { name: 'Next' }).click()
  await wizard.getByRole('button', { name: /5e Legacy/ }).click()
  await wizard.getByRole('button', { name: 'Next' }).click()
  await expect(wizard.locator('[data-allowed-sources-count]')).toHaveText('1')
})

test('Source guidance stays reachable while browsing and changing rule options', async ({
  page,
}) => {
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-character-creation', {
    ...GAME_DATA_WITH_MANY_SOURCES,
    optionalfeatures: [
      { name: 'Optional Rule: Test Feature', source: 'TEST30', isClassFeatureVariant: true },
    ],
  })

  await page.getByRole('button', { name: 'Create character' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Create new character' })
  await dialog.getByLabel('Character Name').fill('Warning Test')
  await expect(dialog.getByRole('button', { name: 'Upload' })).toBeInViewport()
  await expect(dialog.getByRole('button', { name: 'Clear portrait' })).toBeInViewport()
  const preview = dialog.getByRole('region', { name: 'Portrait card preview' })
  await expect(preview).toContainText('Level 1')
  await expect(preview.getByText('5e (2014)', { exact: true })).toBeVisible()
  await expect(preview.getByText('Last modified: Unsaved')).toBeVisible()
  await expect(preview.getByRole('button')).toHaveCount(0)
  const zoom = dialog.getByRole('slider', { name: 'Zoom' })
  await expect(zoom).toBeInViewport()
  await expect(zoom).toHaveAttribute('aria-valuenow', '130')
  await zoom.press('ArrowRight')
  await expect(zoom).toHaveAttribute('aria-valuenow', '135')
  await dialog.getByRole('button', { name: 'Reset view' }).click()
  await expect(zoom).toHaveAttribute('aria-valuenow', '130')
  await dialog.getByRole('button', { name: 'Next' }).click()

  await dialog.getByRole('button', { name: /5\.5e Revised/ }).click()
  const optionalFeatures = dialog.getByRole('switch', { name: 'Allow Optional Class Features' })
  await expect(optionalFeatures).toBeDisabled()
  await expect(dialog.getByText('Unavailable with selected content')).toHaveCount(0)
  const unavailable = dialog.getByRole('group', { name: 'Allow Optional Class Features' })
  await unavailable.hover()
  await expect(page.getByRole('tooltip')).toHaveText('Unavailable with selected content')
  await expect(dialog.getByRole('switch', { name: 'Any-Race Subclasses' })).toBeVisible()
  await expect(dialog.getByRole('switch', { name: 'Prefer Newer Printings' })).toBeDisabled()
  const averageHitPoints = dialog.getByRole('switch', { name: 'Average Hit Points' })
  await averageHitPoints.click()
  await expect(dialog.getByText('Ability Score Generation')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Next' }).click()
  await expect(dialog.getByRole('switch')).toHaveCount(0)
  const sourceScroller = dialog.getByRole('region', { name: 'Additional Content' })
  await expect(sourceScroller).toBeVisible()
  await expect
    .poll(() => sourceScroller.evaluate((element) => element.scrollHeight > element.clientHeight))
    .toBe(true)

  await sourceScroller.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  const sourceWarning = dialog.getByText(/Books outside the presets can include/)
  await expect(sourceWarning.locator('..')).toHaveCSS('opacity', '0')
  await dialog.getByRole('button', { name: /Test Source 30/ }).click()
  await expect(sourceWarning.locator('..')).toHaveCSS('opacity', '1')

  const rulesetWarning = dialog.getByText(
    /Revised replacements are always used.*Compatible older options remain available/,
  )
  await expect(sourceWarning).toBeInViewport()
  await expect(rulesetWarning).toBeInViewport()
  await expect(dialog.getByRole('button', { name: 'Next' })).toBeInViewport()
  await expect
    .poll(() => sourceScroller.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0)
  await dialog.getByRole('button', { name: 'Back' }).click()
  await expect(averageHitPoints).toHaveAttribute('aria-checked', 'false')
  await expect(optionalFeatures).toBeEnabled()
  await optionalFeatures.click()
  await dialog.getByRole('button', { name: 'Next' }).click()
  await dialog.getByRole('button', { name: 'None', exact: true }).click()
  await dialog.getByRole('button', { name: 'Back' }).click()
  await expect(optionalFeatures).toHaveAttribute('aria-checked', 'true')
  await expect(dialog.getByText('Currently inactive')).toBeVisible()
  await optionalFeatures.click()
  await expect(optionalFeatures).toBeDisabled()
})

test('Content search and scrolling retain source choices in compact Creator', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 640 })
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-content-search', {
    ...CHARACTER_CREATION_GAME_DATA,
    sources: [...CHARACTER_CREATION_GAME_DATA.sources, ...GAME_DATA_WITH_MANY_SOURCES.sources],
  })
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const wizard = page.getByRole('dialog', { name: 'Create new character' })
  await wizard.getByLabel('Character Name').fill('Content choices')
  await expect(wizard.getByRole('button', { name: 'Clear portrait' })).toBeInViewport()
  const originalScale = await page.evaluate(() => {
    const root = document.documentElement
    const previous = root.style.fontSize
    root.style.fontSize = '120%'
    return previous
  })
  const previewControls = wizard.locator('[data-slot="portrait-image-controls"]')
  const clearPortrait = previewControls.getByRole('button', { name: 'Clear portrait' })
  await clearPortrait.scrollIntoViewIfNeeded()
  await expect(clearPortrait).toBeInViewport({ ratio: 1 })
  await expect(previewControls.getByRole('button', { name: 'Reset view' })).toBeInViewport({
    ratio: 1,
  })
  await page.evaluate((scale) => {
    document.documentElement.style.fontSize = scale
  }, originalScale)
  await wizard.getByRole('button', { name: 'Next' }).click()
  await expect(wizard.getByRole('textbox', { name: 'Search sources' })).toHaveCount(0)
  const revisedSummary = wizard.getByText('Species have revised traits.', { exact: true })
  const summaryBounds = (await revisedSummary.boundingBox())!
  // The edition button extends over its summary, so click that part of its hit area.
  await page.mouse.click(
    summaryBounds.x + summaryBounds.width / 2,
    summaryBounds.y + summaryBounds.height / 2,
  )
  await expect(wizard.getByRole('button', { name: /5\.5e Revised/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await wizard.getByRole('button', { name: /5e Legacy/ }).click()
  await wizard.getByRole('button', { name: 'Next' }).click()
  const presets = wizard.getByRole('group', { name: 'Sourcebook presets' })
  await expect(presets.getByRole('button', { name: 'None', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  const search = wizard.getByRole('textbox', { name: 'Search sources' })
  const region = wizard.getByRole('region', { name: 'Additional Content' })
  await region.hover()
  await page.mouse.wheel(0, 320)
  await expect.poll(() => region.evaluate((node) => node.scrollTop)).toBeGreaterThan(0)
  await region.focus()
  await region.press('Home')
  await expect.poll(() => region.evaluate((node) => node.scrollTop)).toBe(0)
  await region.press('End')
  await expect.poll(() => region.evaluate((node) => node.scrollTop)).toBeGreaterThan(0)
  await search.fill('  tEsT30 ')
  const source = region.getByRole('button', { name: /Test Source 30/ })
  await expect(region.getByRole('button')).toHaveCount(1)
  await source.click()
  await expect(source).toHaveAttribute('aria-pressed', 'true')
  const selectionFilter = wizard.getByRole('combobox', { name: 'Sourcebook selection filter' })
  const title = wizard.getByRole('heading', { name: 'Choose sourcebooks', exact: true })
  await expect(title.locator('..').getByText('1 selected')).toBeVisible()
  await chooseSelectOption(selectionFilter, 'Selected only')
  await search.fill('')
  await expect(region.getByRole('button')).toHaveCount(1)
  const category = wizard.getByRole('combobox', { name: 'Sourcebook category' })
  await chooseSelectOption(category, 'Supplements')
  await expect(wizard.getByText('No books match these filters.')).toBeVisible()
  await chooseSelectOption(category, 'Other Sources')
  await expect(source).toHaveAttribute('aria-pressed', 'true')
  await chooseSelectOption(category, 'All sourcebooks')
  await chooseSelectOption(selectionFilter, 'Show all')
  await search.fill('missing source')
  await expect(
    wizard.getByRole('status').filter({ hasText: 'No sources match your search.' }),
  ).toBeVisible()
  await expect(wizard.locator('[data-allowed-sources-count]')).toHaveText('1')
  await wizard.getByRole('button', { name: 'Back' }).click()
  await wizard.getByRole('button', { name: 'Next' }).click()
  await search.fill('source 30')
  await expect(source).toHaveAttribute('aria-pressed', 'true')
  await wizard.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(region.getByRole('button', { name: /^Test Source 1\b/ })).toBeVisible()
  await expect(source).toHaveAttribute('aria-pressed', 'true')
  await expect(wizard.getByRole('button', { name: 'Next' })).toBeInViewport()
  await wizard.getByRole('button', { name: 'Next' }).click()
  await expect(wizard.getByPlaceholder('Search races...')).toBeVisible()
  await wizard.getByRole('button', { name: 'Next' }).click()
  const armor = wizard.getByText('Armor Proficiencies', { exact: true }).first()
  await expect(armor).toBeVisible()
  expect(await armor.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
})

test('creates a complete character and persists it across a full reload', async ({ page }) => {
  const { item: officialItems, itemGroup: officialGroups } = JSON.parse(
    readFileSync('resources/srd/data/items.json', 'utf8'),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-character-create-seed',
    gameData: {
      ...CHARACTER_CREATION_GAME_DATA,
      items: parseItems({
        item: officialItems.filter(
          ({ name, source }: { name: string; source: string }) =>
            source === 'PHB' && ['Amulet', 'Emblem', 'Reliquary'].includes(name),
        ),
        itemGroup: officialGroups.filter(
          ({ name, source }: { name: string; source: string }) =>
            source === 'PHB' && name === 'Holy Symbol',
        ),
      }) as GameData['items'],
      classes: CHARACTER_CREATION_GAME_DATA.classes.map((cls) => ({
        ...cls,
        startingEquipment: { defaultData: [{ a: [{ value: 200 }], b: [{ value: 300 }] }] },
        classFeatureRefs: [
          {
            ref: 'Martial Archetype|Fighter|PHB|1',
            name: 'Martial Archetype',
            className: 'Fighter',
            classSource: 'PHB',
            level: 1,
            gainSubclassFeature: true,
          },
        ],
        subclasses: [
          {
            name: 'Champion',
            shortName: 'Champion',
            source: 'PHB',
            className: 'Fighter',
            classSource: 'PHB',
          },
        ],
        startingProficiencies: {
          ...cls.startingProficiencies,
          skills: [
            {
              choose: {
                from: ['athletics', 'history', 'insight', 'perception', 'survival'],
                count: 3,
              },
            },
          ],
        },
      })),
      languages: [
        ...CHARACTER_CREATION_GAME_DATA.languages,
        { name: 'Halfling', source: 'PHB', type: 'standard' },
      ],
      backgrounds: CHARACTER_CREATION_GAME_DATA.backgrounds.map((background) => ({
        ...background,
        skillProficiencies: [{ history: true, insight: true }],
        entries: [
          ...(background.entries ?? []),
          { type: 'entries', name: 'Equipment:', entries: ['A {@item holy symbol|PHB}.'] },
          {
            type: 'entries',
            name: 'Feature: Shelter of the Faithful',
            entries: ['The local temple offers help to you and your companions.'],
          },
        ],
        startingEquipment: [
          { _: ['holy symbol|phb'] },
          { a: [{ value: 500 }], b: [{ value: 1000 }] },
        ],
      })),
      sources: [
        ...CHARACTER_CREATION_GAME_DATA.sources,
        {
          abbreviation: 'XGE',
          name: 'Provenance-only preset source',
          group: 'supplement',
          hasCharacterOptions: false,
        },
        {
          abbreviation: 'TCE',
          name: 'Revised-only preset source',
          group: 'supplement',
          minimumRuleset: '2024',
        },
      ],
    },
    characters: [],
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-character-create-seed')

  await page.getByRole('button', { name: 'Create character' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Create new character' })
  const physicalTraits = [
    { label: 'Height', placeholder: `5'10"`, value: '1.8 m' },
    { label: 'Weight', placeholder: '180 lbs', value: '73 kg' },
    { label: 'Eyes', placeholder: 'Blue', value: 'Amber' },
    { label: 'Hair', placeholder: 'Black', value: 'Silver' },
  ]

  await test.step('complete required wizard selections', async () => {
    await dialog.getByRole('button', { name: 'Next' }).click()
    await expect(dialog.getByLabel('Character Name')).toHaveAttribute('aria-invalid', 'true')
    await expect(dialog.getByText('Character name is required', { exact: true })).toBeVisible()
    await dialog.getByLabel('Character Name').fill('E2E Created Hero')
    await expect(dialog.getByLabel('Age')).toHaveAttribute('placeholder', '25')
    await expect(dialog.getByLabel('Player Name')).toHaveCount(0)
    for (const { label, placeholder, value } of physicalTraits) {
      const field = dialog.getByLabel(label, { exact: true })
      await expect(field).toHaveAttribute('placeholder', placeholder)
      await expect(field).toHaveValue('')
      await field.fill(value)
    }
    await dialog.getByRole('button', { name: 'Next' }).click()

    await expect(dialog.getByRole('button', { name: /5e Legacy/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await dialog.getByRole('button', { name: 'Next' }).click()

    await expect(dialog.getByRole('heading', { name: 'Choose sourcebooks' })).toBeVisible()
    await page.evaluate(async () => {
      const modulePath = '/src/store/gameDataStore.ts'
      const { useGameDataStore } = await import(modulePath)
      const gameData = useGameDataStore.getState().gameData
      useGameDataStore.setState({
        gameData: {
          ...gameData,
          sources: [
            ...gameData.sources,
            { abbreviation: 'LATE', name: 'Late catalog addition', group: 'other' },
          ],
        },
      })
    })
    await expect(dialog.getByRole('button', { name: /Late catalog addition/ })).toBeVisible()
    await expect(dialog.locator('[data-allowed-sources-count]')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Next' }).click()
    await dialog.getByRole('button', { name: /Human\s+PHB/ }).click()
    await expect(dialog.getByRole('region', { name: 'Race Options' })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Next' }).click()

    await dialog.getByRole('button', { name: /Fighter\s+PHB/ }).click()
    const next = dialog.getByRole('button', { name: 'Next' })
    await expect(dialog.getByRole('region', { name: 'Class Options' })).toBeVisible()
    await expect(next).toBeEnabled()
    const classDetails = dialog.getByRole('region', { name: 'Class Details' })
    const proficiencyNames = ['Armor Proficiencies', 'Weapon Proficiencies', 'Tool Proficiencies']
    const training = await Promise.all(
      proficiencyNames.map((name) => classDetails.getByRole('heading', { name }).boundingBox()),
    )
    expect(training.map((box) => box!.y)).toEqual(Array(3).fill(training[0]!.y))
    expect(training[0]!.x).toBeLessThan(training[1]!.x)
    expect(training[1]!.x).toBeLessThan(training[2]!.x)
    const classOffers = classDetails.getByRole('region', { name: 'Starting Equipment' })
    const firstOffer = (await classOffers.getByText('2 gp', { exact: true }).boundingBox())!
    const secondOffer = (await classOffers.getByText('3 gp', { exact: true }).boundingBox())!
    expect(firstOffer.y).toBe(secondOffer.y)
    expect(firstOffer.x).toBeLessThan(secondOffer.x)
    await page.screenshot({ path: test.info().outputPath('creator-class-columns.png') })
    const classSkill = dialog.getByRole('combobox', { name: /^Skill Proficiency · Fighter/ })
    await classSkill.nth(0).click()
    await page.getByRole('option', { name: 'History', exact: true }).click()
    await classSkill.nth(1).click()
    await page.getByRole('option', { name: 'Insight', exact: true }).click()
    await classSkill.nth(2).click()
    await page.getByRole('option', { name: 'Athletics', exact: true }).click()
    const subclassAction = dialog.getByRole('button', { name: 'Choose Martial Archetype' })
    await subclassAction.click()
    const subclassPicker = page.getByRole('dialog', { name: 'Choose Martial Archetype' })
    await subclassPicker.getByRole('button').filter({ hasText: 'Champion' }).click()
    await subclassPicker.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(subclassPicker).toBeHidden()
    await expect(dialog.getByRole('button', { name: 'Change martial archetype' })).toBeFocused()
    const classPackage = dialog.getByRole('combobox', { name: 'Class starting equipment choice 1' })
    await classPackage.click()
    await page.getByRole('option', { name: '3 gp', exact: true }).click()
    await expect(classPackage).toHaveText('3 gp')
    await expect(next).toBeEnabled()
    await next.click()

    await dialog.getByRole('button', { name: /Acolyte\s+PHB/ }).click()
    await expect(dialog.getByRole('region', { name: 'Background Options' })).toBeVisible()
    const backgroundDetails = dialog.getByRole('region', { name: 'Background Details' })
    const featureLabel = backgroundDetails.getByRole('heading', { name: 'Background Feature' })
    const feature = backgroundDetails.getByRole('button', { name: 'Shelter of the Faithful' })
    expect((await feature.boundingBox())!.x).toBe((await featureLabel.boundingBox())!.x)
    const equipment = backgroundDetails.getByRole('region', { name: 'Starting Equipment' })
    const included = equipment.getByRole('heading', { name: 'Included' })
    const chooseOne = equipment.getByRole('heading', { name: 'Choose one' })
    expect((await included.boundingBox())!.y).toBe((await chooseOne.boundingBox())!.y)
    expect((await included.boundingBox())!.x).toBeLessThan((await chooseOne.boundingBox())!.x)
    await expect(next).toBeEnabled()
    const languages = dialog.getByRole('combobox', { name: /^Language Proficiency · Acolyte/ })
    await languages.nth(0).click()
    await page.getByRole('option', { name: 'Elvish', exact: true }).click()
    await expect(next).toBeEnabled()
    await languages.nth(1).click()
    await page.getByRole('option', { name: 'Halfling', exact: true }).click()
    const backgroundPackage = dialog.getByRole('combobox', {
      name: 'Background starting equipment choice 2',
    })
    const holySymbol = dialog.getByRole('combobox', { name: /Choose holy symbol/ })
    await expect(next).toBeEnabled()
    await holySymbol.click()
    await page.getByRole('option', { name: 'Amulet', exact: true }).click()
    await expect(holySymbol).toHaveText('Amulet')
    await expect(next).toBeEnabled()

    await page.setViewportSize({ width: 900, height: 640 })
    await backgroundPackage.scrollIntoViewIfNeeded()
    await expect(backgroundPackage).toBeInViewport()
    await backgroundPackage.click()
    await expect(page.getByRole('option', { name: '5 gp', exact: true })).toBeVisible()
    await page.getByRole('option', { name: '10 gp', exact: true }).click()
    await expect(backgroundPackage).toHaveText('10 gp')
    await expect(backgroundPackage).toBeFocused()
    await backgroundPackage.press('Enter')
    await expect(page.getByRole('option', { name: '5 gp', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(backgroundPackage).toBeFocused()
    await expect(
      page.getByRole('alertdialog', { name: 'Discard character creation?' }),
    ).toHaveCount(0)
    await expect(next).toBeEnabled()
    await page.screenshot({ path: test.info().outputPath('creator-background-options.png') })
    await page.setViewportSize({ width: 1280, height: 720 })
    expect(await readPersistedCharacters(page)).toHaveLength(0)
    await next.click()
    const overlap = page.getByRole('alertdialog', { name: 'Replace overlapping proficiencies' })
    const history = overlap.getByRole('combobox', { name: 'Replace History for Fighter' })
    const insight = overlap.getByRole('combobox', { name: 'Replace Insight for Fighter' })
    const saveReplacements = overlap.getByRole('button', { name: 'Save & continue' })
    await expect(overlap).toHaveAccessibleDescription(
      /Acolyte background grants History and Insight/,
    )
    await expect(saveReplacements).toBeDisabled()
    await history.click()
    await expect(page.getByRole('option', { name: /^(Athletics|History|Insight)$/ })).toHaveCount(0)
    await page.getByRole('option', { name: 'Perception', exact: true }).click()
    await overlap.getByRole('button', { name: 'Return to Backgrounds' }).click()
    await expect(overlap).toBeHidden()
    await expect(next).toBeFocused()
    await expect(dialog.getByRole('button', { name: /Acolyte\s+PHB/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await next.click()
    await expect(overlap).toBeVisible()
    await expect(history).toHaveText('Choose a proficiency')
    await history.click()
    await page.getByRole('option', { name: 'Perception', exact: true }).click()
    await expect(saveReplacements).toBeDisabled()
    await insight.click()
    await expect(page.getByRole('option', { name: 'Perception', exact: true })).toHaveCount(0)
    await page.getByRole('option', { name: 'Survival', exact: true }).click()
    await saveReplacements.click()

    await expect(dialog.getByRole('tab', { name: 'Point Buy' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Reset base scores' })).toHaveCount(0)
    await expect(dialog.getByText('27 of 27 points remaining')).toBeVisible()
    await dialog.getByRole('button', { name: 'Increase strength' }).click()
    await expect(dialog.getByText('26 of 27 points remaining')).toBeVisible()
    await expect(next).toBeEnabled()
    for (const [ability, increases] of [
      ['strength', 6],
      ['dexterity', 7],
      ['constitution', 6],
    ] as const) {
      const increase = dialog.getByRole('button', { name: `Increase ${ability}` })
      for (let index = 0; index < increases; index++) await increase.click()
    }
    await expect(dialog.getByText('2 of 27 points remaining')).toBeVisible()
    await next.click()
  })

  await test.step('review and create', async () => {
    await expect(dialog.getByRole('heading', { name: 'Review your character' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: /^Choices,/ })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Background, completed' }).click()
    const equipmentOffers = dialog.getByRole('region', { name: 'Starting Equipment', exact: true })
    await expect(equipmentOffers.getByText('5 gp', { exact: true })).toBeVisible()
    await expect(equipmentOffers.getByText('10 gp', { exact: true })).toBeVisible()
    await expect(equipmentOffers.getByText('Amulet', { exact: true })).toHaveCount(0)

    await expect(
      dialog.getByRole('combobox', { name: /^Language Proficiency · Acolyte.*Choice 1/ }),
    ).toHaveText('Elvish')
    await expect(
      dialog.getByRole('combobox', { name: /Background starting equipment choice 2/ }),
    ).toHaveText('10 gp')
    await expect(dialog.getByRole('combobox', { name: /Choose holy symbol/ })).toHaveText('Amulet')
    await dialog.getByRole('button', { name: 'Next' }).click()
    await dialog.getByRole('button', { name: 'Next' }).click()
    await expect(dialog.getByText('E2E Created Hero')).toBeVisible()
    await expect(dialog.getByText('Acolyte', { exact: true })).toBeVisible()
    await expect(dialog.getByText('5e Legacy (2014)', { exact: true })).toBeVisible()
    await expect(
      dialog.getByText(
        'No additional sourcebooks selected. Core rules for this edition are included.',
      ),
    ).toBeVisible()
    await dialog.getByRole('button', { name: 'Create' }).click()
    await expect(dialog).toBeHidden()
    await expect(page).toHaveURL(/\/$/)
  })

  await expect(page.getByText('E2E Created Hero').first()).toBeVisible()
  await expect
    .poll(async () => {
      const characters = (await readPersistedCharacters(page)) as Array<{
        name?: string
        proficiencies?: { languages: string[]; skills: string[] }
        provenance?: {
          choices: Array<{ domain: string; sourceTag: { sourceType: string }; selected: string[] }>
        }
        backgroundEquipmentChoices?: string[]
        backgroundEquipmentItemChoices?: Record<string, { name: string; source: string }[]>
        classEquipmentChoices?: Record<string, string[]>
        classProgression?: { subclass?: string; subclassSource?: string }[]
        currency?: { gp: number }
      }>
      const created = characters.find((character) => character.name === 'E2E Created Hero')
      return {
        languages: created?.proficiencies?.languages.map((language) => language.toLowerCase()),
        skills: created?.proficiencies?.skills,
        classSkills: created?.provenance?.choices.find(
          (choice) => choice.domain === 'skills' && choice.sourceTag.sourceType === 'class',
        )?.selected,
        backgroundEquipmentChoices: created?.backgroundEquipmentChoices,
        backgroundItems: Object.values(created?.backgroundEquipmentItemChoices ?? {}).flat(),
        classEquipmentChoices: created?.classEquipmentChoices,
        subclass: created?.classProgression?.[0]?.subclass,
        subclassSource: created?.classProgression?.[0]?.subclassSource,
        gold: created?.currency?.gp,
      }
    })
    .toMatchObject({
      languages: expect.arrayContaining(['elvish', 'halfling']),
      skills: expect.arrayContaining(['athletics', 'history', 'insight', 'perception', 'survival']),
      classSkills: ['athletics', 'perception', 'survival'],
      backgroundEquipmentChoices: ['', 'b'],
      backgroundItems: [{ name: 'Amulet', source: 'PHB' }],
      classEquipmentChoices: { 'Fighter|PHB': ['b'] },
      subclass: 'Champion',
      subclassSource: 'PHB',
      gold: 13,
    })

  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-character-create-seed')
  await expect(page.getByText('E2E Created Hero').first()).toBeVisible()

  await selectCharacterFromHome(page, 'E2E Created Hero')
  await page.goto('/#/details/characteristics')
  for (const { label, value } of physicalTraits) {
    await expect(page.getByLabel(label, { exact: true })).toHaveValue(value)
  }
  await expect(page.getByPlaceholder('Player name', { exact: true })).toHaveValue('')

  await test.step('edit both starting grants and retry acknowledged Save', async () => {
    const read = async () =>
      characterPersistenceSchema.array().parse(await readPersistedCharacters(page))[0]
    const created = await read()
    const starterHistory = created.history?.entries ?? []
    expect(starterHistory.filter((entry) => entry.kind === 'starting-package')).toEqual([
      expect.objectContaining({
        owner: { role: 'class', name: 'Fighter', source: 'PHB' },
        block: 0,
        before: null,
        after: 'b',
      }),
      expect.objectContaining({
        owner: { role: 'background', name: 'Acolyte', source: 'PHB' },
        block: 1,
        before: null,
        after: 'b',
      }),
    ])
    expect(starterHistory.filter((entry) => entry.kind === 'starting-items')).toEqual([
      expect.objectContaining({
        owner: { role: 'background', name: 'Acolyte', source: 'PHB' },
        slot: '0:_:0',
        before: [],
        after: [{ name: 'Amulet', source: 'PHB' }],
      }),
    ])
    const starterChoices = starterHistory.filter(
      (entry) => entry.kind === 'starting-package' || entry.kind === 'starting-items',
    )
    expect(new Set(starterChoices.map(({ operationId }) => operationId)).size).toBe(3)

    await page.getByRole('link', { name: 'Background', exact: true }).click()
    const background = page.getByRole('region', { name: 'Background Options' })
    await background.getByRole('combobox', { name: /Choose holy symbol/ }).press('Enter')
    await page.getByRole('option', { name: 'Emblem', exact: true }).click()
    await expect(background.getByRole('combobox', { name: /Choose holy symbol/ })).toHaveText(
      'Emblem',
    )

    await page.getByRole('link', { name: 'Class', exact: true }).click()
    const classOptions = page.getByRole('region', { name: 'Class Options' })
    await classOptions
      .getByRole('combobox', { name: 'Class starting equipment choice 1' })
      .press('Enter')
    await page.getByRole('option', { name: '2 gp', exact: true }).click()
    await expect(
      classOptions.getByRole('combobox', { name: 'Class starting equipment choice 1' }),
    ).toHaveText('2 gp')
    expect(await read()).toEqual(created)

    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function (value, key) {
        if (key === 'character-storage') {
          IDBObjectStore.prototype.put = put
          throw new DOMException('Injected write failure', 'QuotaExceededError')
        }
        return put.call(this, value, key)
      }
    })
    const save = page.getByRole('button', { name: 'Save character', exact: true })
    await save.click()
    await expect(page.getByText('Could not save character', { exact: true })).toBeVisible()
    expect(await read()).toEqual(created)
    await save.click()
    await expect(save).toBeDisabled()
    const saved = await read()
    expect(saved.currency?.gp).toBe(12)
    expect(saved.classEquipmentChoices?.['Fighter|PHB']).toEqual(['a'])
    expect(saved.startingEquipmentGrants?.background?.items).toEqual([
      expect.objectContaining({ reference: { kind: 'item', name: 'Emblem', source: 'PHB' } }),
    ])
    expect(saved.proficiencies).toEqual(created.proficiencies)
    expect(saved.history?.entries.slice(0, starterHistory.length)).toEqual(starterHistory)
    const edits = saved.history?.entries.slice(starterHistory.length) ?? []
    expect(edits.filter((entry) => entry.kind === 'starting-items')).toEqual([
      expect.objectContaining({
        owner: { role: 'background', name: 'Acolyte', source: 'PHB' },
        before: [{ name: 'Amulet', source: 'PHB' }],
        after: [{ name: 'Emblem', source: 'PHB' }],
      }),
    ])
    expect(edits.filter((entry) => entry.kind === 'starting-package')).toEqual([
      expect.objectContaining({
        owner: { role: 'class', name: 'Fighter', source: 'PHB' },
        before: 'b',
        after: 'a',
      }),
    ])
    expect(new Set(edits.map(({ operationId }) => operationId)).size).toBe(2)
    expect(new Set(saved.history?.entries.map(({ id }) => id)).size).toBe(
      saved.history?.entries.length,
    )

    await page.reload()
    await selectCharacterFromHome(page, 'E2E Created Hero')
    expect(await read()).toEqual(saved)
    for (const file of [prepareCharacterDownload(saved), prepareLibraryDownload([saved])]) {
      const restored = prepareCharacterImport(
        file.text,
        file.filename,
        (value) => characterPersistenceSchema.safeParse(value).error?.message ?? null,
      )
      expect(restored.failures).toEqual([])
      expect(restored.characters[0].character.history).toEqual(saved.history)
    }
    await page.goto('/#/character-sheet/2014/official')
    await page.getByRole('button', { name: 'Generate preview' }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
    const output = await PDFDocument.load(readFileSync(await (await download).path()))
    expect(output.getForm().getTextField('Equipment').getText()).toContain('Emblem')
    expect(output.getForm().getTextField('GP').getText()).toBe('12')
  })

  await page.goto('/#/build/ability-scores')
  await expect(page.getByRole('tab', { name: 'Point Buy' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(page.getByText('2 of 27 points remaining')).toBeVisible()
  await page.getByRole('button', { name: 'Decrease dexterity' }).click()
  await expect(page.getByText('4 of 27 points remaining')).toBeVisible()
  const increaseWisdom = page.getByRole('button', { name: 'Increase wisdom' })
  await increaseWisdom.click()
  await increaseWisdom.click()
  await expect(page.getByText('2 of 27 points remaining')).toBeVisible()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect
    .poll(async () => {
      const characters = (await readPersistedCharacters(page)) as Array<{
        name?: string
        abilityScores?: { dexterity?: number; wisdom?: number }
      }>
      return characters.find((character) => character.name === 'E2E Created Hero')?.abilityScores
    })
    .toMatchObject({ dexterity: 14, wisdom: 10 })
})

test('creates a character with unfinished Race, Class, and Background options', async ({
  page,
}) => {
  const races = parseRaces(
    JSON.parse(readFileSync('resources/srd/data/races.json', 'utf8')),
  ) as Race5e[]
  const dragonborn = races.find(({ name, source }) => name === 'Dragonborn' && source === 'PHB')!
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-creator-unfinished-options',
    gameData: {
      ...CHARACTER_CREATION_GAME_DATA,
      races: [dragonborn],
      languages: [
        ...CHARACTER_CREATION_GAME_DATA.languages,
        { name: 'Halfling', source: 'PHB', type: 'standard' },
      ],
      classes: CHARACTER_CREATION_GAME_DATA.classes.map((cls) => ({
        ...cls,
        startingProficiencies: {
          ...cls.startingProficiencies,
          skills: [{ choose: { from: ['athletics', 'history'], count: 1 } }],
        },
      })),
    },
    characters: [],
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-creator-unfinished-options')
  await expect(page.getByRole('heading', { name: 'No Characters Yet' })).toBeVisible()
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const creator = page.getByRole('dialog', { name: 'Create new character' })
  const next = creator.getByRole('button', { name: 'Next', exact: true })
  await creator.getByLabel('Character Name').fill('Unfinished Options')
  for (let index = 0; index < 3; index++) await next.click()

  await expect(creator.getByRole('combobox', { name: 'Draconic Ancestry' })).toHaveText(
    'Choose an ancestry',
  )
  await expect(creator.getByRole('heading', { name: 'Darkvision' }).locator('..')).toHaveText(
    'Darkvision—',
  )
  await expect(creator.getByText('Choices remaining', { exact: true })).toHaveCount(0)
  await expect(next).toBeEnabled()
  await next.click()

  await expect(
    creator.getByRole('combobox', { name: /^Skill Proficiency · Fighter/ }).first(),
  ).toBeVisible()
  await expect(next).toBeEnabled()
  await next.click()

  const language = creator
    .getByRole('combobox', { name: /^Language Proficiency · Acolyte/ })
    .first()
  await language.click()
  await page.getByRole('option', { name: 'Elvish', exact: true }).click()
  await expect(language).toBeVisible()
  await expect(next).toBeEnabled()
  await next.click()

  await creator.getByRole('tab', { name: 'Standard Array' }).click()
  await next.click()
  await creator.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(creator).toBeHidden()
  await expect(page.getByRole('heading', { name: 'No Characters Yet' })).toHaveCount(0)
  await expect(page.getByRole('searchbox', { name: 'Search characters' })).toBeFocused()
  await expect
    .poll(async () => {
      const [saved] = (await readPersistedCharacters(page)) as Array<{
        race?: string
        subrace?: string
        proficiencies?: { languages?: string[]; skills?: string[] }
      }>
      return (
        saved && {
          race: saved.race,
          subrace: saved.subrace ?? null,
          languages: saved.proficiencies?.languages?.map((item) => item.toLowerCase()),
          skills: saved.proficiencies?.skills,
        }
      )
    })
    .toMatchObject({
      race: 'Dragonborn',
      subrace: null,
      languages: expect.arrayContaining(['elvish']),
      skills: [],
    })
  await page.goto('/#/build/race')
  await page.getByRole('combobox', { name: 'Draconic Ancestry' }).click()
  await page.getByRole('option', { name: /^Blue\b/ }).click()
  await page.getByRole('button', { name: 'Save character' }).click()
  const parent = { name: 'Dragonborn', source: 'PHB' }
  await expect
    .poll(async () => {
      const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
      return saved.history?.entries.filter(({ kind }) => kind === 'origin-race')
    })
    .toMatchObject([
      { before: null, after: { parent } },
      {
        before: { parent },
        after: { parent, child: { name: 'Dragonborn (Blue)', source: 'PHB' } },
      },
    ])
})

test('edits race options in the responsive Race step and saves the latest draft', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 1024 })
  await page.goto('/')
  const trailborn = {
    name: 'Trailborn',
    source: 'PHB',
    size: ['S', 'M'],
    page: 37,
    speed: 30,
    ability: [{ con: 1, choose: { from: ['str', 'dex'], amount: 1, count: 1 } }],
    languageProficiencies: [
      { common: true },
      { choose: { from: ['dwarvish', 'elvish'], count: 1 } },
    ],
    skillProficiencies: [{ perception: true }],
    additionalSpells: [
      {
        known: { 1: { _: [{ choose: 'level=0|class=Wizard' }] } },
        ability: { choose: ['int', 'cha'] },
      },
    ],
    resist: ['cold'],
    entries: ['Trailborn travel the foothills.'],
  }
  await seedAppState(page, {
    sourcePath: 'e2e-creator-race-choices',
    gameData: {
      ...CHARACTER_CREATION_GAME_DATA,
      races: parseRaces({
        race: [
          trailborn,
          { ...trailborn, name: 'Woodborn', ability: [{ con: 1 }], languageProficiencies: [] },
        ],
      }) as Race5e[],
      spells: [
        makeSpellFixture({
          name: 'Light',
          source: 'PHB',
          level: 0,
          classes: { fromClassList: [{ name: 'Wizard', source: 'PHB' }] },
        }),
        makeSpellFixture({
          name: 'Mage Hand',
          source: 'PHB',
          level: 0,
          classes: { fromClassList: [{ name: 'Wizard', source: 'PHB' }] },
        }),
      ],
      languages: [
        ...CHARACTER_CREATION_GAME_DATA.languages,
        { name: 'Dwarvish', source: 'PHB', type: 'standard' },
        { name: 'Gnomish', source: 'PHB', type: 'standard' },
        { name: 'Halfling', source: 'PHB', type: 'standard' },
      ],
    },
    characters: [],
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-creator-race-choices')
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Create new character' })
  const next = dialog.getByRole('button', { name: 'Next', exact: true })
  const choose = async (label: string | RegExp, option: string) => {
    await dialog.getByRole('combobox', { name: label }).click()
    await page.getByRole('option', { name: option, exact: true }).click()
  }
  await dialog.getByLabel('Character Name').fill('Trailborn Hero')
  for (const title of ['Choose rules', 'Choose sourcebooks', 'Choose a race']) {
    await next.click()
    if (title !== 'Choose rules')
      await expect(dialog.getByRole('heading', { name: title })).toBeVisible()
  }
  const description = dialog.getByRole('region', { name: 'Race Details' })
  const choices = dialog.getByRole('region', { name: 'Race Options' })
  const racial = choices.getByRole('group', { name: 'Ability Score Improvement' })
  await expect(next).toBeEnabled()
  await dialog.getByRole('button', { name: /Woodborn\s+PHB/ }).click()
  await expect(
    choices.getByRole('combobox', { name: /Woodborn spellcasting ability/ }),
  ).toBeVisible()
  const woodbornHeight = (await choices.boundingBox())!.height
  await dialog.getByRole('button', { name: /Trailborn\s+PHB/ }).click()
  await expect(
    choices.getByRole('combobox', { name: /Trailborn spellcasting ability/ }),
  ).toBeVisible()
  await expect
    .poll(async () => (await choices.boundingBox())!.height)
    .toBeGreaterThan(woodbornHeight)
  const resize = choices.getByRole('separator', { name: 'Resize Race Options' })
  const bodyId = await resize.getAttribute('aria-controls')
  const optionsBody = choices.locator(`[id="${bodyId}"]`)
  await expect
    .poll(() => optionsBody.evaluate((body) => body.scrollHeight - body.clientHeight))
    .toBe(0)
  expect(
    await choices.evaluate((section) => section.clientHeight / section.parentElement!.clientHeight),
  ).toBeGreaterThan(0.5)
  await expect
    .poll(() => description.evaluate((section) => section.scrollHeight - section.clientHeight))
    .toBe(0)
  await expect(description.getByText(/^CON \+1 · 1 ability/)).toBeVisible()
  await expect(description.getByText(/^Common,/)).toBeVisible()
  await expect(description.getByText('Perception', { exact: true })).toBeVisible()
  await expect(description.getByText('Cold', { exact: true })).toBeVisible()
  await expect(description.getByText('Size', { exact: true })).toBeVisible()
  await expect(description.getByText('Trailborn travel the foothills.')).toHaveCount(0)
  await expect(
    dialog.getByRole('heading', { name: 'Trailborn', exact: true }).locator('..'),
  ).toContainText(/PHB\s*p. 37/)
  await expect(description.getByRole('combobox')).toHaveCount(0)
  await expect(choices).toBeVisible()
  await expect
    .poll(async () => (await choices.boundingBox())!.y - (await description.boundingBox())!.y)
    .toBeGreaterThan(0)
  const automaticHeight = (await choices.boundingBox())!.height
  const size = choices.getByRole('combobox', { name: 'Racial size' })
  await expect(size).toHaveText('Medium')
  await choose('Racial size', 'Small')
  await choose(/^Racial ability bonus/, 'DEX')
  expect((await choices.boundingBox())!.height).toBe(automaticHeight)
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect
    .poll(async () => (await choices.boundingBox())!.y - (await description.boundingBox())!.y)
    .toBeGreaterThan(0)
  await expect
    .poll(() => description.evaluate((section) => section.scrollHeight - section.clientHeight))
    .toBe(0)
  const originalHeight = (await choices.boundingBox())!.height
  await resize.press('ArrowUp')
  await expect
    .poll(async () => (await choices.boundingBox())!.height)
    .toBeGreaterThan(originalHeight)
  await resize.press('Home')
  await expect(resize).toHaveAttribute(
    'aria-valuenow',
    (await resize.getAttribute('aria-valuemin'))!,
  )
  await resize.press('ArrowUp')
  await resize.press('ArrowUp')
  await page.screenshot({ path: test.info().outputPath('creator-race-options.png') })
  await expect(racial.getByRole('combobox', { name: /^Racial ability bonus/ })).toHaveText('DEX')
  await expect(racial.getByText('Complete', { exact: true })).toBeVisible()
  await expect(next).toBeEnabled()
  await choose(/^Language Proficiency · Trailborn/, 'Elvish')
  await expect(next).toBeEnabled()
  const castingAbility = choices.getByRole('combobox', { name: /Trailborn spellcasting ability/ })
  await choose(/Trailborn spellcasting ability/, 'Intelligence')
  await expect(castingAbility).toHaveText('Intelligence')
  await expect(next).toBeEnabled()
  const spellButton = choices.getByRole('button', { name: /(?:Choose|Change) .*spell choice 1/ })
  const picker = page.getByRole('dialog', { name: 'Choose racial cantrips' })
  const pickCantrip = async (name: string) => {
    await spellButton.click()
    await picker
      .getByRole('button')
      .filter({ has: page.getByText(name, { exact: true }) })
      .click()
  }
  const confirmCantrip = picker.getByRole('button', { name: 'Confirm', exact: true })
  await pickCantrip('Light')
  await confirmCantrip.click()
  const spellPill = choices.getByText('Light', { exact: true })
  await expect(spellPill).toBeVisible()
  await expect(spellButton).toBeVisible()
  await expect(
    choices.getByRole('button', { name: 'Remove Light from Trailborn cantrips' }),
  ).toHaveCount(0)
  await expect(
    spellPill.locator('xpath=ancestor::section[1]').getByText('Complete', { exact: true }),
  ).toBeVisible()
  await pickCantrip('Mage Hand')
  await picker.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(spellPill).toBeVisible()
  await pickCantrip('Mage Hand')
  await confirmCantrip.click()
  await expect(spellPill).toHaveCount(0)
  const mageHand = choices.getByText('Mage Hand', { exact: true })
  await expect(mageHand).toBeVisible()
  await pickCantrip('Mage Hand')
  await confirmCantrip.click()
  await expect(mageHand).toHaveCount(0)
  await expect(castingAbility).toHaveText('Intelligence')
  await expect(next).toBeEnabled()
  await pickCantrip('Light')
  await confirmCantrip.click()
  await castingAbility.click()
  await page.getByRole('option', { name: 'Clear selection', exact: true }).click()
  await expect(castingAbility).toBeVisible()
  await expect(spellPill).toBeVisible()
  await expect(next).toBeEnabled()
  await choose(/Trailborn spellcasting ability/, 'Intelligence')
  await expect(next).toBeEnabled()

  await page.setViewportSize({ width: 900, height: 640 })
  await expect(description).toBeVisible()
  await expect
    .poll(async () => (await choices.boundingBox())!.y - (await description.boundingBox())!.y)
    .toBeGreaterThan(0)
  await page.setViewportSize({ width: 760, height: 640 })
  await expect
    .poll(async () => (await choices.boundingBox())!.y - (await description.boundingBox())!.y)
    .toBeGreaterThan(0)
  await resize.scrollIntoViewIfNeeded()
  const compactGrip = (await resize.boundingBox())!
  const compactHeight = (await choices.boundingBox())!.height
  const compactGripX = compactGrip.x + compactGrip.width / 2
  const compactGripY = compactGrip.y + compactGrip.height / 2
  await page.mouse.move(compactGripX, compactGripY)
  await page.mouse.down()
  await page.mouse.move(compactGripX, compactGripY - 32, { steps: 4 })
  await page.mouse.up()
  await expect
    .poll(async () => (await choices.boundingBox())!.height)
    .toBeCloseTo(compactHeight + 32, 0)
  expect((await resize.boundingBox())!.y).toBeCloseTo(compactGrip.y - 32, 0)
  await page.setViewportSize({ width: 900, height: 640 })
  const savedHeight = (await resize.getAttribute('aria-valuenow'))!
  await dialog.getByRole('button', { name: 'Back', exact: true }).click()
  await next.click()
  await expect(resize).toHaveAttribute('aria-valuenow', savedHeight)
  await resize.press('Enter')
  await expect
    .poll(() => description.evaluate((section) => section.scrollHeight - section.clientHeight))
    .toBe(0)
  await expect(
    choices.getByRole('combobox', { name: /^Language Proficiency · Trailborn/ }),
  ).toHaveText('Elvish')
  await expect(size).toHaveText('Small')
  await choices.scrollIntoViewIfNeeded()
  await next.click()
  await expect(dialog.getByRole('heading', { name: 'Choose a class' })).toBeVisible()
  await next.click()

  await expect(
    dialog.getByText('Language Proficiency · Trailborn (PHB)', { exact: true }),
  ).toHaveCount(0)
  await choose(/^Language Proficiency · Acolyte.*Choice 1/, 'Halfling')
  await choose(/^Language Proficiency · Acolyte.*Choice 2/, 'Gnomish')
  await next.click()
  await dialog.getByRole('tab', { name: 'Standard Array' }).click()
  const abilityBonuses = dialog.getByRole('region', { name: 'Racial bonuses' })
  await expect(abilityBonuses.getByText('CON +1')).toBeVisible()
  await expect(abilityBonuses.getByRole('combobox', { name: /^Racial ability bonus/ })).toHaveText(
    'DEX',
  )
  await choose(/^Racial ability bonus/, 'STR')
  await next.click()
  await expect(dialog.getByText('Small', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Rules, completed' }).click()
  await dialog.getByRole('button', { name: /5.5e Revised/ }).click()
  await dialog.getByRole('button', { name: /5e Legacy/ }).click()
  await next.click()
  await next.click()
  await expect(dialog.getByRole('heading', { name: 'Choose a race' })).toBeVisible()

  await choices.getByRole('combobox', { name: /^Language Proficiency · Trailborn/ }).click()
  await page.getByRole('option', { name: 'Clear selection', exact: true }).click()
  await expect(next).toBeEnabled()
  await dialog.getByRole('combobox', { name: /^Language Proficiency · Trailborn/ }).click()
  await expect(page.getByRole('option', { name: 'Elvish', exact: true })).toBeVisible()
  await page.getByRole('option', { name: 'Dwarvish', exact: true }).click()
  expect(await readPersistedCharacters(page)).toHaveLength(0)
  await next.click()
  await next.click()

  await expect(
    dialog.getByRole('combobox', { name: /^Language Proficiency · Acolyte.*Choice 1/ }),
  ).toHaveText('Halfling')
  await next.click()
  const racialBonus = abilityBonuses.getByRole('combobox', { name: /^Racial ability bonus/ })
  await expect(racialBonus).toHaveText('STR')
  await choose(/^Racial ability bonus/, 'DEX')
  await next.click()
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toBeHidden()
  await expect
    .poll(async () => {
      const [saved] = (await readPersistedCharacters(page)) as Array<{
        raceSize: string
        raceAsiChoices: string[][]
        proficiencies: { languages: string[]; skills: string[] }
        spells: {
          spellProfiles: Array<{ type: string; cantrips: string[]; castingAbility?: string }>
        }
      }>
      return (
        saved && {
          size: saved.raceSize,
          bonuses: saved.raceAsiChoices,
          languages: saved.proficiencies.languages.map((name) => name.toLowerCase()).sort(),
          skills: saved.proficiencies.skills,
          racialSpells: saved.spells.spellProfiles
            .filter(({ type }) => type === 'racial')
            .map(({ cantrips, castingAbility }) => ({ cantrips, castingAbility })),
        }
      )
    })
    .toEqual({
      size: 'S',
      bonuses: [['dexterity']],
      languages: ['common', 'dwarvish', 'gnomish', 'halfling'],
      skills: ['perception'],
      racialSpells: [{ cantrips: ['Light|PHB'], castingAbility: 'int' }],
    })

  const read = async () =>
    characterPersistenceSchema.array().parse(await readPersistedCharacters(page))[0]
  const created = await read()
  const trailbornOwner = { parent: { name: 'Trailborn', source: 'PHB' } }
  const acolyteOwner = { name: 'Acolyte', source: 'PHB' }
  expect(created.history?.entries.filter(({ kind }) => kind.startsWith('origin-'))).toMatchObject([
    { kind: 'origin-race', before: null, after: trailbornOwner },
    { kind: 'origin-background', before: null, after: acolyteOwner },
    { kind: 'origin-size', race: trailbornOwner, before: null, after: 'S' },
    {
      kind: 'origin-racial-abilities',
      race: trailbornOwner,
      before: { choices: [] },
      after: { choices: [['dexterity']] },
    },
    {
      kind: 'origin-racial-abilities',
      race: trailbornOwner,
      before: { choices: [['dexterity']] },
      after: { choices: [['strength']] },
    },
    {
      kind: 'origin-racial-abilities',
      race: trailbornOwner,
      before: { choices: [['strength']] },
      after: { choices: [['dexterity']] },
    },
  ])
  expect(
    created.history?.entries.filter(({ kind }) => kind === 'racial-spell-choice'),
  ).toMatchObject([
    { context: trailbornOwner, ownerType: 'race', before: [], after: ['Light|PHB'] },
    { context: trailbornOwner, ownerType: 'race', before: ['Light|PHB'], after: ['Mage Hand|PHB'] },
    { context: trailbornOwner, ownerType: 'race', before: ['Mage Hand|PHB'], after: [] },
    { context: trailbornOwner, ownerType: 'race', before: [], after: ['Light|PHB'] },
  ])
  expect(
    created.history?.entries.filter(({ kind }) => kind === 'racial-spell-ability'),
  ).toMatchObject([
    { context: trailbornOwner, ownerType: 'race', before: null, after: 'int' },
    { context: trailbornOwner, ownerType: 'race', before: 'int', after: null },
    { context: trailbornOwner, ownerType: 'race', before: null, after: 'int' },
  ])
  const events = created.history?.entries.filter((entry) => entry.kind === 'language-choice') ?? []
  expect(events.filter(({ owner }) => owner.type === 'race')).toMatchObject([
    { owner: { type: 'race', name: 'Trailborn', source: 'PHB' }, before: [], after: ['elvish'] },
    { before: ['elvish'], after: [] },
    { before: [], after: ['dwarvish'] },
  ])
  expect(events.filter(({ owner }) => owner.type === 'background')).toMatchObject([
    {
      owner: { type: 'background', name: 'Acolyte', source: 'PHB' },
      before: [],
      after: ['halfling'],
    },
    { before: ['halfling'], after: ['gnomish', 'halfling'] },
  ])
  expect(new Set(events.map(({ operationId }) => operationId)).size).toBe(5)

  await page.setViewportSize({ width: 1366, height: 900 })
  const attention = encodeURIComponent('choice:background:acolyte:languages:any:0')
  await page.goto(`/#/build/choices?attention=${attention}`)
  const change = page
    .getByRole('button', { name: 'Change Languages', exact: true })
    .and(page.locator('button:focus'))
  await expect(change).toHaveAccessibleDescription('Acolyte (PHB)')
  await page.keyboard.press('Enter')
  const languagesDialog = page.getByRole('dialog', { name: 'Languages', exact: true })
  const options = languagesDialog.getByRole('combobox', { name: /Language Proficiency · Acolyte/ })
  const selectLanguage = async (slot: number, name: string) => {
    await options.nth(slot).click()
    await page.getByRole('option', { name, exact: true }).click()
  }
  await selectLanguage(1, 'Elvish')
  await languagesDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await expect(save).toBeDisabled()
  expect(await read()).toEqual(created)
  await page.keyboard.press('Enter')
  await selectLanguage(1, 'Elvish')
  await languagesDialog.getByRole('button', { name: 'Apply', exact: true }).click()

  await page.goto('/#/build/background')
  await page.getByRole('combobox', { name: /^Language Proficiency · Acolyte.*Choice 1/ }).click()
  await page.getByRole('option', { name: 'Clear selection', exact: true }).click()
  await page.goto('/#/build/race')
  const raceLanguage = page.getByRole('combobox', { name: /^Language Proficiency · Trailborn/ })
  await raceLanguage.click()
  await page.getByRole('option', { name: 'Clear selection', exact: true }).click()
  await raceLanguage.click()
  await page.getByRole('option', { name: 'Dwarvish', exact: true }).click()
  expect(await read()).toEqual(created)

  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'character-storage') {
        IDBObjectStore.prototype.put = put
        throw new DOMException('Injected write failure', 'QuotaExceededError')
      }
      return put.call(this, value, key)
    }
  })
  await save.click()
  await expect(page.getByText('Could not save character', { exact: true })).toBeVisible()
  expect(await read()).toEqual(created)
  await save.click()
  await expect(save).toBeDisabled()
  const saved = await read()
  const edits = saved.history?.entries.slice(created.history?.entries.length) ?? []
  expect(edits).toMatchObject([
    {
      kind: 'language-choice',
      owner: { type: 'background', name: 'Acolyte', source: 'PHB' },
      before: ['gnomish', 'halfling'],
      after: ['elvish', 'halfling'],
    },
    { owner: { name: 'Acolyte' }, before: ['elvish', 'halfling'], after: ['elvish'] },
    { owner: { name: 'Trailborn' }, before: ['dwarvish'], after: [] },
    { owner: { name: 'Trailborn' }, before: [], after: ['dwarvish'] },
  ])
  expect(new Set(edits.map(({ operationId }) => operationId)).size).toBe(4)
  await page.reload()
  await selectCharacterFromHome(page, created.name)
  expect(await read()).toEqual(saved)
  for (const file of [prepareCharacterDownload(saved), prepareLibraryDownload([saved])]) {
    const restored = prepareCharacterImport(
      file.text,
      file.filename,
      (value) => characterPersistenceSchema.safeParse(value).error?.message ?? null,
    )
    expect(restored.failures).toEqual([])
    expect(restored.characters[0].character.history).toEqual(saved.history)
  }
  await page.goto('/#/character-sheet/2014/official')
  await page.getByRole('button', { name: 'Generate preview' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
  const output = await PDFDocument.load(readFileSync(await (await download).path()))
  const text = output.getForm().getTextField('ProficienciesLang').getText()
  const printed = text
    ?.match(/Languages: ([^\r\n]+)/)?.[1]
    .split(', ')
    .sort()
  expect(printed).toEqual(['Common', 'Dwarvish', 'Elvish'])
})

test('Creator can replace one spell granted by a background feat without clearing its other pick', async ({
  page,
}) => {
  const feature = 'Temple Magic'
  const spellNames = ['Light', 'Guidance', 'Sacred Flame']
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-creator-feat-spell-removal',
    gameData: {
      ...CHARACTER_CREATION_GAME_DATA,
      races: [{ name: 'Dwarf', source: 'XPHB', edition: 'one', size: ['M'], speed: 30 }],
      classes: CHARACTER_CREATION_GAME_DATA.classes.map((cls) => ({
        ...cls,
        source: 'XPHB',
        edition: 'one',
      })),
      backgrounds: parseBackgrounds([
        {
          name: 'Temple Keeper',
          source: 'XPHB',
          edition: 'one',
          ability: [{ choose: { weighted: { from: ['int', 'wis', 'con'], weights: [1, 1, 1] } } }],
          feats: [{ 'Temple Magic|XPHB': true }],
        },
      ]) as GameData['backgrounds'],
      feats: parseFeats({
        feat: [
          {
            name: feature,
            source: 'XPHB',
            category: 'O',
            additionalSpells: [{ ability: 'wis', known: { _: [{ choose: 'level=0', count: 2 }] } }],
          },
        ],
      }) as GameData['feats'],
      spells: spellNames.map((name) => makeSpellFixture({ name, source: 'XPHB', level: 0 })),
      sources: CHARACTER_CREATION_GAME_DATA.sources.map((source) => ({
        ...source,
        abbreviation: 'XPHB',
        year: 2024,
      })),
    },
  })
  await page.reload()
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const creator = page.getByRole('dialog', { name: 'Create new character' })
  const next = creator.getByRole('button', { name: 'Next', exact: true })
  await creator.getByLabel('Character Name').fill('Temple Keeper')
  await next.click()
  await creator.getByRole('button', { name: /5\.5e Revised/ }).click()
  for (let step = 0; step < 4; step++) await next.click()

  const row = creator
    .getByRole('heading', { name: feature, exact: true })
    .locator('xpath=ancestor::section[1]')
  const picker = page.getByRole('dialog', { name: `Configure: ${feature}` })
  await row.getByRole('button', { name: 'Complete setup' }).click()
  await picker.getByText('Light', { exact: true }).click()
  await picker.getByText('Guidance', { exact: true }).click()
  await picker.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(picker).toBeHidden()
  await expect(row.getByText('Complete', { exact: true })).toBeVisible()
  await expect(row.getByRole('button', { name: /^Remove (Light|Guidance)$/ })).toHaveCount(0)
  await expect(row.getByText('Light', { exact: true })).toBeVisible()
  await expect(row.getByText('Guidance', { exact: true })).toBeVisible()
  const edit = row.getByRole('button', { name: 'Edit feat options' })
  await expect(next).toBeEnabled()
  await edit.click()
  await picker.getByText('Light', { exact: true }).click()
  await picker.getByText('Sacred Flame', { exact: true }).click()
  await picker.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(row.getByText('Light', { exact: true })).toHaveCount(0)
  await expect(row.getByText('Sacred Flame', { exact: true })).toBeVisible()
  await expect(row.getByText('Guidance', { exact: true })).toBeVisible()
  await expect(row.getByText('Complete', { exact: true })).toBeVisible()
  await next.click()
  await creator.getByRole('tab', { name: 'Standard Array' }).click()
  await next.click()
  await creator.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(creator).toBeHidden()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  const feat = { name: 'Temple Magic', source: 'XPHB' }
  const entries = saved.history?.entries.filter(({ kind }) => kind === 'feat-setup')
  expect(entries).toMatchObject([
    { feat, owner: 'fixed:', before: {}, after: { spells: ['Guidance|XPHB', 'Light|XPHB'] } },
    {
      feat,
      owner: 'fixed:',
      before: { spells: ['Guidance|XPHB', 'Light|XPHB'] },
      after: { spells: ['Guidance|XPHB', 'Sacred Flame|XPHB'] },
    },
  ])
  expect(new Set(entries?.map(({ operationId }) => operationId)).size).toBe(2)
  for (const file of [prepareCharacterDownload(saved), prepareLibraryDownload([saved])]) {
    const restored = prepareCharacterImport(
      file.text,
      file.filename,
      (value) => characterPersistenceSchema.safeParse(value).error?.message ?? null,
    )
    expect(restored.failures).toEqual([])
    expect(restored.characters[0].character.history).toEqual(saved.history)
  }
})

test('configured Astral Drifter keeps its locked Cleric setup on a spell sheet for a Fighter', async ({
  page,
}, info) => {
  test.skip(!existsSync('data/spells/spells-xge.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const backgrounds = (parseBackgrounds(read('backgrounds')) as GameData['backgrounds']).filter(
    ({ name, source }) => name === 'Astral Drifter' && source === 'AAG',
  )
  const feats = (parseFeats(read('feats')) as GameData['feats']).filter(
    ({ name, source }) => name === 'Magic Initiate' && source === 'PHB',
  )
  const spells = parseSpells(
    [...read('spells/spells-phb').spell, ...read('spells/spells-xge').spell].filter(
      ({ name }: { name: string }) =>
        ['Guidance', 'Toll the Dead', 'Bless', 'Fire Bolt', 'Aid'].includes(name),
    ),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const name = 'Divine Contact Probe'
  const sourcePath = 'astral-drifter-configured'
  await page.goto('/')
  await seedAppState(page, {
    sourcePath,
    gameData: {
      ...CHARACTER_CREATION_GAME_DATA,
      backgrounds,
      feats,
      spells,
      sources: [
        ...CHARACTER_CREATION_GAME_DATA.sources,
        {
          abbreviation: 'AAG',
          name: 'Astral Adventurer’s Guide',
          year: 2022,
          group: 'setting',
          hasCharacterOptions: true,
        },
        {
          abbreviation: 'XGE',
          name: 'Xanathar’s Guide to Everything',
          year: 2017,
          group: 'supplement',
          hasCharacterOptions: true,
        },
      ],
    },
  })
  await page.reload()
  await ensureStartupPromptResolved(page, sourcePath)
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const creator = page.getByRole('dialog', { name: 'Create new character' })
  const next = creator.getByRole('button', { name: 'Next', exact: true })
  await creator.getByLabel('Character Name').fill(name)
  await next.click()
  await next.click()
  await creator.getByRole('button', { name: /Astral Adventurer’s Guide.*AAG/ }).click()
  for (let step = 0; step < 3; step++) await next.click()
  await expect(creator.getByRole('heading', { name: 'Choose a background' })).toBeVisible()
  await expect(creator.getByRole('button', { name: /Astral Drifter/ })).toBeVisible()
  await creator.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Configure: Magic Initiate' })
  await expect(picker.getByText('Choose 2 Cleric cantrips', { exact: true }).first()).toBeVisible()
  await expect(picker.getByText('Fire Bolt', { exact: true })).toHaveCount(0)
  await picker.getByText('Guidance', { exact: true }).click()
  await picker.getByText('Toll the Dead', { exact: true }).click()
  await picker.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(picker.getByText('Aid', { exact: true })).toHaveCount(0)
  await picker.getByText('Bless', { exact: true }).click()
  await picker.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(picker).toBeHidden()
  await next.click()
  await creator.getByRole('tab', { name: 'Standard Array' }).click()
  await next.click()
  await creator.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(creator).toBeHidden()
  await page.reload()
  await selectCharacterFromHome(page, name)
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.fixedFeatOptions?.['magic initiate|phb|cleric']).toMatchObject({
    spellcastingClass: 'Cleric Spells',
    spells: ['Guidance|PHB', 'Toll the Dead|XGE', 'Bless|PHB'],
  })
  await page.goto('/#/spells')
  await expect(page.getByText('Wisdom', { exact: true })).toBeVisible()
  await expect(page.getByText('Toll the Dead', { exact: true })).toBeVisible()
  await expect(page.getByText(/Cast at level 1 once per long rest through the feat/)).toBeVisible()
  const astralSource = page.getByRole('button', { name: /Astral Adventurer’s Guide.*AAG/ })
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await page.goto('/#/sources')
  await expect(astralSource).toHaveAttribute('aria-pressed', 'true')
  await astralSource.click()
  await save.click()
  await expect(save).toBeDisabled()
  await page.reload()
  await selectCharacterFromHome(page, name)
  await page.goto('/#/spells')
  await expect(page.getByText('Wisdom', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Toll the Dead', { exact: true })).toHaveCount(0)
  const [dormant] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(dormant.fixedFeatOptions).toEqual(saved.fixedFeatOptions)
  await page.goto('/#/sources')
  await expect(astralSource).toHaveAttribute('aria-pressed', 'false')
  await astralSource.click()
  await save.click()
  await expect(save).toBeDisabled()
  await page.goto('/#/spells')
  await expect(page.getByText('Toll the Dead', { exact: true })).toBeVisible()
  await page.goto('/#/character-sheet/2014/official')
  await page.getByRole('button', { name: 'Generate preview' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
  const pdfPath = info.outputPath('astral-drifter.pdf')
  await (await download).saveAs(pdfPath)
  const output = await PDFDocument.load(readFileSync(pdfPath))
  const form = output.getForm()
  expect(form.getTextField('Spellcasting Class 2').getText()).toBe('Magic Initiate (Cleric)')
  expect(form.getTextField('SpellcastingAbility 2').getText()).toBe('Wisdom')
  expect(form.getTextField('SlotsTotal 19').getText() ?? '').toBe('')
  const printed = form
    .getFields()
    .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
  expect(printed).toEqual(expect.arrayContaining(['Guidance', 'Toll the Dead', 'Bless']))
  expect(printed.join(' ')).toMatch(/once per long rest through the feat/)

  await page.goto('/#/sources')
  await astralSource.click()
  await save.click()
  await expect(save).toBeDisabled()
  await page.goto('/#/feats')
  await page.getByRole('button', { name: 'Edit feat options', exact: true }).click()
  await page
    .getByRole('alertdialog', { name: 'Edit feat setup?' })
    .getByRole('button', { name: 'Continue', exact: true })
    .click()
  await picker.getByRole('button', { name: 'Clear saved setup', exact: true }).click()
  await expect(picker).toBeHidden()
  await save.click()
  await expect(save).toBeDisabled()
  const [cleared] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(cleared.fixedFeatOptions?.['magic initiate|phb|cleric'] ?? {}).toEqual({})
  expect(cleared.provenance.feats['magic initiate']).toEqual(
    saved.provenance.feats['magic initiate'],
  )
  await page.goto('/#/sources')
  await astralSource.click()
  await save.click()
  await expect(save).toBeDisabled()
  await page.goto('/#/spells')
  await expect(page.getByText('Toll the Dead', { exact: true })).toHaveCount(0)
})

for (const [edition, core] of [
  ['2014', 'PHB'],
  ['2024', 'XPHB'],
] as const) {
  test(`${edition} configured Lorehold Student uses the two-cantrip pool and saves its chosen casting ability`, async ({
    page,
  }, info) => {
    test.skip(!existsSync('data/spells/spells-phb.json'), 'Configured 5etools data is required')
    const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
    const source = {
      abbreviation: 'SCC',
      name: 'Strixhaven: A Curriculum of Chaos',
      year: 2021,
      group: 'setting' as const,
      hasCharacterOptions: true,
    }
    const backgrounds = (parseBackgrounds(read('backgrounds')) as GameData['backgrounds']).filter(
      ({ name, source }) => name === 'Lorehold Student' && source === 'SCC',
    )
    const feats = (parseFeats(read('feats')) as GameData['feats']).filter(
      ({ name, source }) => name === 'Strixhaven Initiate' && source === 'SCC',
    )
    const spells = parseSpells(
      ['phb', 'xphb']
        .flatMap((source) => read(`spells/spells-${source}`).spell)
        .filter(({ name }: { name: string }) =>
          [
            'Light',
            'Sacred Flame',
            'Thaumaturgy',
            'Fire Bolt',
            'Bless',
            'Magic Missile',
            'Dissonant Whispers',
          ].includes(name),
        ),
      { sourceLookup: read('generated/gendata-spell-source-lookup') },
    ) as GameData['spells']
    const name = 'Lorehold Archivist'
    const sourcePath = `lorehold-configured-${edition}`
    const revised = edition === '2024'
    await page.goto('/')
    await seedAppState(page, {
      sourcePath,
      gameData: {
        ...CHARACTER_CREATION_GAME_DATA,
        backgrounds,
        feats,
        spells,
        ...(revised && {
          races: [{ name: 'Human', source: 'XPHB', edition: 'one', size: ['M'], speed: 30 }],
          classes: CHARACTER_CREATION_GAME_DATA.classes.map((entry) => ({
            ...entry,
            source: 'XPHB',
            edition: 'one',
          })),
        }),
        sources: revised
          ? [
              { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
              source,
            ]
          : [...CHARACTER_CREATION_GAME_DATA.sources, source],
      },
    })
    await page.reload()
    await ensureStartupPromptResolved(page, sourcePath)
    await page.getByRole('button', { name: 'Create character' }).first().click()
    const creator = page.getByRole('dialog', { name: 'Create new character' })
    const next = creator.getByRole('button', { name: 'Next', exact: true })
    await creator.getByLabel('Character Name').fill(name)
    await next.click()
    if (revised) await creator.getByRole('button', { name: /5\.5e Revised/ }).click()
    await next.click()
    const book = creator.getByRole('button', { name: /Strixhaven.*SCC/ })
    await expect(book).toBeVisible()
    if ((await book.getAttribute('aria-pressed')) === 'false') await book.click()
    for (let step = 0; step < 3; step++) await next.click()
    await creator.getByRole('button', { name: 'Complete setup', exact: true }).click()
    const picker = page.getByRole('dialog', { name: 'Configure: Strixhaven Initiate' })
    const pickerNext = picker.getByRole('button', { name: 'Next', exact: true })
    await expect(
      picker.getByText('Choose 2 Lorehold cantrips', { exact: true }).first(),
    ).toBeVisible()
    await expect(picker.getByRole('checkbox')).toHaveCount(3)
    await picker.getByText('Light', { exact: true }).click()
    await picker.getByText('Thaumaturgy', { exact: true }).click()
    await pickerNext.click()
    await expect(picker.getByText('Dissonant Whispers', { exact: true })).toHaveCount(0)
    await expect(picker.getByText('Bless', { exact: true })).toBeVisible()
    await picker.getByText('Magic Missile', { exact: true }).click()
    await pickerNext.click()
    await expect(picker.getByRole('button', { name: 'Finish', exact: true })).toBeDisabled()
    await picker.getByRole('button', { name: 'Charisma', exact: true }).click()
    await picker.getByRole('button', { name: 'Finish', exact: true }).click()
    await expect(picker).toBeHidden()
    await next.click()
    await creator.getByRole('tab', { name: 'Standard Array' }).click()
    await next.click()
    await creator.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(creator).toBeHidden()
    await page.reload()
    await selectCharacterFromHome(page, name)
    const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
    expect(saved.fixedFeatOptions?.['strixhaven initiate|scc|lorehold']).toEqual({
      spellcastingAbility: 'cha',
      spells: [`Light|${core}`, `Thaumaturgy|${core}`, `Magic Missile|${core}`],
    })
    expect(saved.history?.entries).toContainEqual(
      expect.objectContaining({
        kind: 'feat-setup',
        owner: 'fixed:lorehold',
        after: expect.objectContaining({ spellcastingAbility: 'cha' }),
      }),
    )
    await page.goto('/#/feats')
    await page.getByRole('button', { name: 'Edit feat options', exact: true }).click()
    await page
      .getByRole('alertdialog', { name: 'Edit feat setup?' })
      .getByRole('button', { name: 'Continue', exact: true })
      .click()
    await pickerNext.click()
    await pickerNext.click()
    await expect(picker.getByRole('button', { name: 'Charisma', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await picker.getByRole('button', { name: 'Close', exact: true }).click()
    await page.goto('/#/spells')
    await expect(page.getByText('Charisma', { exact: true })).toBeVisible()
    await expect(
      page.getByText(/Cast at level 1 once per long rest.*using any spell slots you have/),
    ).toBeVisible()
    await page.goto('/#/build/overview')
    await page.getByRole('tab', { name: 'Spells', exact: true }).click()
    await page.getByRole('button', { name: 'Magic Missile', exact: true }).click()
    await expect(
      page.getByRole('dialog').getByText(/Once per long rest or with spell slots/),
    ).toBeVisible()
    await page.goto(`/#/character-sheet/${edition}/official`)
    await page.getByRole('button', { name: 'Generate preview' }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
    const pdfPath = info.outputPath('lorehold-student.pdf')
    await (await download).saveAs(pdfPath)
    const form = (await PDFDocument.load(readFileSync(pdfPath))).getForm()
    if (revised) {
      const printed = form
        .getFields()
        .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
      expect(printed).toContainEqual(
        expect.stringMatching(/Magic Missile · XPHB — Strixhaven Initiate \(Lorehold\).*level 1/),
      )
      expect(form.getTextField('Text_230').getText()).toBe('Charisma')
    } else {
      expect(form.getTextField('Spellcasting Class 2').getText()).toBe(
        'Strixhaven Initiate (Lorehold)',
      )
      expect(form.getTextField('SpellcastingAbility 2').getText()).toBe('Charisma')
    }
  })
}

for (const [edition, core] of [
  ['2014', 'PHB'],
  ['2024', 'XPHB'],
] as const) {
  test(`${edition} configured Mage of High Sorcery changes its moon and reopens both feat spells`, async ({
    page,
  }, info) => {
    test.skip(!existsSync('data/spells/spells-phb.json'), 'Configured 5etools data is required')
    const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
    const source = {
      abbreviation: 'DSotDQ',
      name: 'Dragonlance: Shadow of the Dragon Queen',
      year: 2022,
      group: 'adventure' as const,
      hasCharacterOptions: true,
    }
    const backgrounds = (parseBackgrounds(read('backgrounds')) as GameData['backgrounds']).filter(
      ({ name, source }) => name === 'Mage of High Sorcery' && source === 'DSotDQ',
    )
    const feats = (parseFeats(read('feats')) as GameData['feats']).filter(
      ({ name, source }) => name === 'Initiate of High Sorcery' && source === 'DSotDQ',
    )
    const spells = parseSpells(
      ['phb', 'xphb']
        .flatMap((source) => read(`spells/spells-${source}`).spell)
        .filter(({ name }: { name: string }) =>
          [
            'Light',
            'Shield',
            'Detect Evil and Good',
            'Comprehend Languages',
            'Hex',
            'False Life',
          ].includes(name),
        ),
      { sourceLookup: read('generated/gendata-spell-source-lookup') },
    ) as GameData['spells']
    const name = 'High Sorcery Initiate'
    const sourcePath = `high-sorcery-configured-${edition}`
    const revised = edition === '2024'
    await page.goto('/')
    await seedAppState(page, {
      sourcePath,
      gameData: {
        ...CHARACTER_CREATION_GAME_DATA,
        backgrounds,
        feats,
        spells,
        ...(revised
          ? {
              classes: CHARACTER_CREATION_GAME_DATA.classes.map((entry) => ({
                ...entry,
                source: core,
                edition: 'one' as const,
              })),
              races: CHARACTER_CREATION_GAME_DATA.races.map(({ ability: _, ...race }) => ({
                ...race,
                source: core,
                edition: 'one' as const,
              })),
            }
          : {}),
        sources: [
          ...CHARACTER_CREATION_GAME_DATA.sources,
          { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
          source,
        ],
      },
    })
    await page.reload()
    await ensureStartupPromptResolved(page, sourcePath)
    await page.getByRole('button', { name: 'Create character' }).first().click()
    const creator = page.getByRole('dialog', { name: 'Create new character' })
    const next = creator.getByRole('button', { name: 'Next', exact: true })
    await creator.getByLabel('Character Name').fill(name)
    await next.click()
    if (revised) await creator.getByRole('button', { name: /5\.5e Revised/ }).click()
    await next.click()
    const book = creator.getByRole('button', { name: /Dragonlance.*DSotDQ/ })
    await expect(book).toBeVisible()
    if ((await book.getAttribute('aria-pressed')) === 'false') await book.click()
    for (let step = 0; step < 3; step++) await next.click()
    await creator.getByRole('button', { name: 'Complete setup', exact: true }).click()
    const picker = page.getByRole('dialog', { name: 'Configure: Initiate of High Sorcery' })
    const pickNext = picker.getByRole('button', { name: 'Next', exact: true })
    const pickBack = picker.getByRole('button', { name: 'Back', exact: true })
    const chooseMoon = async (moon: string) => {
      await picker.getByRole('combobox').click()
      await page.getByRole('option', { name: moon, exact: true }).click()
    }
    await chooseMoon('Nuitari')
    await pickNext.click()
    await picker.getByText('Light', { exact: true }).click()
    await pickNext.click()
    await picker.getByText('Hex', { exact: true }).click()
    await picker.getByText('False Life', { exact: true }).click()
    await pickBack.click()
    await pickBack.click()
    await chooseMoon('Solinari')
    await pickNext.click()
    await expect(pickNext).toBeEnabled()
    await pickNext.click()
    await expect(picker.getByText('Hex', { exact: true })).toHaveCount(0)
    await expect(pickNext).toBeDisabled()
    await picker.getByText('Shield', { exact: true }).click()
    await picker.getByText('Detect Evil and Good', { exact: true }).click()
    await pickNext.click()
    await picker.getByRole('button', { name: 'Wisdom', exact: true }).click()
    await picker.getByRole('button', { name: 'Finish', exact: true }).click()
    await expect(picker).toBeHidden()
    await expect(creator.getByRole('button', { name: 'Remove Shield', exact: true })).toHaveCount(0)
    await expect(creator.getByRole('button', { name: 'View Shield details' })).toBeVisible()
    await creator.getByRole('button', { name: 'Edit feat options', exact: true }).click()
    await pickNext.click()
    await pickNext.click()
    const sibling = picker.getByRole('checkbox', { name: /^Detect Evil and Good/ })
    await expect(sibling).toBeChecked()
    await picker.getByText('Shield', { exact: true }).click()
    await expect(sibling).toBeChecked()
    await expect(pickNext).toBeDisabled()
    await picker.getByText('Comprehend Languages', { exact: true }).click()
    await pickNext.click()
    await picker.getByRole('button', { name: 'Finish', exact: true }).click()
    await expect(picker).toBeHidden()
    await next.click()
    await creator.getByRole('tab', { name: 'Standard Array' }).click()
    await next.click()
    await creator.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(creator).toBeHidden()
    await page.reload()
    await selectCharacterFromHome(page, name)
    const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
    expect(saved.fixedFeatOptions?.['initiate of high sorcery|dsotdq|']).toEqual({
      featVariant: 'Solinari',
      spellcastingAbility: 'wis',
      spells: [`Light|${core}`, `Detect Evil and Good|${core}`, `Comprehend Languages|${core}`],
    })
    await page.goto('/#/spells')
    await expect(
      page.getByText(/Cast at level 1 once per long rest.*using any spell slots you have/),
    ).toHaveCount(2)
    await page.goto(`/#/character-sheet/${edition}/official`)
    await page.getByRole('button', { name: 'Generate preview' }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
    const pdfPath = info.outputPath('high-sorcery.pdf')
    await (await download).saveAs(pdfPath)
    const form = (await PDFDocument.load(readFileSync(pdfPath))).getForm()
    if (revised) {
      const text = form
        .getFields()
        .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
        .join(' ')
        .replace(/\s+/g, ' ')
      expect(text).toContain('Initiate of High Sorcery (Solinari)')
      expect(text).toContain('Detect Evil and Good')
      expect(text).toContain('Comprehend Languages')
    } else {
      expect(form.getTextField('Spellcasting Class 2').getText()).toBe(
        'Initiate of High Sorcery (Solinari)',
      )
      expect(form.getTextField('SpellcastingAbility 2').getText()).toBe('Wisdom')
    }
  })
}

test('2024 Rune Carver chooses a named rune and its casting ability in Creator', async ({
  page,
}) => {
  test.skip(!existsSync('data/spells/spells-xphb.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const backgrounds = (parseBackgrounds(read('backgrounds')) as GameData['backgrounds']).filter(
    ({ name, source }) => name === 'Rune Carver' && source === 'BGG',
  )
  const feats = (parseFeats(read('feats')) as GameData['feats']).filter(
    ({ name, source }) => name === 'Rune Shaper' && source === 'BGG',
  )
  const spells = parseSpells(
    ['phb', 'xphb']
      .flatMap((source) => read(`spells/spells-${source}`).spell)
      .filter(({ name }: { name: string }) =>
        ['Comprehend Languages', 'Fog Cloud', 'Goodberry'].includes(name),
      ),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const gameData: GameData = {
    ...CHARACTER_CREATION_GAME_DATA,
    backgrounds,
    feats,
    spells,
    races: [{ name: 'Human', source: 'XPHB', edition: 'one', size: ['M'], speed: 30 }],
    classes: CHARACTER_CREATION_GAME_DATA.classes.map((entry) => ({
      ...entry,
      source: 'XPHB',
      edition: 'one',
    })),
    sources: [
      { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
      {
        abbreviation: 'BGG',
        name: 'Bigby Presents: Glory of the Giants',
        group: 'supplement',
        year: 2023,
        hasCharacterOptions: true,
      },
    ],
  }
  const name = 'Revised Rune Carver'
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'rune-carver-configured', gameData)
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const creator = page.getByRole('dialog', { name: 'Create new character' })
  const next = creator.getByRole('button', { name: 'Next', exact: true })
  await creator.getByLabel('Character Name').fill(name)
  await next.click()
  await creator.getByRole('button', { name: /5\.5e Revised/ }).click()
  await next.click()
  const book = creator.getByRole('button', { name: /Glory of the Giants.*BGG/ })
  if ((await book.getAttribute('aria-pressed')) === 'false') await book.click()
  for (let step = 0; step < 3; step++) await next.click()
  await creator.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const runes = page.getByRole('dialog', { name: 'Configure: Rune Shaper' })
  await expect(runes.getByText('Choose 1 rune', { exact: true })).toBeVisible()
  await runes.getByRole('checkbox', { name: /^Cloud · Fog Cloud/ }).check()
  await runes.getByRole('button', { name: 'Next', exact: true }).click()
  await runes.getByRole('button', { name: 'Charisma', exact: true }).click()
  await runes.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(runes).toBeHidden()
  await next.click()
  await creator.getByRole('tab', { name: 'Standard Array' }).click()
  await next.click()
  await creator.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(creator).toBeHidden()
  await page.reload()
  await selectCharacterFromHome(page, name)
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.fixedFeatOptions?.['rune shaper|bgg|']).toEqual({
    spellcastingAbility: 'cha',
    spells: ['Fog Cloud|XPHB'],
  })
  await page.goto('/#/spells')
  await expect(page.getByText('Comprehend Languages', { exact: true })).toBeVisible()
  await expect(page.getByText('Fog Cloud', { exact: true })).toBeVisible()
  await expect(page.getByText(/Inscribe the Cloud rune on a nonmagical object/)).toBeVisible()
})

for (const [edition, core, raceSource] of [
  ['2014', 'PHB', 'ERLW'],
  ['2024', 'XPHB', 'VGM'],
] as const) {
  test(`${edition} legacy Hobgoblin uses core martial weapons in Creator, Editor and PDF`, async ({
    page,
  }) => {
    test.skip(!existsSync('data/items-base.json'), 'Configured 5etools data is required')
    const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
    const races = parseRaces(read('races'), { deferResolutionErrors: true }) as Race5e[]
    const hobgoblin = races.find(
      ({ name, source }) => name === 'Hobgoblin' && source === raceSource,
    )!
    const itemsBase = (parseItems(read('items-base')) as GameData['itemsBase']).filter(({ name }) =>
      ['Longsword', 'Rapier', 'Battleaxe', 'Dagger', 'Double-Bladed Scimitar'].includes(name),
    )
    const revised = edition === '2024'
    const coreSource = revised
      ? { abbreviation: core, name: 'Player’s Handbook (2024)', group: 'core', year: 2024 }
      : CHARACTER_CREATION_GAME_DATA.sources[0]
    const gameData: GameData = {
      ...CHARACTER_CREATION_GAME_DATA,
      races: [
        hobgoblin,
        { name: 'Human', source: core, size: ['M'], speed: 30, ...(revised && { edition: 'one' }) },
      ],
      classes: [
        {
          name: 'Wizard',
          source: core,
          hd: { faces: 6, number: 1 },
          classFeatures: [],
          classFeatureRefs: [],
          ...(revised && { edition: 'one' }),
        },
      ],
      backgrounds: [{ name: 'Acolyte', source: core, ...(revised && { edition: 'one' }) }],
      itemsBase,
      sources: [
        coreSource,
        {
          abbreviation: 'ERLW',
          name: 'Eberron: Rising from the Last War',
          year: 2019,
          group: 'setting',
          hasCharacterOptions: true,
        },
        {
          abbreviation: 'VGM',
          name: 'Volo’s Guide to Monsters',
          year: 2016,
          group: 'supplement',
          hasCharacterOptions: true,
        },
      ],
    }
    const name = `Martial Training ${edition}`
    await page.goto('/')
    await ensureStartupPromptResolved(page, `hobgoblin-${edition}`, gameData)
    await page.getByRole('button', { name: 'Create character' }).first().click()
    const creator = page.getByRole('dialog', { name: 'Create new character' })
    const next = creator.getByRole('button', { name: 'Next', exact: true })
    await creator.getByLabel('Character Name').fill(name)
    await next.click()
    if (revised) await creator.getByRole('button', { name: /5\.5e Revised/ }).click()
    await next.click()
    for (const source of ['ERLW', 'VGM']) {
      const book = creator.getByRole('button', { name: new RegExp(source) })
      if ((await book.getAttribute('aria-pressed')) !== String(source === raceSource))
        await book.click()
    }
    await next.click()
    await creator.getByRole('button', { name: new RegExp(`Hobgoblin.*${raceSource}`) }).click()
    const pick = async (scope: Page | Locator, index: number, name: string) => {
      await scope
        .getByRole('combobox', {
          name: new RegExp(`Weapons.*Hobgoblin.*Choice ${index}`, 'i'),
        })
        .click()
      await expect(page.getByRole('option', { name: 'Dagger', exact: true })).toHaveCount(0)
      if (revised) {
        await expect(
          page.getByRole('option', { name: 'Double-Bladed Scimitar', exact: true }),
        ).toHaveCount(0)
      }
      await page.getByRole('option', { name, exact: true }).click()
    }
    await pick(creator, 1, 'Longsword')
    await pick(creator, 2, 'Rapier')
    for (let step = 0; step < 3; step++) await next.click()
    await creator.getByRole('tab', { name: 'Standard Array' }).click()
    await next.click()
    await creator.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(creator).toBeHidden()
    const saved = async () =>
      characterPersistenceSchema.array().parse(await readPersistedCharacters(page))[0]
    await expect
      .poll(async () => (await saved())?.proficiencies.weapons)
      .toEqual(expect.arrayContaining(['Longsword', 'Rapier']))
    const initial = await saved()
    await seedAppState(page, {
      sourcePath: `hobgoblin-${edition}`,
      gameData,
      characters: [
        {
          ...initial,
          provenance: {
            ...initial.provenance,
            choices: initial.provenance.choices.map((choice) =>
              choice.domain === 'weapons' && choice.sourceTag.sourceRef === raceSource
                ? { ...choice, optionPool: [] }
                : choice,
            ),
          },
        },
      ],
    })
    await page.reload()
    await selectCharacterFromHome(page, name)
    await page.goto('/#/build/race')
    await pick(page, 1, 'Battleaxe')
    await page.getByRole('button', { name: 'Save character', exact: true }).click()
    await expect
      .poll(async () => (await saved()).proficiencies.weapons)
      .toEqual(expect.arrayContaining(['Battleaxe', 'Rapier']))
    await page.getByRole('button', { name: 'Human', exact: true }).click()
    await page.getByRole('button', { name: 'Hobgoblin', exact: true }).click()
    await pick(page, 1, 'Battleaxe')
    await pick(page, 2, 'Rapier')
    await page.getByRole('button', { name: 'Save character', exact: true }).click()
    await expect
      .poll(async () => (await saved()).proficiencies.weapons)
      .toEqual(expect.arrayContaining(['Battleaxe', 'Rapier']))
    expect((await saved()).proficiencies.weapons).not.toContain('Longsword')
    expect((await saved()).raceSource).toBe(raceSource)

    await page.goto(`/#/character-sheet/${edition}/official`)
    await page.getByRole('button', { name: 'Generate preview' }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
    const output = await PDFDocument.load(readFileSync(await (await download).path()))
    const text = output
      .getForm()
      .getFields()
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
      .join(' ')
    expect(text).toMatch(/Battleaxe[,\s]+Rapier/i)
  })
}

test('Creator can continue when there are fewer legal replacements than overlaps', async ({
  page,
}) => {
  const gameData: GameData = {
    ...CHARACTER_CREATION_GAME_DATA,
    races: parseRaces({
      race: [
        {
          name: 'Kenku',
          source: 'PHB',
          size: ['M'],
          speed: 30,
          ability: [{ dex: 2, wis: 1 }],
          skillProficiencies: [
            { choose: { from: ['deception', 'sleight of hand', 'stealth'], count: 2 } },
          ],
        },
      ],
    }) as Race5e[],
    backgrounds: parseBackgrounds([
      {
        name: 'Charlatan',
        source: 'PHB',
        skillProficiencies: [{ deception: true, 'sleight of hand': true }],
      },
    ]) as GameData['backgrounds'],
  }
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-creator-partial-overlap', gameData)
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const wizard = page.getByRole('dialog', { name: 'Create new character' })
  const next = wizard.getByRole('button', { name: 'Next', exact: true })
  await wizard.getByLabel('Character Name').fill('Limited Replacements')
  await next.click()
  await expect(wizard.getByRole('button', { name: /5e Legacy/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await next.click()
  await next.click()

  const firstKenkuSkill = wizard.getByRole('combobox', {
    name: /^Skill Proficiency · Kenku .* · Choice 1$/,
  })
  const secondKenkuSkill = wizard.getByRole('combobox', {
    name: /^Skill Proficiency · Kenku .* · Choice 2$/,
  })
  await firstKenkuSkill.click()
  await page.getByRole('option', { name: 'Deception', exact: true }).click()
  await secondKenkuSkill.click()
  await page.getByRole('option', { name: /^Sleight of Hand$/i }).click()
  await next.click()
  await next.click()
  await next.click()

  const overlap = page.getByRole('alertdialog', { name: 'Replace overlapping proficiencies' })
  await expect(overlap).toHaveAccessibleDescription(/You can replace 1 of 2 picks/)
  await overlap.getByRole('combobox', { name: 'Replace Deception for Kenku' }).click()
  await page.getByRole('option', { name: 'Stealth', exact: true }).click()
  await expect(
    overlap.getByRole('combobox', { name: /^Replace Sleight of Hand for Kenku$/i }),
  ).toBeDisabled()
  await overlap.getByRole('button', { name: 'Save & continue' }).click()
  await expect(wizard.getByRole('heading', { name: 'Set ability scores' })).toBeVisible()
  await wizard.getByRole('button', { name: 'Background, completed' }).click()
  await next.click()
  await expect(overlap).toBeHidden()
  await expect(wizard.getByRole('heading', { name: 'Set ability scores' })).toBeVisible()
  await wizard.getByRole('tab', { name: 'Standard Array' }).click()
  await next.click()
  await wizard.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(wizard).toBeHidden()
  await expect
    .poll(async () => (await readPersistedCharacters(page))[0])
    .toMatchObject({
      proficiencies: {
        skills: expect.arrayContaining(['deception', 'sleight of hand', 'stealth']),
      },
      provenance: {
        choices: expect.arrayContaining([
          expect.objectContaining({ selected: ['sleight of hand', 'stealth'] }),
        ]),
      },
    })
})

test('5.5e Creator replaces both race and class proficiencies in the Background dialog', async ({
  page,
}) => {
  const officialItems = JSON.parse(readFileSync('resources/srd/data/items.json', 'utf8')).item
  const tools = parseItems({
    item: officialItems.filter(
      ({ name, source }: { name: string; source: string }) =>
        source === 'XPHB' && ["Thieves' Tools", 'Disguise Kit'].includes(name),
    ),
  }) as GameData['items']
  const gameData: GameData = {
    ...MINIMAL_GAME_DATA,
    items: prepareToolProficiencySources(tools, tools),
    races: parseRaces({
      race: [
        {
          name: 'Trailborn',
          source: 'XPHB',
          edition: 'one',
          size: ['M'],
          speed: 30,
          skillProficiencies: [
            { choose: { from: ['history', 'insight', 'perception'], count: 1 } },
          ],
          toolProficiencies: [{ choose: { from: ["thieves' tools", 'disguise kit'], count: 1 } }],
        },
      ],
    }) as Race5e[],
    classes: [
      {
        name: 'Rogue',
        source: 'XPHB',
        edition: 'one',
        hd: { faces: 8, number: 1 },
        startingProficiencies: {
          skills: [{ choose: { from: ['stealth', 'perception', 'survival'], count: 1 } }],
          tools: ["Thieves' Tools"],
        },
      },
    ],
    backgrounds: parseBackgrounds([
      {
        name: 'Criminal',
        source: 'XPHB',
        edition: 'one',
        ability: [{ choose: { weighted: { from: ['con', 'int', 'wis'], weights: [1, 1, 1] } } }],
        skillProficiencies: [{ history: true, stealth: true }],
      },
    ]) as GameData['backgrounds'],
    sources: [{ abbreviation: 'XPHB', name: "Player's Handbook", group: 'core', year: 2024 }],
  }
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-creator-revised-overlap', gameData)
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const wizard = page.getByRole('dialog', { name: 'Create new character' })
  const next = wizard.getByRole('button', { name: 'Next', exact: true })
  await wizard.getByLabel('Character Name').fill('Revised Creator Overlap')
  await next.click()
  await wizard.getByRole('button', { name: /5.5e Revised/ }).click()
  await next.click()
  await next.click()
  await wizard.getByRole('combobox', { name: /^Skill Proficiency · Trailborn/ }).click()
  await page.getByRole('option', { name: 'History', exact: true }).click()
  await wizard.getByRole('combobox', { name: /^Tool Proficiency · Trailborn/ }).click()
  await page.getByRole('option', { name: "Thieves' Tools", exact: true }).click()
  await next.click()
  await wizard.getByRole('combobox', { name: /^Skill Proficiency · Rogue/ }).click()
  await page.getByRole('option', { name: 'Stealth', exact: true }).click()
  await next.click()

  const overlap = page.getByRole('alertdialog', { name: 'Replace overlapping proficiencies' })
  await expect(overlap.getByRole('button', { name: 'Return to Classes' })).toBeVisible()
  await overlap.getByRole('combobox', { name: "Replace Thieves' Tools for Trailborn" }).click()
  await expect(page.getByRole('option', { name: "Thieves' Tools", exact: true })).toHaveCount(0)
  await page.getByRole('option', { name: 'Disguise Kit', exact: true }).click()
  await overlap.getByRole('button', { name: 'Save & continue' }).click()
  await expect(wizard.getByRole('heading', { name: 'Choose a background' })).toBeVisible()
  await next.click()
  await expect(overlap).toHaveAccessibleDescription(
    /Criminal background grants History.*Criminal background grants Stealth/,
  )
  await overlap.getByRole('combobox', { name: 'Replace Stealth for Rogue' }).click()
  await page.getByRole('option', { name: 'Perception', exact: true }).click()
  await overlap.getByRole('combobox', { name: 'Replace History for Trailborn' }).click()
  await expect(page.getByRole('option', { name: 'Perception', exact: true })).toHaveCount(0)
  await page.getByRole('option', { name: 'Insight', exact: true }).click()
  await overlap.getByRole('button', { name: 'Save & continue' }).click()
  await expect(wizard.getByRole('heading', { name: 'Set ability scores' })).toBeVisible()

  await wizard.getByRole('button', { name: 'Race, completed' }).click()
  await expect(wizard.getByRole('combobox', { name: /^Skill Proficiency · Trailborn/ })).toHaveText(
    'Insight',
  )
  await expect(wizard.getByRole('combobox', { name: /^Tool Proficiency · Trailborn/ })).toHaveText(
    'Disguise Kit',
  )
  await next.click()
  await expect(wizard.getByRole('combobox', { name: /^Skill Proficiency · Rogue/ })).toHaveText(
    'Perception',
  )
  await next.click()
  await next.click()
  await expect(overlap).toBeHidden()
  await wizard.getByRole('tab', { name: 'Standard Array' }).click()
  await next.click()
  await wizard.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(wizard).toBeHidden()
  await expect
    .poll(async () => (await readPersistedCharacters(page))[0])
    .toMatchObject({
      originSystem: '2024',
      proficiencies: {
        skills: expect.arrayContaining(['history', 'insight', 'perception', 'stealth']),
      },
      provenance: {
        choices: expect.arrayContaining([
          expect.objectContaining({
            domain: 'skills',
            selected: ['insight'],
            sourceTag: expect.objectContaining({ sourceType: 'race' }),
          }),
          expect.objectContaining({
            domain: 'tools',
            selected: [expect.stringMatching(/^disguise kit$/i)],
            sourceTag: expect.objectContaining({ sourceType: 'race' }),
          }),
          expect.objectContaining({
            domain: 'skills',
            selected: ['perception'],
            sourceTag: expect.objectContaining({ sourceType: 'class' }),
          }),
        ]),
      },
    })
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  const choices = saved.history?.entries.filter(({ kind }) => kind === 'proficiency-choice') ?? []
  const race = { type: 'race', name: 'Trailborn', source: 'XPHB' }
  const rogue = { type: 'class', name: 'Rogue', source: 'XPHB' }
  const raceSkills = {
    owner: race,
    domain: 'skills',
    choiceId: JSON.stringify(['race', 'trailborn', 'xphb', null, 'skills', 'choose:0']),
  }
  const raceTools = {
    owner: race,
    domain: 'tools',
    choiceId: JSON.stringify(['race', 'trailborn', 'xphb', null, 'tools', 'choose:0']),
  }
  const classSkills = {
    owner: rogue,
    domain: 'skills',
    choiceId: JSON.stringify(['class', 'rogue', 'xphb', null, 'skills', 'choose']),
  }
  expect(choices).toMatchObject([
    { ...raceSkills, before: [], after: ['history'] },
    { ...raceTools, before: [], after: ["thieves' tools"] },
    { ...classSkills, before: [], after: ['stealth'] },
    { ...raceTools, before: ["thieves' tools"], after: ['disguise kit'] },
    { ...raceSkills, before: ['history'], after: ['insight'] },
    { ...classSkills, before: ['stealth'], after: ['perception'] },
  ])
  expect(choices[4].operationId).toBe(choices[5].operationId)
  expect(new Set(choices.map(({ operationId }) => operationId)).size).toBe(5)
  expect(new Set(choices.map(({ id }) => id)).size).toBe(6)
  const file = prepareLibraryDownload([saved])
  const restored = prepareCharacterImport(
    file.text,
    file.filename,
    (value) => characterPersistenceSchema.safeParse(value).error?.message ?? null,
  )
  expect(restored.failures).toEqual([])
  expect(restored.characters[0].character.history).toEqual(saved.history)
  const malformed = structuredClone(saved)
  const classChoice = malformed.history?.entries.find(
    (event) => event.kind === 'proficiency-choice' && event.owner.type === 'class',
  )
  if (!classChoice || classChoice.kind !== 'proficiency-choice')
    throw new Error('Expected saved Rogue proficiency')
  classChoice.owner.source = 'XPHB|PHB'
  expect(characterPersistenceSchema.safeParse(malformed).success).toBe(false)
  classChoice.owner.source = 'XPHB'
  classChoice.domain = 'weapons'
  classChoice.choiceId = JSON.stringify(['class', 'rogue', 'xphb', null, 'weapons', 'choose:0'])
  expect(characterPersistenceSchema.safeParse(malformed).success).toBe(false)
})

test('revised background bonuses update review, starting HP, and the saved character', async ({
  page,
}) => {
  const extraBook = {
    abbreviation: 'TBEX',
    name: 'Supplemental rules and character options',
    group: 'supplement' as const,
    year: 2025,
    hasCharacterOptions: true,
  }
  const gameData: GameData = {
    ...CHARACTER_CREATION_GAME_DATA,
    feats: (
      parseFeats(
        JSON.parse(readFileSync('resources/srd/data/feats.json', 'utf8')),
      ) as GameData['feats']
    ).filter(({ name, source }) => name === 'Magic Initiate' && source === 'XPHB'),
    races: [
      ...CHARACTER_CREATION_GAME_DATA.races.map((race) => ({
        ...race,
        source: 'XPHB',
        edition: 'one',
      })),
      { name: 'Aasimar', source: 'XPHB', edition: 'one', size: ['M'], speed: 30 },
    ],
    classes: [
      ...CHARACTER_CREATION_GAME_DATA.classes.map((cls) => ({
        ...cls,
        source: 'XPHB',
        edition: 'one',
      })),
      { name: 'Barbarian', source: 'XPHB', edition: 'one', hd: { faces: 12, number: 1 } },
    ],
    backgrounds: parseBackgrounds(
      CHARACTER_CREATION_GAME_DATA.backgrounds.map((background) => ({
        ...background,
        source: 'XPHB',
        edition: 'one',
        ability: [
          { choose: { weighted: { from: ['con', 'int', 'wis'], weights: [2, 1] } } },
          { choose: { weighted: { from: ['con', 'int', 'wis'], weights: [1, 1, 1] } } },
        ],
        feats: [{ 'Magic Initiate; Cleric|XPHB': true }],
      })),
    ) as GameData['backgrounds'],
    sources: [
      ...CHARACTER_CREATION_GAME_DATA.sources.map((source) => ({
        ...source,
        abbreviation: 'XPHB',
        year: 2024,
      })),
      extraBook,
    ],
  }
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-character-desk-background', gameData)
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Create new character' })
  const next = dialog.getByRole('button', { name: 'Next' })
  await dialog.getByLabel('Character Name').fill('Character Desk Hero')
  await next.click()
  await dialog.getByRole('button', { name: /5.5e Revised/ }).click()
  await expect(
    dialog.getByRole('switch', { name: 'Allow Ability Scores Above 20' }),
  ).not.toBeChecked()
  for (const title of [
    'Choose sourcebooks',
    'Choose a race',
    'Choose a class',
    'Choose a background',
  ]) {
    await next.click()
    await expect(dialog.getByRole('heading', { name: title, exact: true })).toBeVisible()
    if (title === 'Choose a race') {
      await expect(dialog.getByRole('button', { name: /^Aasimar\s+XPHB/ })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await expect(dialog.getByText('Ability Scores', { exact: true })).toHaveCount(1)
      await dialog.getByRole('button', { name: /^Human\s+XPHB/ }).click()
    }
    if (title === 'Choose a class') {
      await expect(dialog.getByRole('button', { name: /^Barbarian\s+XPHB/ })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await dialog.getByRole('button', { name: /^Fighter\s+XPHB/ }).click()
    }
  }
  await expect(dialog.getByText('Magic Initiate (Cleric)', { exact: true })).toBeVisible()
  await expect(next).toBeEnabled()
  await dialog.getByRole('radio', { name: '+1 / +1 / +1', exact: true }).click()
  const improvement = dialog.getByRole('group', { name: 'Ability Score Improvement' })
  await expect(improvement.getByText('Complete', { exact: true })).toBeVisible()
  const evenBonuses = improvement.getByRole('group', { name: '+1 / +1 / +1', exact: true })
  await expect(evenBonuses.getByRole('combobox')).toHaveCount(3)
  const largerBonus = improvement.getByRole('combobox', { name: 'Background ability bonus +2' })
  await expect(largerBonus).toBeDisabled()
  await dialog.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const originFeat = page.getByRole('dialog', { name: 'Configure: Magic Initiate', exact: true })
  await expect(originFeat).toBeVisible()
  await originFeat.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(originFeat).toBeHidden()
  await dialog.getByRole('button', { name: 'Rules, completed' }).click()
  await dialog.getByRole('button', { name: /5e Legacy/ }).click()
  await dialog.getByRole('button', { name: /5.5e Revised/ }).click()
  for (let step = 0; step < 4; step++) await next.click()
  await expect(dialog.getByRole('heading', { name: 'Choose a background' })).toBeVisible()
  await expect(largerBonus).toBeVisible()
  await dialog.getByRole('radio', { name: '+2 / +1', exact: true }).click()
  await expect(evenBonuses.getByRole('combobox').first()).toBeDisabled()
  await largerBonus.click()
  await page.getByRole('option', { name: 'INT', exact: true }).click()
  await expect(next).toBeEnabled()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await improvement
    .getByRole('combobox', { name: 'Background ability bonus +1', exact: true })
    .click()
  await expect(page.getByRole('option', { name: 'INT', exact: true })).toHaveAttribute(
    'data-disabled',
    '',
  )
  await page.getByRole('option', { name: 'CON', exact: true }).click()
  await next.click()
  await dialog.getByRole('tab', { name: 'Standard Array' }).click()
  await dialog.getByRole('combobox', { name: 'constitution base score' }).click()
  await page.getByRole('option', { name: '13', exact: true }).click()
  await dialog.getByRole('tab', { name: 'Custom' }).click()
  await dialog.getByRole('spinbutton', { name: 'constitution base score' }).fill('30')
  await expect(
    dialog.getByRole('heading', { name: 'constitution', exact: true }).locator('..'),
  ).toContainText('Total 20')
  await next.click()
  await expect(dialog.getByText('20+1 (capped)', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: /^Edit\b/ })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: 'Set ability scores' })).toBeVisible()
  await expect(dialog.getByRole('spinbutton', { name: 'constitution base score' })).toHaveValue(
    '20',
  )
  await dialog.getByRole('tab', { name: 'Standard Array' }).click()
  await dialog.getByRole('combobox', { name: 'constitution base score' }).click()
  await page.getByRole('option', { name: '13', exact: true }).click()
  await next.click()
  await expect(dialog.getByText('13+1', { exact: true })).toBeVisible()
  const reviewPortrait = dialog.locator('[data-slot=portrait-card-preview]')
  await expect(
    reviewPortrait.getByRole('img', { name: 'Character portrait card preview' }),
  ).toBeVisible()
  await expect(reviewPortrait.getByText('5.5e (2024)', { exact: true })).toBeVisible()
  await expect(reviewPortrait.getByText('Last modified: Unsaved')).toBeVisible()
  await expect(reviewPortrait.getByRole('button')).toHaveCount(0)
  const content = dialog.getByRole('heading', { name: 'Additional Content' }).locator('../..')
  await dialog.getByRole('button', { name: 'Sourcebooks, completed', exact: true }).click()
  await dialog.getByRole('button', { name: extraBook.name, exact: false }).click()
  await next.click()
  await next.click()
  await page
    .getByRole('alertdialog', { name: 'Reset remaining character choices?' })
    .getByRole('button', { name: 'Reset and continue' })
    .click()
  for (let step = 0; step < 3; step++) await next.click()
  await page.setViewportSize({ width: 720, height: 720 })
  const selectedSource = content.getByText(extraBook.name, { exact: true })
  await selectedSource.scrollIntoViewIfNeeded()
  await expect(selectedSource).toBeInViewport()
  await expect(dialog.getByRole('button', { name: 'Create', exact: true })).toBeInViewport()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(dialog).toBeHidden()
  const [created] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  const base =
    created.history?.entries.filter((entry) => entry.kind === 'base-ability-assignment') ?? []
  expect(
    base.some(({ after }) => after.method === 'custom' && after.scores.constitution === 20),
  ).toBe(true)
  expect(base[base.length - 1]?.after).toMatchObject({
    method: 'standard-array',
    scores: { constitution: 13 },
  })
  expect(
    created.history?.entries.filter(({ kind }) => kind === 'origin-background-abilities'),
  ).toMatchObject([
    {
      before: { distribution: 0, choices: [] },
      after: { distribution: 0, choices: ['intelligence'] },
    },
    {
      before: { distribution: 0, choices: ['intelligence'] },
      after: { distribution: 0, choices: ['intelligence', 'constitution'] },
    },
  ])
  await expect
    .poll(async () => {
      const characters = (await readPersistedCharacters(page)) as Array<{ name?: string }>
      return characters.find((character) => character.name === 'Character Desk Hero')
    })
    .toMatchObject({
      allowedSources: expect.arrayContaining([extraBook.abbreviation]),
      backgroundAsiChoices: ['intelligence', 'constitution'],
      history: {
        entries: expect.arrayContaining([
          expect.objectContaining({
            kind: 'origin-background-abilities',
            background: { name: 'Acolyte', source: 'XPHB' },
            after: { distribution: 0, choices: ['intelligence', 'constitution'] },
          }),
        ]),
      },
      abilityScores: { constitution: 13 },
      hitPoints: { current: 12 },
      provenance: {
        abilityBonuses: expect.arrayContaining([
          expect.objectContaining({
            ability: 'constitution',
            value: 1,
            sourceTag: expect.objectContaining({ sourceName: 'Acolyte', sourceRef: 'XPHB' }),
          }),
        ]),
      },
    })
})

test('Shadowmoor Hexer can clear and replace its casting ability in Creator', async ({ page }) => {
  test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const background = (parseBackgrounds(read('backgrounds')) as GameData['backgrounds']).find(
    ({ name, source }) => name === 'Shadowmoor Expert' && source === 'LFL',
  )!
  const feat = parseFeats(read('feats')).find(
    ({ name, source }) => name === 'Shadowmoor Hexer' && source === 'LFL',
  )!
  const spells = parseSpells(
    read('spells/spells-xphb').spell.filter(({ name }: { name: string }) => name === 'Hex'),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const sourcePath = 'shadowmoor-hexer-creator'
  await page.goto('/')
  await seedAppState(page, {
    sourcePath,
    gameData: {
      ...CHARACTER_CREATION_GAME_DATA,
      backgrounds: [background],
      feats: [feat],
      spells,
      races: [{ name: 'Human', source: 'XPHB', edition: 'one', size: ['M'], speed: 30 }],
      classes: CHARACTER_CREATION_GAME_DATA.classes.map((entry) => ({
        ...entry,
        source: 'XPHB',
        edition: 'one',
      })),
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
        { abbreviation: 'LFL', name: 'Lorwyn: First Light', group: 'setting', year: 2025 },
      ],
    },
  })
  await page.reload()
  await ensureStartupPromptResolved(page, sourcePath)
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const creator = page.getByRole('dialog', { name: 'Create new character' })
  const next = creator.getByRole('button', { name: 'Next', exact: true })
  await creator.getByLabel('Character Name').fill('Shadowmoor Expert')
  await next.click()
  await creator.getByRole('button', { name: /5\.5e Revised/ }).click()
  await next.click()
  const book = creator.getByRole('button', { name: /Lorwyn.*LFL/ })
  if ((await book.getAttribute('aria-pressed')) === 'false') await book.click()
  for (let step = 0; step < 3; step++) await next.click()
  const row = creator.getByText(feat.name, { exact: true }).locator('xpath=ancestor::section[1]')
  const setup = row.getByRole('button', { name: 'Complete setup' })
  const picker = page.getByRole('dialog', { name: `Configure: ${feat.name}` })
  const finish = picker.getByRole('button', { name: 'Finish', exact: true })
  await setup.click()
  await expect(finish).toBeDisabled()
  await picker.getByRole('button', { name: 'Wisdom', exact: true }).click()
  await finish.click()
  await row.getByRole('button', { name: 'Edit feat options' }).click()
  await picker.getByRole('button', { name: 'Clear saved setup' }).click()
  await expect(picker).toBeHidden()
  await expect(setup).toBeVisible()
  await setup.click()
  await expect(finish).toBeDisabled()
  await picker.getByRole('button', { name: 'Charisma', exact: true }).click()
  await finish.click()
  await expect(picker).toBeHidden()
  await expect(row.getByText('Complete', { exact: true })).toBeVisible()
})

test('revised Sage fixes the Magic Initiate list and saves a separate casting ability', async ({
  page,
}) => {
  test.skip(!existsSync('data/spells/spells-xphb.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const background = (parseBackgrounds(read('backgrounds')) as GameData['backgrounds']).find(
    ({ name, source }) => name === 'Sage' && source === 'XPHB',
  )!
  const feat = parseFeats(read('feats')).find(
    ({ name, source }) => name === 'Magic Initiate' && source === 'XPHB',
  )!
  const spells = parseSpells(
    read('spells/spells-xphb').spell.filter(({ name }: { name: string }) =>
      [
        'Fire Bolt',
        'Mage Hand',
        'Magic Missile',
        'Eldritch Blast',
        'Sacred Flame',
        'Bless',
      ].includes(name),
    ),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const sourcePath = 'revised-sage-magic-initiate'
  const name = 'Sage With Wisdom'
  await page.goto('/')
  await seedAppState(page, {
    sourcePath,
    gameData: {
      ...CHARACTER_CREATION_GAME_DATA,
      backgrounds: [background],
      feats: [feat],
      spells,
      races: [{ name: 'Human', source: 'XPHB', edition: 'one', size: ['M'], speed: 30 }],
      classes: CHARACTER_CREATION_GAME_DATA.classes.map((entry) => ({
        ...entry,
        source: 'XPHB',
        edition: 'one',
      })),
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
      ],
    },
  })
  await page.reload()
  await ensureStartupPromptResolved(page, sourcePath)
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const creator = page.getByRole('dialog', { name: 'Create new character' })
  const next = creator.getByRole('button', { name: 'Next', exact: true })
  await creator.getByLabel('Character Name').fill(name)
  await next.click()
  await creator.getByRole('button', { name: /5\.5e Revised/ }).click()
  await next.click()
  for (let step = 0; step < 3; step++) await next.click()
  await creator.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Configure: Magic Initiate' })
  const pickerNext = picker.getByRole('button', { name: 'Next', exact: true })
  await expect(picker.getByRole('combobox')).toHaveCount(0)
  await expect(picker.getByRole('checkbox', { name: /Eldritch Blast|Sacred Flame/ })).toHaveCount(0)
  await picker.getByRole('checkbox', { name: /^Fire Bolt/ }).click()
  await picker.getByRole('checkbox', { name: /^Mage Hand/ }).click()
  await pickerNext.click()
  await expect(picker.getByRole('checkbox', { name: /^Bless/ })).toHaveCount(0)
  await picker.getByRole('checkbox', { name: /^Magic Missile/ }).click()
  await pickerNext.click()
  const finish = picker.getByRole('button', { name: 'Finish', exact: true })
  await expect(finish).toBeDisabled()
  await picker.getByRole('button', { name: 'Wisdom', exact: true }).click()
  await finish.click()
  await expect(picker).toBeHidden()
  await next.click()
  await creator.getByRole('tab', { name: 'Standard Array' }).click()
  await next.click()
  await creator.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(creator).toBeHidden()
  await page.reload()
  await selectCharacterFromHome(page, name)
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.fixedFeatOptions?.['magic initiate|xphb|wizard']).toEqual({
    spellcastingClass: 'Wizard Spells',
    spellcastingAbility: 'wis',
    spells: ['Fire Bolt|XPHB', 'Mage Hand|XPHB', 'Magic Missile|XPHB'],
  })
  await page.goto('/#/spells')
  await expect(page.getByText('Wisdom', { exact: true })).toBeVisible()
  await expect(page.getByText(/Cast once per long rest without a spell slot/)).toBeVisible()
})
