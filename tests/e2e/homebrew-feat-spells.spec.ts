import { readFile } from 'node:fs/promises'
import { PDFDocument } from '@cantoo/pdf-lib'
import { expect, type Page, test } from '@playwright/test'
import { parseFeats } from '@/lib/5etools/parsers/basic'
import { parseSpells } from '@/lib/5etools/parsers/spells'
import type { GameData } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import {
  makeClassFixture,
  makeGameDataFixture,
  makeSpellFixture,
} from '../fixtures/gameDataFixtures'
import { applyHomebrewEntry, createHomebrewBundle, newHomebrewEntry } from './helpers/homebrew'
import { chooseSelectOption } from './helpers/select'
import { openCharacterFromHome, readPersistedCharacters, seedAppState } from './helpers/startup'

async function openSpellEditor(page: Page, levels = 1) {
  const character = makeCharacterFixture({
    name: 'Field Mage',
    originSystem: '2024',
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels }],
  })
  const spells = parseSpells([
    makeSpellFixture({ name: 'Misty Step', source: 'XPHB', level: 2, school: 'C' }),
    makeSpellFixture({ name: 'Detect Magic', source: 'XPHB', school: 'D' }),
    makeSpellFixture({ name: 'Sleep', source: 'XPHB', school: 'E' }),
    makeSpellFixture({ name: 'Burning Hands', source: 'XPHB', school: 'V' }),
  ]) as GameData['spells']
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'authored-feat-spells',
    characters: [character],
    gameData: makeGameDataFixture({
      spells,
      classes: [makeClassFixture({ name: 'Fighter', source: 'XPHB' })],
      sources: [{ name: 'Core', abbreviation: 'XPHB', group: 'core' }],
    }),
  })
  await page.reload()
  const nav = page.getByRole('navigation', { name: 'Primary workspaces' })
  await nav.getByRole('button', { name: 'Homebrew', exact: true }).click()
  await createHomebrewBundle(page, 'Field Spells', 'FS', '2024')
  await page
    .getByRole('complementary', { name: 'Homebrew navigation' })
    .getByRole('link', { name: 'Feats', exact: true })
    .click()
  await newHomebrewEntry(page, 'New feat')
  const workspace = page.getByRole('region', { name: 'Homebrew editor' })
  const editor = workspace.locator('[data-slot=split-pane-left]')
  const preview = workspace.locator('[data-slot=split-pane-right]')
  return { character, nav, editor, preview, spells }
}

async function acquireSpellFeat(page: Page, characterName: string) {
  const nav = page.getByRole('navigation', { name: 'Primary workspaces' })
  await page.goto('/#/')
  await openCharacterFromHome(page, characterName)
  await nav.getByRole('button', { name: 'Rules', exact: true }).click()
  await page.getByRole('link', { name: 'Additional Content', exact: true }).click()
  await page.getByRole('tab', { name: 'Homebrew', exact: true }).click()
  await page
    .getByRole('region', { name: 'Homebrew content packs for this character' })
    .getByRole('button', { name: /Field Spells/ })
    .click()
  await page.goto('/#/feats?view=bonus')
  const add = page.getByRole('button', { name: 'Add feat', exact: true })
  if (await add.isVisible()) {
    await add.click()
    await page
      .getByRole('dialog', { name: 'Add feat', exact: true })
      .getByRole('button', { name: 'Add bonus feats' })
      .click()
  } else await page.getByRole('button', { name: 'Add bonus feats' }).click()
  const picker = page.getByRole('dialog', { name: 'Add bonus feats', exact: true })
  await picker.getByRole('textbox', { name: /search/i }).fill('Field Magic')
  await picker.locator('button[aria-pressed]').filter({ hasText: 'Field Magic' }).click()
  await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
}

test('authors a linked Homebrew spell grant and reopens its exact casting choices on Spells', async ({
  page,
}) => {
  test.setTimeout(90_000)
  const { character, editor, preview, spells } = await openSpellEditor(page)
  await editor.getByLabel('Name', { exact: true }).fill('Field Magic')
  await editor
    .getByRole('textbox', { name: 'Rules text', exact: true })
    .fill('An independent benefit remains editable.')
  await editor.getByRole('button', { name: 'Add spell grant', exact: true }).click()
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Spell grant type' }),
    'Fixed spell and school choice',
  )
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Spell access' }),
    'Always prepared',
  )
  await editor.getByLabel('Spell printing', { exact: true }).fill('Misty Step|XPHB')
  await editor.getByRole('button', { name: 'Add spell', exact: true }).click()
  await editor.getByRole('checkbox', { name: 'Enchantment', exact: true }).uncheck()
  await editor.getByRole('button', { name: 'Add spell alternative', exact: true }).click()
  await editor.getByLabel('Spell package name', { exact: true }).fill('Dreamer')
  await editor.getByRole('button', { name: 'Rename spell package', exact: true }).click()
  await editor.getByRole('checkbox', { name: 'Enchantment', exact: true }).check()
  await editor.getByRole('checkbox', { name: 'Divination', exact: true }).uncheck()
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Spell package to edit' }),
    'Option 1',
  )
  await editor.getByLabel('Spell package name', { exact: true }).fill('Seer')
  await editor.getByRole('button', { name: 'Rename spell package', exact: true }).click()
  await editor.getByRole('button', { name: 'Move package down', exact: true }).click()

  await editor
    .getByRole('textbox', { name: 'Rules text', exact: true })
    .fill('The independent benefit changed.')
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const doc = JSON.parse(
    await preview.getByRole('textbox', { name: 'Entry JSON text' }).inputValue(),
  )
  expect(doc.feat[0].entries[0]).toBe('The independent benefit changed.')
  expect(doc.feat[0].additionalSpells.map(({ name }: { name: string }) => name)).toEqual([
    'Dreamer',
    'Seer',
  ])
  expect(doc.feat[0].additionalSpells[1].innate._.daily['1e']).toEqual([
    'misty step|xphb',
    { choose: 'level=1|school=D' },
  ])
  await preview.getByRole('tab', { name: 'Preview', exact: true }).click()
  await applyHomebrewEntry(page, 'Add feat')
  await acquireSpellFeat(page, character.name)
  const setup = page.getByRole('dialog', { name: 'Configure: Field Magic' })
  if (!(await setup.isVisible()))
    await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
  await chooseSelectOption(setup.getByRole('combobox'), 'Seer')
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(setup.getByRole('checkbox', { name: /^Burning Hands/ })).toHaveCount(0)
  await setup.getByRole('checkbox', { name: /^Detect Magic/ }).check()
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await setup.getByRole('button', { name: 'Intelligence', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.specialFeats?.[0].options).toMatchObject({
    deriveAbilityFromHomebrew: true,
    deriveGrantsFromHomebrew: true,
    homebrewSpellSelections: {
      activeBlock: expect.stringMatching(/^[a-f0-9]{64}$/),
      blocks: [
        expect.objectContaining({
          label: 'Seer',
          abilityScore: 'int',
          choices: [expect.objectContaining({ spells: ['Detect Magic|XPHB'] })],
        }),
      ],
    },
  })
  expect(saved.specialFeats?.[0].options?.spells).toBeUndefined()
  expect(Object.keys(saved.provenance.spells)).toEqual([])
  await page.reload()
  await openCharacterFromHome(page, character.name)
  await page.goto('/#/spells')
  for (const name of ['Misty Step', 'Detect Magic']) {
    const row = page.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
    await expect(row.getByText(/once per long rest.*using a spell slot/i)).toBeVisible()
  }
  await page.goto('/#/feats?view=bonus')
  await page.getByRole('button', { name: 'Select Field Magic', exact: true }).click()
  await page.getByRole('button', { name: 'Edit feat options', exact: true }).click()
  await page
    .getByRole('alertdialog', { name: 'Edit feat setup?' })
    .getByRole('button', { name: 'Continue', exact: true })
    .click()
  await expect(setup.getByRole('combobox')).toContainText('Seer')
  await chooseSelectOption(setup.getByRole('combobox'), 'Dreamer')
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await setup.getByRole('checkbox', { name: /^Sleep/ }).check()
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await setup.getByRole('button', { name: 'Wisdom', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  await save.click()
  await expect(save).toBeDisabled()
  const [switched] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(switched.specialFeats?.[0].options?.homebrewSpellSelections?.blocks).toHaveLength(2)
  await page.reload()
  await openCharacterFromHome(page, character.name)
  await page.goto('/#/spells')
  await expect(page.getByText('Sleep', { exact: true })).toBeVisible()
  await expect(page.getByText('Detect Magic', { exact: true })).toHaveCount(0)
  // Reopen the authored native declaration through normal Game Data and edit the same saved package.
  const source = doc.feat[0].source as string
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('keyval-store')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('keyval', 'readwrite')
          // This isolated test now exercises Game Data alone, with no Homebrew pack to overlay it.
          tx.objectStore('keyval').delete('tb:homebrew-library')
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
  )
  await seedAppState(page, {
    sourcePath: 'native-feat-parity',
    characters: [{ ...switched, allowedSources: ['XPHB', source] }],
    gameData: makeGameDataFixture({
      spells,
      feats: parseFeats(doc),
      classes: [makeClassFixture({ name: 'Fighter', source: 'XPHB' })],
      sources: [
        { name: 'Core', abbreviation: 'XPHB', group: 'core' },
        { name: 'Native options', abbreviation: source, group: 'homebrew' },
      ],
    }),
  })
  await page.reload()
  await openCharacterFromHome(page, character.name)
  await page.goto('/#/spells')
  await expect(page.getByText('Sleep', { exact: true })).toBeVisible()
  await page.goto('/#/feats?view=bonus')
  await page.getByRole('button', { name: 'Select Field Magic', exact: true }).click()
  await page.getByRole('button', { name: 'Edit feat options', exact: true }).click()
  await page
    .getByRole('alertdialog', { name: 'Edit feat setup?' })
    .getByRole('button', { name: 'Continue', exact: true })
    .click()
  await chooseSelectOption(setup.getByRole('combobox'), 'Seer')
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(setup.getByRole('checkbox', { name: /^Detect Magic/ })).toBeChecked()
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(setup.getByRole('button', { name: 'Intelligence', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  const [nativeSaved] = characterPersistenceSchema
    .array()
    .parse(await readPersistedCharacters(page))
  expect(nativeSaved.specialFeats?.[0].options?.homebrewSpellSelections?.blocks).toHaveLength(2)
})

test('scheduled editor controls and feat setup retain future choices through a lower-level edit', async ({
  page,
}) => {
  test.setTimeout(90_000)
  const { character, editor, preview, spells } = await openSpellEditor(page, 7)
  await editor.getByLabel('Name', { exact: true }).fill('Field Magic')
  await editor.getByRole('button', { name: 'Add spell grant', exact: true }).click()
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Spell grant type' }),
    'Scheduled spell grants',
  )
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Gain level 1', exact: true }),
    'Character level 7',
  )
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Frequency 1', exact: true }),
    'Per short or long rest',
  )
  await editor.getByLabel('Spell printing', { exact: true }).fill('Misty Step|XPHB')
  await editor.getByRole('button', { name: 'Add spell', exact: true }).click()
  // Per-grant fields keep their place while native schedules group by access and gain.
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Gain level 2', exact: true }),
    'Character level 3',
  )
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Spell access 2', exact: true }),
    'Always prepared',
  )
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Frequency 2', exact: true }),
    'Per short or long rest',
  )
  await editor.getByLabel('Uses per spell 2', { exact: true }).fill('2')
  await editor.getByRole('button', { name: 'Add spell choice', exact: true }).click()
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Gain level 3', exact: true }),
    'Character level 5',
  )
  await editor.getByRole('checkbox', { name: 'Divination 3', exact: true }).check()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  const document = JSON.parse(
    await preview.getByRole('textbox', { name: 'Entry JSON text' }).inputValue(),
  )
  expect(document.feat[0].additionalSpells[0].prepared['3'].rest['2e']).toEqual(['Misty Step|XPHB'])
  await preview.getByRole('tab', { name: 'Preview', exact: true }).click()
  await applyHomebrewEntry(page, 'Add feat')
  await acquireSpellFeat(page, character.name)
  const setup = page.getByRole('dialog', { name: 'Configure: Field Magic' })
  if (!(await setup.isVisible()))
    await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
  await setup.getByRole('checkbox', { name: /^Detect Magic/ }).check()
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await setup.getByRole('checkbox', { name: /^Sleep/ }).check()
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await setup.getByRole('button', { name: 'Wisdom', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  const save = page.getByRole('button', { name: /Save character|Commit changes/ })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  const gameData = makeGameDataFixture({
    spells,
    classes: [makeClassFixture({ name: 'Fighter', source: 'XPHB' })],
    sources: [{ name: 'Core', abbreviation: 'XPHB', group: 'core' }],
  })
  await seedAppState(page, {
    sourcePath: 'authored-feat-spells',
    gameData,
    characters: [{ ...saved, classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }] }],
  })
  await page.reload()
  await openCharacterFromHome(page, character.name)
  await page.goto('/#/feats?view=bonus')
  await page.getByRole('button', { name: 'Select Field Magic', exact: true }).click()
  await page.getByRole('button', { name: 'Edit feat options', exact: true }).click()
  await page
    .getByRole('alertdialog', { name: 'Edit feat setup?' })
    .getByRole('button', { name: 'Continue', exact: true })
    .click()
  await expect(setup.getByText('Saved spells need attention', { exact: true })).toHaveCount(0)
  await expect(setup.getByRole('checkbox')).toHaveCount(0)
  await expect(setup.getByRole('button', { name: 'Finish', exact: true })).toBeEnabled()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await save.click()
  await expect(save).toBeDisabled()
  const [lower] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(lower.specialFeats![0].options?.homebrewSpellSelections?.blocks[0].choices).toEqual(
    saved.specialFeats![0].options?.homebrewSpellSelections?.blocks[0].choices,
  )
  await seedAppState(page, {
    sourcePath: 'authored-feat-spells',
    gameData,
    characters: [{ ...lower, classProgression: character.classProgression }],
  })
  await page.reload()
  await openCharacterFromHome(page, character.name)
  await page.goto('/#/spells')
  for (const name of ['Sleep', 'Detect Magic', 'Misty Step'])
    await expect(page.getByText(name, { exact: true })).toBeVisible()
  const misty = page
    .getByRole('listitem')
    .filter({ has: page.getByText('Misty Step', { exact: true }) })
  await expect(misty.getByText(/2 times.*short or long rest/i)).toBeVisible()
})

test('shared spell controls produce one editable counter for fixed and counted spells after reopen', async ({
  page,
}) => {
  test.setTimeout(90_000)
  const { character, editor, preview } = await openSpellEditor(page)
  await editor.getByLabel('Name', { exact: true }).fill('Field Magic')
  await editor.getByRole('button', { name: 'Add spell grant', exact: true }).click()
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Spell grant type' }),
    'Scheduled spell grants',
  )
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Choice count 1', exact: true }),
    '2',
  )
  await editor
    .getByRole('checkbox', { name: 'Share uses with matching grants 1', exact: true })
    .check()
  await editor.getByLabel('Uses per pool 1', { exact: true }).fill('999')
  await editor
    .getByRole('checkbox', { name: 'Uses equal proficiency bonus 1', exact: true })
    .check()
  await editor
    .getByRole('checkbox', { name: 'Share uses with matching grants 1', exact: true })
    .uncheck()
  await preview.getByRole('tab', { name: 'JSON', exact: true }).click()
  expect(
    JSON.parse(await preview.getByRole('textbox', { name: 'Entry JSON text' }).inputValue()).feat[0]
      .additionalSpells[0].known._.daily.pbe,
  ).toBeDefined()
  await preview.getByRole('tab', { name: 'Preview', exact: true }).click()
  await editor
    .getByRole('checkbox', { name: 'Share uses with matching grants 1', exact: true })
    .check()
  await editor
    .getByRole('checkbox', { name: 'Uses equal proficiency bonus 1', exact: true })
    .uncheck()
  await editor.getByLabel('Uses per pool 1', { exact: true }).fill('999')
  await editor.getByLabel('Spell printing', { exact: true }).fill('Misty Step|XPHB')
  await editor.getByRole('button', { name: 'Add spell', exact: true }).click()
  await chooseSelectOption(
    editor.getByRole('combobox', { name: 'Frequency 2', exact: true }),
    'Per long rest',
  )
  await editor
    .getByRole('checkbox', { name: 'Share uses with matching grants 2', exact: true })
    .check()
  await editor.getByLabel('Uses per pool 2', { exact: true }).fill('999')
  await expect(editor.getByText(/Matching grants: 1, 2/)).toHaveCount(2)
  await applyHomebrewEntry(page, 'Add feat')
  await acquireSpellFeat(page, character.name)
  const setup = page.getByRole('dialog', { name: 'Configure: Field Magic' })
  if (!(await setup.isVisible()))
    await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
  await setup.getByRole('checkbox', { name: /^Detect Magic/ }).check()
  await setup.getByRole('checkbox', { name: /^Sleep/ }).check()
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await setup.getByRole('button', { name: 'Wisdom', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  const save = page.getByRole('button', { name: /Save character|Commit changes/ })
  await save.click()
  await expect(save).toBeDisabled()
  await page.goto('/#/details/conditions?section=resources')
  const spend = page.getByRole('button', { name: /^Spend one Field Magic/ })
  await expect(spend).toHaveCount(1)
  await expect(spend).toBeEnabled()
  await expect(spend.locator('..')).toContainText(/999\s*\/999/)
  await spend.click()
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(Object.values(saved.classResources ?? {})).toEqual([998])
  await page.reload()
  await openCharacterFromHome(page, character.name)
  await page.goto('/#/details/conditions?section=resources')
  await expect(spend).toHaveCount(1)
  await expect(spend.locator('..')).toContainText(/998\s*\/999/)
  await expect(page.getByRole('button', { name: /^Restore one Field Magic/ })).toBeEnabled()
  await page.goto('/#/spells')
  for (const name of ['Misty Step', 'Detect Magic', 'Sleep']) {
    const row = page.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
    await expect(row.getByText(/Spend 1 use from the shared pool/)).toBeVisible()
  }
})

test('an imported named spell package survives normal acquisition, strict reopen and physical PDF export', async ({
  page,
}) => {
  const character = makeCharacterFixture({
    name: 'Imported Field Mage',
    originSystem: '2024',
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
    allowedSources: ['XPHB'],
  })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'imported-feat-spells',
    currentCache: true,
    characters: [character],
    gameData: makeGameDataFixture({
      classes: [makeClassFixture({ name: 'Fighter', source: 'XPHB' })],
      sources: [{ name: 'Core', abbreviation: 'XPHB', group: 'core' }],
      spells: parseSpells([
        makeSpellFixture({ name: 'Misty Step', source: 'XPHB', level: 2, school: 'C' }),
      ]) as GameData['spells'],
    }),
  })
  await page.goto('/#/homebrew/library')
  await page.reload()
  const library = page.getByRole('region', { name: 'My homebrew' })
  const document = {
    _meta: {
      sources: [{ json: 'ImportedFieldSpells', full: 'Field Spells', version: '1.0.0' }],
      edition: 'one',
    },
    feat: [
      {
        name: 'Field Magic',
        source: 'ImportedFieldSpells',
        category: 'G',
        additionalSpells: [
          {
            name: 'Imported Pattern',
            ability: { choose: ['int', 'wis'] },
            prepared: { _: { daily: { '1e': ['misty step|xphb'] } } },
          },
        ],
        entries: [
          {
            type: 'entries',
            name: 'Imported Pattern',
            entries: [
              'You always have the {@spell misty step|xphb} spell prepared. You can cast it once without expending a spell slot, and you regain the ability to cast it in that way when you finish a Long Rest. You can also cast it using any spell slots you have of the appropriate level. Intelligence or Wisdom is your spellcasting ability for this spell (choose when you gain this feat).',
            ],
          },
        ],
      },
    ],
  }
  const chooser = page.waitForEvent('filechooser')
  await library.getByRole('button', { name: 'Import', exact: true }).click()
  await (await chooser).setFiles({
    name: 'field-spells.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(document)),
  })
  const review = page.getByRole('dialog', { name: 'Review homebrew import' })
  await review.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(review).toBeHidden()
  const imported = library.getByRole('listitem').filter({ hasText: 'Field Magic' })
  await imported
    .getByRole('button', { name: 'Add to content pack Field Magic', exact: true })
    .click()
  const assigning = page.getByRole('dialog', { name: 'Add to content pack', exact: true })
  await assigning.getByRole('button', { name: 'New content pack', exact: true }).click()
  const creating = page.getByRole('dialog', { name: 'Create content pack', exact: true })
  await creating.getByLabel('Content pack name').fill('Field Spells')
  await creating.getByRole('button', { name: 'Create content pack', exact: true }).click()
  await expect(creating).toBeHidden()
  await library.getByRole('tab', { name: 'Individual Entries', exact: true }).click()
  await imported
    .getByRole('button', { name: 'Add to content pack Field Magic', exact: true })
    .click()
  await assigning.getByRole('button', { name: 'Field Spells', exact: true }).click()
  await expect(assigning).toBeHidden()
  await expect(imported).toContainText('Field Spells')
  await acquireSpellFeat(page, character.name)
  const setup = page.getByRole('dialog', { name: 'Configure: Field Magic' })
  if (!(await setup.isVisible()))
    await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
  await setup.getByRole('button', { name: 'Intelligence', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Save character', exact: true })).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.specialFeats?.[0].name).toBe('Field Magic')
  expect(saved.specialFeats?.[0].options?.homebrewSpellSelections?.blocks).toContainEqual(
    expect.objectContaining({ label: 'Imported Pattern', spellcastingAbility: 'int' }),
  )
  expect(Object.keys(saved.provenance.spells)).toEqual([])
  await page.reload()
  await openCharacterFromHome(page, character.name)
  await page.goto('/#/spells')
  const spell = page
    .getByRole('listitem')
    .filter({ has: page.getByText('Misty Step', { exact: true }) })
  await expect(spell.getByText(/once per long rest/i)).toBeVisible()
  await page.goto('/#/character-sheet/2024/official')
  await page.getByRole('button', { name: 'Generate preview', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
  const pdf = await PDFDocument.load(await readFile((await (await download).path())!))
  expect(pdf.getForm().getTextField('Text_122').getText()).toBe('Misty Step')
})
