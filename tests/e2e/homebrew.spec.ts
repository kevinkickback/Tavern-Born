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

test('manages one persistent homebrew library from Settings and Rules', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 700 })
  await page.goto('/')
  const { character, gameData } = homebrewCharacterFixture()
  await seedAppState(page, {
    sourcePath: 'homebrew-settings-test',
    characters: [character],
    activeCharacterId: character.id,
    gameData,
  })
  await page.evaluate(() => history.replaceState(null, '', '#/settings?section=data'))
  await page.reload()
  const panel = page.getByRole('region', { name: 'Homebrew', exact: true })
  const importButton = panel.getByRole('button', { name: 'Import JSON pack' })
  const preview = page.getByRole('dialog', { name: 'Preview homebrew pack' })
  const list = panel.getByRole('list', { name: 'Installed homebrew packs' })
  async function choose(document: string, button = importButton, filename = 'oakfield.json') {
    await chooseJson(page, button, document, filename)
  }

  await choose('{ invalid')
  await expect(panel.getByRole('alert')).toContainText('Expected a valid JSON document')
  await expect(panel.getByText('No homebrew packs installed.')).toBeVisible()
  await choose(JSON.stringify(optionsPack))
  await expect(preview).toContainText('Oakfield Workshop')
  await expect(preview).toContainText('1 spell')
  await expect(preview).toContainText('1 item')
  await expect(preview).toContainText('1 feat')
  await expect(preview).toContainText('1 subclass')
  await expect(preview.getByRole('list', { name: 'Pack contents' })).toContainText(
    'Cinder Signal · OakfieldWorkshop',
  )
  await preview.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(importButton).toBeFocused()
  await expect(list).toHaveCount(0)

  await choose(JSON.stringify(optionsPack))
  await preview.getByRole('button', { name: 'Install available content', exact: true }).click()
  await expect(list).toContainText('Oakfield Workshop')
  await page.reload()
  await expect(list).toContainText('Oakfield Workshop')
  const downloaded = page.waitForEvent('download')
  await list.getByRole('button', { name: 'Export Oakfield Workshop' }).click()
  const exported = await downloaded
  expect(exported.suggestedFilename()).toBe('oakfield.json')
  const downloadedPath = await exported.path()
  expect(await readFile(downloadedPath, 'utf8')).toBe(JSON.stringify(optionsPack))
  await choose(JSON.stringify(homebrewPackFixture))
  await expect(panel.getByRole('alert')).toContainText(
    'Source OakfieldWorkshop is reserved or already in use.',
  )
  await expect(list.getByRole('listitem')).toHaveCount(1)

  async function openCharacter() {
    await page.goto('/#/')
    await openCharacterFromHome(page, character.name)
  }
  await openCharacter()
  await page.getByRole('button', { name: 'Rules', exact: true }).click()
  await page.getByRole('link', { name: 'Additional Content', exact: true }).click()
  const tabs = page.getByRole('tablist', { name: 'Additional Content' })
  const officialTab = tabs.getByRole('tab', { name: 'Official Sources' })
  const homebrewTab = tabs.getByRole('tab', { name: 'Homebrew' })
  await expect(officialTab).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: /Oakfield Workshop/ })).toHaveCount(0)
  await homebrewTab.click()
  await expect(importButton).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Update|Remove Oakfield/ })).toHaveCount(0)
  const source = page
    .getByRole('region', { name: 'Homebrew sources for this character' })
    .getByRole('button', { name: /Oakfield Workshop/ })
  await expect(source).toHaveAttribute('aria-pressed', 'false')
  await source.click()
  await expect(source).toHaveAttribute('aria-pressed', 'true')
  await officialTab.click()
  await page.getByRole('button', { name: 'None', exact: true }).click()
  await homebrewTab.click()
  await expect(source).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await page
    .getByRole('region', { name: 'Level 3 options' })
    .getByRole('button', { name: 'Choose subclass', exact: true })
    .click()
  const subclassPicker = page.getByRole('dialog')
  await subclassPicker.getByRole('button', { name: /^Gallery of Mirrors/ }).click()
  await subclassPicker.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Gallery of Mirrors', exact: true })).toBeVisible()
  await expect(page.getByText('You may open a portal through a mirror.')).toBeVisible()

  await page.goto('/#/feats')
  await page.getByRole('button', { name: 'Add bonus feats', exact: true }).click()
  const bonusPicker = page.getByRole('dialog', { name: 'Add bonus feats' })
  await bonusPicker.locator('button[aria-pressed]').filter({ hasText: 'Workshop Lore' }).click()
  await bonusPicker.getByRole('button', { name: 'Confirm', exact: true }).click()
  const featSetup = page.getByRole('dialog', { name: 'Configure: Workshop Lore' })
  await expect(featSetup.getByText('Choose 1 ability from INT, WIS (+2)')).toBeVisible()
  await featSetup.getByRole('button', { name: 'Intelligence', exact: true }).click()
  await featSetup.getByRole('button', { name: 'Finish', exact: true }).click()
  await expect(featSetup).toBeHidden()

  async function expectIntelligence(score: number) {
    await page.goto('/#/build/ability-scores')
    await expect(
      page
        .getByRole('button', { name: 'Show intelligence details' })
        .getByText(`Total ${score}`, { exact: true }),
    ).toBeVisible()
  }
  await expectIntelligence(12)
  await page.goto('/#/sources?view=homebrew')
  await source.click()
  await expect(source).toHaveAttribute('aria-pressed', 'false')
  await expectIntelligence(10)
  await page.goto('/#/sources?view=homebrew')
  await source.click()
  await expectIntelligence(12)
  const saveCharacter = page.getByRole('button', { name: 'Save character', exact: true })
  await saveCharacter.click()
  await expect(saveCharacter).toBeDisabled()

  await page.goto('/#/settings?section=data')
  const update = panel.getByRole('button', { name: 'Update Oakfield Workshop' })
  const revised = structuredClone(optionsPack)
  revised._meta.sources[0].version = '2.0'
  revised.item[0].name = 'Reinforced Canvas Wrap'
  await choose(JSON.stringify(revised).replace(/OakfieldWorkshop/g, 'OtherWorkshop'), update)
  await expect(panel.getByRole('alert')).toContainText('same source IDs')
  await choose(JSON.stringify(revised), update, 'oakfield-v2.json')
  await expect(preview).toContainText('Reinforced Canvas Wrap')
  await preview.getByRole('button', { name: 'Apply pack update' }).click()
  await expect(list).toContainText('oakfield-v2.json')
  await page.reload()
  await openCharacter()
  await expectIntelligence(12)
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  await expect(
    page
      .getByRole('region', { name: 'Level 3 options' })
      .getByText('Gallery of Mirrors', { exact: true }),
  ).toBeVisible()
  await page.goto('/#/sources?view=homebrew')
  await expect(source).toHaveAttribute('aria-pressed', 'true')
  await page.goto('/#/settings?section=data')
  await expect(list).toContainText('v2.0')

  await page.goto('/#/compendium')
  const search = page.getByRole('searchbox', { name: 'Search compendium' })
  await search.fill('Canvas Wrap')
  await expect(page.getByRole('button').filter({ hasText: 'Reinforced Canvas Wrap' })).toBeVisible()
  await search.fill('Cinder Signal')
  await expect(page.getByRole('button').filter({ hasText: 'Cinder Signal' })).toBeVisible()

  await page.goto('/#/settings?section=data')
  const remove = panel.getByRole('button', { name: 'Remove Oakfield Workshop' })
  const confirmation = page.getByRole('alertdialog', { name: 'Remove Oakfield Workshop?' })
  await remove.click()
  await confirmation.getByRole('button', { name: 'Keep pack' }).click()
  await expect(list).toContainText('Oakfield Workshop')
  await remove.click()
  await confirmation.getByRole('button', { name: 'Remove pack' }).click()
  await expect(panel.getByText('No homebrew packs installed.')).toBeVisible()
  await page.goto('/#/sources?view=homebrew')
  await expect(page.getByText('No homebrew sources available')).toBeVisible()
  await expectIntelligence(10)
  await page.goto('/#/settings?section=data')
  await page.reload()
  await expect(panel.getByText('No homebrew packs installed.')).toBeVisible()
  await page.goto('/#/compendium')
  await search.fill('Canvas Wrap')
  await expect(page.getByRole('button').filter({ hasText: 'Canvas Wrap' })).toHaveCount(0)

  await page.goto('/#/settings?section=data')
  await choose(JSON.stringify({ _meta: optionsPack._meta, feat: optionsPack.feat }))
  await preview.getByRole('button', { name: 'Install available content', exact: true }).click()
  await expect(list.getByText('Character options', { exact: true })).toBeVisible()
  await openCharacter()
  await expectIntelligence(12)
})

test('restores a transferred homebrew feat after installing its exact pack in a fresh profile', async ({
  browser,
  page,
}) => {
  const { character, gameData } = homebrewCharacterFixture()
  const feat = optionsPack.feat[0]
  const selected = {
    ...character,
    allowedSources: [homebrewSource],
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
  const document = JSON.stringify(optionsPack)
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'homebrew-transfer-source',
    gameData,
    characters: [selected],
  })
  await page.evaluate(() => history.replaceState(null, '', '#/settings?section=data'))
  await page.reload()
  const panel = page.getByRole('region', { name: 'Homebrew', exact: true })
  await chooseJson(page, panel.getByRole('button', { name: 'Import JSON pack' }), document)
  await page.getByRole('button', { name: 'Install available content', exact: true }).click()
  const downloaded = page.waitForEvent('download')
  await panel.getByRole('button', { name: 'Export Oakfield Workshop' }).click()
  const packPath = await (await downloaded).path()

  await page.goto('/#/')
  const characterDownloaded = page.waitForEvent('download')
  await page
    .getByRole('button', { name: `Export ${character.name}`, exact: true })
    .click({ force: true })
  const characterPath = await (await characterDownloaded).path()
  const destination = await browser.newPage()
  try {
    await destination.goto('/')
    await seedAppState(destination, {
      sourcePath: 'homebrew-transfer-target',
      gameData,
      characters: [],
    })
    await destination.reload()
    await chooseJson(
      destination,
      destination.getByRole('button', { name: 'Import', exact: true }),
      await readFile(characterPath, 'utf8'),
      'homebrew-hero.tbc',
    )
    const report = destination.getByRole('dialog')
    await expect(report).toContainText('Missing OakfieldWorkshop')
    await report.getByRole('button', { name: 'Done', exact: true }).click()
    await destination.goto('/#/settings?section=data')
    const destinationPanel = destination.getByRole('region', { name: 'Homebrew', exact: true })
    await expect(destinationPanel).toContainText('No homebrew packs installed.')
    await chooseJson(
      destination,
      destinationPanel.getByRole('button', { name: 'Import JSON pack' }),
      await readFile(packPath, 'utf8'),
    )
    await destination
      .getByRole('button', { name: 'Install available content', exact: true })
      .click()
    await expect(
      destinationPanel.getByRole('list', { name: 'Installed homebrew packs' }),
    ).toContainText('Oakfield Workshop')
    await destination.goto('/#/')
    await openCharacterFromHome(destination, character.name)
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
