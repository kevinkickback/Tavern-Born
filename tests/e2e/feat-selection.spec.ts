import { existsSync, readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import {
  parseBackgrounds,
  parseFeats,
  parseItems,
  parseOptionalFeatures,
} from '@/lib/5etools/parsers/basic'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import { parseRaces } from '@/lib/5etools/parsers/races'
import { parseSpells } from '@/lib/5etools/parsers/spells'
import { prepareCharacterDownload, prepareLibraryDownload } from '@/lib/character/characterTransfer'
import { applyBackgroundSelectionCommand } from '@/lib/character/commands/backgroundCommands'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import {
  commitFeatOptionsCommand,
  editFeatOptionsCommand,
  replaceBonusFeatSelectionsCommand,
  replaceFeatSelectionsCommand,
} from '@/lib/character/commands/featCommands'
import { applyRaceSelectionCommand } from '@/lib/character/commands/raceCommands'
import type { Class5e, ClassFeature, Feat5e, GameData } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { prepareCharacterImport } from '../fixtures/validatedCharacterTransfer'
import {
  MINIMAL_GAME_DATA,
  readPersistedCharacters,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

const watchfulFeat: Feat5e = {
  name: 'Watchful Fixture',
  source: 'PHB',
  entries: [
    'Always on the lookout for danger, you gain the following benefits:',
    {
      type: 'list',
      items: [
        'You have advantage while resisting the {@condition Prone|PHB} condition.',
        'You add your proficiency bonus to initiative rolls.',
      ],
    },
  ],
}

const fillerFeats: Feat5e[] = Array.from({ length: 30 }, (_, index) => ({
  name: `Fixture Feat ${String(index + 1).padStart(2, '0')}`,
  source: 'PHB',
  entries: [`Fixture feat description ${index + 1}.`],
}))

const FEAT_GAME_DATA: GameData = {
  ...MINIMAL_GAME_DATA,
  feats: [watchfulFeat, ...fillerFeats],
  conditions: [
    {
      name: 'Prone',
      source: 'PHB',
      entries: [
        `A prone creature has limited movement. ${'It must account for nearby threats and restricted movement. '.repeat(14)}`,
        `Standing requires additional effort. ${'The condition continues to affect movement and nearby attacks. '.repeat(14)}`,
      ],
    },
  ],
}

test('Feat details distinguish an earned Fighting Style from a character without it', async ({
  page,
}) => {
  const bundled = (file: string) => JSON.parse(readFileSync(`resources/srd/data/${file}`, 'utf8'))
  const archery = (parseFeats(bundled('feats.json')) as Feat5e[]).find(
    ({ name, source }) => name === 'Archery' && source === 'XPHB',
  )!
  const docs = ['fighter', 'rogue'].map((name) => {
    const file = `class/class-${name}.json`
    return parseClassDocument(bundled(file), file)
  })
  const character = (name: string) => {
    const draft = makeCharacterFixture({
      id: name.toLowerCase(),
      name: `Archery ${name}`,
      originSystem: '2024',
      allowedSources: ['XPHB'],
      classProgression: [{ name, source: 'XPHB', levels: 1 }],
    })
    return characterPersistenceSchema.parse(
      applyCharacterCommandResult(
        draft,
        replaceBonusFeatSelectionsCommand(draft, draft.provenance!, [archery]),
      ),
    )
  }
  const fighter = character('Fighter')
  const rogue = character('Rogue')
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-feat-feature-prereq',
    gameData: {
      ...MINIMAL_GAME_DATA,
      feats: [archery],
      classes: docs.flatMap(({ classes }) => classes as Class5e[]),
      classFeatures: docs.flatMap(({ classFeatures }) => classFeatures as ClassFeature[]),
    },
    characters: [fighter, rogue],
  })
  await page.reload()
  await selectCharacterFromHome(page, fighter.name)
  await page.goto('/#/feats?feat=Archery&source=XPHB&view=bonus')
  await expect(page.getByText('Prerequisites met', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Characters', exact: true }).click()
  await selectCharacterFromHome(page, rogue.name)
  await page.setViewportSize({ width: 900, height: 760 })
  await page.goto('/#/feats?feat=Archery&source=XPHB&view=character')
  const panes = page.getByRole('tablist', { name: 'Workspace pane' })
  await expect(panes.getByRole('tab', { name: 'Feat details' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(page.getByText('Prerequisites unmet', { exact: true })).toBeVisible()
  await expect(page.getByText('Requires feature: Fighting Style').first()).toBeVisible()
  await panes.getByRole('tab', { name: 'Feats', exact: true }).click()
  await expect(page.getByText('No feats yet.', { exact: true })).toBeVisible()
})

test('feat selection shows benefits and keeps portaled previews interactive over the modal', async ({
  page,
}) => {
  const character = makeCharacterFixture({ id: 'feat-selection-character', name: 'Feat Tester' })

  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-feat-selection-seed',
    gameData: FEAT_GAME_DATA,
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/feats')

  await page.getByRole('button', { name: 'Add bonus feats' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add bonus feats' })
  await expect(dialog).toBeVisible()
  await expect(
    dialog.getByText('Always on the lookout for danger, you gain the following benefits:'),
  ).toBeVisible()
  await expect(dialog.getByText(/You add your proficiency bonus to initiative rolls/)).toBeVisible()

  await dialog.getByRole('button', { name: 'Prone', exact: true }).hover()
  const preview = page.getByRole('dialog', { name: 'Prone preview' })
  await expect(preview).toBeVisible()
  await preview.hover()
  await page.waitForTimeout(300)
  await expect(preview).toBeVisible()

  const selectionList = dialog.locator('[data-selection-scroll-container]')
  const previewScrollArea = preview.locator('[data-rules-preview-scroll]')
  await expect
    .poll(() =>
      previewScrollArea.evaluate((element) => element.scrollHeight > element.clientHeight),
    )
    .toBe(true)
  const selectionScrollBefore = await selectionList.evaluate((element) => element.scrollTop)

  await previewScrollArea.hover()
  await page.mouse.wheel(0, 240)

  await expect
    .poll(() => previewScrollArea.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0)
  await expect
    .poll(() => selectionList.evaluate((element) => element.scrollTop))
    .toBe(selectionScrollBefore)

  await preview.getByTitle('Pin tooltip').click()
  await expect(preview.getByTitle('Unpin tooltip')).toBeVisible()
  await expect(dialog).toBeVisible()
  await selectionList.evaluate((element) => {
    element.scrollTop = element.scrollHeight
    element.dispatchEvent(new Event('scroll', { bubbles: true }))
  })

  await expect(dialog.getByRole('button', { name: 'Prone', exact: true })).not.toBeInViewport()
  await expect(preview).toBeVisible()
  await expect(preview.getByTitle('Unpin tooltip')).toBeVisible()
})

test('Feats adds, replaces and removes an exact multiclass ASI slot', async ({ page }, info) => {
  const docs = ['fighter', 'rogue'].map((name) => {
    const file = `resources/srd/data/class/class-${name}.json`
    return parseClassDocument(JSON.parse(readFileSync(file, 'utf8')), file)
  })
  const character = makeCharacterFixture({
    name: 'Feat Slots',
    allowedSources: ['PHB'],
    classProgression: [
      { name: 'Fighter', source: 'PHB', levels: 4 },
      { name: 'Rogue', source: 'PHB', levels: 4 },
    ],
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-asi-feat-management',
    gameData: {
      ...FEAT_GAME_DATA,
      classes: docs.flatMap(({ classes }) => classes as Class5e[]),
      classFeatures: docs.flatMap(({ classFeatures }) => classFeatures as ClassFeature[]),
    },
    characters: [character],
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/feats')

  const add = page.getByRole('button', { name: 'Add feat', exact: true })
  const chooseFeat = async (title: string | RegExp, name: string) => {
    const picker = page.getByRole('dialog', { name: title })
    await picker.getByRole('textbox', { name: /search/i }).fill(name)
    await picker.locator('button[aria-pressed]').filter({ hasText: name }).click()
    await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(picker).toBeHidden()
  }
  await page.setViewportSize({ width: 2400, height: 900 })
  const featList = page.locator('[data-slot="split-pane-left"]:visible')
  const warning = featList.locator('[data-slot="feat-warnings"]')
  await expect(warning).toContainText('2 ASI slots available')
  const empty = featList.getByText('No feats yet.', { exact: true })
  await expect(empty).toBeVisible()
  const inspector = page.getByRole('heading', { name: 'Feat details' })
  await expect(inspector).toBeVisible()
  const warningBox = (await warning.boundingBox())!
  const listBox = (await featList.boundingBox())!
  const emptyBox = (await empty.boundingBox())!
  expect(emptyBox.x + emptyBox.width / 2).toBeCloseTo(listBox.x + listBox.width / 2, 0)
  expect(warningBox.width).toBeGreaterThan(1024)
  expect(warningBox.x - listBox.x).toBeCloseTo(17, 0)
  expect(listBox.x + listBox.width - warningBox.x - warningBox.width).toBeCloseTo(17, 0)
  await page.setViewportSize({ width: 1440, height: 900 })
  await add.click()
  const addChoice = page.getByRole('dialog', { name: 'Add feat', exact: true })
  await addChoice.getByRole('button', { name: 'Choose an ASI feat' }).click()
  const slots = page.getByRole('dialog', { name: 'Choose an ASI slot' })
  await expect(slots.getByRole('button', { name: /Fighter · Level 4/ })).toBeVisible()
  await slots.getByRole('button', { name: /Rogue · Level 4/ }).click()
  const roguePicker = /Choose an ASI feat · Rogue · Level 4/
  await chooseFeat(roguePicker, 'Watchful Fixture')
  await expect(add).toBeFocused()
  await expect(page.getByText('ASI · Rogue · Level 4', { exact: true })).toBeVisible()
  await expect(warning).toContainText('1 ASI slot available')
  await expect(inspector).toBeVisible()
  const watchful = page.getByRole('button', { name: 'Select Watchful Fixture' })
  await expect(watchful).toHaveAttribute('aria-pressed', 'true')
  await expect(watchful.locator('..').getByText(/Always on the lookout/)).toHaveCount(0)
  await expect(page.getByText(/Always on the lookout/)).toBeVisible()
  await page.getByRole('button', { name: /^Sources\b/ }).click()
  await expect(page.getByText('(Rogue · Level 4)', { exact: true })).toBeVisible()

  await add.click()
  await addChoice.getByRole('button', { name: 'Choose an ASI feat' }).click()
  const fighterPicker = page.getByRole('dialog', { name: /Choose an ASI feat · Fighter · Level 4/ })
  await fighterPicker.waitFor({ state: 'attached' })
  await page.keyboard.press('Escape')
  await expect(fighterPicker).toBeHidden()
  await expect(add).toBeFocused()

  await add.click()
  await addChoice.getByRole('button', { name: 'Add bonus feats' }).click()
  const bonusPicker = page.getByRole('dialog', { name: 'Add bonus feats' })
  await expect(bonusPicker).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(bonusPicker).toBeHidden()
  await expect(add).toBeFocused()

  await add.click()
  await addChoice.getByRole('button', { name: 'Add bonus feats' }).click()
  await chooseFeat('Add bonus feats', 'Fixture Feat 01')
  await expect(page.getByRole('button', { name: 'Select Fixture Feat 01' })).toBeVisible()
  await expect(page.getByText('1 ASI slot available')).toBeVisible()

  const replace = page.getByRole('button', { name: 'Change Watchful Fixture' })
  const originalRemove = page.getByRole('button', { name: 'Remove Watchful Fixture' })
  expect((await replace.boundingBox())!.x).toBeLessThan((await originalRemove.boundingBox())!.x)
  const asiTile = await page.getByRole('button', { name: 'Select Watchful Fixture' }).boundingBox()
  const bonusTile = await page.getByRole('button', { name: 'Select Fixture Feat 01' }).boundingBox()
  expect(bonusTile!.x).toBeGreaterThan(asiTile!.x)
  expect(bonusTile!.y).toBeCloseTo(asiTile!.y, 0)
  await page.screenshot({ path: info.outputPath('feat-management.png') })
  await replace.click()
  await chooseFeat(/Change ASI feat · Rogue · Level 4/, 'Fixture Feat 02')
  await expect(originalRemove).toHaveCount(0)
  await expect(page.getByText('ASI · Rogue · Level 4', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Select Fixture Feat 01' })).toBeVisible()

  await page.setViewportSize({ width: 900, height: 760 })
  await page.getByRole('tab', { name: 'Feats', exact: true }).click()
  await expect(add).toBeVisible()
  await page.getByRole('button', { name: 'Remove Fixture Feat 02' }).click()
  const removal = page.getByRole('alertdialog', { name: 'Remove Fixture Feat 02?' })
  await expect(removal.getByText(/frees the class slot at Rogue · Level 4/)).toBeVisible()
  await removal.getByRole('button', { name: 'Remove feat', exact: true }).click()
  await expect(page.getByText('2 ASI slots available')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Select Fixture Feat 01' })).toBeVisible()

  const read = async () =>
    characterPersistenceSchema.array().parse(await readPersistedCharacters(page))[0]
  expect((await read()).history).toBeUndefined()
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
  const save = page.getByRole('button', { name: 'Save character' })
  await save.click()
  await expect(page.getByText('Could not save character', { exact: true })).toBeVisible()
  expect((await read()).history).toBeUndefined()
  await save.click()
  await expect.poll(async () => (await read()).history?.entries.length).toBe(4)
  const saved = await read()
  const history = saved.history?.entries ?? []
  const owner = { type: 'class-slot', slot: { name: 'Rogue', source: 'PHB', level: 4 } }
  const watchfulRef = { name: 'Watchful Fixture', source: 'PHB' }
  const replacement = { name: 'Fixture Feat 02', source: 'PHB' }
  const bonus = { name: 'Fixture Feat 01', source: 'PHB' }
  expect(history).toMatchObject([
    { kind: 'feat-selection', owner, before: [], after: [watchfulRef] },
    { kind: 'feat-selection', owner: { type: 'bonus', feat: bonus }, before: [], after: [bonus] },
    { kind: 'feat-selection', owner, before: [watchfulRef], after: [replacement] },
    { kind: 'feat-selection', owner, before: [replacement], after: [] },
  ])
  expect(new Set(history.map(({ operationId }) => operationId)).size).toBe(4)
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  expect((await read()).history).toEqual(saved.history)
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

test('2024 Giant Foundling completes Stone Strike and earns the matching feat in the Editor', async ({
  page,
}) => {
  test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
  const fighterPath = 'resources/srd/data/class/class-fighter.json'
  const fighter = parseClassDocument(JSON.parse(readFileSync(fighterPath, 'utf8')), fighterPath)
  const background = (
    parseBackgrounds(
      JSON.parse(readFileSync('data/backgrounds.json', 'utf8')),
    ) as GameData['backgrounds']
  ).find(({ name, source }) => name === 'Giant Foundling' && source === 'BGG')!
  const featNames = [
    'Strike of the Giants',
    'Keenness of the Stone Giant',
    'Guile of the Cloud Giant',
  ]
  const feats = (
    parseFeats(JSON.parse(readFileSync('data/feats.json', 'utf8'))) as Feat5e[]
  ).filter(({ name, source }) => source === 'BGG' && featNames.includes(name))
  const dragonborn = (
    parseRaces(JSON.parse(readFileSync('data/races.json', 'utf8')), {
      deferResolutionErrors: true,
    }) as GameData['races']
  ).find(({ name, source }) => name === 'Dragonborn' && source === 'XPHB')!
  const base = makeCharacterFixture({
    name: 'Stone Strike Fighter',
    originSystem: '2024',
    allowedSources: ['XPHB', 'BGG'],
    raceSource: 'XPHB',
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 4 }],
  })
  base.abilityScores.wisdom = 13
  const withRace = applyCharacterCommandResult(
    base,
    applyRaceSelectionCommand(base, base.provenance, dragonborn, undefined, 0, () => []),
  )
  const character = applyCharacterCommandResult(
    withRace,
    applyBackgroundSelectionCommand(withRace, withRace.provenance, background, [], new Map()),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'giant-foundling-configured',
    characters: [character],
    gameData: {
      ...MINIMAL_GAME_DATA,
      races: [dragonborn],
      backgrounds: [background],
      feats,
      classes: fighter.classes as Class5e[],
      classFeatures: fighter.classFeatures as ClassFeature[],
      sources: [
        ...MINIMAL_GAME_DATA.sources,
        {
          abbreviation: 'BGG',
          name: 'Bigby Presents: Glory of the Giants',
          year: 2023,
          group: 'supplement',
          hasCharacterOptions: true,
        },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/feats')

  await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const strike = page.getByRole('dialog', { name: 'Configure: Strike of the Giants' })
  await strike.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Stone Strike', exact: true }).click()
  await strike.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(strike).toBeHidden()

  await page.getByRole('button', { name: 'Add feat', exact: true }).click()
  await page.getByRole('button', { name: 'Choose an ASI Feat' }).click()
  const picker = page.getByRole('dialog', { name: /Choose an ASI feat · Fighter · Level 4/ })
  await expect(picker.getByText('Guile of the Cloud Giant', { exact: true })).toHaveCount(0)
  await picker
    .locator('button[aria-pressed]')
    .filter({ hasText: 'Keenness of the Stone Giant' })
    .click()
  await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
  const keenness = page.getByRole('dialog', { name: 'Configure: Keenness of the Stone Giant' })
  await keenness.getByRole('button', { name: 'Wisdom', exact: true }).click()
  await keenness.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(keenness).toBeHidden()

  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.fixedFeatOptions?.['strike of the giants|bgg|']).toEqual({
    featVariant: 'Stone Strike',
  })
  expect(saved.feats).toContainEqual(
    expect.objectContaining({
      name: 'Keenness of the Stone Giant',
      source: 'BGG',
      className: 'Fighter',
      classSource: 'XPHB',
      classLevel: 4,
      options: { abilityScore: 'wis' },
    }),
  )
  await page.goto('/#/build/adjustments')
  await expect(page.getByText('Stone Throw', { exact: true })).toBeVisible()
  await expect(page.getByText(/\+4 to hit.*DC 12 strength.*1d10 force/)).toBeVisible()
  await expect(page.getByText(/2 uses per long rest/)).toBeVisible()
  await page.getByRole('tab', { name: 'Effects', exact: true }).click()
  const sight = page.getByRole('listitem').filter({ hasText: 'Cavernous Sight' })
  await expect(sight.getByText('Sense · Darkvision · Add +60', { exact: true })).toBeVisible()
})

for (const [plane, reward, locked, cantrip] of [
  ['Lawful Outer Plane', 'Agent of Order', 'Outlands Envoy', 'Guidance'],
  ['The Outlands', 'Outlands Envoy', 'Agent of Order', 'Mage Hand'],
] as const) {
  test(`2024 Gate Warden unlocks ${reward} through ${plane}`, async ({ page }) => {
    test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
    const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
    const fighterPath = 'resources/srd/data/class/class-fighter.json'
    const fighter = parseClassDocument(read(fighterPath), fighterPath)
    const background = (
      parseBackgrounds(read('data/backgrounds.json')) as GameData['backgrounds']
    ).find(({ name, source }) => name === 'Gate Warden' && source === 'SatO')!
    const feats = (parseFeats(read('data/feats.json')) as Feat5e[]).filter(
      ({ name, source }) =>
        source === 'SatO' &&
        [
          'Scion of the Outer Planes',
          'Planar Wanderer',
          'Agent of Order',
          'Outlands Envoy',
        ].includes(name),
    )
    const spells = parseSpells(
      ['phb', 'xphb']
        .flatMap((source) => read(`data/spells/spells-${source}.json`).spell)
        .filter(({ name }: { name: string }) => [cantrip, 'Misty Step', 'Tongues'].includes(name)),
      { sourceLookup: read('data/generated/gendata-spell-source-lookup.json') },
    ) as GameData['spells']
    const base = makeCharacterFixture({
      name: `Gate Warden of ${plane}`,
      originSystem: '2024',
      allowedSources: ['XPHB', 'SatO'],
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 4 }],
    })
    const character = applyCharacterCommandResult(
      base,
      applyBackgroundSelectionCommand(base, base.provenance, background, [], new Map()),
    )
    await page.goto('/')
    await seedAppState(page, {
      sourcePath: 'gate-warden-configured',
      characters: [character],
      gameData: {
        ...MINIMAL_GAME_DATA,
        backgrounds: [background],
        feats,
        spells,
        classes: fighter.classes as Class5e[],
        classFeatures: fighter.classFeatures as ClassFeature[],
        sources: [
          ...MINIMAL_GAME_DATA.sources,
          {
            abbreviation: 'SatO',
            name: 'Sigil and the Outlands',
            year: 2023,
            group: 'setting',
            hasCharacterOptions: true,
          },
        ],
      },
    })
    await page.reload()
    await selectCharacterFromHome(page, character.name)
    await page.goto('/#/feats')
    const openAsiFeats = async () => {
      await page.getByRole('button', { name: 'Add feat', exact: true }).click()
      await page.getByRole('button', { name: 'Choose an ASI Feat' }).click()
      return page.getByRole('dialog', { name: /Choose an ASI feat · Fighter · Level 4/ })
    }
    const pending = await openAsiFeats()
    await expect(pending.getByText('Planar Wanderer', { exact: true })).toBeVisible()
    await expect(pending.getByText(reward, { exact: true })).toHaveCount(0)
    await pending.getByRole('button', { name: 'Cancel', exact: true }).click()

    await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
    const scion = page.getByRole('dialog', { name: 'Configure: Scion of the Outer Planes' })
    await scion.getByRole('combobox').click()
    await page.getByRole('option', { name: plane, exact: true }).click()
    await scion.getByRole('button', { name: 'Next', exact: true }).click()
    await scion.getByRole('button', { name: 'Wisdom', exact: true }).click()
    await scion.getByRole('button', { name: 'Finish', exact: true }).click()
    await expect(scion).toBeHidden()

    const picker = await openAsiFeats()
    await expect(picker.getByText(locked, { exact: true })).toHaveCount(0)
    await picker.locator('button[aria-pressed]').filter({ hasText: reward }).click()
    await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
    const agent = page.getByRole('dialog', { name: `Configure: ${reward}` })
    if (reward === 'Outlands Envoy') {
      await expect(agent.getByText('Uses Wisdom from Scion of the Outer Planes.')).toBeVisible()
    }
    await agent.getByRole('button', { name: 'Intelligence', exact: true }).click()
    await agent.getByRole('button', { name: 'Finish', exact: true }).click()
    const save = page.getByRole('button', { name: 'Save character', exact: true })
    await save.click()
    await expect(save).toBeDisabled()
    await page.reload()
    await selectCharacterFromHome(page, character.name)
    const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
    expect(saved.fixedFeatOptions?.['scion of the outer planes|sato|']).toEqual({
      featVariant: plane,
      spellcastingAbility: 'wis',
    })
    expect(saved.feats).toContainEqual(
      expect.objectContaining({
        name: reward,
        source: 'SatO',
        classLevel: 4,
        options: { abilityScore: 'int' },
      }),
    )
    await page.goto('/#/spells')
    await expect(page.getByText(cantrip, { exact: true })).toBeVisible()
    if (reward === 'Outlands Envoy') {
      await expect(page.getByText('Misty Step', { exact: true })).toBeVisible()
      await expect(page.getByText('Tongues', { exact: true })).toBeVisible()
      await expect(
        page.getByText(/Cast at level 3.*slot or using material components/),
      ).toBeVisible()
    }
  })
}

for (const [edition, core] of [
  ['2014', 'PHB'],
  ['2024', 'XPHB'],
] as const) {
  test(`${edition} High Sorcery makes only the completed moon available in the ASI picker`, async ({
    page,
  }) => {
    test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
    const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
    const fighterPath = 'resources/srd/data/class/class-fighter.json'
    const fighter = parseClassDocument(read(fighterPath), fighterPath)
    const background = (
      parseBackgrounds(read('data/backgrounds.json')) as GameData['backgrounds']
    ).find(({ name, source }) => name === 'Mage of High Sorcery' && source === 'DSotDQ')!
    const feats = (parseFeats(read('data/feats.json')) as Feat5e[]).filter(
      ({ name, source }) =>
        source === 'DSotDQ' &&
        (name === 'Initiate of High Sorcery' || name.startsWith('Adept of the ')),
    )
    const spells = parseSpells(
      ['phb', 'xphb']
        .flatMap((source) => read(`data/spells/spells-${source}.json`).spell)
        .filter(({ name }: { name: string }) =>
          ['Light', 'Shield', 'Detect Evil and Good', 'See Invisibility'].includes(name),
        ),
      { sourceLookup: read('data/generated/gendata-spell-source-lookup.json') },
    ) as GameData['spells']
    const base = makeCharacterFixture({
      name: 'Solinari Fighter',
      originSystem: edition,
      allowedSources: [core, 'DSotDQ'],
      classProgression: [{ name: 'Fighter', source: core, levels: 4 }],
    })
    const character = applyCharacterCommandResult(
      base,
      applyBackgroundSelectionCommand(base, base.provenance, background, [], new Map()),
    )
    await page.goto('/')
    await seedAppState(page, {
      sourcePath: 'high-sorcery-asi-configured',
      characters: [character],
      gameData: {
        ...MINIMAL_GAME_DATA,
        backgrounds: [background],
        feats,
        spells,
        classes: fighter.classes as Class5e[],
        classFeatures: fighter.classFeatures as ClassFeature[],
        sources: [
          ...MINIMAL_GAME_DATA.sources,
          {
            abbreviation: 'DSotDQ',
            name: 'Dragonlance: Shadow of the Dragon Queen',
            year: 2022,
            group: 'adventure',
            hasCharacterOptions: true,
          },
        ],
      },
    })
    await page.reload()
    await selectCharacterFromHome(page, character.name)
    await page.goto('/#/feats')
    await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
    const initiate = page.getByRole('dialog', { name: 'Configure: Initiate of High Sorcery' })
    const next = initiate.getByRole('button', { name: 'Next', exact: true })
    await initiate.getByRole('combobox').click()
    await page.getByRole('option', { name: 'Solinari', exact: true }).click()
    await next.click()
    await initiate.getByText('Light', { exact: true }).click()
    await next.click()
    await initiate.getByText('Shield', { exact: true }).click()
    await initiate.getByText('Detect Evil and Good', { exact: true }).click()
    await next.click()
    await initiate.getByRole('button', { name: 'Wisdom', exact: true }).click()
    await initiate.getByRole('button', { name: 'Finish', exact: true }).click()
    await expect(initiate).toBeHidden()

    await page.getByRole('button', { name: 'Add feat', exact: true }).click()
    await page.getByRole('button', { name: 'Choose an ASI Feat' }).click()
    const picker = page.getByRole('dialog', { name: /Choose an ASI feat · Fighter · Level 4/ })
    await expect(picker.getByText('Adept of the White Robes', { exact: true })).toBeVisible()
    for (const robe of ['Black', 'Red']) {
      await expect(picker.getByText(`Adept of the ${robe} Robes`, { exact: true })).toHaveCount(0)
    }
    await picker
      .locator('button[aria-pressed]')
      .filter({ hasText: 'Adept of the White Robes' })
      .click()
    await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
    const adept = page.getByRole('dialog', { name: 'Configure: Adept of the White Robes' })
    await expect(adept.getByText('Uses Wisdom from Initiate of High Sorcery.')).toBeVisible()
    await adept.getByRole('checkbox', { name: /^See Invisibility/ }).check()
    await adept.getByRole('button', { name: 'Finish', exact: true }).click()
    await expect(adept).toBeHidden()
    const save = page.getByRole('button', { name: 'Save character', exact: true })
    await save.click()
    await expect(save).toBeDisabled()
    await page.reload()
    await selectCharacterFromHome(page, character.name)
    const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
    expect(saved.feats).toContainEqual(
      expect.objectContaining({
        name: 'Adept of the White Robes',
        source: 'DSotDQ',
        classLevel: 4,
        options: { spells: [`See Invisibility|${core}`] },
      }),
    )
    await page.goto('/#/spells')
    await expect(page.getByText('See Invisibility', { exact: true })).toBeVisible()
    await expect(page.getByText(/Cast at level 2.*appropriate spell slot/)).toBeVisible()
  })
}

for (const [edition, core] of [
  ['2014', 'PHB'],
  ['2024', 'XPHB'],
] as const) {
  test(`${edition} Wizard earns Rune Shaper and keeps its spellcasting separate from High Sorcery`, async ({
    page,
  }) => {
    test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
    const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
    const classPath = 'resources/srd/data/class/class-wizard.json'
    const wizard = parseClassDocument(read(classPath), classPath)
    const background = (
      parseBackgrounds(read('data/backgrounds.json')) as GameData['backgrounds']
    ).find(({ name, source }) => name === 'Mage of High Sorcery' && source === 'DSotDQ')!
    const feats = (parseFeats(read('data/feats.json')) as Feat5e[]).filter(
      ({ name, source }) =>
        (name === 'Rune Shaper' && source === 'BGG') ||
        (name === 'Initiate of High Sorcery' && source === 'DSotDQ'),
    )
    const spells = parseSpells(
      ['phb', 'xphb']
        .flatMap((source) => read(`data/spells/spells-${source}.json`).spell)
        .filter(({ name }: { name: string }) =>
          ['Light', 'Disguise Self', 'Feather Fall', 'Comprehend Languages'].includes(name),
        ),
      { sourceLookup: read('data/generated/gendata-spell-source-lookup.json') },
    ) as GameData['spells']
    const base = makeCharacterFixture({
      name: `Rune Shaper Wizard ${edition}`,
      originSystem: edition,
      allowedSources: [core, 'BGG', 'DSotDQ'],
      classProgression: [{ name: 'Wizard', source: core, levels: 4 }],
    })
    const character = applyCharacterCommandResult(
      base,
      applyBackgroundSelectionCommand(base, base.provenance, background, [], new Map()),
    )
    await page.goto('/')
    await seedAppState(page, {
      sourcePath: `rune-shaper-asi-${edition}`,
      characters: [character],
      gameData: {
        ...MINIMAL_GAME_DATA,
        backgrounds: [background],
        feats,
        spells,
        classes: wizard.classes as Class5e[],
        classFeatures: wizard.classFeatures as ClassFeature[],
        classCastingSources: wizard.classCastingSources,
        sources: [
          ...MINIMAL_GAME_DATA.sources,
          {
            abbreviation: 'BGG',
            name: 'Bigby Presents: Glory of the Giants',
            year: 2023,
            group: 'supplement',
            hasCharacterOptions: true,
          },
          {
            abbreviation: 'DSotDQ',
            name: 'Dragonlance: Shadow of the Dragon Queen',
            year: 2022,
            group: 'adventure',
            hasCharacterOptions: true,
          },
        ],
      },
    })
    await page.reload()
    await selectCharacterFromHome(page, character.name)
    await page.goto('/#/feats')
    await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
    const moon = page.getByRole('dialog', { name: 'Configure: Initiate of High Sorcery' })
    const next = moon.getByRole('button', { name: 'Next', exact: true })
    await moon.getByRole('combobox').click()
    await page.getByRole('option', { name: 'Lunitari', exact: true }).click()
    await next.click()
    await moon.getByText('Light', { exact: true }).click()
    await next.click()
    await moon.getByText('Disguise Self', { exact: true }).click()
    await moon.getByText('Feather Fall', { exact: true }).click()
    await next.click()
    await moon.getByRole('button', { name: 'Intelligence', exact: true }).click()
    await moon.getByRole('button', { name: 'Finish', exact: true }).click()
    await expect(moon).toBeHidden()
    await page.getByRole('button', { name: 'Add feat', exact: true }).click()
    await page.getByRole('button', { name: 'Choose an ASI Feat' }).click()
    const picker = page.getByRole('dialog', { name: /Choose an ASI feat · Wizard · Level 4/ })
    await picker.locator('button[aria-pressed]').filter({ hasText: 'Rune Shaper' }).click()
    await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
    const runes = page.getByRole('dialog', { name: 'Configure: Rune Shaper' })
    await runes.getByRole('checkbox', { name: /^Enemy · Disguise Self/ }).check()
    await runes.getByRole('button', { name: 'Next', exact: true }).click()
    await runes.getByRole('button', { name: 'Charisma', exact: true }).click()
    await runes.getByRole('button', { name: 'Finish', exact: true }).click()
    await expect(runes).toBeHidden()
    const save = page.getByRole('button', { name: 'Save character', exact: true })
    await save.click()
    await expect(save).toBeDisabled()
    await page.reload()
    await selectCharacterFromHome(page, character.name)
    const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
    expect(saved.feats).toContainEqual(
      expect.objectContaining({
        name: 'Rune Shaper',
        source: 'BGG',
        className: 'Wizard',
        classSource: core,
        classLevel: 4,
        options: { spellcastingAbility: 'cha', spells: [`Disguise Self|${core}`] },
      }),
    )
    await page.goto('/#/spells')
    await expect(page.getByText('Comprehend Languages', { exact: true })).toBeVisible()
    await expect(page.getByText(/Inscribe the Enemy rune on a nonmagical object/)).toBeVisible()
    await expect(
      page.getByText('Initiate of High Sorcery (Lunitari)', { exact: true }).first(),
    ).toBeVisible()
    await expect(page.getByText('Rune Shaper', { exact: true }).first()).toBeVisible()
  })
}

test('revised Martial Adept repairs a legacy pick and tracks the separate superiority die', async ({
  page,
}) => {
  test.skip(!existsSync('data/optionalfeatures.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const fighter = parseClassDocument(read('class/class-fighter'), 'class/class-fighter.json')
  const feat = parseFeats(read('feats')).find(
    ({ name, source }) => name === 'Martial Adept' && source === 'PHB',
  )!
  const optionalfeatures = parseOptionalFeatures({
    optionalfeature: read('optionalfeatures').optionalfeature.filter(
      ({ name, source }: { name: string; source: string }) =>
        source === 'XPHB' && ['Trip Attack', 'Precision Attack', 'Disarming Attack'].includes(name),
    ),
  })
  const base = makeCharacterFixture({
    name: 'Martial Adept repair',
    originSystem: '2024',
    allowedSources: ['XPHB'],
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 4 }],
  })
  const selected = applyCharacterCommandResult(
    base,
    replaceFeatSelectionsCommand(base, base.provenance, [
      {
        name: feat.name,
        source: feat.source,
        className: 'Fighter',
        classSource: 'XPHB',
        classLevel: 4,
      },
    ]),
  )
  const legacy = applyCharacterCommandResult(
    selected,
    commitFeatOptionsCommand(
      selected,
      selected.provenance,
      { ...selected.feats[0], selectionKind: 'ordinary' },
      { optionalFeature: 'Trip Attack' },
    ),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'martial-adept-repair',
    characters: [legacy],
    gameData: {
      ...MINIMAL_GAME_DATA,
      feats: [feat],
      optionalfeatures,
      classes: fighter.classes as Class5e[],
      classFeatures: fighter.classFeatures as ClassFeature[],
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', year: 2024, group: 'core' },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, legacy.name)
  await page.goto('/#/feats')
  await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Configure: Martial Adept' })
  const next = setup.getByRole('button', { name: 'Next', exact: true })
  await expect(setup.getByRole('checkbox', { name: /^Trip Attack/ })).toBeChecked()
  await expect(next).toBeDisabled()
  await setup.getByRole('checkbox', { name: /^Precision Attack/ }).check()
  await expect(setup.getByRole('checkbox', { name: /^Disarming Attack/ })).toBeDisabled()
  await next.click()
  await setup.getByRole('button', { name: 'Dexterity', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.feats[0].options).toEqual({
    optionalFeatures: ['Trip Attack|XPHB', 'Precision Attack|XPHB'],
    maneuverAbility: 'dex',
  })
  await page.goto('/#/details/conditions?section=resources')
  const spend = page.getByRole('button', { name: 'Spend one Superiority Die (d6)' })
  const restore = page.getByRole('button', { name: 'Restore one Superiority Die (d6)' })
  await spend.click()
  await expect(spend).toBeDisabled()
  await restore.click()
  await expect(spend).toBeEnabled()
})

test('Eldritch Adept chooses a book invocation and its source-qualified spell groups', async ({
  page,
}) => {
  test.skip(!existsSync('data/optionalfeatures.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const wizard = parseClassDocument(read('class/class-wizard'), 'class/class-wizard.json')
  const feat = parseFeats(read('feats')).find(
    ({ name, source }) => name === 'Eldritch Adept' && source === 'TCE',
  )!
  const optionalfeatures = parseOptionalFeatures({
    optionalfeature: read('optionalfeatures').optionalfeature.filter(
      ({ name, source }: { name: string; source: string }) =>
        source === 'XPHB' && ['Pact of the Tome', 'Armor of Shadows'].includes(name),
    ),
  })
  const choices = ['Fire Bolt', 'Mage Hand', 'Minor Illusion', 'Detect Magic', 'Identify']
  const spells = parseSpells(
    read('spells/spells-xphb').spell.filter(({ name }: { name: string }) => choices.includes(name)),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const actor = makeCharacterFixture({
    name: 'Eldritch Adept tome',
    originSystem: '2024',
    allowedSources: ['XPHB', 'TCE'],
    classProgression: [{ name: 'Wizard', source: 'XPHB', levels: 4 }],
  })
  const selected = applyCharacterCommandResult(
    actor,
    replaceFeatSelectionsCommand(actor, actor.provenance, [
      {
        name: feat.name,
        source: feat.source,
        className: 'Wizard',
        classSource: 'XPHB',
        classLevel: 4,
      },
    ]),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'eldritch-adept-tome',
    characters: [selected],
    gameData: {
      ...MINIMAL_GAME_DATA,
      feats: [feat],
      optionalfeatures,
      spells,
      classes: wizard.classes as Class5e[],
      classFeatures: wizard.classFeatures as ClassFeature[],
      classCastingSources: wizard.classCastingSources,
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', year: 2024, group: 'core' },
        {
          abbreviation: 'TCE',
          name: 'Tasha’s Cauldron of Everything',
          year: 2020,
          group: 'supplement',
        },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, selected.name)
  await page.goto('/#/feats')
  await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Configure: Eldritch Adept' })
  await setup.getByRole('checkbox', { name: /^Pact of the Tome/ }).check()
  const next = setup.getByRole('button', { name: 'Next', exact: true })
  await expect(next).toBeDisabled()
  for (const [index, choice] of choices.entries()) {
    const label = index < 3 ? `Cantrip ${index + 1}` : `Ritual ${index - 2}`
    await setup.getByRole('combobox', { name: `Pact of the Tome ${label}`, exact: true }).click()
    await page.getByRole('option', { name: `${choice} (XPHB)`, exact: true }).click()
  }
  await next.click()
  await setup.getByRole('button', { name: 'Charisma', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.feats[0].options).toEqual({
    optionalFeatures: ['Pact of the Tome|XPHB'],
    spellcastingAbility: 'cha',
    optionalFeatureFollowUps: [
      { parent: 'Pact of the Tome|XPHB', choices: choices.map((name) => `${name}|XPHB`) },
    ],
  })
})

test('classic Eldritch Adept adds a copied ritual to the invocation book', async ({ page }) => {
  test.skip(!existsSync('data/optionalfeatures.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const source = 'PHB'
  const parent = 'Book of Ancient Secrets|PHB'
  const warlock = parseClassDocument(read('class/class-warlock'), 'class/class-warlock.json')
  const feat = parseFeats(read('feats')).find(
    ({ name, source }) => name === 'Eldritch Adept' && source === 'TCE',
  )!
  const optionalfeatures = parseOptionalFeatures({
    optionalfeature: read('optionalfeatures').optionalfeature.filter(
      ({ name, source }: { name: string; source: string }) =>
        source === 'PHB' && ['Pact of the Tome', 'Book of Ancient Secrets'].includes(name),
    ),
  })
  const choices = ['Detect Magic|PHB', 'Identify|PHB']
  const spells = parseSpells(
    read('spells/spells-phb').spell.filter(({ name }: { name: string }) =>
      ['Detect Magic', 'Identify', 'Silence', 'Water Breathing'].includes(name),
    ),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const character = makeCharacterFixture({
    name: 'Classic book transcription',
    originSystem: '2014',
    allowedSources: ['PHB', 'TCE'],
    classProgression: [{ name: 'Warlock', source, levels: 4 }],
    classChoiceSelections: [
      {
        choiceId: 'class:warlock|phb|choice:pact-boon|3',
        label: 'Pact Boon',
        className: 'Warlock',
        classSource: source,
        classLevel: 3,
        kind: 'optional-feature',
        selected: [
          { entityType: 'optionalFeature', name: 'Pact of the Tome', source, slotLevel: 3 },
        ],
      },
    ],
  })
  const acquired = applyCharacterCommandResult(
    character,
    replaceFeatSelectionsCommand(character, character.provenance, [
      {
        name: feat.name,
        source: feat.source,
        className: 'Warlock',
        classSource: source,
        classLevel: 4,
      },
    ]),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'eldritch-adept-classic-book',
    characters: [characterPersistenceSchema.parse(acquired)],
    gameData: {
      ...MINIMAL_GAME_DATA,
      feats: [feat],
      optionalfeatures,
      spells,
      classes: warlock.classes as Class5e[],
      classFeatures: warlock.classFeatures as ClassFeature[],
      classCastingSources: warlock.classCastingSources,
      sources: [
        { abbreviation: 'PHB', name: 'Player’s Handbook', year: 2014, group: 'core' },
        {
          abbreviation: 'TCE',
          name: 'Tasha’s Cauldron of Everything',
          year: 2020,
          group: 'supplement',
        },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, acquired.name)
  await page.goto('/#/feats')
  await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Configure: Eldritch Adept' })
  await setup.getByRole('checkbox', { name: /^Book of Ancient Secrets/ }).check()
  for (const [index, reference] of choices.entries()) {
    await setup
      .getByRole('combobox', { name: `Book of Ancient Secrets Ritual ${index + 1}` })
      .click()
    await page
      .getByRole('option', { name: `${reference.split('|')[0]} (PHB)`, exact: true })
      .click()
  }
  await setup.getByRole('button', { name: 'Choose copied rituals' }).click()
  const book = page.getByRole('dialog', { name: 'Copy rituals into your book' })
  await expect(book.getByText('Water Breathing', { exact: true })).toHaveCount(0)
  await book.getByText('Silence', { exact: true }).click()
  await book.getByRole('button', { name: 'Confirm', exact: true }).click()
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await setup.getByRole('button', { name: 'Wisdom', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.feats[0].options?.optionalFeatureFollowUps).toEqual([
    { parent, choices, copiedRituals: ['Silence|PHB'] },
  ])
})

for (const [edition, core] of [
  ['2014', 'PHB'],
  ['2024', 'XPHB'],
] as const) {
  test(`${edition} Gift of the Metallic Dragon saves its casting ability for Cure Wounds`, async ({
    page,
  }) => {
    test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
    const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
    const gift = parseFeats(read('feats')).find(
      ({ name, source }) => name === 'Gift of the Metallic Dragon' && source === 'FTD',
    )!
    const spells = parseSpells(
      ['phb', 'xphb']
        .flatMap((source) => read(`spells/spells-${source}`).spell)
        .filter(({ name }: { name: string }) => name === 'Cure Wounds'),
      { sourceLookup: read('generated/gendata-spell-source-lookup') },
    ) as GameData['spells']
    const actor = makeCharacterFixture({
      name: `Metallic Dragon ${edition}`,
      originSystem: edition,
      allowedSources: [core, 'FTD'],
      classProgression: [{ name: 'Fighter', source: core, levels: 1 }],
    })
    const acquired = applyCharacterCommandResult(
      actor,
      replaceBonusFeatSelectionsCommand(actor, actor.provenance, [gift]),
    )
    await page.goto('/')
    await seedAppState(page, {
      sourcePath: `metallic-dragon-ability-${edition}`,
      characters: [acquired],
      gameData: {
        ...MINIMAL_GAME_DATA,
        feats: [gift],
        spells,
        sources: [
          { abbreviation: 'PHB', name: 'Player’s Handbook (2014)', group: 'core', year: 2014 },
          { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
          {
            abbreviation: 'FTD',
            name: 'Fizban’s Treasury of Dragons',
            group: 'supplement',
            year: 2021,
          },
        ],
      },
    })
    await page.reload()
    await selectCharacterFromHome(page, actor.name)
    await page.goto('/#/feats?view=bonus')
    await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
    const setup = page.getByRole('dialog', { name: `Configure: ${gift.name}` })
    const saveSetup = setup.getByRole('button', { name: 'Finish', exact: true })
    await expect(saveSetup).toBeDisabled()
    await setup.getByRole('button', { name: 'Charisma', exact: true }).click()
    await saveSetup.click()
    await expect(setup).toBeHidden()
    const save = page.getByRole('button', { name: 'Save character', exact: true })
    await save.click()
    await expect(save).toBeDisabled()
    const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
    expect(saved.specialFeats?.[0]?.options).toEqual({ spellcastingAbility: 'cha' })
    await page.reload()
    await selectCharacterFromHome(page, actor.name)
    await page.goto('/#/spells')
    const spell = page
      .getByRole('listitem')
      .filter({ has: page.getByText('Cure Wounds', { exact: true }) })
    await expect(spell.getByText('Granted', { exact: true })).toBeVisible()
    await expect(spell.getByText(/once per long rest.*using a spell slot/i)).toBeVisible()
  })

  test(`${edition} Divinely Favored uses alignment and saves an independent casting ability`, async ({
    page,
  }) => {
    test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
    const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
    const feat = parseFeats(read('feats')).find(
      ({ name, source }) => name === 'Divinely Favored' && source === 'DSotDQ',
    )!
    const spells = parseSpells(
      ['phb', 'xphb']
        .flatMap((source) => read(`spells/spells-${source}`).spell)
        .filter(({ name }: { name: string }) =>
          ['Guidance', 'Bless', 'Armor of Agathys', 'Augury'].includes(name),
        ),
      { sourceLookup: read('generated/gendata-spell-source-lookup') },
    ) as GameData['spells']
    const actor = makeCharacterFixture({
      name: `Divinely Favored ${edition}`,
      originSystem: edition,
      allowedSources: [core, 'DSotDQ'],
      classProgression: [{ name: 'Fighter', source: core, levels: 4 }],
      details: { alignment: 'lawful-good' },
    })
    const acquired = applyCharacterCommandResult(
      actor,
      replaceBonusFeatSelectionsCommand(actor, actor.provenance, [feat]),
    )
    await page.goto('/')
    await seedAppState(page, {
      sourcePath: `divinely-favored-alignment-${edition}`,
      characters: [acquired],
      gameData: {
        ...MINIMAL_GAME_DATA,
        feats: [feat],
        spells,
        sources: [
          { abbreviation: 'PHB', name: 'Player’s Handbook (2014)', group: 'core', year: 2014 },
          { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
          {
            abbreviation: 'DSotDQ',
            name: 'Dragonlance: Shadow of the Dragon Queen',
            group: 'adventure',
            year: 2022,
          },
        ],
      },
    })
    await page.reload()
    await selectCharacterFromHome(page, actor.name)
    await page.goto('/#/feats?view=bonus')
    await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
    const setup = page.getByRole('dialog', { name: `Configure: ${feat.name}` })
    const next = setup.getByRole('button', { name: 'Next', exact: true })
    const finish = setup.getByRole('button', { name: 'Finish', exact: true })
    await expect(setup.getByRole('combobox')).toHaveCount(0)
    await setup.getByRole('checkbox', { name: /^Guidance/ }).click()
    await next.click()
    await expect(setup.getByRole('checkbox', { name: /^Armor of Agathys/ })).toHaveCount(0)
    await setup.getByRole('checkbox', { name: /^Bless/ }).click()
    await next.click()
    await expect(finish).toBeDisabled()
    await setup.getByRole('button', { name: 'Wisdom', exact: true }).click()
    await finish.click()
    await expect(setup).toBeHidden()
    const save = page.getByRole('button', { name: 'Save character', exact: true })
    await save.click()
    await expect(save).toBeDisabled()
    const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
    expect(saved.specialFeats?.[0]?.options).toEqual({
      spellcastingAbility: 'wis',
      spells: [`Guidance|${core}`, `Bless|${core}`],
    })
    await page.reload()
    await selectCharacterFromHome(page, actor.name)
    await page.goto('/#/spells')
    await expect(page.getByText('Augury', { exact: true })).toBeVisible()
    await expect(page.getByText('Bless', { exact: true })).toBeVisible()

    if (edition === '2024') {
      await page.goto('/#/details/characteristics')
      await page.getByRole('combobox', { name: 'Alignment', exact: true }).click()
      await page.getByRole('option', { name: 'Neutral Evil', exact: true }).click()
      await page.goto('/#/spells')
      await expect(page.getByText('Augury', { exact: true })).toBeVisible()
      await expect(page.getByText('Bless', { exact: true })).toHaveCount(0)
      await page.goto('/#/feats?view=bonus')
      await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
      await expect(setup.getByRole('checkbox', { name: /^Guidance/ })).toBeChecked()
      await next.click()
      await expect(setup.getByRole('checkbox', { name: /^Bless/ })).toHaveCount(0)
      await setup.getByRole('checkbox', { name: /^Armor of Agathys/ }).click()
      await next.click()
      await expect(finish).toBeEnabled()
      await finish.click()
      await expect(setup).toBeHidden()
      await page.goto('/#/spells')
      await expect(page.getByText('Armor of Agathys', { exact: true })).toBeVisible()
      await expect(page.getByText('Augury', { exact: true })).toBeVisible()
    }
  })

  test(`${edition} Fey Touched uses the increased ability for both spells`, async ({ page }) => {
    test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
    const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
    const printing =
      edition === '2014'
        ? { name: 'Fey Touched', source: 'TCE' }
        : { name: 'Fey-Touched', source: 'XPHB' }
    const feat = parseFeats(read('feats')).find(
      ({ name, source }) => name === printing.name && source === printing.source,
    )!
    const spells = parseSpells(
      read(`spells/spells-${core.toLowerCase()}`).spell.filter(({ name }: { name: string }) =>
        ['Hex', 'Misty Step', 'Burning Hands'].includes(name),
      ),
      { sourceLookup: read('generated/gendata-spell-source-lookup') },
    ) as GameData['spells']
    const actor = makeCharacterFixture({
      name: `Fey spell choices ${edition}`,
      originSystem: edition,
      allowedSources: [...new Set([core, printing.source])],
      classProgression: [{ name: 'Fighter', source: core, levels: 4 }],
    })
    const acquired = applyCharacterCommandResult(
      actor,
      replaceBonusFeatSelectionsCommand(actor, actor.provenance, [feat]),
    )
    await page.goto('/')
    await seedAppState(page, {
      sourcePath: `fey-spell-source-${edition}`,
      characters: [acquired],
      gameData: {
        ...MINIMAL_GAME_DATA,
        feats: [feat],
        spells,
        sources: [
          { abbreviation: 'PHB', name: 'Player’s Handbook (2014)', group: 'core', year: 2014 },
          { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
          {
            abbreviation: 'TCE',
            name: 'Tasha’s Cauldron of Everything',
            group: 'supplement',
            year: 2020,
          },
        ],
      },
    })
    await page.reload()
    await selectCharacterFromHome(page, actor.name)
    await page.goto('/#/feats?view=bonus')
    await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
    const setup = page.getByRole('dialog', { name: `Configure: ${feat.name}` })
    await expect(setup.getByRole('checkbox', { name: /^Burning Hands/ })).toHaveCount(0)
    await setup.getByRole('checkbox', { name: /^Hex/ }).click()
    await setup.getByRole('button', { name: 'Next', exact: true }).click()
    await setup.getByRole('button', { name: 'Charisma', exact: true }).click()
    await setup.getByRole('button', { name: 'Finish', exact: true }).click()
    await expect(setup).toBeHidden()
    const save = page.getByRole('button', { name: 'Save character', exact: true })
    await save.click()
    await expect(save).toBeDisabled()
    const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
    expect(saved.specialFeats?.[0]?.options).toEqual({
      spells: [`Hex|${core}`],
      abilityScore: 'cha',
    })
    await page.reload()
    await selectCharacterFromHome(page, actor.name)
    await page.goto('/#/spells')
    for (const name of ['Misty Step', 'Hex']) {
      const row = page.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
      await expect(row.getByText(/once per long rest.*using a spell slot/i)).toBeVisible()
    }

    if (edition === '2024') {
      await page.goto('/#/feats?view=bonus')
      await page.getByRole('button', { name: 'Edit feat options', exact: true }).click()
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await setup.getByRole('button', { name: 'Clear saved setup' }).click()
      await expect(setup).toBeHidden()
      await page.goto('/#/spells')
      await expect(page.getByText('Misty Step', { exact: true })).toHaveCount(0)
    }
  })
}

test('Mark of Handling shows its targeting rule on an independently prepared spell', async ({
  page,
}) => {
  test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const druid = parseClassDocument(read('class/class-druid'), 'class/class-druid.json')
  const feats = parseFeats(read('feats')).filter(
    ({ name, source }) => name === 'Mark of Handling' && source === 'EFA',
  )
  const background = (parseBackgrounds(read('backgrounds')) as GameData['backgrounds']).find(
    ({ name, source }) => name === 'House Vadalis Heir' && source === 'EFA',
  )!
  const spells = parseSpells(
    read('spells/spells-xphb').spell.filter(
      ({ name }: { name: string }) => name === 'Speak with Animals',
    ),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const base = makeCharacterFixture({
    name: 'House Vadalis Druid',
    originSystem: '2024',
    allowedSources: ['XPHB', 'EFA'],
    classProgression: [{ name: 'Druid', source: 'XPHB', levels: 3 }],
  })
  const actor = applyCharacterCommandResult(
    base,
    applyBackgroundSelectionCommand(base, base.provenance, background, [], new Map()),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'mark-of-handling-independent-targeting',
    characters: [actor],
    gameData: {
      ...MINIMAL_GAME_DATA,
      classes: druid.classes as Class5e[],
      classFeatures: druid.classFeatures as ClassFeature[],
      classCastingSources: druid.classCastingSources,
      backgrounds: [background],
      feats,
      spells,
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
        {
          abbreviation: 'EFA',
          name: 'Eberron: Forge of the Artificer',
          group: 'setting',
          year: 2025,
        },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.goto('/#/spells')
  const row = page.getByRole('listitem').filter({
    has: page.getByRole('button', { name: 'Speak with Animals', exact: true }),
  })
  await expect(row).toHaveCount(1)
  await expect(
    row.getByText(/can target a Monstrosity.*Intelligence score is 3 or lower/i),
  ).toBeVisible()
})

test('Mark of Storm can configure its cantrip before the higher-level spell unlocks', async ({
  page,
}) => {
  test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const feat = parseFeats(read('feats')).find(
    ({ name, source }) => name === 'Mark of Storm' && source === 'EFA',
  )!
  const spells = parseSpells(
    read('spells/spells-xphb').spell.filter(({ name }: { name: string }) =>
      ['Thunderclap', 'Gust of Wind'].includes(name),
    ),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const base = makeCharacterFixture({
    name: 'A Lyrandar Apprentice',
    originSystem: '2024',
    allowedSources: ['XPHB', 'EFA'],
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 2 }],
  })
  const actor = applyCharacterCommandResult(
    base,
    replaceBonusFeatSelectionsCommand(base, base.provenance, [feat]),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'mark-of-storm-before-unlock',
    characters: [actor],
    gameData: {
      ...MINIMAL_GAME_DATA,
      feats: [feat],
      spells,
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
        {
          abbreviation: 'EFA',
          name: 'Eberron: Forge of the Artificer',
          group: 'setting',
          year: 2025,
        },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.goto('/#/feats?view=bonus')
  await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Configure: Mark of Storm' })
  await setup.getByRole('button', { name: 'Charisma', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.specialFeats?.[0]?.options).toEqual({ spellcastingAbility: 'cha' })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.goto('/#/spells')
  await expect(page.getByText('Thunderclap', { exact: true })).toBeVisible()
  await expect(page.getByText('Gust of Wind', { exact: true })).toHaveCount(0)
})

test('Child of the Sun shows concentration protection on the free cast after reopening', async ({
  page,
}) => {
  test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const feat = parseFeats(read('feats')).find(
    ({ name, source }) => name === 'Child of the Sun' && source === 'LFL',
  )!
  const background = (parseBackgrounds(read('backgrounds')) as GameData['backgrounds']).find(
    ({ name, source }) => name === 'Lorwyn Expert' && source === 'LFL',
  )!
  const spells = parseSpells(
    read('spells/spells-xphb').spell.filter(({ name }: { name: string }) => name === 'Faerie Fire'),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const actor = makeCharacterFixture({
    name: 'Lorwyn Expert',
    originSystem: '2024',
    allowedSources: ['XPHB', 'LFL'],
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
  })
  const acquired = applyCharacterCommandResult(
    actor,
    applyBackgroundSelectionCommand(actor, actor.provenance, background, [], new Map()),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'child-of-the-sun-free-cast',
    characters: [acquired],
    gameData: {
      ...MINIMAL_GAME_DATA,
      backgrounds: [background],
      feats: [feat],
      spells,
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
        { abbreviation: 'LFL', name: 'Lorwyn: First Light', group: 'setting', year: 2025 },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.goto('/#/feats?view=character')
  await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const setup = page.getByRole('dialog', { name: `Configure: ${feat.name}` })
  await setup.getByRole('button', { name: 'Wisdom', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.fixedFeatOptions?.['child of the sun|lfl|']).toEqual({ spellcastingAbility: 'wis' })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.goto('/#/spells')
  const spell = page.getByRole('listitem').filter({
    has: page.getByText('Faerie Fire', { exact: true }),
  })
  await expect(spell.getByText('Granted', { exact: true })).toBeVisible()
  await expect(
    spell.getByText(/damage cannot break concentration on this free casting/i),
  ).toBeVisible()
  await expect(spell.getByTitle('Concentration', { exact: true })).toBeVisible()
})

test('Enclave Magic uses the increase and limits the concentration exception to the free cast', async ({
  page,
}) => {
  test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const background = (parseBackgrounds(read('backgrounds')) as GameData['backgrounds']).find(
    ({ name, source }) => name === 'Emerald Enclave Caretaker' && source === 'FRHoF',
  )!
  const feats = parseFeats(read('feats')).filter(
    ({ name, source }) =>
      source === 'FRHoF' && ['Emerald Enclave Fledgling', 'Enclave Magic'].includes(name),
  )
  const feat = feats.find(({ name }) => name === 'Enclave Magic')!
  const spells = parseSpells(
    read('spells/spells-xphb').spell.filter(({ name }: { name: string }) => name === 'Beast Sense'),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const actor = makeCharacterFixture({
    name: 'Enclave Expert',
    originSystem: '2024',
    allowedSources: ['XPHB', 'FRHoF'],
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 4 }],
  })
  const withBackground = applyCharacterCommandResult(
    actor,
    applyBackgroundSelectionCommand(actor, actor.provenance, background, [], new Map()),
  )
  const acquired = applyCharacterCommandResult(
    withBackground,
    replaceBonusFeatSelectionsCommand(withBackground, withBackground.provenance, [feat]),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'enclave-magic-free-cast',
    characters: [acquired],
    gameData: {
      ...MINIMAL_GAME_DATA,
      backgrounds: [background],
      feats,
      spells,
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
        {
          abbreviation: 'FRHoF',
          name: 'Forgotten Realms: Heroes of Faerûn',
          group: 'setting',
          year: 2025,
        },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.goto('/#/feats?view=bonus')
  await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Configure: Enclave Magic' })
  await expect(
    setup.getByText(/the increased ability is also your spellcasting ability for this feat/i),
  ).toBeVisible()
  await setup.getByRole('button', { name: 'Wisdom', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.specialFeats?.[0]?.options).toEqual({ abilityScore: 'wis' })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.goto('/#/spells')
  const spell = page.getByRole('listitem').filter({
    has: page.getByText('Beast Sense', { exact: true }),
  })
  await expect(spell.getByText(/this free casting requires no concentration/i)).toBeVisible()
  await expect(spell.getByTitle('Concentration', { exact: true })).toBeVisible()
})

test('Mark of Healing keeps its selectable casting ability and both earned spells after reopen', async ({
  page,
}) => {
  test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const feat = parseFeats(read('feats')).find(
    ({ name, source }) => name === 'Mark of Healing' && source === 'EFA',
  )!
  const spells = parseSpells(
    read('spells/spells-xphb').spell.filter(({ name }: { name: string }) =>
      ['Cure Wounds', 'Lesser Restoration'].includes(name),
    ),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const actor = makeCharacterFixture({
    name: 'A Healer of Eberron',
    originSystem: '2024',
    allowedSources: ['XPHB', 'EFA'],
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 3 }],
  })
  const acquired = applyCharacterCommandResult(
    actor,
    replaceBonusFeatSelectionsCommand(actor, actor.provenance, [feat]),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'mark-of-healing-ranked-grant',
    characters: [acquired],
    gameData: {
      ...MINIMAL_GAME_DATA,
      feats: [feat],
      spells,
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
        {
          abbreviation: 'EFA',
          name: 'Eberron: Forge of the Artificer',
          group: 'setting',
          year: 2025,
        },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.goto('/#/feats?view=bonus')
  await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Configure: Mark of Healing' })
  await setup.getByRole('button', { name: 'Wisdom', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.specialFeats?.[0]?.options).toEqual({ spellcastingAbility: 'wis' })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.goto('/#/spells')
  for (const name of ['Cure Wounds', 'Lesser Restoration']) {
    const spell = page.getByRole('listitem').filter({
      has: page.getByText(name, { exact: true }),
    })
    await expect(spell.getByText(/once per long rest.*using a spell slot/i)).toBeVisible()
  }
})

test('a House Jorasco heir prepares Healing Word through Paladin before choosing a feat ability', async ({
  page,
}) => {
  test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const paladin = parseClassDocument(read('class/class-paladin'), 'class/class-paladin.json')
  const feats = parseFeats(read('feats')).filter(
    ({ name, source }) => name === 'Mark of Healing' && source === 'EFA',
  )
  const background = (parseBackgrounds(read('backgrounds')) as GameData['backgrounds']).find(
    ({ name, source }) => name === 'House Jorasco Heir' && source === 'EFA',
  )!
  const spells = parseSpells(
    read('spells/spells-xphb').spell.filter(
      ({ name }: { name: string }) => name === 'Healing Word',
    ),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const base = makeCharacterFixture({
    name: 'House Jorasco Paladin',
    originSystem: '2024',
    allowedSources: ['XPHB', 'EFA'],
    classProgression: [{ name: 'Paladin', source: 'XPHB', levels: 1 }],
  })
  const actor = applyCharacterCommandResult(
    base,
    applyBackgroundSelectionCommand(base, base.provenance, background, [], new Map()),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'eberron-casting-list',
    characters: [actor],
    gameData: {
      ...MINIMAL_GAME_DATA,
      classes: paladin.classes as Class5e[],
      classFeatures: paladin.classFeatures as ClassFeature[],
      classCastingSources: paladin.classCastingSources,
      backgrounds: [background],
      feats,
      spells,
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
        {
          abbreviation: 'EFA',
          name: 'Eberron: Forge of the Artificer',
          group: 'setting',
          year: 2025,
        },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.goto('/#/spells')
  const row = page.getByRole('listitem').filter({
    has: page.getByRole('button', { name: 'Healing Word', exact: true }),
  })
  await row.getByTitle('Not prepared — click to prepare').click()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.fixedFeatOptions).toBeUndefined()
  expect(
    saved.spells.spellProfiles.find(({ className }) => className === 'Paladin')?.preparedSpells,
  ).toContain('Healing Word|XPHB')
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.goto('/#/spells')
  await expect(row.getByTitle('Prepared — click to unprepare')).toBeVisible()
})

test('Aberrant Heir selects a cantrip and one rest-cast Sorcerer spell in Feats', async ({
  page,
}) => {
  test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const feat = parseFeats(read('feats')).find(
    ({ name, source }) => name === 'Aberrant Dragonmark' && source === 'EFA',
  )!
  const background = (parseBackgrounds(read('backgrounds')) as GameData['backgrounds']).find(
    ({ name, source }) => name === 'Aberrant Heir' && source === 'EFA',
  )!
  const spells = parseSpells(
    read('spells/spells-xphb').spell.filter(({ name }: { name: string }) =>
      ['Fire Bolt', 'Burning Hands', 'Bless'].includes(name),
    ),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const base = makeCharacterFixture({
    name: 'Unmarked Aberrant Heir',
    originSystem: '2024',
    allowedSources: ['XPHB', 'EFA'],
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
  })
  const actor = applyCharacterCommandResult(
    base,
    applyBackgroundSelectionCommand(base, base.provenance, background, [], new Map()),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'aberrant-dragonmark-two-ranks',
    characters: [actor],
    gameData: {
      ...MINIMAL_GAME_DATA,
      backgrounds: [background],
      feats: [feat],
      spells,
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', group: 'core', year: 2024 },
        {
          abbreviation: 'EFA',
          name: 'Eberron: Forge of the Artificer',
          group: 'setting',
          year: 2025,
        },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.goto('/#/feats?view=character')
  await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Configure: Aberrant Dragonmark' })
  await setup.getByRole('checkbox', { name: /Fire Bolt/ }).check()
  await setup.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(setup.getByRole('checkbox', { name: /Bless/ })).toHaveCount(0)
  await setup.getByRole('checkbox', { name: /Burning Hands/ }).check()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.fixedFeatOptions?.['aberrant dragonmark|efa|']).toEqual({
    spells: ['Fire Bolt|XPHB', 'Burning Hands|XPHB'],
  })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.goto('/#/spells')
  const spell = page.getByRole('listitem').filter({
    has: page.getByText('Burning Hands', { exact: true }),
  })
  await expect(spell.getByText(/short or long rest/i)).toBeVisible()
})

test('Magic Connoisseur chooses the exact Magic Initiate copy in Feats', async ({ page }) => {
  test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const fighter = parseClassDocument(read('class/class-fighter'), 'class/class-fighter.json')
  const feats = parseFeats(read('feats')).filter(
    ({ name, source }) =>
      (name === 'Magic Initiate' && source === 'XPHB') ||
      (name === 'Magic Connoisseur' && source === 'AU'),
  )
  const druid = ['Druidcraft', 'Guidance', 'Goodberry']
  const wizard = ['Fire Bolt', 'Mage Hand', 'Magic Missile']
  const allowed = [...druid, ...wizard, 'Entangle', 'Moonbeam', 'Shield']
  const spells = parseSpells(
    read('spells/spells-xphb').spell.filter(({ name }: { name: string }) => allowed.includes(name)),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const actor = makeCharacterFixture({
    name: 'Two Magic Initiate copies',
    originSystem: '2024',
    allowedSources: ['XPHB', 'AU'],
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 8 }],
  })
  const selected = applyCharacterCommandResult(
    actor,
    replaceFeatSelectionsCommand(
      actor,
      actor.provenance,
      [
        { name: 'Magic Initiate', source: 'XPHB', classLevel: 4 },
        { name: 'Magic Initiate', source: 'XPHB', classLevel: 6 },
        { name: 'Magic Connoisseur', source: 'AU', classLevel: 8 },
      ].map((feat) => ({ ...feat, className: 'Fighter', classSource: 'XPHB' })),
    ),
  )
  const ready = characterPersistenceSchema.parse(
    selected.feats
      .filter(({ name }) => name === 'Magic Initiate')
      .reduce((character, feat) => {
        const earlier = feat.classLevel === 4
        return applyCharacterCommandResult(
          character,
          commitFeatOptionsCommand(
            character,
            character.provenance,
            { ...feat, selectionKind: 'ordinary' },
            {
              spellcastingClass: earlier ? 'Druid Spells' : 'Wizard Spells',
              spellcastingAbility: earlier ? 'wis' : 'cha',
              spells: (earlier ? druid : wizard).map((name) => `${name}|XPHB`),
            },
            spells,
          ),
        )
      }, selected),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'magic-connoisseur-exact-list',
    characters: [ready],
    gameData: {
      ...MINIMAL_GAME_DATA,
      feats,
      spells,
      classes: fighter.classes as Class5e[],
      classFeatures: fighter.classFeatures as ClassFeature[],
      classCastingSources: fighter.classCastingSources,
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', year: 2024, group: 'core' },
        { abbreviation: 'AU', name: 'Arcana Unleashed', year: 2025, group: 'supplement' },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.goto('/#/feats')
  await page.getByRole('button', { name: 'Complete setup', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Configure: Magic Connoisseur' })
  await setup.getByRole('combobox').click()
  await expect(page.getByRole('option', { name: /Wizard Spells .* Charisma/i })).toBeVisible()
  await page.getByRole('option', { name: /Druid Spells .* Wisdom/i }).click()
  const next = setup.getByRole('button', { name: 'Next', exact: true })
  await next.click()
  await expect(setup.getByRole('checkbox', { name: /Shield/ })).toHaveCount(0)
  await setup.getByRole('checkbox', { name: /Entangle/ }).check()
  await next.click()
  await setup.getByRole('checkbox', { name: /Moonbeam/ }).check()
  await next.click()
  await setup.getByRole('button', { name: 'Intelligence', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.feats.find(({ name }) => name === 'Magic Connoisseur')?.options).toMatchObject({
    spellListOwner: expect.any(String),
    spellcastingClass: 'Druid Spells',
    abilityScore: 'int',
    spells: ['Entangle|XPHB', 'Moonbeam|XPHB'],
  })
})

test('revised Weapon Master changes the mastered weapon while retaining the ability increase', async ({
  page,
}) => {
  test.skip(!existsSync('data/feats.json'), 'Configured 5etools data is required')
  const source = 'XPHB'
  const load = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
  const monk = parseClassDocument(load('data/class/class-monk.json'), 'class/class-monk.json')
  const weaponMaster = parseFeats(load('data/feats.json')).find(
    ({ name, source: printing }) => name === 'Weapon Master' && printing === source,
  )!
  const itemsBase = (parseItems(load('data/items-base.json')) as GameData['itemsBase']).filter(
    ({ name, source: printing }) =>
      printing === source && ['Quarterstaff', 'Dagger', 'Greatsword'].includes(name),
  )
  const character = makeCharacterFixture({
    name: 'Weapon Master setup',
    originSystem: '2024',
    allowedSources: [source],
    classProgression: [{ name: 'Monk', source, levels: 4 }],
    proficiencies: { ...makeCharacterFixture().proficiencies, weapons: ['Simple weapons'] },
  })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'revised-weapon-master-setup',
    characters: [character],
    gameData: {
      ...MINIMAL_GAME_DATA,
      feats: [weaponMaster],
      itemsBase,
      classes: monk.classes as Class5e[],
      classFeatures: monk.classFeatures as ClassFeature[],
      sources: [
        { abbreviation: source, name: 'Player’s Handbook (2024)', year: 2024, group: 'core' },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/feats')
  await page.getByRole('button', { name: 'Add feat', exact: true }).click()
  await page.getByRole('button', { name: 'Choose an ASI Feat' }).click()
  const picker = page.getByRole('dialog', { name: /Choose an ASI feat · Monk · Level 4/ })
  await picker.locator('button[aria-pressed]').filter({ hasText: 'Weapon Master' }).click()
  await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Configure: Weapon Master' })
  const chooseWeapon = async (name: RegExp) => {
    await setup.getByRole('combobox', { name: 'Mastered weapon' }).click()
    await expect(page.getByRole('option', { name: /Greatsword/ })).toHaveCount(0)
    await page.getByRole('option', { name }).click()
    await setup.getByRole('button', { name: 'Next', exact: true }).click()
  }
  await expect(setup.getByText('You can change this weapon after a Long Rest.')).toBeVisible()
  await chooseWeapon(/^Quarterstaff/)
  await setup.getByRole('button', { name: 'Dexterity', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  const tile = page.locator('[data-slot="feat-tile"]').filter({ hasText: 'Weapon Master' })
  await expect(tile).toContainText('Mastered Quarterstaff')
  await page.getByRole('button', { name: 'Edit feat options', exact: true }).click()
  await page
    .getByRole('alertdialog', { name: 'Edit feat setup?' })
    .getByRole('button', { name: 'Continue' })
    .click()
  await chooseWeapon(/^Dagger/)
  await expect(setup.getByRole('button', { name: 'Strength', exact: true })).toHaveCount(0)
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  await expect(tile).toContainText('Mastered Dagger')
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.feats[0]?.options).toEqual({
    abilityScore: 'dex',
    weaponMastery: `Dagger|${source}`,
  })
})

test('revised Magic Initiate can use a second earned slot and remove just that copy', async ({
  page,
}) => {
  test.skip(!existsSync('data/spells/spells-xphb.json'), 'Configured 5etools data is required')
  const read = (path: string) => JSON.parse(readFileSync(`data/${path}.json`, 'utf8'))
  const path = 'class/class-fighter.json'
  const fighter = parseClassDocument(read('class/class-fighter'), path)
  const sage = (parseBackgrounds(read('backgrounds')) as GameData['backgrounds']).find(
    ({ name, source }) => name === 'Sage' && source === 'XPHB',
  )!
  const initiate = parseFeats(read('feats')).find(
    ({ name, source }) => name === 'Magic Initiate' && source === 'XPHB',
  )!
  const human = (
    parseRaces(read('races'), { deferResolutionErrors: true }) as GameData['races']
  ).find(({ name, source }) => name === 'Human' && source === 'XPHB')!
  const chosen = [
    'Druidcraft',
    'Shillelagh',
    'Goodberry',
    'Sacred Flame',
    'Thaumaturgy',
    'Bless',
    'Fire Bolt',
    'Mage Hand',
    'Magic Missile',
  ]
  const spells = parseSpells(
    read('spells/spells-xphb').spell.filter(({ name }: { name: string }) => chosen.includes(name)),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const base = makeCharacterFixture({
    name: 'Two Magic Initiates',
    originSystem: '2024',
    allowedSources: ['XPHB'],
    raceSource: 'XPHB',
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 6 }],
  })
  const ancestry = applyCharacterCommandResult(
    base,
    applyRaceSelectionCommand(base, base.provenance, human, undefined, 0, () => []),
  )
  const scholar = applyCharacterCommandResult(
    ancestry,
    applyBackgroundSelectionCommand(ancestry, ancestry.provenance, sage, [], new Map()),
  )
  const first = applyCharacterCommandResult(
    scholar,
    replaceFeatSelectionsCommand(scholar, scholar.provenance, [
      {
        name: initiate.name,
        source: 'XPHB',
        className: 'Fighter',
        classSource: 'XPHB',
        classLevel: 4,
      },
    ]),
  )
  const character = characterPersistenceSchema.parse(
    applyCharacterCommandResult(
      first,
      editFeatOptionsCommand(
        first,
        first.provenance,
        { ...first.feats[0], selectionKind: 'ordinary' },
        {},
        {
          spellcastingClass: 'Druid Spells',
          spellcastingAbility: 'wis',
          spells: ['Druidcraft|XPHB', 'Shillelagh|XPHB', 'Goodberry|XPHB'],
        },
        spells,
      ),
    ),
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'revised-magic-initiate-repeat',
    characters: [character],
    gameData: {
      ...MINIMAL_GAME_DATA,
      feats: [initiate],
      backgrounds: [sage],
      races: [human],
      spells,
      classes: fighter.classes as Class5e[],
      classFeatures: fighter.classFeatures as ClassFeature[],
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', year: 2024, group: 'core' },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/feats')
  await page.getByRole('button', { name: 'Add feat', exact: true }).click()
  await page.getByRole('button', { name: 'Choose an ASI Feat' }).click()
  const picker = page.getByRole('dialog', { name: /Choose an ASI feat · Fighter · Level 6/ })
  await picker.locator('button[aria-pressed]').filter({ hasText: 'Magic Initiate' }).click()
  await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Configure: Magic Initiate' })
  const next = setup.getByRole('button', { name: 'Next', exact: true })
  await setup.getByRole('combobox').click()
  await expect(page.getByRole('option', { name: 'Wizard Spells' })).toBeDisabled()
  await expect(page.getByRole('option', { name: 'Druid Spells' })).toBeDisabled()
  await page.getByRole('option', { name: 'Cleric Spells' }).click()
  await next.click()
  await setup.getByRole('checkbox', { name: /^Sacred Flame/ }).check()
  await setup.getByRole('checkbox', { name: /^Thaumaturgy/ }).check()
  await next.click()
  await setup.getByRole('checkbox', { name: /^Bless/ }).check()
  await next.click()
  await setup.getByRole('button', { name: 'Charisma', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  await page.goto('/')
  await selectCharacterFromHome(page, character.name)
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(
    saved.feats.map(({ classLevel, options }) => [classLevel, options?.spellcastingAbility]),
  ).toEqual([
    [4, 'wis'],
    [6, 'cha'],
  ])
  await page.goto('/#/feats')
  const second = page
    .locator('[data-slot="feat-tile"]')
    .filter({ hasText: 'ASI · Fighter · Level 6' })
  await second.getByRole('button', { name: 'Remove Magic Initiate' }).click()
  await page
    .getByRole('alertdialog', { name: 'Remove Magic Initiate?' })
    .getByRole('button', { name: 'Remove feat', exact: true })
    .click()
  await save.click()
  await expect(save).toBeDisabled()
  const [removed] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(removed.feats).toEqual([saved.feats[0]])
  expect(removed.provenance.spells.bless).toBeUndefined()
})

test('reopening an older revised Human restores Versatile and only its own feat follows a species change', async ({
  page,
}) => {
  test.skip(!existsSync('data/spells/spells-xphb.json'), 'Configured 5etools data is required')
  const read = (path: string) => JSON.parse(readFileSync(`data/${path}.json`, 'utf8'))
  const path = 'class/class-fighter.json'
  const fighter = parseClassDocument(read('class/class-fighter'), path)
  const races = (
    parseRaces(read('races'), { deferResolutionErrors: true }) as GameData['races']
  ).filter(({ name, source }) => ['Human', 'Elf'].includes(name) && source === 'XPHB')
  const sage = (parseBackgrounds(read('backgrounds')) as GameData['backgrounds']).find(
    ({ name, source }) => name === 'Sage' && source === 'XPHB',
  )!
  const feats = parseFeats(read('feats')).filter(
    ({ name, source }) => ['Magic Initiate', 'Ritual Caster'].includes(name) && source === 'XPHB',
  )
  const picks = ['Druidcraft', 'Shillelagh', 'Goodberry', 'Fire Bolt', 'Mage Hand', 'Magic Missile']
  const spells = parseSpells(
    read('spells/spells-xphb').spell.filter(({ name }: { name: string }) => picks.includes(name)),
    { sourceLookup: read('generated/gendata-spell-source-lookup') },
  ) as GameData['spells']
  const base = makeCharacterFixture({
    name: 'Human Versatile Recovery',
    originSystem: '2024',
    raceSource: 'XPHB',
    raceSize: 'S',
    allowedSources: ['XPHB'],
    classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
  })
  const scholar = applyCharacterCommandResult(
    base,
    applyBackgroundSelectionCommand(base, base.provenance, sage, [], new Map()),
  )
  const character = characterPersistenceSchema.parse(
    applyCharacterCommandResult(
      scholar,
      editFeatOptionsCommand(
        scholar,
        scholar.provenance,
        { name: 'Magic Initiate', source: 'XPHB', fixedGrant: true, grantVariant: 'wizard' },
        {},
        {
          spellcastingClass: 'Wizard Spells',
          spellcastingAbility: 'int',
          spells: ['Fire Bolt|XPHB', 'Mage Hand|XPHB', 'Magic Missile|XPHB'],
        },
        spells,
      ),
    ),
  )
  expect(character.provenance.choices.some(({ id }) => id === 'race:human:feats:category:0')).toBe(
    false,
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'revised-human-versatile-recovery',
    characters: [character],
    gameData: {
      ...MINIMAL_GAME_DATA,
      races,
      feats,
      backgrounds: [sage],
      spells,
      classes: fighter.classes as Class5e[],
      classFeatures: fighter.classFeatures as ClassFeature[],
      sources: [
        { abbreviation: 'XPHB', name: 'Player’s Handbook (2024)', year: 2024, group: 'core' },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/build/race')
  await page.getByRole('button', { name: 'Choose Origin feat', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Choose a feat' })
  await expect(picker.getByText('Ritual Caster', { exact: true })).toHaveCount(0)
  await picker.locator('button[aria-pressed]').filter({ hasText: 'Magic Initiate' }).click()
  await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Configure: Magic Initiate' })
  const next = setup.getByRole('button', { name: 'Next', exact: true })
  await setup.getByRole('combobox').click()
  await expect(page.getByRole('option', { name: 'Wizard Spells' })).toBeDisabled()
  await page.getByRole('option', { name: 'Druid Spells' }).click()
  await next.click()
  await setup.getByRole('checkbox', { name: /^Druidcraft/ }).check()
  await setup.getByRole('checkbox', { name: /^Shillelagh/ }).check()
  await next.click()
  await setup.getByRole('checkbox', { name: /^Goodberry/ }).check()
  await next.click()
  await setup.getByRole('button', { name: 'Wisdom', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(setup).toBeHidden()
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  await page.goto('/')
  await selectCharacterFromHome(page, character.name)
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.raceSize).toBe('S')
  expect(saved.provenance.choices).toContainEqual(
    expect.objectContaining({
      id: 'race:human:feats:category:0',
      optionPool: ['category:O'],
      selectedRefs: [
        expect.objectContaining({
          name: 'Magic Initiate',
          source: 'XPHB',
          options: expect.objectContaining({ spellcastingClass: 'Druid Spells' }),
        }),
      ],
    }),
  )
  await page.goto('/#/build/race')
  await page.getByRole('button', { name: 'Elf', exact: true }).click()
  await save.click()
  await expect(save).toBeDisabled()
  const [changed] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(changed.race).toBe('Elf')
  expect(changed.provenance.choices.some(({ id }) => id === 'race:human:feats:category:0')).toBe(
    false,
  )
  expect(changed.provenance.spells.goodberry).toBeUndefined()
  expect(changed.fixedFeatOptions).toEqual(saved.fixedFeatOptions)
})

test('feat tiles align with different sources, tags and setup actions', async ({ page }, info) => {
  const fighterPath = 'resources/srd/data/class/class-fighter.json'
  const fighter = parseClassDocument(JSON.parse(readFileSync(fighterPath, 'utf8')), fighterPath)
  const skilled = JSON.parse(
    readFileSync('tests/fixtures/skilledFeatSources.json', 'utf8'),
  ) as Feat5e[]
  const classic = skilled.find((feat) => feat.source === 'PHB')!
  const pending = {
    ...classic,
    name: 'Workshop Training Fixture',
    source: 'TCE',
    reprintedAs: undefined,
  }
  const draft = makeCharacterFixture({
    name: 'Mixed Feat Cards',
    allowedSources: ['PHB', 'TCE'],
    classProgression: [{ name: 'Fighter', source: 'PHB', levels: 4 }],
  })
  const ordinary = applyCharacterCommandResult(
    draft,
    replaceFeatSelectionsCommand(draft, draft.provenance, [
      { ...classic, className: 'Fighter', classSource: 'PHB', classLevel: 4 },
    ]),
  )
  const bonus = applyCharacterCommandResult(
    ordinary,
    replaceBonusFeatSelectionsCommand(ordinary, ordinary.provenance, [
      pending,
      ...fillerFeats.slice(0, 4),
    ]),
  )
  const character = characterPersistenceSchema.parse(
    applyCharacterCommandResult(
      bonus,
      editFeatOptionsCommand(
        bonus,
        bonus.provenance,
        { ...classic, selectionKind: 'ordinary' },
        {},
        {
          skills: ['Arcana', 'History', 'Nature'],
        },
      ),
    ),
  )
  await page.setViewportSize({ width: 1920, height: 950 })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-feat-card-alignment',
    gameData: {
      ...FEAT_GAME_DATA,
      feats: [...FEAT_GAME_DATA.feats, classic, pending],
      classes: fighter.classes as Class5e[],
      classFeatures: fighter.classFeatures as ClassFeature[],
    },
    characters: [character],
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/feats')

  const tiles = page.locator('[data-slot="feat-tile"]')
  await expect(tiles).toHaveCount(6)
  await expect(tiles.nth(0).getByRole('button', { name: 'Select Skilled' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByRole('heading', { name: 'Skilled', exact: true })).toHaveCount(2)
  await expect(tiles.nth(0).getByRole('button', { name: 'Edit feat options' })).toBeVisible()
  await expect(tiles.nth(0).getByRole('button', { name: 'Change Skilled' })).toBeVisible()
  await expect(tiles.nth(1).getByRole('button', { name: 'Complete setup' })).toBeVisible()
  await expect(tiles.nth(2).getByRole('button', { name: /setup/i })).toHaveCount(0)
  const bounds = await tiles.evaluateAll((cards) =>
    cards.map((card) => {
      const { x, y, height } = card.getBoundingClientRect()
      return { x, y, height }
    }),
  )
  expect(new Set(bounds.map(({ height }) => height)).size).toBe(1)
  expect(bounds[0].y).toBe(bounds[1].y)
  expect(bounds[0].x).toBeLessThan(bounds[1].x)
  const view = page.getByRole('tablist', { name: 'Feat view' })
  expect(bounds[0].x).toBeCloseTo((await view.boundingBox())!.x, 0)
  await page.screenshot({ path: info.outputPath('feat-card-alignment.png') })

  const widthWithMultipleFeats = (await tiles.first().boundingBox())!.width
  await view.getByRole('tab', { name: /^Character/ }).click()
  await expect(tiles).toHaveCount(1)
  const single = (await tiles.first().boundingBox())!
  expect(single.x).toBeCloseTo(bounds[0].x, 0)
  expect(single.width).toBeCloseTo(widthWithMultipleFeats, 0)
})
