import { expect, type Page, test } from '@playwright/test'
import { makeGameDataFixture } from '../fixtures/gameDataFixtures'
import { applyHomebrewEntry, newHomebrewEntry, openHomebrewSections } from './helpers/homebrew'
import { chooseSelectOption } from './helpers/select'
import { seedAppState } from './helpers/startup'

async function openEditor(
  page: Page,
  section: string,
  action: string,
  gameData = makeGameDataFixture(),
) {
  await page.setViewportSize({ width: 1500, height: 950 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'form-preservation',
    currentCache: true,
    characters: [],
    gameData,
  })
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Primary workspaces' })
    .getByRole('button', { name: 'Homebrew', exact: true })
    .click()
  await page.getByRole('link', { name: section, exact: true }).click()
  await newHomebrewEntry(page, action)
  const workspace = page.getByRole('region', { name: 'Homebrew editor' })
  return {
    editor: workspace.locator('[data-slot=split-pane-left]'),
    preview: workspace.locator('[data-slot=split-pane-right]'),
  }
}

test('form edits retain JSON rules and feat prerequisite alternatives through save and reopen', async ({
  page,
}) => {
  const { editor, preview } = await openEditor(page, 'Feats', 'New feat')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Careful Focus')
  const rules = editor.getByRole('textbox', { name: 'Rules text', exact: true })
  await rules.fill('First form text')
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const input = preview.getByRole('textbox', { name: 'Entry JSON text', exact: true })
  const document = JSON.parse(await input.inputValue())
  document.feat[0].entries = ['Rules from JSON']
  document.feat[0].prerequisite = [
    { level: 4, ability: [{ str: 13 }, { dex: 13 }] },
    { spellcastingFeature: true },
  ]
  await input.fill(JSON.stringify(document, null, 2))
  await expect(rules).toHaveValue('Rules from JSON')
  await rules.fill('Rules from JSON, extended in the form.')
  await editor.getByLabel('Minimum character level', { exact: true }).fill('5')
  await editor.getByLabel('Minimum Strength', { exact: true }).fill('14')
  const expected = [
    { level: 5, ability: [{ str: 14 }, { dex: 13 }] },
    { spellcastingFeature: true },
  ]
  await expect
    .poll(async () => JSON.parse(await input.inputValue()).feat[0].prerequisite)
    .toEqual(expected)
  await applyHomebrewEntry(page)
  await page.reload()
  await expect(rules).toHaveValue('Rules from JSON, extended in the form.')
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const saved = JSON.parse(await input.inputValue()).feat[0]
  expect(saved.prerequisite).toEqual(expected)
  expect(saved.entries).toEqual(['Rules from JSON, extended in the form.'])
})

test('species scalar form edits retain ability alternatives through save and reopen', async ({
  page,
}) => {
  const { editor, preview } = await openEditor(page, 'Species', 'New species')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Alternative Kin')
  await openHomebrewSections(page, ['Organization'])
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Rules edition', exact: true }),
    '2014',
  )
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const input = preview.getByRole('textbox', { name: 'Entry JSON text', exact: true })
  const document = JSON.parse(await input.inputValue())
  Object.assign(document.race[0], {
    size: ['M'],
    speed: 30,
    entries: ['Careful changes.'],
    ability: [{ str: 2 }, { dex: 2 }],
  })
  await input.fill(JSON.stringify(document, null, 2))
  await editor.getByLabel('Strength adjustment', { exact: true }).fill('1')
  const expected = [{ str: 1 }, { dex: 2 }]
  await expect
    .poll(async () => JSON.parse(await input.inputValue()).race[0].ability)
    .toEqual(expected)
  await applyHomebrewEntry(page)
  await page.reload()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  expect(JSON.parse(await input.inputValue()).race[0].ability).toEqual(expected)
})

test('rich background ability and equipment JSON survives unrelated edits and reversible form recovery', async ({
  page,
}) => {
  const { editor, preview } = await openEditor(
    page,
    'Backgrounds',
    'New background',
    makeGameDataFixture({
      feats: [{ name: 'Alert', source: 'XPHB', category: 'O', entries: ['Stay ready.'] }],
      items: [{ name: 'Rope', source: 'XPHB', type: 'G|XPHB', weight: 5 }],
      itemTypes: [{ abbreviation: 'G', source: 'XPHB', name: 'Adventuring gear' }],
      sources: [{ abbreviation: 'XPHB', name: 'Revised core', group: 'core' }],
    }),
  )
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Careful Archivist')
  await openHomebrewSections(page, ['Organization'])
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Rules edition', exact: true }),
    '2024',
  )
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const input = preview.getByRole('textbox', { name: 'Entry JSON text', exact: true })
  const document = JSON.parse(await input.inputValue())
  const ability = [
    { choose: { weighted: { from: ['str', 'dex', 'con'], weights: [2, 1] } } },
    { choose: { weighted: { from: ['int', 'wis', 'cha'], weights: [1, 1, 1] } } },
  ]
  const startingEquipment = [
    {
      a: [{ item: 'Rope|XPHB', quantity: 2 }],
      b: [{ special: 'Letter', quantity: 2 }, { value: 10 }],
    },
  ]
  Object.assign(document.background[0], {
    ability,
    startingEquipment,
    feats: [{ 'Alert|XPHB': true }],
    entries: ['Careful records.'],
  })
  await input.fill(JSON.stringify(document, null, 2))
  await expect(editor.getByText(/Ability score alternatives are kept in JSON/)).toBeVisible()
  await expect(editor.getByText(/Structured starting equipment is kept in JSON/)).toBeVisible()
  await expect(editor.getByLabel('Starting money (cp)', { exact: true })).toHaveCount(0)
  await editor
    .getByRole('textbox', { name: 'Rules text', exact: true })
    .fill('Careful records, revised.')
  const retained = JSON.parse(await input.inputValue())
  expect(retained.background[0]).toMatchObject({ ability, startingEquipment })
  retained.background[0].ability = [ability[0]]
  retained.background[0].startingEquipment = [{ _: ['Rope|XPHB', { value: 10 }] }]
  await input.fill(JSON.stringify(retained, null, 2))
  await expect(editor.getByLabel('Starting money (cp)', { exact: true })).toHaveValue('10')
  await editor.getByRole('checkbox', { name: 'Wisdom', exact: true }).check()
  await expect
    .poll(async () => JSON.parse(await input.inputValue()).background[0].ability)
    .toEqual([{ choose: { weighted: { from: ['str', 'dex', 'con', 'wis'], weights: [2, 1] } } }])
  const restored = JSON.parse(await input.inputValue())
  Object.assign(restored.background[0], { ability, startingEquipment })
  await input.fill(JSON.stringify(restored, null, 2))
  await expect(editor.getByLabel('Starting money (cp)', { exact: true })).toHaveCount(0)
  await applyHomebrewEntry(page)
  await page.reload()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  expect(JSON.parse(await input.inputValue()).background[0]).toMatchObject({
    ability,
    startingEquipment,
    entries: ['Careful records, revised.'],
  })
})

test('fixed origin proficiency edits retain mixed choice and count grants through save and reopen', async ({
  page,
}) => {
  const { editor, preview } = await openEditor(page, 'Species', 'New species')
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill('Careful Kin')
  await openHomebrewSections(page, ['Organization'])
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Rules edition', exact: true }),
    '2014',
  )
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const input = preview.getByRole('textbox', { name: 'Entry JSON text', exact: true })
  const document = JSON.parse(await input.inputValue())
  const choose = { from: ['arcana', 'perception'], count: 1 }
  Object.assign(document.race[0], {
    size: ['M'],
    speed: 30,
    entries: ['Careful work.'],
    skillProficiencies: [{ athletics: true, choose }],
    toolProficiencies: [{ any: 1, "navigator's tools": true }],
    languageProficiencies: [{ anyStandard: 1, elvish: true }],
  })
  await input.fill(JSON.stringify(document, null, 2))
  await editor
    .getByRole('button', { name: 'Remove Athletics from skill proficiency', exact: true })
    .click()
  await editor.getByLabel('Tool proficiencies', { exact: true }).fill("smith's tools")
  await editor.getByLabel('Languages', { exact: true }).fill('Dwarvish')
  const expected = {
    skillProficiencies: [{ choose }],
    toolProficiencies: [{ any: 1, "smith's tools": true }],
    languageProficiencies: [{ anyStandard: 1, dwarvish: true }],
  }
  await expect
    .poll(async () => JSON.parse(await input.inputValue()).race[0])
    .toMatchObject(expected)
  await applyHomebrewEntry(page)
  await page.reload()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  expect(JSON.parse(await input.inputValue()).race[0]).toMatchObject(expected)
})
