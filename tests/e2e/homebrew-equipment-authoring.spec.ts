import { readFile } from 'node:fs/promises'
import { PDFDocument } from '@cantoo/pdf-lib'
import { expect, test } from '@playwright/test'
import { appendMagicVariantReferences } from '@/lib/5etools/magicVariants'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { fixedShieldTemplates, shieldBases } from '../fixtures/fixedShieldFixtures'
import { makeClassFixture, makeGameDataFixture } from '../fixtures/gameDataFixtures'
import {
  applyHomebrewEntry,
  createHomebrewBundle,
  newHomebrewEntry,
  waitForHomebrewWork,
} from './helpers/homebrew'
import { chooseSelectOption } from './helpers/select'
import { openCharacterFromHome, readPersistedCharacters, seedAppState } from './helpers/startup'

test('authors equipment with exact item types and equips the installed printings', async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000)
  const profile = makeCharacterFixture({
    name: 'Workshop Hero',
    originSystem: '2024',
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
    proficiencies: {
      ...makeCharacterFixture().proficiencies,
      armor: ['Medium Armor', 'Shields'],
      weapons: ['Martial Weapons'],
    },
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const shieldCatalog = makeGameDataFixture({
    itemsBase: shieldBases.map((base) => ({ ...base, startingEquipmentCategory: 'Basic' })),
    magicVariants: fixedShieldTemplates,
  })
  appendMagicVariantReferences(shieldCatalog)
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'authored-equipment',
    characters: [profile],
    gameData: makeGameDataFixture({
      classes: [
        makeClassFixture({
          name: 'Fighter',
          source: 'XPHB',
          startingProficiencies: { armor: ['medium', 'shields'], weapons: ['martial'] },
        }),
      ],
      sources: [{ name: 'Player’s Handbook', abbreviation: 'XPHB', group: 'core' }],
      itemsBase: shieldCatalog.itemsBase,
      items: shieldCatalog.items,
      magicVariants: shieldCatalog.magicVariants,
      fixedEquipmentBases: shieldCatalog.fixedEquipmentBases,
      itemTypes: [
        { abbreviation: 'M', source: 'XPHB', name: 'Melee weapon' },
        { abbreviation: 'R', source: 'XPHB', name: 'Ranged weapon' },
        { abbreviation: 'MA', source: 'XPHB', name: 'Medium armor' },
        { abbreviation: 'S', source: 'XPHB', name: 'Shield' },
        {
          abbreviation: 'HA',
          source: 'XPHB',
          name: 'Unusable armor',
          entries: ['{#itemEntry Missing|XPHB}'],
        },
      ],
      itemProperties: [
        { abbreviation: 'V', source: 'XPHB', name: 'Versatile' },
        { abbreviation: 'F', source: 7, name: 'Unavailable property' } as unknown as {
          abbreviation: string
          source: string
        },
      ],
    }),
  })
  await page.reload()
  const nav = page.getByRole('navigation', { name: 'Primary workspaces' })
  await nav.getByRole('button', { name: 'Homebrew', exact: true }).click()
  await createHomebrewBundle(page, 'Watch Equipment', 'WE', '2024')
  const homebrewNav = page.getByRole('complementary', { name: 'Homebrew navigation' })
  await homebrewNav.getByRole('link', { name: 'Items', exact: true }).click()
  const workspace = page.getByRole('region', { name: 'Homebrew editor' })
  const editor = workspace.locator('[data-slot=split-pane-left]')
  const preview = workspace.locator('[data-slot=split-pane-right]')
  const type = editor.getByRole('combobox', { name: 'Item type', exact: true })

  await newHomebrewEntry(page, 'New item')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Watch Sword')
  await type.click()
  await expect(page.getByRole('option', { name: /Unusable armor/ })).toHaveCount(0)
  await page.getByRole('option', { name: 'Ranged weapon (R|XPHB)', exact: true }).click()
  await editor.getByLabel('Range (normal/long ft.)').fill('20/')
  await workspace.getByRole('button', { name: 'Add item' }).click()
  await expect(preview.getByRole('alert')).toContainText(
    'Enter the normal and long ranges in feet, such as 20/60.',
  )
  await editor.getByLabel('Range (normal/long ft.)').fill('20/10')
  await workspace.getByRole('button', { name: 'Add item' }).click()
  await expect(preview.getByRole('alert')).toContainText(
    'The long range must be at least the normal range.',
  )
  await editor.getByLabel('Range (normal/long ft.)').fill('20/60')
  await chooseSelectOption(type, 'Melee weapon (M|XPHB)')
  await expect(editor.getByLabel('Range (normal/long ft.)')).toHaveCount(0)
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Weapon category' }), 'Martial')
  await chooseSelectOption(editor.getByRole('combobox', { name: 'Damage type' }), 'Slashing')
  await editor.getByLabel('Damage dice', { exact: true }).fill('1d8')
  const property = editor.getByRole('combobox', { name: 'Add weapon property' })
  await property.click()
  await expect(page.getByRole('option', { name: /Unavailable property/ })).toHaveCount(0)
  await page.getByRole('option', { name: 'Versatile (XPHB)', exact: true }).click()
  await editor.getByLabel('Two-handed damage dice').fill('1d10')
  await editor.getByRole('button', { name: 'Remove Versatile (XPHB)' }).click()
  await chooseSelectOption(property, 'Versatile (XPHB)')
  await expect(editor.getByLabel('Two-handed damage dice')).toHaveValue('')
  await editor.getByLabel('Two-handed damage dice').fill('1d10')
  await editor.getByLabel('Attack and damage bonus').fill('2')
  await expect(editor.getByLabel('Attack bonus', { exact: true })).toBeDisabled()
  await expect(preview.getByRole('table')).toContainText('1d8')
  await expect(preview.getByRole('table')).toContainText('1d10')
  await expect(editor.getByLabel('Maximum charges')).toBeHidden()
  await editor.getByRole('checkbox', { name: 'Has charges', exact: true }).click()
  await editor.getByLabel('Maximum charges').fill('5')
  const timing = editor.getByRole('combobox', { name: 'Recharge timing' })
  await chooseSelectOption(timing, 'At dawn')
  await editor.getByLabel('Charges regained').fill('1d4 + 1')
  await chooseSelectOption(timing, 'No recharge timing')
  await expect(editor.getByLabel('Charges regained')).toBeHidden()
  await chooseSelectOption(timing, 'At dawn')
  await editor.getByLabel('Charges regained').fill('1d4 + 1')
  await editor
    .getByLabel('Rules text', { exact: true })
    .fill('The blade has 5 charges and regains {@dice 1d4 + 1} expended charges at dawn.')
  await expect(preview.getByText(/expended charges at dawn/)).toBeVisible()

  await newHomebrewEntry(page, 'New item')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Watch Mail')
  await chooseSelectOption(type, 'Medium armor (MA|XPHB)')
  await editor.getByLabel('Base AC').fill('14')
  await expect(
    preview.getByRole('table').getByRole('row', { name: 'Armor Class 14' }),
  ).toBeVisible()

  await newHomebrewEntry(page, 'New item')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Watch Shield')
  await chooseSelectOption(type, 'Shield (S|XPHB)')
  await editor.getByLabel('Shield AC').fill('2')
  await editor.getByLabel('Additional AC bonus').fill('1')
  await expect(preview.getByRole('table').getByRole('row', { name: 'Armor Class 2' })).toBeVisible()

  await waitForHomebrewWork(page)
  await page.reload()
  await expect(editor.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
    'Watch Shield',
  )
  await expect(editor.getByLabel('Shield AC')).toHaveValue('2')
  await expect(editor.getByLabel('Additional AC bonus')).toHaveValue('1')
  await preview.getByRole('tab', { name: 'JSON' }).click()
  const json = await preview.getByRole('textbox', { name: 'Entry JSON text' }).inputValue()
  const homebrewSourceId = JSON.parse(json)._meta.sources[0].json
  expect(JSON.parse(json).item).toEqual([
    expect.objectContaining({
      name: 'Watch Shield',
      source: homebrewSourceId,
      type: 'S|XPHB',
      ac: 2,
      bonusAc: 1,
    }),
  ])
  await newHomebrewEntry(page, 'New item')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Watch Buckler')
  await chooseSelectOption(type, 'Shield (S|XPHB)')
  await editor.getByLabel('Shield AC').fill('2')
  await applyHomebrewEntry(page, 'Add item')
  await page.getByRole('link', { name: 'Magic Variants', exact: true }).click()
  await newHomebrewEntry(page, 'New magic variant')
  await preview.getByRole('tab', { name: 'Preview', exact: true }).click()
  await editor.getByLabel('Variant name').fill('Reflection')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Base item printing' }),
    `Watch Buckler (${homebrewSourceId})`,
  )
  await editor.getByRole('button', { name: 'Add base item', exact: true }).click()
  await editor.getByLabel('Name suffix').fill(' of Reflection')
  await editor.getByLabel('Armor Class bonus').fill('2')
  await editor
    .getByLabel('Rules text', { exact: true })
    .fill('The silvered shield reflects incoming spells.')
  await expect(
    preview.getByText(`Watch Buckler of Reflection · base ${homebrewSourceId}`, { exact: true }),
  ).toBeVisible()
  await newHomebrewEntry(page, 'New magic variant')
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Variant template' }),
    '+1 Shield (*) (XDMG)',
  )
  await editor.getByRole('button', { name: 'Use variant template', exact: true }).click()
  await expect(editor.getByLabel('Variant name')).toHaveValue('+1 Shield (*)')
  await expect(preview.getByText('+1 Shield · base XPHB', { exact: true })).toBeVisible()
  await applyHomebrewEntry(page, 'Add magic variant')
  await expect(editor.getByLabel('Variant name')).toBeDisabled()

  await page.goto('/#/')
  await openCharacterFromHome(page, profile.name)
  await nav.getByRole('button', { name: 'Rules', exact: true }).click()
  await page.getByRole('link', { name: 'Additional Content', exact: true }).click()
  await page.getByRole('tab', { name: 'Homebrew', exact: true }).click()
  await page
    .getByRole('region', { name: 'Homebrew content packs for this character' })
    .getByRole('button', { name: /Watch Equipment/ })
    .click()
  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: 'Equipment', exact: true }).click()
  await page
    .locator('[data-slot=split-pane-left] header')
    .getByRole('button', { name: 'Add item', exact: true })
    .click()
  const picker = page.getByRole('dialog', { name: 'Add item' })
  for (const item of ['Watch Sword', 'Watch Mail', 'Watch Shield', 'Watch Buckler of Reflection']) {
    await picker.getByRole('button', { name: new RegExp(`^${item}`) }).click()
  }
  await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
  for (const item of ['Watch Sword', 'Watch Mail', 'Watch Buckler of Reflection']) {
    await page.getByRole('switch', { name: `Equip ${item}`, exact: true }).click()
  }
  await page.getByRole('link', { name: /^Overview(?: |$)/ }).click()
  const armorClass = page
    .locator('[data-slot=overview-combat-stats]')
    .getByText('Armor Class', { exact: true })
    .locator('..')
  await expect(armorClass.getByText('18', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect
    .poll(async () => {
      const characters = characterPersistenceSchema
        .array()
        .parse(await readPersistedCharacters(page))
      return characters.find((character) => character.id === profile.id)?.equipment
    })
    .toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Watch Sword',
          source: homebrewSourceId,
          equipped: true,
          type: 'M|XPHB',
          properties: ['V|XPHB'],
          dmg1: '1d8',
          dmg2: '1d10',
        }),
        expect.objectContaining({
          name: 'Watch Mail',
          source: homebrewSourceId,
          equipped: true,
          type: 'MA|XPHB',
          armorType: 'medium',
          ac: 14,
        }),
        expect.objectContaining({
          name: 'Watch Shield',
          source: homebrewSourceId,
          type: 'S|XPHB',
          armorType: 'shield',
          ac: 2,
        }),
        expect.objectContaining({
          name: 'Watch Buckler of Reflection',
          source: homebrewSourceId,
          equipped: true,
        }),
      ]),
    )
  await page.goto('/#/')
  await openCharacterFromHome(page, profile.name)
  await nav.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: /^Overview(?: |$)/ }).click()
  await expect(armorClass.getByText('18', { exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'Equipment', exact: true }).click()
  await page.getByRole('button', { name: /^Watch Sword(?: |$)/ }).click()
  await expect(
    page.locator('[data-slot=split-pane-right]').getByText(/expended charges at dawn/),
  ).toBeVisible()

  await page.goto('/#/character-sheet/2024/official')
  await page.getByRole('button', { name: 'Generate preview', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
  const output = testInfo.outputPath('authored-equipment-official-2024.pdf')
  await (await download).saveAs(output)

  const form = (await PDFDocument.load(await readFile(output))).getForm()
  const field = (id: number) => form.getTextField(`Text_${id}`).getText()
  expect(field(8)).toBe('18')
  expect(field(61)).toBe('Watch Sword')
  expect(field(67)).toBe('+4')
  expect(field(73)).toMatch(/1d8\s*\+\s*2 slashing/i)
  expect(field(79)).toContain('Versatile 1d10')
  for (const item of ['Watch Sword', 'Watch Mail', 'Watch Shield', 'Watch Buckler of Reflection']) {
    expect(field(90)).toContain(item)
  }
})
