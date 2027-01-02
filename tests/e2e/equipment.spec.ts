import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { characterPersistenceSchema, readSavedCharacter } from '@/types/characterSchema'
import {
  ensureStartupPromptResolved,
  MINIMAL_GAME_DATA,
  readPersistedCharacters,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

test('equipment page supports equip/attune/quantity and weight updates', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const fixturePath = path.resolve('tests/fixtures/equipment-e2e.tbc')
  const character = JSON.parse(fs.readFileSync(fixturePath, 'utf-8')) as {
    id: string
  }
  const characterWithCoreSources = { ...character, allowedSources: ['PHB'] }
  const gameData = {
    ...MINIMAL_GAME_DATA,
    items: [
      {
        name: 'Potion of Healing',
        source: 'DMG',
        type: 'P',
        rarity: 'common',
        srd: true,
      },
      {
        name: 'Spell Scroll (1st Level)',
        source: 'DMG',
        type: 'SC',
        rarity: 'common',
        basicRules: true,
      },
      {
        name: '+1 Wand of the War Mage',
        source: 'DMG',
        type: 'WD',
        rarity: 'uncommon',
        srd: true,
      },
      {
        name: 'Bag of Holding',
        source: 'DMG',
        type: 'W',
        rarity: 'uncommon',
        srd: true,
      },
      {
        name: 'Leather Armor',
        source: 'PHB',
        type: 'LA',
        rarity: 'none',
        ac: 11,
      },
      {
        name: 'Shield',
        source: 'PHB',
        type: 'S',
        rarity: 'none',
        ac: 2,
      },
    ],
  }

  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-equipment-seed',
    gameData,
    characters: [characterWithCoreSources],
    activeCharacterId: character.id,
  })

  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-equipment-seed')

  await selectCharacterFromHome(page, 'Equipment E2E Hero')

  await page.getByRole('link', { name: 'Equipment' }).click()
  await expect(page).toHaveURL(/\/equipment$/)

  await expect(page.getByRole('heading', { name: 'Inventory', exact: true })).toBeVisible()
  await expect(page.getByText('5.0 / 150 lb')).toBeVisible()
  await expect(page.getByText('0 / 3')).toBeVisible()

  const equipHint = page.getByRole('button', { name: 'Dismiss hint', exact: true })
  await expect(equipHint).toBeVisible()
  const hintBubble = equipHint.locator('..')
  await expect(hintBubble).toHaveCSS('animation-name', 'hint-bounce-once')
  await expect(hintBubble).toHaveCSS('animation-duration', '0.9s')
  const bounceOffset = await hintBubble.evaluate((bubble) =>
    Number.parseFloat(getComputedStyle(bubble).getPropertyValue('--hint-bounce-y')),
  )
  expect(Math.abs(bounceOffset)).toBe(20)
  await expect(hintBubble).toHaveCSS('animation-iteration-count', '1')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(hintBubble).toHaveCSS('animation-name', 'none')
  await expect(equipHint).toBeVisible()

  const addItem = page.getByRole('button', { name: 'Add item' })
  const addItemDialog = page.getByRole('dialog', { name: 'Add item' })
  await addItem.press('Enter')
  await expect(addItemDialog.getByRole('heading', { name: 'Add item' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(addItemDialog).toBeHidden()
  await expect(addItem).toBeFocused()
  await addItem.click()
  await expect(addItemDialog.getByText('Potion of Healing')).toBeVisible()
  await expect(addItemDialog.getByText('Spell Scroll (1st Level)')).toBeVisible()
  await expect(addItemDialog.getByText('+1 Wand of the War Mage')).toBeVisible()
  await expect(addItemDialog.getByText('Bag of Holding')).toBeVisible()
  const potionOption = addItemDialog.getByRole('button', { name: /^Potion of Healing\b/ })
  const pickerRarityColors = await potionOption
    .getByText('Common', { exact: true })
    .evaluate((badge) => {
      const style = getComputedStyle(badge)
      return {
        color: style.color,
        backgroundColor: style.backgroundColor,
        borderColor: style.borderColor,
      }
    })
  const leatherArmorOption = addItemDialog.getByRole('button', { name: /^Leather Armor\b/ })
  await expect(leatherArmorOption.getByText('Light Armor', { exact: true })).toBeVisible()
  await expect(leatherArmorOption.getByText('Armor', { exact: true })).toHaveCount(0)
  await expect(addItemDialog.getByText(/Core potions and spell scrolls are included/)).toHaveCount(
    0,
  )
  await potionOption.click()
  await leatherArmorOption.click()
  await addItemDialog.getByRole('button', { name: /^Shield\b/ }).click()
  await addItemDialog.getByRole('button', { name: 'Confirm' }).click()
  await expect(addItem).toBeFocused()

  await expect(page.getByRole('button', { name: /^Potion of Healing\b/ })).toBeVisible()
  const inventoryRarityColors = await page
    .getByRole('button', { name: /^Potion of Healing\b/ })
    .getByText('Common', { exact: true })
    .evaluate((badge) => {
      const style = getComputedStyle(badge)
      return {
        color: style.color,
        backgroundColor: style.backgroundColor,
        borderColor: style.borderColor,
      }
    })
  expect(inventoryRarityColors).toEqual(pickerRarityColors)
  await expect(page.getByRole('button', { name: /^Leather Armor\b/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Shield\b/ })).toBeVisible()

  const inventoryCategory = page.getByRole('combobox', { name: 'Inventory category' })
  await expect(inventoryCategory).toHaveText('All categories')
  await inventoryCategory.click()
  const armorCategory = page.getByRole('option', { name: 'Armor', exact: true })
  await expect(armorCategory.locator('span:last-child > svg')).toBeVisible()
  await armorCategory.click()
  await expect(
    page.getByRole('button', { name: /^Leather Armor\b/ }).getByText('Light Armor'),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: /^Shield\b/ }).getByText('Shields')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Potion of Healing\b/ })).toHaveCount(0)
  await inventoryCategory.click()
  await page.getByRole('option', { name: 'All categories' }).click()

  // Use the same accessible controls a keyboard or assistive-technology user reaches.
  await page.getByRole('button', { name: 'Increase Ring of Testing quantity' }).click()
  await expect(page.getByText('10.0 / 150 lb')).toBeVisible()

  await expect(equipHint).toBeVisible()
  await page.getByRole('switch', { name: 'Equip Ring of Testing' }).click()
  await expect(equipHint).toHaveCount(0)
  await page.getByRole('switch', { name: 'Attune Ring of Testing' }).click()
  await expect(page.getByRole('switch', { name: 'Equip Ring of Testing' })).toBeChecked()
  await expect(page.getByRole('switch', { name: 'Attune Ring of Testing' })).toBeChecked()
  await expect(page.getByText('1 / 3')).toBeVisible()

  await page.setViewportSize({ width: 1024, height: 720 })
  await expect(page.getByRole('complementary', { name: 'Editor navigation' })).toBeVisible()

  const paneSwitcher = page.getByRole('tablist', { name: 'Workspace pane' })
  await expect(paneSwitcher).toBeVisible()
  await expect(paneSwitcher.getByRole('tab', { name: 'Inventory' })).toHaveAttribute(
    'aria-selected',
    'true',
  )

  const summary = page.getByRole('region', { name: 'Inventory summary' })
  await expect(summary).toBeVisible()
  const summaryWidth = await summary.evaluate((element) => ({
    client: element.clientWidth,
    scroll: element.scrollWidth,
  }))
  expect(summaryWidth.scroll).toBeLessThanOrEqual(summaryWidth.client)

  const weightBox = await summary.getByText('Weight', { exact: true }).boundingBox()
  const attunementBox = await summary.getByText('Attunement', { exact: true }).boundingBox()
  expect(weightBox).not.toBeNull()
  expect(attunementBox).not.toBeNull()
  await expect(summary.getByText('Armor Class', { exact: true })).toHaveCount(0)
  expect(summaryWidth.client).toBeLessThan(820)
  expect(Math.abs((attunementBox?.y ?? 0) - (weightBox?.y ?? 0))).toBeLessThan(2)
  const header = page
    .getByRole('heading', { name: 'Equipment', exact: true })
    .locator('..')
    .locator('..')
  const titleBox = await header.getByRole('heading', { name: 'Equipment' }).boundingBox()
  const portraitBox = await header.getByText('Equipment E2E Hero', { exact: true }).boundingBox()
  const saveBox = await header.getByRole('button', { name: 'Save character' }).boundingBox()
  expect(titleBox).not.toBeNull()
  expect(portraitBox).not.toBeNull()
  expect(saveBox).not.toBeNull()
  expect(Math.abs((titleBox?.y ?? 0) - (portraitBox?.y ?? 0))).toBeLessThan(16)
  expect(portraitBox?.x).toBeGreaterThan(titleBox?.x ?? 0)
  expect(saveBox?.x).toBeGreaterThan((portraitBox?.x ?? 0) + (portraitBox?.width ?? 0))

  for (const name of [
    'Equip Ring of Testing',
    'Attune Ring of Testing',
    'Remove Ring of Testing',
  ]) {
    await expect(
      page.getByRole(name.startsWith('Remove') ? 'button' : 'switch', { name }),
    ).toBeInViewport({ ratio: 1 })
  }

  await inventoryCategory.click()
  await page.getByRole('option', { name: 'Scrolls', exact: true }).click()
  await expect(page.getByText('No matching equipment')).toBeVisible()

  await paneSwitcher.getByRole('tab', { name: 'Item details' }).click()
  await expect(page.getByRole('heading', { name: 'Item details' })).toBeVisible()
  await expect(summary).toBeHidden()
  await paneSwitcher.getByRole('tab', { name: 'Inventory' }).click()
  await expect(summary).toBeVisible()

  await expect(inventoryCategory).toHaveText('Scrolls')
  await inventoryCategory.click()
  await page.getByRole('option', { name: 'All categories', exact: true }).click()
  await page.getByRole('button', { name: /^Ring of Testing\b/ }).click()
  await expect(paneSwitcher.getByRole('tab', { name: 'Item details' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(page.getByRole('heading', { name: 'Item details' })).toBeVisible()
  await paneSwitcher.getByRole('tab', { name: 'Inventory' }).click()
  await page.getByRole('button', { name: 'Remove Shield', exact: true }).click()
  const attune = page.getByRole('switch', { name: 'Attune Ring of Testing' })
  await attune.click()
  await attune.click()

  // Interface Scale applies a percentage root font size at a fixed window size.
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  expect(await summary.locator('..').evaluate((pane) => pane.scrollWidth)).toBe(
    await summary.locator('..').evaluate((pane) => pane.clientWidth),
  )
  await attune.scrollIntoViewIfNeeded()
  await expect(attune).toBeInViewport({ ratio: 1 })
  await expect(attune.locator('..').getByText('Attuned', { exact: true })).toBeVisible()
  const gold = page.getByRole('spinbutton', { name: 'GP', exact: true })
  await gold.scrollIntoViewIfNeeded()
  await expect(gold).toBeInViewport({ ratio: 1 })
  await gold.fill('7')
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '100%'
  })

  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  const events = saved.history?.entries ?? []
  const inventory = events.filter((entry) => entry.kind === 'equipment-item')
  expect(inventory.slice(0, 3).map(({ item }) => item.name)).toEqual([
    'Potion of Healing',
    'Leather Armor',
    'Shield',
  ])
  expect(new Set(inventory.slice(0, 3).map(({ operationId }) => operationId)).size).toBe(1)
  const shield = inventory.find(({ item }) => item.name === 'Shield')
  expect(
    inventory.find(({ item, after }) => item.name === 'Shield' && after === null),
  ).toMatchObject({ equipmentId: shield?.equipmentId, item: shield?.item })
  expect(
    inventory.filter(({ item }) => item.name === 'Ring of Testing').map(({ after }) => after),
  ).toEqual([
    { quantity: 2, equipped: false, attuned: false },
    { quantity: 2, equipped: true, attuned: false },
    { quantity: 2, equipped: true, attuned: true },
    { quantity: 2, equipped: true, attuned: false },
    { quantity: 2, equipped: true, attuned: true },
  ])
  expect(events[events.length - 1]).toMatchObject({
    kind: 'equipment-currency',
    denomination: 'gp',
    before: 0,
    after: 7,
  })
})

test('adding the first inventory item returns focus to the remaining Add item button', async ({
  page,
}) => {
  const fixture = fs.readFileSync(path.resolve('tests/fixtures/equipment-e2e.tbc'), 'utf-8')
  const admitted = readSavedCharacter(JSON.parse(fixture))
  if (!admitted.success) throw admitted.error
  const character = characterPersistenceSchema.parse(admitted.data)

  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-empty-inventory',
    gameData: {
      ...MINIMAL_GAME_DATA,
      items: [{ name: 'Potion of Healing', source: 'DMG', type: 'P', rarity: 'common', srd: true }],
    },
    characters: [{ ...character, equipment: [] }],
    activeCharacterId: character.id,
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-empty-inventory')
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Equipment' }).click()

  const addItemButtons = page.getByRole('button', { name: 'Add item', exact: true })
  const emptyInventory = page.getByRole('heading', { name: 'No equipment yet' })
  await expect(addItemButtons).toHaveCount(2)
  const emptyInventoryAdd = emptyInventory.locator('..').getByRole('button', { name: 'Add item' })
  const picker = page.getByRole('dialog', { name: 'Add item' })
  await emptyInventoryAdd.click()
  await page.keyboard.press('Escape')
  await expect(picker).toBeHidden()
  await expect(emptyInventoryAdd).toBeFocused()

  await emptyInventoryAdd.click()
  const potion = picker.getByRole('button', { name: /^Potion of Healing/ })
  await potion.press('Enter')
  await expect(potion).toHaveAttribute('aria-pressed', 'true')
  await expect(potion).not.toHaveAccessibleName(/✓/)
  await picker.getByRole('button', { name: 'Confirm' }).click()

  await expect(emptyInventory).toHaveCount(0)
  await expect(addItemButtons).toHaveCount(1)
  await expect(addItemButtons).toBeFocused()
})
