import { expect, type Page, test } from '@playwright/test'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import { applyRaceSelectionCommand } from '@/lib/character/commands/raceCommands'
import type { Race5e } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import {
  makeClassFixture,
  makeGameDataFixture,
  makeRaceFixture,
  makeSpellFixture,
} from '../fixtures/gameDataFixtures'
import { homebrewRacialPackFixture } from '../fixtures/homebrewPackFixture'
import {
  applyHomebrewEntry,
  createHomebrewBundle,
  newHomebrewEntry,
  saveHomebrewDraft,
  waitForHomebrewWork,
} from './helpers/homebrew'
import { chooseSelectOption } from './helpers/select'
import { openCharacterFromHome, readPersistedCharacters, seedAppState } from './helpers/startup'

test('an imported normalized child retains its grants after reload and follows the exact pack activation', async ({
  page,
}) => {
  const gameData = makeGameDataFixture({
    classes: [makeClassFixture({ name: 'Fighter', source: 'PHB' })],
    races: [makeRaceFixture({ name: 'Human', source: 'PHB' })],
    sources: [{ abbreviation: 'PHB', name: 'Core', group: 'core' }],
  })
  const text = JSON.stringify(homebrewRacialPackFixture)
  const base = makeCharacterFixture({
    name: 'Marsh Guide',
    originSystem: '2014',
    allowedSources: ['PHB'],
  })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'normalized-homebrew-child',
    currentCache: true,
    characters: [base],
    gameData,
  })
  await page.reload()
  const nav = page.getByRole('navigation', { name: 'Primary workspaces' })
  await nav.getByRole('button', { name: 'Homebrew', exact: true }).click()
  const choose = async (
    button: ReturnType<typeof page.getByRole>,
    content: string,
    name: string,
  ) => {
    const opening = page.waitForEvent('filechooser')
    await button.click()
    await (await opening).setFiles({
      name,
      mimeType: 'application/json',
      buffer: Buffer.from(content),
    })
  }
  const library = page.getByRole('region', { name: 'My homebrew' })
  await choose(library.getByRole('button', { name: 'Import', exact: true }), text, 'marsh.json')
  const review = page.getByRole('dialog', { name: 'Review homebrew import' })
  await review.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(review).toBeHidden()
  await expect(library.getByRole('list', { name: 'Homebrew content packs' })).toContainText(
    'Marsh people',
  )
  await nav.getByRole('button', { name: 'Characters', exact: true }).click()
  await openCharacterFromHome(page, base.name)
  await nav.getByRole('button', { name: 'Rules', exact: true }).click()
  await page.getByRole('link', { name: 'Additional Content', exact: true }).click()
  await page.getByRole('tab', { name: 'Homebrew', exact: true }).click()
  const pack = page
    .getByRole('region', { name: 'Homebrew content packs for this character' })
    .getByRole('button', { name: /Marsh people/ })
  await pack.click()
  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: 'Race', exact: true }).click()
  await page.getByRole('button', { name: 'Marshfolk', exact: true }).click()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const selected = characterPersistenceSchema
    .array()
    .parse(await readPersistedCharacters(page))
    .find((row) => row.id === base.id)!
  selected.id += '-normalized'
  selected.name = 'Normalized Marsh Guide'
  selected.subrace = ' tide CHILD '
  selected.subraceSource = ' marshhb '
  for (const owners of Object.values(selected.provenance.proficiencies.skills))
    for (const tag of owners)
      if (tag.sourceType === 'subrace') {
        tag.sourceName = ' TIDE child '
        tag.sourceRef = ' MARSHhb '
      }
  const admitted = characterPersistenceSchema.parse(selected)
  await nav.getByRole('button', { name: 'Characters', exact: true }).click()
  await choose(
    page.getByRole('button', { name: 'Import', exact: true }),
    JSON.stringify(admitted),
    'normalized.tbc',
  )
  await expect(
    page.getByRole('heading', { name: admitted.name, exact: true, level: 3 }),
  ).toBeVisible()
  await openCharacterFromHome(page, admitted.name)
  const effective = () =>
    page.evaluate(async () => {
      const storePath = '/src/store/characterStore.ts'
      const dataPath = '/src/store/gameDataStore.ts'
      const filterPath = '/src/lib/5etools/filterGameData.ts'
      const calcPath = '/src/lib/calculations/cachedCharacterCalculationContext.ts'
      const [
        { useCharacterStore },
        { useGameDataStore },
        { filterCharacterGameData },
        { getCachedCharacterCalculationContext },
      ] = await Promise.all([
        import(storePath),
        import(dataPath),
        import(filterPath),
        import(calcPath),
      ])
      const saved = useCharacterStore.getState().activeCharacter
      const data = useGameDataStore.getState().gameData
      const current = getCachedCharacterCalculationContext(
        saved,
        filterCharacterGameData(data, {
          allowedSources: saved.allowedSources,
          originSystem: saved.originSystem,
        }),
        data.lookups,
      ).effectiveCharacter
      return {
        skills: current.proficiencies.skills,
        walk: current.movement.speeds.walk,
        visions: current.visions,
      }
    })
  const expected = {
    skills: expect.arrayContaining(['insight', 'perception']),
    walk: 35,
    visions: expect.arrayContaining([{ type: 'darkvision', range: 120 }]),
  }
  await expect.poll(effective).toMatchObject(expected)
  await nav.getByRole('button', { name: 'Characters', exact: true }).click()
  await page.reload()
  await openCharacterFromHome(page, admitted.name)
  await expect.poll(effective).toMatchObject(expected)
  await nav.getByRole('button', { name: 'Rules', exact: true }).click()
  await page.getByRole('link', { name: 'Additional Content', exact: true }).click()
  await page.getByRole('tab', { name: 'Homebrew', exact: true }).click()
  await pack.click()
  await expect.poll(async () => (await effective()).skills.includes('insight')).toBe(false)
  await pack.click()
  await expect.poll(effective).toMatchObject(expected)
})

async function openSpeciesWorkspace(page: Page) {
  const character = makeCharacterFixture({
    name: 'River Guide',
    variantRules: { abilityScoreMethod: 'custom' },
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'authored-species',
    currentCache: true,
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

  return { character, nav, homebrewNav, workspace, editor, preview }
}

test('validates species traits and sizes and restores exact durable draft JSON', async ({
  page,
}) => {
  const { editor, preview } = await openSpeciesWorkspace(page)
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
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Add armor training', exact: true }),
    'Shield',
  )
  await editor.getByLabel('Weapon training', { exact: true }).fill('simple')
  await expect(preview.getByText('Armor training', { exact: true }).locator('..')).toContainText(
    'Shield',
  )
  await expect(preview.getByText('Weapon training', { exact: true }).locator('..')).toContainText(
    'Simple',
  )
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

  await saveHomebrewDraft(page)
  await expect(preview.getByRole('alert')).toContainText('Enter a name for trait 2.')
  await editor.getByLabel('Trait name').fill('Speed')
  await saveHomebrewDraft(page)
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
      armorProficiencies: [{ shield: true }],
      weaponProficiencies: [{ simple: true }],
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
})

test('authors a species and retains its traits and exact grants after reopening', async ({
  page,
}) => {
  const { character, nav, homebrewNav, editor, preview } = await openSpeciesWorkspace(page)
  await newHomebrewEntry(page, 'New species')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Reedfolk')
  await editor.getByRole('checkbox', { name: 'Small', exact: true }).check()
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
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Add armor training', exact: true }),
    'Shield',
  )
  await editor.getByLabel('Weapon training', { exact: true }).fill('simple')
  await editor.getByLabel('Constitution adjustment').fill('2')
  await editor.getByRole('button', { name: 'Add trait', exact: true }).click()
  await editor.getByLabel('Trait name').fill('Reed Whispers')
  await editor
    .getByRole('textbox', { name: 'Trait rules text' })
    .fill('You recognize the {@b songs} of river birds.')
  await editor.getByRole('button', { name: 'Add trait', exact: true }).click()
  await editor.getByLabel('Trait name').fill('Speed')
  await editor
    .getByRole('textbox', { name: 'Trait rules text' })
    .fill('You leave no tracks on riverbanks.')
  await preview.getByRole('tab', { name: 'JSON' }).click()
  const json = JSON.parse(
    await preview.getByRole('textbox', { name: 'Entry JSON text' }).inputValue(),
  )
  const homebrewSourceId = json._meta.sources[0].json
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

  await nav.getByRole('button', { name: 'Characters', exact: true }).click()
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
      armor: expect.arrayContaining(['shield']),
      weapons: expect.arrayContaining(['simple']),
    },
  })

  await nav.getByRole('button', { name: 'Characters', exact: true }).click()
  await page.reload()
  await openCharacterFromHome(page, character.name)
  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  await raceLink.click()
  await expect(species).toHaveAttribute('aria-pressed', 'true')
  await expect(size).toHaveText('Small')
  const details = page.locator('[data-slot=split-pane-right]')
  await expect(details.getByText('Reed Whispers', { exact: true })).toBeVisible()
  await expect(details.getByText('Shell Lantern', { exact: true })).toBeVisible()
  const [reopened] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(reopened).toMatchObject({
    race: saved.race,
    raceSource: saved.raceSource,
    subrace: saved.subrace,
    subraceSource: saved.subraceSource,
    raceSize: saved.raceSize,
    movement: saved.movement,
    visions: saved.visions,
    racialDefenses: saved.racialDefenses,
    proficiencies: saved.proficiencies,
    provenance: saved.provenance,
  })
})

test('installed species text edits preserve current traits, spells and effective grants after reload', async ({
  page,
}) => {
  const source = 'RiverStories'
  const base = makeGameDataFixture({
    classes: [makeClassFixture({ name: 'Fighter', source: 'PHB' })],
    races: [makeRaceFixture({ name: 'Human', source: 'PHB' })],
    spells: [makeSpellFixture({ name: 'Light', source: 'PHB', level: 0 })],
    sources: [{ name: 'Player’s Handbook', abbreviation: 'PHB', group: 'core' }],
  })
  const raw = {
    _meta: {
      sources: [{ json: source, full: 'River Stories', abbreviation: 'RS', version: '1' }],
      edition: 'classic',
    },
    race: [
      {
        name: 'Reedfolk',
        source,
        size: ['M', 'S'],
        speed: { walk: 25, swim: 35 },
        darkvision: 60,
        resist: ['cold'],
        ability: [{ con: 2 }],
        skillProficiencies: [{ perception: true }],
        toolProficiencies: [{ "navigator's tools": true }],
        languageProficiencies: [{ aquan: true }],
        armorProficiencies: [{ shield: true }],
        weaponProficiencies: [{ simple: true }],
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
    ],
    subrace: [
      {
        name: 'Tide Pool',
        source,
        raceName: 'Reedfolk',
        raceSource: source,
        entries: [
          {
            type: 'entries',
            name: 'Shell Lantern',
            entries: ['Your shell sheds a soft light.'],
            data: { isFeature: true },
          },
        ],
        additionalSpells: [{ ability: 'cha', innate: { '1': { will: ['Light|PHB#c'] } } }],
      },
    ],
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const { race, subrace, selector, stored } = await page.evaluate(
    async ({ raw, base }) => {
      const fixturePath = '/tests/fixtures/managedHomebrew.ts'
      const storagePath = '/src/lib/storage/homebrewLibrary.ts'
      const { createManagedHomebrewFixture } = await import(fixturePath)
      const { HOMEBREW_LIBRARY_KEY, readHomebrewLibrary, serializeHomebrewLibrary } = await import(
        storagePath
      )
      const { data, library, selector } = await createManagedHomebrewFixture(raw, base)
      const race = data.races.find((row: Race5e) => row.name === 'Reedfolk')!
      const subrace = race.subraces!.find((row: Race5e) => row.name === 'Tide Pool')!
      const serialized = serializeHomebrewLibrary({ ...library, revision: crypto.randomUUID() })
      if (!readHomebrewLibrary(serialized)) throw new Error('Invalid persisted species fixture')
      return {
        race,
        subrace,
        selector,
        stored: { key: HOMEBREW_LIBRARY_KEY, value: serialized },
      }
    },
    { raw, base },
  )
  const initial = makeCharacterFixture({
    name: 'River Guide',
    allowedSources: ['PHB', selector],
    variantRules: { abilityScoreMethod: 'custom' },
  })
  const character = characterPersistenceSchema.parse({
    ...applyCharacterCommandResult(
      initial,
      applyRaceSelectionCommand(initial, initial.provenance, race, subrace, 0, () => []),
    ),
    raceSize: 'S',
  })
  await seedAppState(page, {
    sourcePath: 'installed-species-text',
    currentCache: true,
    gameData: base,
    characters: [character],
  })
  await page.evaluate(async ({ key, value }) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('keyval-store')
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction('keyval', 'readwrite')
        tx.objectStore('keyval').put(value, key)
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onerror = () => {
          db.close()
          reject(tx.error)
        }
      }
    })
  }, stored)
  await page.reload()
  const nav = page.getByRole('navigation', { name: 'Primary workspaces' })
  const editor = page
    .getByRole('region', { name: 'Homebrew editor' })
    .locator('[data-slot=split-pane-left]')
  const raceLink = page.getByRole('link', { name: 'Race', exact: true })
  const species = page.getByRole('button', { name: 'Reedfolk', exact: true })
  const size = page.getByRole('combobox', { name: 'Racial size', exact: true })
  await nav.getByRole('button', { name: 'Homebrew', exact: true }).click()
  await page
    .getByRole('complementary', { name: 'Homebrew navigation' })
    .getByRole('link', { name: 'My homebrew', exact: true })
    .click()
  await page.getByRole('tab', { name: 'Individual Entries', exact: true }).click()
  await page
    .getByRole('list', { name: 'Homebrew entries' })
    .getByRole('button', { name: 'Edit Reedfolk', exact: true })
    .click()
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Trait', exact: true }), 'Speed')
  await expect(editor.getByLabel('Trait name')).toBeDisabled()
  await editor.getByLabel('Trait rules text').fill('You leave no tracks on muddy riverbanks.')
  await applyHomebrewEntry(page, 'Save changes')

  await nav.getByRole('button', { name: 'Characters', exact: true }).click()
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
