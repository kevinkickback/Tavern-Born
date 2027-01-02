import { existsSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeConfiguredStartingEquipmentScenario } from '../fixtures/configuredStartingEquipmentFixtures'
import { makeStartingEquipmentScenario } from '../fixtures/startingEquipmentFixtures'
import { readPersistedCharacters, seedAppState, selectCharacterFromHome } from './helpers/startup'

async function openClass(page: Page) {
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Class Options' })).toBeVisible()
}

function classEquipmentBlock(page: Page, block: number) {
  return page.getByRole('group', {
    name: `Class starting equipment choice ${block} configuration`,
    exact: true,
  })
}
async function chooseClassPackage(page: Page, block: number, contents: RegExp) {
  const group = classEquipmentBlock(page, block)
  await group
    .getByRole('combobox', { name: `Class starting equipment choice ${block}`, exact: true })
    .press('Enter')
  await page.getByRole('option', { name: contents }).click()
}
async function openPicker(page: Page, role: 'Class' | 'Background', block = 1) {
  const group =
    role === 'Class'
      ? classEquipmentBlock(page, block)
      : page.getByRole('region', { name: 'Background Options' })
  const choose = group.getByRole('button', {
    name: new RegExp(`(?:Choose|Change) .*starting equipment choice ${block}`, 'i'),
  })
  await choose.click()
  return page.getByRole('dialog', { name: 'Starting items', exact: true })
}
async function pick(page: Page, name: string) {
  const dialog = page.getByRole('dialog', { name: 'Starting items', exact: true })
  await dialog.getByRole('textbox', { name: /Search/ }).fill(name)
  await dialog
    .locator('button[aria-pressed]')
    .filter({ has: page.getByText(name, { exact: true }) })
    .click({ position: { x: 8, y: 8 } })
}

test('@focused background packages stay editable without a starting-package hint', async ({
  page,
}) => {
  const { character: classic, data } = makeStartingEquipmentScenario()
  const revised = makeCharacterFixture({
    id: 'revised-hero',
    name: 'Revised Hero',
    originSystem: '2024',
    allowedSources: ['TEST'],
    race: '',
    raceSource: undefined,
    classProgression: [],
    background: '',
    backgroundSource: undefined,
  })
  data.backgrounds.push({
    name: 'Revised Courier',
    source: 'TEST',
    edition: 'one',
    startingEquipment: [{ a: [{ value: 1000 }], b: [{ value: 5000 }] }],
  })
  data.sources.push({
    name: 'Equipment Test Source',
    abbreviation: 'TEST',
    hasCharacterOptions: true,
    group: 'other',
  })
  await page.setViewportSize({ width: 900, height: 700 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-background-equipment-hint',
    gameData: data,
    characters: [classic, revised],
  })
  await page.reload()

  const hint = page.getByRole('button', { name: 'Dismiss background starting equipment hint' })
  const details = page.getByRole('tab', { name: 'Background details', exact: true })
  const openBackground = async (name: string) => {
    await selectCharacterFromHome(page, name)
    await page.getByRole('link', { name: 'Background', exact: true }).click()
    await expect(details).toBeVisible()
  }
  const options = page.getByRole('region', { name: 'Background Options' })
  const chooser = options.getByRole('combobox', { name: 'Background starting equipment choice 1' })

  await openBackground(classic.name)
  await expect(chooser).toBeVisible()
  await expect(hint).toHaveCount(0)

  await page.goto('/')
  await openBackground(revised.name)
  await expect(hint).toHaveCount(0)
  await page.getByRole('button', { name: /Revised Courier/ }).click()
  await chooser.scrollIntoViewIfNeeded()
  await expect(hint).toHaveCount(0)
  await chooser.click()
  await page.getByRole('option', { name: '50 gp', exact: true }).click()
  await expect(chooser).toBeFocused()
  await expect(chooser).toHaveText('50 gp')
  await expect(hint).toHaveCount(0)

  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect
    .poll(async () =>
      (await readPersistedCharacters(page)).find(
        (row) => !!row && typeof row === 'object' && 'id' in row && row.id === revised.id,
      ),
    )
    .toMatchObject({ background: 'Revised Courier', backgroundEquipmentChoices: ['b'] })
  await page.goto('/')
  await openBackground(revised.name)
  await expect(chooser).toHaveText('50 gp')
  await expect(hint).toHaveCount(0)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Show tips again', exact: true }).click()
  await page.goto('/')
  await openBackground(revised.name)
  await chooser.scrollIntoViewIfNeeded()
  await expect(hint).toHaveCount(0)

  await page.getByRole('button', { name: 'Rules', exact: true }).click()
  await page.getByRole('link', { name: 'Additional Content', exact: true }).click()
  const source = page.getByRole('button', { name: /Equipment Test Source/ })
  await source.click()
  await expect(source).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: 'Background', exact: true }).click()
  await expect(chooser).toHaveCount(0)
  await expect(hint).toHaveCount(0)
})

test('@focused starting packages support keyboard dropdowns, independent quantities, details and strict reopen', async ({
  page,
}, info) => {
  const { character, data } = makeStartingEquipmentScenario()
  await page.setViewportSize({ width: 1100, height: 760 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-starting-items',
    gameData: data,
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await openClass(page)
  await chooseClassPackage(page, 1, /50 gp/)
  const first = classEquipmentBlock(page, 1)
  const packageChooser = first.getByRole('combobox', { name: 'Class starting equipment choice 1' })
  await expect(packageChooser).toHaveText('2× Dagger, 50 gp')
  await expect(packageChooser).toBeFocused()
  await packageChooser.press('Enter')
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(packageChooser).toBeFocused()
  await expect(first.getByRole('button', { name: /Choose martial weapons/ })).toHaveCount(0)
  const second = classEquipmentBlock(page, 2)
  await expect(second.getByRole('combobox')).toBeVisible()
  await chooseClassPackage(page, 1, /Choose .*martial weapon/i)
  let dialog = await openPicker(page, 'Class')
  await expect(dialog.getByRole('button', { name: 'Confirm', exact: true })).toBeDisabled()
  await dialog.getByRole('textbox', { name: /Search/ }).fill('Enchanted')
  await expect(dialog.locator('button[aria-pressed]')).toHaveCount(0)
  await pick(page, 'Longsword')
  await expect(dialog.getByText('3 lb', { exact: true })).toBeVisible()
  await expect(dialog.getByText(/Practice fixture rules\./)).toBeVisible()
  await expect(
    dialog.getByText(/The second paragraph remains readable directly in the item card\./),
  ).toBeVisible()
  await expect(dialog.locator('details')).toHaveCount(0)
  await expect(dialog.locator('p').filter({ hasText: 'Longsword (PHB)' })).toHaveCount(0)
  await dialog
    .getByRole('button', { name: 'Increase Longsword (PHB) quantity', exact: true })
    .click()
  await expect(
    dialog.getByRole('status', { name: 'Longsword (PHB) quantity', exact: true }),
  ).toHaveText('2')
  await expect(dialog.getByText('Choose exactly 2 items.')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(first.getByRole('button', { name: /Change martial weapons/ })).toBeVisible()
  dialog = await openPicker(page, 'Class')
  await expect(
    dialog.getByRole('status', { name: 'Longsword (PHB) quantity', exact: true }),
  ).toHaveText('2')
  await dialog
    .getByRole('button', { name: 'Decrease Longsword (PHB) quantity', exact: true })
    .click()
  await pick(page, 'Warhammer')
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  dialog = await openPicker(page, 'Class')
  await expect(
    dialog.getByRole('status', { name: 'Longsword (PHB) quantity', exact: true }),
  ).toHaveText('2')
  await dialog
    .getByRole('button', { name: 'Decrease Longsword (PHB) quantity', exact: true })
    .click()
  await pick(page, 'Warhammer')
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(first.getByText('Longsword', { exact: true })).toBeVisible()
  await expect(first.getByText('Warhammer', { exact: true })).toBeVisible()
  await first.getByRole('button', { name: 'View Longsword details' }).click()
  await expect(page.getByRole('heading', { name: 'Longsword', exact: true })).toBeVisible()
  const optionsTab = page.getByRole('tab', { name: 'Class and options' })
  if (await optionsTab.isVisible()) await optionsTab.click()
  await expect(first.getByRole('button', { name: /Change martial weapons/ })).toBeVisible()
  await page.getByRole('link', { name: 'Background', exact: true }).click()
  dialog = await openPicker(page, 'Background')
  await pick(page, 'Warhammer')
  await dialog
    .getByRole('button', { name: 'Increase Warhammer (PHB) quantity', exact: true })
    .click()
  await page.screenshot({ path: info.outputPath('starting-items-quantities.png') })
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
  const backgroundTag = page.getByText('2× Warhammer', { exact: true })
  await expect(
    page.getByRole('button', { name: /Change martial weapons, starting equipment choice/ }),
  ).toBeFocused()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  const saved = async () =>
    characterPersistenceSchema.parse(
      (await readPersistedCharacters(page)).find(
        (row) => !!row && typeof row === 'object' && 'id' in row && row.id === character.id,
      ),
    )
  await expect
    .poll(async () =>
      (await saved()).startingEquipmentGrants?.background?.items
        .filter((lot) => lot.reference.name === 'Warhammer')
        .reduce((sum, lot) => sum + lot.remainingQuantity, 0),
    )
    .toBe(2)
  const before = await saved()
  expect(before.history?.entries).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'starting-items',
        owner: { role: 'background', name: 'Quartermaster', source: 'PHB' },
        slot: '0:a:0',
        before: [],
        after: [
          { name: 'Warhammer', source: 'PHB' },
          { name: 'Warhammer', source: 'PHB' },
        ],
      }),
    ]),
  )
  expect(
    before.equipment
      .filter((item) => item.name === 'Dagger')
      .map((item) => item.quantity)
      .sort(),
  ).toEqual([1, 2])
  expect(before.currency?.gp).toBe(5)
  expect(
    before.startingEquipmentGrants?.class?.items
      .filter((lot) => ['Longsword', 'Warhammer'].includes(lot.reference.name))
      .map((lot) => lot.remainingQuantity),
  ).toEqual([1, 1])
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Background', exact: true }).click()
  await expect(backgroundTag).toBeVisible()
  await openClass(page)
  dialog = await openPicker(page, 'Class')
  await expect(
    dialog.getByRole('status', { name: 'Longsword (PHB) quantity', exact: true }),
  ).toHaveText('1')
  await expect(
    dialog.getByRole('status', { name: 'Warhammer (PHB) quantity', exact: true }),
  ).toHaveText('1')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect((await saved()).startingEquipmentGrants).toEqual(before.startingEquipmentGrants)
  const manualRules = {
    default: ['Choose a travel kit and add it in Inventory.'],
    goldAlternative: 'Roll starting gold manually.',
  }
  await seedAppState(page, {
    sourcePath: 'e2e-manual-class-equipment',
    gameData: {
      ...data,
      classes: data.classes.map((row) => ({ ...row, startingEquipment: manualRules })),
    },
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await openClass(page)
  await expect(page.getByRole('region', { name: 'Manual starting equipment' })).toContainText(
    manualRules.default[0],
  )
})

for (const edition of ['2014', '2024'] as const) {
  test(`@focused configured ${edition} starting item declarations save exact repeated weapons or named group members`, async ({
    page,
  }, info) => {
    test.skip(
      ![
        'data/items.json',
        'data/items-base.json',
        'data/class/class-fighter.json',
        'data/class/class-cleric.json',
      ].every(existsSync),
      'Configured starting-equipment sources are unavailable',
    )
    const { character, data } = makeConfiguredStartingEquipmentScenario(edition)
    // Runtime lookup Maps are rebuilt by the app after the browser seed is restored.
    delete data.lookups
    await page.goto('/')
    await seedAppState(page, {
      sourcePath: `e2e-starting-${edition}`,
      gameData: data,
      characters: [character],
      activeCharacterId: character.id,
    })
    await page.reload()
    await selectCharacterFromHome(page, character.name)
    await openClass(page)
    const block = edition === '2014' ? 2 : 1
    const name = edition === '2014' ? 'Longsword' : 'Emblem'
    const source = edition === '2014' ? 'PHB' : 'XPHB'
    if (edition === '2014') {
      await chooseClassPackage(page, block, /^Choose 2 × Martial weapons$/i)
      const dialog = await openPicker(page, 'Class', block)
      await pick(page, name)
      await dialog
        .getByRole('button', { name: `Increase ${name} (${source}) quantity`, exact: true })
        .click()
      await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
    } else {
      await classEquipmentBlock(page, block)
        .getByRole('combobox', { name: /Choose holy symbols?/i })
        .click()
      await page.getByRole('option', { name, exact: true }).click()
    }
    await page.screenshot({ path: info.outputPath(`configured-starting-${edition}.png`) })
    await page.getByRole('button', { name: 'Save character', exact: true }).click()
    const saved = async () =>
      characterPersistenceSchema.parse(
        (await readPersistedCharacters(page)).find(
          (row) => !!row && typeof row === 'object' && 'id' in row && row.id === character.id,
        ),
      )
    await expect
      .poll(
        async () =>
          (await saved()).startingEquipmentGrants?.class?.items.find(
            (lot) => lot.reference.name === name,
          )?.remainingQuantity,
      )
      .toBe(edition === '2014' ? 2 : 1)
    const before = await saved()
    expect(before.equipment.find((item) => item.name === name)?.source).toBe(source)
    await page.reload()
    await selectCharacterFromHome(page, character.name)
    await openClass(page)
    if (edition === '2014') {
      const dialog = await openPicker(page, 'Class', block)
      await expect(
        dialog.getByRole('status', { name: `${name} (${source}) quantity`, exact: true }),
      ).toHaveText('2')
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    } else {
      await expect(
        classEquipmentBlock(page, block).getByRole('combobox', {
          name: /Choose holy symbol/i,
        }),
      ).toHaveText('Emblem')
    }
    expect((await saved()).startingEquipmentGrants).toEqual(before.startingEquipmentGrants)
  })
}

for (const { change, quantity } of [
  { change: 'catalog', quantity: 1 },
  { change: 'catalog', quantity: 2 },
  { change: 'tools', quantity: 2 },
] as const) {
  test(`@focused an open starting picker for ${quantity} item(s) rejects confirmation after ${change} changes`, async ({
    page,
  }) => {
    const { character, data } = makeStartingEquipmentScenario({ classWeaponQuantity: quantity })
    await page.goto('/')
    await seedAppState(page, {
      sourcePath: `e2e-starting-stale-${change}`,
      gameData: data,
      characters: [character],
      activeCharacterId: character.id,
    })
    await page.reload()
    await selectCharacterFromHome(page, character.name)
    await openClass(page)
    const dropdown = classEquipmentBlock(page, 1).getByRole('combobox', {
      name: /Choose martial weapons/i,
    })
    const dialog = quantity === 1 ? null : await openPicker(page, 'Class')
    if (dialog) {
      await pick(page, 'Longsword')
      await dialog
        .getByRole('button', { name: 'Increase Longsword (PHB) quantity', exact: true })
        .click()
    } else {
      await dropdown.click()
      await expect(page.getByRole('option', { name: 'Longsword', exact: true })).toBeVisible()
    }
    const before = await page.evaluate(async () => {
      const path = '/src/store/characterStore.ts'
      const { useCharacterStore } = await import(path)
      return structuredClone(useCharacterStore.getState().activeCharacter)
    })
    await page.evaluate(async (kind) => {
      if (kind === 'catalog') {
        const path = '/src/store/gameDataStore.ts'
        const { useGameDataStore } = await import(path)
        const gameData = useGameDataStore.getState().gameData
        useGameDataStore.setState({ gameData: { ...gameData } })
      } else {
        const path = '/src/store/characterStore.ts'
        const { useCharacterStore } = await import(path)
        const actor = useCharacterStore.getState().activeCharacter
        useCharacterStore.getState().updateActiveCharacter({
          proficiencies: { ...actor.proficiencies, tools: ['flute'] },
        })
      }
    }, change)
    if (dialog) await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
    else await page.getByRole('option', { name: 'Longsword', exact: true }).click()
    await expect(
      page.getByText('Starting equipment changed. Review the current choice before confirming.', {
        exact: true,
      }),
    ).toBeVisible()
    if (dialog) await expect(dialog).toBeVisible()
    else await expect(dropdown).toHaveText('Choose item')
    const after = await page.evaluate(async () => {
      const path = '/src/store/characterStore.ts'
      const { useCharacterStore } = await import(path)
      return structuredClone(useCharacterStore.getState().activeCharacter)
    })
    expect(after.equipment).toEqual(before.equipment)
    expect(after.startingEquipmentGrants).toEqual(before.startingEquipmentGrants)
    expect(after.classEquipmentItemChoices).toEqual(before.classEquipmentItemChoices)
    if (dialog) await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  })
}

test('@focused configured Sorcerer keeps each package, picker and result in its own choice group', async ({
  page,
}, info) => {
  test.skip(
    !['data/class/class-sorcerer.json', 'data/items.json', 'data/items-base.json'].every(
      existsSync,
    ),
    'Configured Sorcerer sources are unavailable',
  )
  const { character, data } = makeConfiguredStartingEquipmentScenario('2014', 'Sorcerer')
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-starting-sorcerer-layout',
    gameData: data,
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await openClass(page)
  const options = page.getByRole('region', { name: 'Class Options' })
  const first = classEquipmentBlock(page, 1)
  await chooseClassPackage(page, 1, /Choose .*simple weapon/i)
  const item = first.getByRole('combobox', { name: /Choose simple weapons?/i })
  await item.click()
  await page.getByRole('option', { name: 'Club', exact: true }).click()
  await expect(first.getByRole('combobox', { name: /Choose simple weapon/i })).toHaveText('Club')
  await expect(first.getByText('Complete', { exact: true })).toHaveCount(2)
  await expect(classEquipmentBlock(page, 2).getByRole('combobox')).toBeVisible()
  await expect(options.getByText("Dungeoneer's Pack", { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Starting equipment', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Starting equipment', level: 3 })).toBeVisible()
  const dagger = page.getByRole('button', { name: '2× Dagger', exact: true }).first()
  await dagger.focus()
  await dagger.press('Enter')
  const preview = page.getByRole('dialog', { name: 'Dagger preview', exact: true })
  await expect(preview).toContainText('1d4 Piercing')
  await expect(preview).toContainText('Finesse')
  await page.keyboard.press('Escape')
  await expect(preview).toBeHidden()
  expect(await options.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await options.screenshot({ path: info.outputPath('sorcerer-starting-equipment.png') })
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect
    .poll(async () => {
      const saved = characterPersistenceSchema.parse(
        (await readPersistedCharacters(page)).find(
          (row) => !!row && typeof row === 'object' && 'id' in row && row.id === character.id,
        ),
      )
      return saved.classEquipmentItemChoices?.['Sorcerer|PHB']?.['0:b:0']
    })
    .toEqual([{ name: 'Club', source: 'PHB' }])
})

test('@focused narrow starting picker scrolls virtual rows and preserves exact selections through source loss', async ({
  page,
}, info) => {
  const { character, data } = makeStartingEquipmentScenario()
  const sourcePath = 'e2e-starting-narrow-recovery'
  await page.setViewportSize({ width: 900, height: 640 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath,
    gameData: data,
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await openClass(page)
  let dialog = await openPicker(page, 'Class')
  const last = dialog.locator('button[aria-pressed]').filter({ hasText: 'Warhammer' })
  await expect(last).toHaveCount(0)
  const scroller = dialog.locator('[data-selection-scroll-container]')
  await scroller.hover()
  await page.mouse.wheel(0, 10000)
  await expect(last).toBeVisible()
  await last.click({ position: { x: 8, y: 8 } })
  await dialog
    .getByRole('button', { name: 'Increase Warhammer (PHB) quantity', exact: true })
    .click()
  const bounds = await dialog.boundingBox()
  expect(bounds).not.toBeNull()
  expect(bounds!.x).toBeGreaterThanOrEqual(0)
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(900)
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(640)
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('starting-narrow-virtual-row.png') })
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  const saved = async () =>
    characterPersistenceSchema.parse(
      (await readPersistedCharacters(page)).find(
        (row) => !!row && typeof row === 'object' && 'id' in row && row.id === character.id,
      ),
    )
  await expect
    .poll(
      async () =>
        (await saved()).startingEquipmentGrants?.class?.items.find(
          (lot) => lot.reference.name === 'Warhammer',
        )?.remainingQuantity,
    )
    .toBe(2)
  const before = await saved()
  for (const missing of [true, false]) {
    const current = {
      ...data,
      itemsBase: data.itemsBase.filter((item) => !missing || item.name !== 'Warhammer'),
    }
    await seedAppState(page, {
      sourcePath,
      gameData: current,
      characters: [before],
      activeCharacterId: before.id,
    })
    await page.reload()
    await selectCharacterFromHome(page, character.name)
    await openClass(page)
    dialog = await openPicker(page, 'Class')
    if (missing) {
      await expect(
        dialog
          .getByRole('group', { name: 'Unavailable selected items', exact: true })
          .getByRole('button', { name: 'Deselect Warhammer (PHB)', exact: true }),
      ).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Confirm', exact: true })).toBeDisabled()
    } else {
      await expect(
        dialog.getByRole('status', { name: 'Warhammer (PHB) quantity', exact: true }),
      ).toHaveText('2')
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    expect((await saved()).startingEquipmentGrants).toEqual(before.startingEquipmentGrants)
  }
})
