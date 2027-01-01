import { existsSync, readFileSync } from 'node:fs'
import { PDFDocument, PDFTextField } from '@cantoo/pdf-lib'
import { expect, type Page, test } from '@playwright/test'
import { composeGameDataLayers } from '@/lib/5etools/contentLayers'
import { buildSpellLookup } from '@/lib/5etools/lookups'
import { parseSpells } from '@/lib/5etools/parsers/spells'
import type { Spell5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeBundledClassCastingLayer } from '../fixtures/classCastingFixtures'
import { makeManagedClassSpellBrowserFixtures } from '../fixtures/managedClassSpellBrowserFixtures'
import { authorManagedClassSpellFixture } from '../fixtures/managedClassSpellFixtures'
import { chooseSelectOption } from './helpers/select'
import { readPersistedCharacters, seedAppState, selectCharacterFromHome } from './helpers/startup'

const fixture = makeManagedClassSpellBrowserFixtures()
const initial = makeCharacterFixture({
  id: 'sorcerer-spell-replacement-e2e',
  name: 'Sorcerer Spell Choices',
  classProgression: [
    { name: 'Sorcerer', source: 'PHB', levels: 9 },
    { name: 'Wizard', source: 'PHB', levels: 2 },
  ],
  abilityScores: { ...makeCharacterFixture().abilityScores, intelligence: 16, charisma: 18 },
})
const createPilot = (sorcererSpell: string) =>
  authorManagedClassSpellFixture(initial, fixture, [
    {
      owner: initial.classProgression[0],
      domain: 'class-known',
      gain: 2,
      targets: [{ name: sorcererSpell, source: 'PHB' }],
    },
    ...initial.classProgression.map((owner) => ({
      owner,
      domain: 'class-cantrip' as const,
      gain: 1,
      targets: [{ name: 'Fire Bolt', source: 'PHB' }],
    })),
    {
      owner: initial.classProgression[1],
      domain: 'class-spellbook',
      gain: 1,
      targets: [{ name: 'Magic Missile', source: 'PHB', prepare: true }],
    },
  ])
const character = createPilot('Chromatic Orb')
const knownSorcererSpells = (character: Character) =>
  character.managedClassSpellChoices?.filter(
    ({ slot }) => slot[0][1] === 'sorcerer' && slot[1] === 'class-known',
  ) ?? []

async function saveAndRead(page: Page, expectedTargets: string[]) {
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect
    .poll(async () =>
      (await readPersistedCharacters(page))
        .filter((row) => (row as Character).id === character.id)
        .flatMap((row) => knownSorcererSpells(row as Character).map(({ target }) => target.name)),
    )
    .toEqual(expectedTargets)
  return characterPersistenceSchema.parse(
    (await readPersistedCharacters(page)).find((row) => (row as Character).id === character.id),
  )
}
async function openGain(page: Page, level: number) {
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  const spellSection = page
    .getByRole('region', { name: `Level ${level} options`, exact: true })
    .getByRole('group', { name: 'Spell Selection', exact: true })
  await spellSection
    .getByRole('button', {
      name: /^(Choose spells|Change spells|Manage rituals|Choose replacement spell)$/,
    })
    .click()
  return page.getByRole('dialog', { name: `Sorcerer spells at level ${level}` })
}
async function openSorcererSpells(page: Page) {
  await page.getByRole('link', { name: 'Spells', exact: true }).click()
  await page
    .getByRole('tablist', { name: 'Spell view' })
    .getByRole('tab', { name: /^Sorcerer/ })
    .click()
  return page.getByRole('region', { name: 'Sorcerer spells' })
}
async function pick(page: Page, name: string) {
  const picker = page.getByRole('dialog', { name: 'Choose spell 1', exact: true })
  await picker.getByRole('textbox', { name: /Search/ }).fill(name)
  await picker.getByText(name, { exact: true }).click()
  await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
}

async function openSorcererPilot(page: Page) {
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-sorcerer-choices',
    gameData: fixture.gameData,
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
}

test('@focused Sorcerer replacement keeps its acquisition limit and cancels without saving', async ({
  page,
}) => {
  await openSorcererPilot(page)
  const draft = await openGain(page, 2)
  await draft
    .getByRole('group', { name: 'Spell 1', exact: true })
    .getByRole('button', { name: 'Change', exact: true })
    .click()
  const picker = page.getByRole('dialog', { name: 'Choose spell 1', exact: true })
  await expect(picker.getByRole('button', { name: 'Confirm', exact: true })).toBeDisabled()
  await picker.press('Escape')
  await expect(picker).toBeHidden()
  const spell = draft.getByRole('group', { name: 'Spell 1', exact: true })
  await expect(spell.getByText('Chromatic Orb (PHB)')).toBeVisible()
  await spell.getByRole('button', { name: 'Change', exact: true }).click()
  const schoolLabel = picker.getByText('Transmutation', { exact: true })
  const nextSchool = picker.getByRole('checkbox', { name: 'Evocation', exact: true })
  await expect(schoolLabel).toBeVisible()
  await expect(nextSchool).toBeVisible()
  const labelBounds = (await schoolLabel.boundingBox())!
  const checkboxBounds = (await nextSchool.boundingBox())!
  expect(
    labelBounds.x + labelBounds.width <= checkboxBounds.x ||
      labelBounds.y + labelBounds.height <= checkboxBounds.y,
  ).toBe(true)
  await picker.getByRole('textbox', { name: /Search/ }).fill('Hold Monster')
  await expect(picker.getByText('No results match your filters.')).toBeVisible()
  await picker.getByRole('switch', { name: 'Ignore class restrictions', exact: true }).click()
  await expect(picker.getByText('No results match your filters.')).toBeVisible()
  await expect(picker.getByText('Hold Monster', { exact: true })).toHaveCount(0)
  await pick(page, 'Magic Missile')
  await draft.getByRole('button', { name: 'Cancel', exact: true }).click()
  const sorcererSpells = await openSorcererSpells(page)
  await expect(sorcererSpells.getByText('Chromatic Orb', { exact: true })).toBeVisible()
  await expect(sorcererSpells.getByText('Magic Missile', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Save character', exact: true })).toBeDisabled()
  const cancelled = characterPersistenceSchema.parse(
    (await readPersistedCharacters(page)).find((row) => (row as Character).id === character.id),
  )
  expect(cancelled.managedClassSpellChoices).toEqual(character.managedClassSpellChoices)
  expect(cancelled.managedClassSpellRevision).toBe(character.managedClassSpellRevision)
})

test('@focused Sorcerer replacement and a later higher-level gain survive reopening', async ({
  page,
}) => {
  await openSorcererPilot(page)
  const replacement = await openGain(page, 2)
  await replacement
    .getByRole('group', { name: 'Spell 1', exact: true })
    .getByRole('button', { name: 'Change', exact: true })
    .click()
  await pick(page, 'Magic Missile')
  await replacement.getByRole('button', { name: 'Apply spell choices', exact: true }).click()
  const replaced = await saveAndRead(page, ['Magic Missile'])
  const [replacedChoice] = knownSorcererSpells(replaced)
  const [openingChoice] = knownSorcererSpells(character)
  expect(replacedChoice.slot).toEqual(openingChoice.slot)
  expect(replacedChoice.revision).toBeGreaterThan(openingChoice.revision)
  for (const choice of character.managedClassSpellChoices!.filter(
    ({ slot }) => slot[1] !== 'class-known',
  ))
    expect(replaced.managedClassSpellChoices).toContainEqual(choice)
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  const sorcererSpells = await openSorcererSpells(page)
  await expect(sorcererSpells.getByText('Magic Missile', { exact: true })).toBeVisible()
  await expect(sorcererSpells.getByText('Chromatic Orb', { exact: true })).toHaveCount(0)

  const laterGain = await openGain(page, 9)
  await laterGain
    .getByRole('group', { name: 'Spell 1', exact: true })
    .getByRole('button', { name: 'Choose', exact: true })
    .click()
  await pick(page, 'Hold Monster')
  await laterGain.getByRole('button', { name: 'Apply spell choices', exact: true }).click()
  const saved = await saveAndRead(page, ['Magic Missile', 'Hold Monster'])
  expect(saved.managedClassSpellChoices).toContainEqual(replacedChoice)
  expect(saved.managedClassSpellChoices?.find((row) => row.slot[3] === 9)?.target).toEqual({
    name: 'Hold Monster',
    source: 'PHB',
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await openSorcererSpells(page)
  await expect(sorcererSpells.getByText('Hold Monster', { exact: true })).toBeVisible()
  await expect(sorcererSpells.getByText('Magic Missile', { exact: true })).toBeVisible()
  await page.getByRole('tab', { name: /^Wizard/ }).click()
  const wizardSpells = page.getByRole('region', { name: 'Wizard spells' })
  await expect(wizardSpells.getByText('Magic Missile', { exact: true })).toBeVisible()
  await expect(wizardSpells.getByText('Fire Bolt', { exact: true })).toBeVisible()
})

test('Save & switch retries a failed spell edit and keeps it in the reopened app and PDF', async ({
  page,
}) => {
  const both = createPilot('Magic Missile')
  const neighbor = makeCharacterFixture({ id: 'pilot-neighbor', name: 'Other character' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-spell-ownership-pilot',
    gameData: fixture.gameData,
    characters: [both, neighbor],
  })
  await page.reload()
  await selectCharacterFromHome(page, both.name)
  const clearSorcererSpell = async () => {
    const draft = await openGain(page, 2)
    await draft
      .getByRole('group', { name: 'Spell 1', exact: true })
      .getByRole('button', { name: 'Clear', exact: true })
      .click()
    await draft.getByRole('button', { name: 'Apply spell choices', exact: true }).click()
  }
  await clearSorcererSpell()
  await page.getByRole('button', { name: 'Characters', exact: true }).click()
  await page.getByRole('heading', { level: 3, name: neighbor.name, exact: true }).click()
  await page
    .getByRole('alertdialog', { name: 'Save changes before switching?' })
    .getByRole('button', { name: 'Discard & switch' })
    .click()
  const limitedAccess = page.getByRole('dialog', { name: 'Additional content unavailable' })
  const neighborName = page.getByRole('banner').getByText(neighbor.name, { exact: true })
  await expect(neighborName.or(limitedAccess).first()).toBeVisible()
  if (await limitedAccess.isVisible())
    await limitedAccess.getByRole('button', { name: 'Open with limited access' }).click()
  await expect(neighborName).toBeVisible()
  await page.getByRole('button', { name: 'Characters', exact: true }).click()
  await selectCharacterFromHome(page, both.name)
  const [beforeRetry] = characterPersistenceSchema
    .array()
    .parse(await readPersistedCharacters(page))
  expect(beforeRetry.managedClassSpellChoices).toEqual(both.managedClassSpellChoices)
  expect(beforeRetry.history).toBeUndefined()
  await clearSorcererSpell()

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
  await page.getByRole('button', { name: 'Characters', exact: true }).click()
  const create = page.getByRole('button', { name: 'Create character', exact: true })
  await create.press('Enter')
  const createConfirmation = page.getByRole('alertdialog', {
    name: 'Save changes before creating a character?',
  })
  await expect(
    createConfirmation.getByRole('button', { name: 'Cancel', exact: true }),
  ).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(create).toBeFocused()

  const neighborCard = page.getByRole('button', { name: neighbor.name, exact: true })
  const confirmation = page.getByRole('alertdialog', { name: 'Save changes before switching?' })
  await neighborCard.press('Enter')
  await expect(confirmation.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(neighborCard).toBeFocused()
  await page.keyboard.press('Enter')
  const save = confirmation.getByRole('button', { name: 'Save & switch', exact: true })
  await save.click()
  await expect(page.getByText('Could not save character', { exact: true })).toBeVisible()
  await expect(save).toBeEnabled()
  const [unchanged] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(unchanged.managedClassSpellChoices).toEqual(both.managedClassSpellChoices)
  expect(unchanged.history).toBeUndefined()
  await save.click()
  await expect(confirmation).toHaveCount(0)
  await expect(neighborName.or(limitedAccess).first()).toBeVisible()
  if (await limitedAccess.isVisible()) {
    await expect(
      limitedAccess.getByRole('heading', { name: 'Additional content unavailable' }),
    ).toBeFocused()
    await limitedAccess.getByRole('button', { name: 'Open with limited access' }).press('Enter')
  }
  await expect(neighborName).toBeVisible()
  await expect(neighborCard).toBeFocused()
  const committed = characterPersistenceSchema
    .array()
    .parse(await readPersistedCharacters(page))
    .find(({ id }) => id === both.id)!
  expect(committed.managedClassSpellChoices).toEqual(
    both.managedClassSpellChoices?.filter(({ slot }) => slot[1] !== 'class-known'),
  )
  expect(committed.history?.entries).toEqual([
    expect.objectContaining({
      kind: 'managed-spell',
      order: 1,
      ownerLabel: 'Sorcerer',
      before: expect.objectContaining({ name: 'Magic Missile', source: 'PHB' }),
      after: null,
    }),
  ])
  await page.reload()
  await selectCharacterFromHome(page, both.name)
  await expect(page.getByRole('heading', { name: 'Needs attention', exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'Spells', exact: true }).click()
  const spells = page.getByRole('tabpanel', { name: 'Spells', exact: true })
  await expect(spells.getByText('Magic Missile', { exact: true }).first()).toBeVisible()
  await expect(spells.getByText('Level 2: 3', { exact: true })).toBeVisible()
  await page.goto('/#/build/adjustments')
  await expect(page.getByText('Fire Bolt', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Magic Missile', { exact: true }).first()).toBeVisible()
  await page.goto('/#/character-sheet/2014/official')
  const downloadSheet = async () => {
    await page.getByRole('button', { name: 'Generate preview' }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
    return PDFDocument.load(readFileSync(await (await download).path()))
  }
  const fieldValues = (pdf: PDFDocument) =>
    pdf
      .getForm()
      .getFields()
      .flatMap((field) => (field instanceof PDFTextField ? [field.getText()] : []))
  const individual = await downloadSheet()
  expect(fieldValues(individual)).toEqual(expect.arrayContaining(['Wizard', 'Sorcerer']))
  const individualFields = individual.getForm().getFields()
  const contentsByCaster = (name: string) => {
    const label = individualFields.find(
      (field) =>
        field instanceof PDFTextField &&
        field.getName().endsWith('Spellcasting Class 2') &&
        field.getText() === name,
    ) as PDFTextField
    expect(label).toBeDefined()
    const labelWidget = label.acroField.getWidgets()[0].dict
    const annotations = individual
      .getPages()
      .map(
        (pdfPage) =>
          new Set(
            pdfPage.node
              .Annots()
              ?.asArray()
              .map((ref) => individual.context.lookup(ref)),
          ),
      )
      .find((widgets) => widgets.has(labelWidget))
    expect(annotations).toBeDefined()
    return individualFields.flatMap((field) =>
      field instanceof PDFTextField &&
      field.acroField.getWidgets().some(({ dict }) => annotations?.has(dict))
        ? [field.getText()]
        : [],
    )
  }
  expect(contentsByCaster('Wizard')).toEqual(expect.arrayContaining(['Fire Bolt', 'Magic Missile']))
  expect(contentsByCaster('Sorcerer')).toContain('Fire Bolt')
  expect(contentsByCaster('Sorcerer')).not.toContain('Magic Missile')
  await page.getByRole('button', { name: 'Customize PDF' }).click()
  const settings = page.getByRole('dialog', { name: 'Customize PDF' })
  await settings.getByRole('combobox', { name: 'Spell Page Layout' }).click()
  await page.getByRole('option', { name: 'Combined spell page' }).click()
  await settings.getByRole('combobox', { name: 'Spellcasting ability' }).click()
  await page.getByRole('option', { name: 'Intelligence', exact: true }).click()
  await settings.getByRole('button', { name: 'Done' }).click()
  const combined = await downloadSheet()
  expect(combined.getPageCount()).toBe(individual.getPageCount() - 1)
  const output = combined.getForm()
  const spellNames = fieldValues(combined)
  expect(spellNames.filter((name) => name === 'Magic Missile')).toHaveLength(1)
  expect(spellNames.filter((name) => name === 'Fire Bolt')).toHaveLength(1)
  expect(output.getTextField('SpellcastingAbility 2').getText()).toBe('Intelligence')
  expect(output.getTextField('SlotsTotal 19').getText()).toBe('4')
  expect(output.getTextField('SlotsTotal 20').getText()).toBe('3')
})

test('the Editor preserves a configured exact spell through filtering, physical withdrawal and restore', async ({
  page,
}) => {
  const sourceFile = 'data/generated/gendata-spell-source-lookup.json'
  const files = ['data/spells/spells-xge.json', 'data/spells/spells-wow.json']
  test.skip(![sourceFile, ...files].every(existsSync), 'Configured spell printings unavailable')
  const printings = files.flatMap((file) =>
    (JSON.parse(readFileSync(file, 'utf8')).spell as Array<{ name: string }>).filter(
      ({ name }) => name === 'Mass Polymorph',
    ),
  )
  const spells = [
    ...fixture.spells,
    ...(parseSpells(printings, {
      sourceLookup: JSON.parse(readFileSync(sourceFile, 'utf8')),
    }) as Spell5e[]),
  ]
  const gameData = {
    ...fixture.gameData,
    spells,
    sources: [
      { abbreviation: 'XPHB', name: "Player's Handbook (2024)", group: 'core', year: 2024 },
      {
        abbreviation: 'XGE',
        name: "Xanathar's Guide to Everything",
        group: 'supplement',
        year: 2017,
      },
      { abbreviation: 'WoW', name: 'World of Warcraft', group: 'supplement', year: 2024 },
    ],
    lookups: undefined,
  }
  const owner = { name: 'Wizard', source: 'XPHB', levels: 17 }
  const actor = authorManagedClassSpellFixture(
    makeCharacterFixture({
      name: 'Exact printing replay',
      originSystem: '2024',
      allowedSources: ['XPHB', 'XGE', 'WoW'],
      classProgression: [owner],
    }),
    { ...fixture, context: { ...fixture.context, spellsByKey: buildSpellLookup(spells) } },
    [
      {
        owner,
        domain: 'class-spellbook',
        gain: 17,
        targets: [{ name: 'Mass Polymorph', source: 'XGE' }],
      },
    ],
  )
  const sourcePath = 'e2e-exact-configured-spell'
  const openSpells = async () => {
    await page.getByRole('button', { name: 'Editor', exact: true }).click()
    await page.getByRole('link', { name: 'Spells', exact: true }).click()
  }
  const toggleSource = async (enabled: boolean) => {
    await page.getByRole('button', { name: 'Rules', exact: true }).click()
    await page.getByRole('link', { name: 'Additional Content', exact: true }).click()
    const source = page.getByRole('button', { name: /Xanathar/ })
    await source.click()
    await expect(source).toHaveAttribute('aria-pressed', String(enabled))
    await openSpells()
  }
  const active = page.getByRole('button', { name: 'Mass Polymorph', exact: true })
  const unavailable = page.getByText(/Mass Polymorph.*XGE.*saved choice unavailable/)
  const reopen = async () => {
    await page.reload()
    await selectCharacterFromHome(page, actor.name)
    await openSpells()
  }
  await page.goto('/')
  await seedAppState(page, { sourcePath, gameData, characters: [actor] })
  await reopen()
  await expect(active).toBeVisible()
  await toggleSource(false)
  await expect(unavailable).toBeVisible()
  await expect(active).toHaveCount(0)
  await toggleSource(true)
  await expect(active).toBeVisible()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Save character', exact: true })).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.managedClassSpellChoices).toEqual(actor.managedClassSpellChoices)
  const withdrawn = {
    ...gameData,
    spells: spells.filter(({ name, source }) => name !== 'Mass Polymorph' || source !== 'XGE'),
  }
  await seedAppState(page, { sourcePath, gameData: withdrawn })
  await reopen()
  await expect(unavailable).toBeVisible()
  await expect(active).toHaveCount(0)
  await seedAppState(page, { sourcePath, gameData })
  await reopen()
  await expect(unavailable).toHaveCount(0)
  await expect(active).toBeVisible()
})

test('revised Sorcerer can independently swap a cantrip and a leveled spell at the new level', async ({
  page,
}) => {
  const owner = { name: 'Sorcerer', source: 'XPHB', levels: 2 }
  const wizardClass = { name: 'Wizard', source: 'XPHB', levels: 1 }
  const actor = authorManagedClassSpellFixture(
    makeCharacterFixture({
      name: 'Level-up spell swaps',
      originSystem: '2024',
      allowedSources: ['XPHB'],
      classProgression: [
        { ...owner, subclass: 'Draconic Sorcery', subclassSource: 'XPHB' },
        wizardClass,
      ],
    }),
    fixture,
    [
      {
        owner,
        domain: 'class-known',
        gain: 2,
        targets: [{ name: 'Magic Missile', source: 'XPHB' }],
      },
      { owner, domain: 'class-cantrip', gain: 1, targets: [{ name: 'Fire Bolt', source: 'XPHB' }] },
      {
        owner: wizardClass,
        domain: 'class-spellbook',
        gain: 1,
        targets: [{ name: 'Magic Missile', source: 'XPHB' }],
      },
    ],
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-level-up-spell-swaps',
    gameData: {
      ...composeGameDataLayers([
        makeBundledClassCastingLayer('class/class-sorcerer.json'),
        makeBundledClassCastingLayer('class/class-wizard.json'),
      ]),
      spells: fixture.spells,
    },
    characters: [actor],
  })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  const header = page.getByRole('banner')
  const wizard = page.getByRole('dialog', { name: 'Level up', exact: true })
  const save = header.getByRole('button', { name: 'Save character', exact: true })
  const saved = async () =>
    characterPersistenceSchema.array().parse(await readPersistedCharacters(page))[0]
  await header.getByRole('button', { name: 'Level up character' }).click()
  await wizard.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(
    wizard.getByText('Replace a previously learned spell with a different one.'),
  ).toBeVisible()
  const chooseSpell = wizard.getByRole('button', { name: 'Choose spell', exact: true })
  await chooseSpell.click()
  const replacements = page.getByRole('dialog', { name: 'Sorcerer spells at level 3' })
  const outgoing = replacements.getByRole('combobox', { name: 'Replace a spell', exact: true })
  await expect(outgoing).toHaveText('Select a spell')
  await outgoing.click()
  const list = page.getByRole('listbox')
  await expect(list).toBeVisible()
  await expect(list.getByRole('option', { name: 'Keep original spell' })).toHaveCount(0)
  await list.getByRole('option', { name: 'Magic Missile (XPHB)', exact: true }).click()
  await replacements.getByRole('button', { name: 'Cancel', exact: true }).click()
  await chooseSpell.click()
  await expect(outgoing).toHaveText('Select a spell')
  const swap = async (label: string, from: string, to: string) => {
    await chooseSelectOption(replacements.getByRole('combobox', { name: label, exact: true }), from)
    await replacements
      .getByRole('group', { name: label, exact: true })
      .getByRole('button', { name: 'Choose spell', exact: true })
      .click()
    const picker = page.getByRole('dialog', { name: 'Choose a replacement spell', exact: true })
    await expect(picker.getByRole('switch', { name: 'Ignore class restrictions' })).toHaveCount(0)
    await picker.getByRole('textbox', { name: /Search/ }).fill(to)
    await picker.getByText(to, { exact: true }).click()
    await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
  }
  await swap('Replace a spell', 'Magic Missile (XPHB)', 'Scorching Ray')
  await swap('Replace a cantrip', 'Fire Bolt (XPHB)', 'Ray of Frost')
  const spellRow = replacements.getByRole('group', { name: 'Replace a spell', exact: true })
  const regularViewport = page.viewportSize()
  await page.setViewportSize({ width: 400, height: 740 })
  const clearReplacement = spellRow.getByRole('button', { name: 'Clear', exact: true })
  await expect(clearReplacement).toBeInViewport({ ratio: 1 })
  await clearReplacement.click()
  await expect(outgoing).toBeFocused()
  await expect(outgoing).toHaveText('Select a spell')
  await expect(spellRow).toBeHidden()
  await expect(
    replacements.getByRole('group', { name: 'Replace a cantrip', exact: true }),
  ).toContainText('Ray of Frost')
  if (regularViewport) await page.setViewportSize(regularViewport)
  await swap('Replace a spell', 'Magic Missile (XPHB)', 'Scorching Ray')
  await replacements.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(replacements).toBeHidden()
  await wizard.getByRole('button', { name: 'Review level' }).click()
  await expect(wizard.getByRole('heading', { name: 'New or changed choices' })).toHaveCount(0)
  const review = wizard
    .locator('[data-guided-level-item]')
    .filter({ has: page.getByRole('heading', { name: 'Spell changes', exact: true }) })
  await expect(review).toContainText('Scorching Ray')
  await expect(review).toContainText('Ray of Frost')
  await expect(review).toContainText('Magic Missile (XPHB) · Sorcerer (XPHB)')
  expect((await saved()).classProgression[0].levels).toBe(2)
  await wizard.getByRole('button', { name: 'Apply level' }).click()
  await save.click()
  await expect.poll(async () => (await saved()).classProgression[0].levels).toBe(3)
  const raised = await saved()
  expect(raised.managedClassSpellChoices).toEqual(
    expect.arrayContaining(actor.managedClassSpellChoices!),
  )
  expect(
    raised.managedClassSpellChoices?.filter(
      ({ slot }) => slot[1] === 'class-level-spell-replacement',
    ),
  ).toHaveLength(2)
  expect(
    raised.history?.entries.flatMap((event) =>
      event.kind === 'managed-spell' ? [event.slot[3]] : [],
    ),
  ).toEqual([3, 3])
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  const spells = await openSorcererSpells(page)
  await expect(spells.getByText('Scorching Ray', { exact: true })).toBeVisible()
  await expect(spells.getByText('Ray of Frost', { exact: true })).toBeVisible()
  await expect(spells.getByText('Magic Missile', { exact: true })).toHaveCount(0)
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await page
    .getByRole('group', { name: 'Class level controls' })
    .getByRole('button', { name: 'Remove a level from Sorcerer' })
    .click()
  await page
    .getByRole('alertdialog', { name: 'Remove Level' })
    .getByRole('button', { name: 'Remove', exact: true })
    .click()
  await save.click()
  await expect.poll(async () => (await saved()).classProgression[0].levels).toBe(2)
  expect((await saved()).managedClassSpellChoices).toEqual(actor.managedClassSpellChoices)
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  const restored = await openSorcererSpells(page)
  await expect(restored.getByText('Magic Missile', { exact: true })).toBeVisible()
  await expect(restored.getByText('Fire Bolt', { exact: true })).toBeVisible()
  await expect(restored.getByText('Scorching Ray', { exact: true })).toHaveCount(0)
})
