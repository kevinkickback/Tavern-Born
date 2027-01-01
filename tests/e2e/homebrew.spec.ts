import { readFile } from 'node:fs/promises'
import { expect, type Locator, type Page, test } from '@playwright/test'
import { applyFeatGrant } from '../../src/lib/provenance/applyFeatAndOptionalFeatureGrants'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import {
  makeClassFixture,
  makeGameDataFixture,
  makeRaceFixture,
  makeSpellFixture,
} from '../fixtures/gameDataFixtures'
import { homebrewPackFixture, homebrewSource } from '../fixtures/homebrewPackFixture'
import { openCharacterFromHome, seedAppState } from './helpers/startup'

function homebrewCharacterFixture() {
  const character = makeCharacterFixture({
    originSystem: '2024',
    raceSource: 'XPHB',
    backgroundSource: 'XPHB',
    classProgression: [{ name: 'Wizard', source: 'XPHB', levels: 3 }],
    allowedSources: [],
    variantRules: { abilityScoreMethod: 'custom' },
  })
  const gameData = makeGameDataFixture({
    classes: [
      makeClassFixture({
        source: 'XPHB',
        classFeatureRefs: [
          {
            ref: 'Wizard Subclass|Wizard|XPHB|3',
            name: 'Wizard Subclass',
            className: 'Wizard',
            gainSubclassFeature: true,
          },
        ],
      }),
    ],
    races: [makeRaceFixture({ source: 'XPHB' })],
    backgrounds: [{ name: character.background, source: 'XPHB', edition: 'one' }],
    spells: [makeSpellFixture({ source: 'XPHB' })],
    itemTypes: [{ abbreviation: 'G', source: 'XPHB', name: 'Adventuring Gear' }],
    sources: [{ abbreviation: 'XPHB', group: 'core', name: 'Player’s Handbook' }],
  })
  return { character, gameData }
}

const optionsPack = {
  ...homebrewPackFixture,
  feat: [
    {
      name: 'Workshop Lore',
      source: homebrewSource,
      category: 'G',
      ability: [{ choose: { from: ['int', 'wis'], amount: 2 } }],
      entries: ['Increase Intelligence or Wisdom by 2.'],
    },
  ],
  subclass: [
    {
      name: 'Gallery of Mirrors',
      shortName: 'Mirrors',
      source: homebrewSource,
      className: 'Wizard',
      classSource: 'XPHB',
      subclassFeatures: [`Mirror Gate|Wizard|XPHB|Mirrors|${homebrewSource}|3`],
    },
  ],
  subclassFeature: [
    {
      name: 'Mirror Gate',
      source: homebrewSource,
      className: 'Wizard',
      classSource: 'XPHB',
      subclassShortName: 'Mirrors',
      subclassSource: homebrewSource,
      level: 3,
      entries: ['You may open a portal through a mirror.'],
    },
  ],
}

async function chooseJson(
  page: Page,
  button: Locator,
  document: string,
  filename = 'oakfield.json',
) {
  const picked = page.waitForEvent('filechooser')
  await button.click()
  await (await picked).setFiles({
    name: filename,
    mimeType: 'application/json',
    buffer: Buffer.from(document),
  })
}

test('selected species export retains its local spell pool and guards deletion until the owner is removed', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 })
  const spells = [
    { ...homebrewPackFixture.spell[0], level: 0 },
    { ...homebrewPackFixture.spell[0], name: 'Other Spark', level: 0 },
  ]
  const race = {
    name: 'Signalfolk',
    source: homebrewSource,
    size: ['M'],
    speed: 30,
    entries: ['Signal traits.'],
    additionalSpells: [{ ability: 'int', known: { 1: [{ choose: 'level=0|class=Wizard' }] } }],
  }
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'semantic-homebrew-dependencies',
    characters: [],
    gameData: makeGameDataFixture({
      classes: [makeClassFixture({ source: 'XPHB' })],
      sources: [{ abbreviation: 'XPHB', name: 'Core', group: 'core' }],
      itemTypes: [{ abbreviation: 'G', source: 'XPHB', name: 'Adventuring Gear' }],
    }),
  })
  await page.goto('/#/homebrew/library')
  await page.reload()
  const library = page.getByRole('region', { name: 'My homebrew' })
  await chooseJson(
    page,
    library.getByRole('button', { name: 'Import', exact: true }),
    JSON.stringify({ ...homebrewPackFixture, spell: spells, race: [race] }),
  )
  const importing = page.getByRole('dialog', { name: 'Review homebrew import' })
  await importing.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(importing).toBeHidden()
  await library.getByRole('tab', { name: 'Individual Entries', exact: true }).click()
  const entries = library.getByRole('list', { name: 'Homebrew entries' })
  const species = entries
    .getByRole('listitem')
    .filter({ has: page.locator('[data-entry-name]', { hasText: /^Signalfolk$/ }) })
  const spell = entries
    .getByRole('listitem')
    .filter({ has: page.locator('[data-entry-name]', { hasText: /^Cinder Signal$/ }) })
  await spell.getByRole('button', { name: 'Delete Cinder Signal', exact: true }).click()
  const deleting = page.getByRole('alertdialog', { name: 'Delete this entry?', exact: true })
  await expect(deleting).toContainText('Signalfolk')
  await expect(deleting.getByRole('button', { name: 'Delete entry', exact: true })).toBeDisabled()
  await deleting.getByRole('button', { name: 'Keep entry', exact: true }).click()
  const downloading = page.waitForEvent('download')
  await species.getByRole('button', { name: 'Export entry Signalfolk', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Export Signalfolk', exact: true })
    .getByRole('button', { name: 'Export saved versions', exact: true })
    .click()
  const output = JSON.parse(await readFile((await (await downloading).path())!, 'utf8'))
  expect(output.race).toEqual([race])
  expect(output.spell).toEqual(spells)
  await species.getByRole('button', { name: 'Delete Signalfolk', exact: true }).click()
  await deleting.getByRole('button', { name: 'Delete entry', exact: true }).click()
  await expect(deleting).toBeHidden()
  await spell.getByRole('button', { name: 'Delete Cinder Signal', exact: true }).click()
  await expect(deleting.getByRole('button', { name: 'Delete entry', exact: true })).toBeEnabled()
  await deleting.getByRole('button', { name: 'Delete entry', exact: true }).click()
  await expect(deleting).toBeHidden()
  await page.reload()
  await expect(entries).not.toContainText('Signalfolk')
  await expect(entries).not.toContainText('Cinder Signal')
  await expect(entries).toContainText('Other Spark')
})

test('migrates an unsafe legacy original and downloads exact bytes while rejecting rounded wrapped imports', async ({
  page,
}) => {
  await page.goto('/')
  await seedAppState(page, { sourcePath: 'unsafe-original', currentCache: true, characters: [] })
  const document = JSON.stringify(
    {
      _meta: homebrewPackFixture._meta,
      spell: [{ ...homebrewPackFixture.spell[0], opaque: 'RAW_NUMBER' }],
    },
    null,
    2,
  ).replace('"RAW_NUMBER"', '1000000000000000100')
  await page.evaluate(
    async ({ document, source }) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('keyval-store')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('keyval', 'readwrite')
          tx.objectStore('keyval').put(
            {
              version: 2,
              revision: 'legacy-unsafe',
              packs: [
                {
                  id: 'unsafe-legacy',
                  filename: 'exact-original.json',
                  document,
                  sources: [{ id: source, name: 'Oakfield Workshop', version: '1.0.0' }],
                },
              ],
            },
            'tb:homebrew-library',
          )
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
    },
    { document, source: homebrewSource },
  )
  await page.evaluate(() => history.replaceState(null, '', '#/homebrew/library'))
  await page.reload()
  const library = page.getByRole('region', { name: 'My homebrew' })
  await library.getByRole('tab', { name: 'Content Packs', exact: true }).click()
  const packs = library.getByRole('list', { name: 'Homebrew content packs' })
  await expect(packs.getByRole('listitem')).toHaveCount(1)
  const wrapped = `{"_tavernBornBundle":{"version":1,"name":"Rounded copy","description":""},"documents":[${document}]}`
  await chooseJson(page, library.getByRole('button', { name: 'Import', exact: true }), wrapped)
  await expect(library.getByRole('alert')).toContainText('numeric values that cannot be preserved')
  await expect(packs.getByRole('listitem')).toHaveCount(1)
  await packs.getByRole('button', { name: /Export content pack/ }).click()
  const exportDialog = page.getByRole('dialog', { name: /^Export / })
  const download = page.waitForEvent('download')
  await exportDialog.getByRole('button', { name: 'Export original import', exact: true }).click()
  expect(await readFile((await (await download).path())!, 'utf8')).toBe(document)
  await page.reload()
  await expect(packs.getByRole('listitem')).toHaveCount(1)
})

test('manages content packs only in My homebrew, with exact character opt-in and reversible benefits', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 950 })
  await page.goto('/')
  const { character, gameData } = homebrewCharacterFixture()
  await seedAppState(page, {
    sourcePath: 'homebrew-pack-management',
    characters: [character],
    activeCharacterId: character.id,
    gameData,
  })
  await page.evaluate(() => history.replaceState(null, '', '#/settings?section=data'))
  await page.reload()
  await expect(
    page.getByRole('region', { name: 'Homebrew source files', exact: true }),
  ).toHaveCount(0)
  await page.goto('/#/homebrew/library')
  const library = page.getByRole('region', { name: 'My homebrew' })
  await expect(library.getByRole('button', { name: 'Source files', exact: true })).toHaveCount(0)
  const importButton = library.getByRole('button', { name: 'Import', exact: true })
  const review = page.getByRole('dialog', { name: 'Review homebrew import' })
  await chooseJson(page, importButton, '{ invalid')
  await expect(library.getByRole('alert')).toContainText('Expected a valid JSON document')
  await chooseJson(page, importButton, JSON.stringify(optionsPack))
  await expect(review.getByRole('list', { name: 'Content pack contents' })).toContainText(
    'Cinder Signal',
  )
  await review.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(importButton).toBeFocused()
  await chooseJson(page, importButton, JSON.stringify(optionsPack))
  await review.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(review).toBeHidden()
  const packs = library.getByRole('list', { name: 'Homebrew content packs' })
  await expect(packs.getByRole('listitem')).toHaveCount(1)
  await page.reload()
  await expect(packs).toContainText('Oakfield Workshop')
  await chooseJson(page, importButton, JSON.stringify(optionsPack))
  await expect(review).toContainText('0 new entries')
  await review.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(packs.getByRole('listitem')).toHaveCount(1)
  await page.goto('/#/')
  await openCharacterFromHome(page, character.name)
  await page.goto('/#/sources?view=homebrew')
  const pack = page
    .getByRole('region', { name: 'Homebrew content packs for this character' })
    .getByRole('button', { name: /Oakfield Workshop/ })
  await expect(pack).toHaveAttribute('aria-pressed', 'false')
  await pack.click()
  await expect(pack).toHaveAttribute('aria-pressed', 'true')
  await page.goto('/#/feats')
  await page.getByRole('button', { name: 'Add bonus feats', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Add bonus feats' })
  await picker.locator('button[aria-pressed]').filter({ hasText: 'Workshop Lore' }).click()
  await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Configure: Workshop Lore' })
  await setup.getByRole('button', { name: 'Intelligence', exact: true }).click()
  await setup.getByRole('button', { name: 'Finish', exact: true }).click()
  const expectIntelligence = async (score: number) => {
    await page.goto('/#/build/ability-scores')
    await expect(
      page
        .getByRole('button', { name: 'Show intelligence details' })
        .getByText(`Total ${score}`, { exact: true }),
    ).toBeVisible()
  }
  await expectIntelligence(12)
  await page.goto('/#/sources?view=homebrew')
  await pack.click()
  await expectIntelligence(10)
  await page.goto('/#/sources?view=homebrew')
  await pack.click()
  await expectIntelligence(12)
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await page.goto('/#/homebrew/library')
  const changed = structuredClone(optionsPack)
  changed.spell[0].entries = ['Updated rules text without changing the printing.']
  await chooseJson(page, importButton, JSON.stringify(changed))
  await review.getByRole('checkbox').check()
  await review.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(review).toBeHidden()
  await expect(packs.getByRole('listitem')).toHaveCount(1)
  await packs
    .getByRole('button', { name: 'Delete content pack Oakfield Workshop', exact: true })
    .click()
  const confirmation = page.getByRole('alertdialog')
  await confirmation.getByRole('checkbox').check()
  await confirmation
    .getByRole('button', { name: 'Delete content pack and entries', exact: true })
    .click()
  await expect(confirmation).toBeHidden()
  await expectIntelligence(10)
  await page.goto('/#/homebrew/library')
  await library.getByRole('tab', { name: 'Individual Entries', exact: true }).click()
  await expect(
    library.getByRole('list', { name: 'Homebrew entries' }).getByRole('listitem'),
  ).toHaveCount(0)
})

test('transfers a stable content pack identity and restores the character’s exact pack activation in a fresh profile', async ({
  browser,
  page,
}) => {
  const { character, gameData } = homebrewCharacterFixture()
  const feat = optionsPack.feat[0]
  const selected = {
    ...character,
    allowedSources: [],
    specialFeats: [
      {
        id: 'bonus:workshop-lore',
        name: feat.name,
        source: feat.source,
        description: '',
        options: { abilityScore: 'int', deriveAbilityFromHomebrew: true as const },
      },
    ],
    provenance: applyFeatGrant(character.provenance, feat.name, feat.source, true, 'bonus'),
  }
  await page.goto('/')
  await seedAppState(page, { sourcePath: 'stable-pack-export', gameData, characters: [selected] })
  await page.evaluate(() => history.replaceState(null, '', '#/homebrew/library'))
  await page.reload()
  const library = page.getByRole('region', { name: 'My homebrew' })
  await chooseJson(
    page,
    library.getByRole('button', { name: 'Import', exact: true }),
    JSON.stringify(optionsPack),
  )
  await page
    .getByRole('dialog', { name: 'Review homebrew import' })
    .getByRole('button', { name: 'Import', exact: true })
    .click()
  const download = page.waitForEvent('download')
  await library
    .getByRole('button', { name: 'Export content pack Oakfield Workshop', exact: true })
    .click()
  await page
    .getByRole('dialog', { name: 'Export Oakfield Workshop' })
    .getByRole('button', { name: 'Export saved versions' })
    .click()
  const packText = await readFile((await (await download).path())!, 'utf8')
  const packId = JSON.parse(packText)._tavernBorn.bundle.id as string
  expect(JSON.parse(packText)._tavernBorn.bundle.version).toBe(2)
  await page.goto('/#/')
  await openCharacterFromHome(page, character.name)
  await page.goto('/#/sources?view=homebrew')
  await page
    .getByRole('region', { name: 'Homebrew content packs for this character' })
    .getByRole('button', { name: /Oakfield Workshop/ })
    .click()
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await page.goto('/#/')
  const characterDownload = page.waitForEvent('download')
  await page
    .getByRole('button', { name: `Export ${character.name}`, exact: true })
    .click({ force: true })
  const characterText = await readFile((await (await characterDownload).path())!, 'utf8')
  expect(characterText).toContain(`HB-BUNDLE:${packId}`.toUpperCase())
  const destination = await browser.newPage()
  try {
    await destination.goto('/')
    await seedAppState(destination, { sourcePath: 'stable-pack-import', gameData, characters: [] })
    await destination.reload()
    await chooseJson(
      destination,
      destination.getByRole('button', { name: 'Import', exact: true }),
      characterText,
      'hero.tbc',
    )
    const report = destination.getByRole('dialog')
    await expect(report).toContainText('Missing OakfieldWorkshop')
    await report.getByRole('button', { name: 'Done', exact: true }).click()
    await destination.goto('/#/homebrew/library')
    const target = destination.getByRole('region', { name: 'My homebrew' })
    await chooseJson(
      destination,
      target.getByRole('button', { name: 'Import', exact: true }),
      packText,
    )
    await destination
      .getByRole('dialog', { name: 'Review homebrew import' })
      .getByRole('button', { name: 'Import', exact: true })
      .click()
    await expect(destination.getByRole('dialog', { name: 'Review homebrew import' })).toBeHidden()
    await expect(target.getByRole('tab', { name: 'Content Packs', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(target.getByRole('list', { name: 'Homebrew content packs' })).toContainText(
      'Oakfield Workshop',
    )
    await destination
      .getByRole('navigation', { name: 'Primary workspaces' })
      .getByRole('button', { name: 'Characters', exact: true })
      .click()
    await openCharacterFromHome(destination, character.name)
    await destination.goto('/#/sources?view=homebrew')
    await expect(
      destination
        .getByRole('region', { name: 'Homebrew content packs for this character' })
        .getByRole('button', { name: /Oakfield Workshop/ }),
    ).toHaveAttribute('aria-pressed', 'true')
    await destination.goto('/#/build/ability-scores')
    await expect(
      destination
        .getByRole('button', { name: 'Show intelligence details' })
        .getByText('Total 12', { exact: true }),
    ).toBeVisible()
  } finally {
    await destination.close()
  }
})
