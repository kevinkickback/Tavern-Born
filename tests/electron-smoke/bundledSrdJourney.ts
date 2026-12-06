import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { PDFDocument } from '@cantoo/pdf-lib'
import { _electron as electron, expect, type Locator, type Page, test } from '@playwright/test'
import { characterPersistenceSchema } from '../../src/types/characterSchema'
import { readPersistedCharacters } from '../e2e/helpers/startup'

const HAS_DEVELOPMENT_SRD = existsSync(resolve('resources/srd/manifest.json'))

interface CharacterOptions {
  name: string
  ruleset: RegExp
  race: RegExp
  className: RegExp
  background: RegExp
  revised?: boolean
  sourcePreset?: 'Standard'
  enableSourcebook?: RegExp
  chooseRaceDetails?: (dialog: Locator) => Promise<void>
  chooseBackgroundDetails?: (dialog: Locator) => Promise<void>
  backgroundLanguages?: string[]
}

async function expectDialogFitsWindow(dialog: Locator) {
  await expect(dialog).toBeVisible()
  await expect
    .poll(() =>
      dialog.evaluate((element) => {
        const { top, bottom } = element.getBoundingClientRect()
        const rootFontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
        const controls = (
          navigator as Navigator & {
            windowControlsOverlay?: { visible: boolean; getTitlebarAreaRect: () => DOMRect }
          }
        ).windowControlsOverlay
        const titleBarBottom = Math.max(
          rootFontSize * 2,
          controls?.visible ? controls.getTitlebarAreaRect().bottom : 0,
        )
        return {
          clearsTitleBar: top > titleBarBottom,
          fitsWindow: bottom <= window.innerHeight + 1,
        }
      }),
    )
    .toEqual({ clearsTitleBar: true, fitsWindow: true })
}

async function createCharacter(page: Page, options: CharacterOptions) {
  await page.getByRole('button', { name: 'Create character' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Create new character' })
  await dialog.getByLabel('Character Name').fill(options.name)
  await dialog.getByRole('button', { name: 'Next' }).click()
  await dialog.getByRole('button', { name: options.ruleset }).click()
  await dialog.getByRole('button', { name: 'Next' }).click()
  await expect(dialog.getByRole('heading', { name: 'Choose sourcebooks' })).toBeVisible()
  if (options.sourcePreset) {
    await dialog.getByRole('button', { name: options.sourcePreset, exact: true }).click()
  }
  if (options.enableSourcebook)
    await dialog.getByRole('button', { name: options.enableSourcebook }).click()
  await dialog.getByRole('button', { name: 'Next' }).click()
  await dialog.getByRole('button', { name: options.race }).click()
  await options.chooseRaceDetails?.(dialog)
  await dialog.getByRole('button', { name: 'Next' }).click()
  await dialog.getByRole('button', { name: options.className }).click()

  const classSkills = dialog.getByRole('combobox', { name: /^Skill Proficiency · Fighter/ })
  for (const [slot, skill] of ['Perception', 'Animal Handling'].entries()) {
    await classSkills.nth(slot).click()
    await page.getByRole('option', { name: skill, exact: true }).click()
  }
  const style = dialog.getByRole('button', { name: /^Choose Fighting Style/ })
  if (await style.isVisible()) {
    await style.click()
    const styles = page
      .getByRole('dialog')
      .filter({ has: page.getByText('Defense', { exact: true }) })
      .last()
    await styles
      .getByRole('button')
      .filter({ has: page.getByText('Defense', { exact: true }) })
      .click()
    await styles.getByRole('button', { name: 'Confirm', exact: true }).click()
  }
  if (options.revised) {
    await dialog.getByRole('button', { name: 'Choose Weapon Mastery' }).click()
    const mastery = page.getByRole('dialog', { name: 'Choose weapons for Weapon Mastery' })
    for (const weapon of ['Greatsword', 'Longsword', 'Longbow']) {
      await mastery.getByRole('textbox', { name: /Search/ }).fill(weapon)
      await mastery
        .getByRole('button')
        .filter({ has: page.getByText(weapon, { exact: true }) })
        .click()
    }
    await mastery.getByRole('button', { name: 'Confirm', exact: true }).click()
  }
  await expect(dialog.getByRole('button', { name: /^Use package / })).toHaveCount(0)
  if (!options.revised) {
    const weaponChoice = dialog.getByRole('combobox', {
      name: /Choose martial weapons, starting equipment choice 2/,
    })
    await weaponChoice.click()
    await page.getByRole('option', { name: 'Longsword', exact: true }).click()
    await expect(weaponChoice).toHaveText('Longsword')
  }
  await dialog.getByRole('button', { name: 'Next' }).click()
  await dialog.getByRole('button', { name: options.background }).click()

  for (const [slot, language] of (
    options.backgroundLanguages ?? ['Dwarvish', 'Elvish']
  ).entries()) {
    await dialog
      .getByRole('combobox', { name: /^Language Proficiency ·/ })
      .nth(slot)
      .click()
    await page.getByRole('option', { name: language, exact: true }).click()
  }
  if (options.revised) {
    await dialog.getByRole('combobox', { name: 'Background ability bonus +2' }).click()
    await page.getByRole('option', { name: 'STR', exact: true }).click()
    await dialog.getByRole('combobox', { name: 'Background ability bonus +1' }).click()
    await page.getByRole('option', { name: 'CON', exact: true }).click()
    const tool = dialog.getByRole('combobox', { name: /^Tool Proficiency ·/ })
    await tool.click()
    await page.getByRole('option', { name: 'Dice Set', exact: true }).click()
    if (options.chooseBackgroundDetails) {
      await options.chooseBackgroundDetails(dialog)
    } else {
      await dialog.getByRole('combobox', { name: 'Background starting equipment choice 1' }).click()
      await page.getByRole('option', { name: '50 gp', exact: true }).click()
    }
  } else if (options.chooseBackgroundDetails) {
    await options.chooseBackgroundDetails(dialog)
  } else {
    const symbol = dialog.getByRole('combobox', { name: /Choose holy symbol/ })
    await symbol.click()
    await page.getByRole('option', { name: 'Amulet', exact: true }).click()
    await expect(dialog.getByRole('combobox', { name: /Choose holy symbol/ })).toHaveText('Amulet')
    await dialog.getByRole('combobox', { name: 'Background starting equipment choice 2' }).click()
    await page.getByRole('option', { name: /^prayer wheel$/i }).click()
  }
  await dialog.getByRole('button', { name: 'Next' }).click()
  await dialog.getByRole('tab', { name: 'Standard Array' }).click()
  await dialog.getByRole('button', { name: 'Next' }).click()
  await expect(dialog.getByText(options.name)).toBeVisible()
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toBeHidden()
}

async function openCharacter(page: Page, name: string) {
  const cardTitle = page.locator('h3').filter({ hasText: name }).first()
  await expect(cardTitle).toBeVisible()
  await cardTitle.click()
  await expect(page.getByRole('banner').getByText(name, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Editor', exact: true }).click()
}

test.skip(!HAS_DEVELOPMENT_SRD, 'requires an approved or generated SRD snapshot')

test('creates and reloads both rules generations using only the Included SRD', async ({
  browserName: _browserName,
}, testInfo) => {
  test.setTimeout(180_000)
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[0] !== 'ELECTRON_RUN_AS_NODE' && entry[1] !== undefined,
    ),
  )
  const userDataArgument = `--user-data-dir=${testInfo.outputPath('bundled-srd-user-data')}`
  const launchArgs = ['.', userDataArgument]
  const electronApp = await electron.launch({
    args: launchArgs,
    env: environment,
    chromiumSandbox: process.platform === 'win32',
  })
  const child = electronApp.process()

  try {
    const page = await electronApp.firstWindow()
    page.setDefaultTimeout(20_000)
    await test.step('load the Included SRD and dismiss the first-run introduction', async () => {
      const welcomeHeading = page.getByRole('heading', { name: 'Welcome to Tavern Born' })
      await expect(welcomeHeading).toBeVisible({
        timeout: 60_000,
      })
      await page.getByRole('button', { name: 'Get started' }).dispatchEvent('click')
      await expect(welcomeHeading).toBeHidden()
    })

    await test.step('keep Creator and discard controls reachable in a compact window', async () => {
      const mainWindow = await electronApp.browserWindow(page)
      await mainWindow.evaluate((window) => {
        if (window.isMaximized()) window.unmaximize()
        window.setContentSize(1280, 720)
      })
      await expect.poll(() => page.evaluate(() => window.innerHeight)).toBeLessThanOrEqual(720)

      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('link', { name: 'Appearance' }).click()
      await page.getByRole('slider').press('End')
      await expect(page.getByText(/^120% — /)).toBeVisible()
      await page.getByRole('button', { name: 'Characters', exact: true }).click()
      await page.getByRole('button', { name: 'Create character' }).first().click()
      const dialog = page.getByRole('dialog', { name: 'Create new character' })
      await expectDialogFitsWindow(dialog)
      await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeInViewport()
      await dialog.getByLabel('Character Name').fill('Windowed draft')
      await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      const confirmation = page.getByRole('alertdialog', { name: 'Discard character creation?' })
      await expectDialogFitsWindow(confirmation)
      await expect(confirmation.getByRole('button', { name: 'Discard changes' })).toBeInViewport()
      await confirmation.getByRole('button', { name: 'Discard changes' }).click()
      await expect(dialog).toBeHidden()

      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('link', { name: 'Appearance' }).click()
      const scale = page.getByRole('slider')
      await scale.press('ArrowLeft')
      await scale.press('ArrowLeft')
      await expect(page.getByText(/^100% — /)).toBeVisible()
      await page.getByRole('button', { name: 'Characters', exact: true }).click()
    })

    await test.step('create representative 2014 and 2024 characters', async () => {
      await createCharacter(page, {
        name: 'SRD Legacy',
        ruleset: /5e Legacy/,
        race: /Half-Orc\s+PHB/,
        className: /Fighter\s+PHB/,
        background: /Acolyte\s+PHB/,
      })
      await createCharacter(page, {
        name: 'SRD Revised',
        ruleset: /5\.5e Revised/,
        race: /Human\s+XPHB/,
        revised: true,
        chooseRaceDetails: async (dialog) => {
          await expect(dialog.getByRole('combobox', { name: 'Racial size' })).toHaveText('Medium')
          await dialog.getByRole('combobox', { name: /^Skill Proficiency · Human/ }).click()
          await page.getByRole('option', { name: 'History', exact: true }).click()
        },
        className: /Fighter\s+XPHB/,
        background: /Soldier\s+XPHB/,
      })
    })

    await test.step('edit, save, and reload the revised character', async () => {
      await openCharacter(page, 'SRD Revised')
      const adjustments = page.getByRole('complementary', { name: 'Manual Adjustments' })
      const movement = adjustments.getByRole('button', { name: 'Manage movement' })
      await movement.click()
      const dialog = page.getByRole('dialog', { name: 'Manage movement', exact: true })
      const mode = dialog.getByRole('combobox', { name: 'Mode' })
      await expect(mode).toBeInViewport()
      await mode.click()
      await page.getByRole('option', { name: 'Swim' }).click()
      await expect(mode).toHaveText('Swim')
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(movement).toBeFocused()
      await page.getByRole('banner').getByRole('button', { name: 'Level up character' }).click()
      const wizard = page.getByRole('dialog', { name: 'Level up', exact: true })
      await expectDialogFitsWindow(wizard)
      await expect(wizard.getByRole('button', { name: 'Next' })).toBeInViewport()
      await wizard.getByRole('button', { name: 'Next' }).click()
      await wizard.getByRole('button', { name: 'Review level' }).click()
      await expect(wizard.getByText('Character level', { exact: true })).toBeVisible()
      await wizard.getByRole('button', { name: 'Apply level' }).click()
      await expect(wizard).toBeHidden()

      const mainWindow = await electronApp.browserWindow(page)
      await mainWindow.evaluate((window) => window.hide())
      await expect.poll(() => mainWindow.evaluate((window) => window.isVisible())).toBe(false)
      const executable = await electronApp.evaluate(() => process.execPath)
      // Mirror Playwright's Linux launch policy for the second process.
      const sandboxArgs = child.spawnargs.filter((arg) => arg === '--no-sandbox')
      await promisify(execFile)(executable, [...sandboxArgs, ...launchArgs], {
        env: environment,
        timeout: 10_000,
        windowsHide: true,
      })
      await expect.poll(() => mainWindow.evaluate((window) => window.isVisible())).toBe(true)
      expect(electronApp.windows()).toEqual([page])
      await expect(
        page.getByRole('region', { name: 'Character overview' }).getByText(/\bLevel 2\b/),
      ).toBeVisible()
      await page.getByRole('link', { name: 'Build', exact: true }).click()
      await page.getByRole('searchbox', { name: 'Search choices' }).fill('weapon mastery')
      await page
        .getByRole('main')
        .getByRole('button', { name: / required$/ })
        .click()
      await expect(page.getByRole('button', { name: 'Change Weapon Mastery' })).toBeVisible()

      const saveStatus = page.getByTestId('character-save-status')
      await expect(saveStatus).toHaveText('Unsaved changes')
      await expect(page.evaluate(() => window.electronAPI.installUpdate())).rejects.toThrow(
        'Save your character before restarting.',
      )
      await page.getByRole('banner').getByRole('button', { name: 'Save character' }).click()
      await expect(saveStatus).toHaveText('Character saved')
      await expect(page.evaluate(() => window.electronAPI.installUpdate())).rejects.toThrow(
        'An in-app restart is unavailable for this build.',
      )

      await page.reload()
      await page.getByRole('button', { name: 'Characters' }).click()
      await openCharacter(page, 'SRD Revised')
      await expect(
        page.getByRole('region', { name: 'Character overview' }).getByText(/\bLevel 2\b/),
      ).toBeVisible()
    })

    await test.step('generate the revised character sheet preview', async () => {
      await page.getByRole('button', { name: 'Character Sheet' }).click()
      await page.getByRole('link', { name: '5.5e (2024) Wizards of the Coast' }).click()
      await page.getByRole('button', { name: 'Generate preview' }).click()
      await expect(page.getByRole('button', { name: 'Regenerate' })).toBeEnabled({
        timeout: 60_000,
      })
      await expect(page.locator('canvas').first()).toBeVisible()
    })
    await test.step('check the legacy character remained in the library and open an SRD entry', async () => {
      await page.getByRole('button', { name: 'Characters' }).click()
      await expect(page.getByRole('heading', { level: 3, name: 'SRD Legacy' })).toBeVisible()
      await openCharacter(page, 'SRD Legacy')
      await page.getByRole('link', { name: 'Build', exact: true }).click()
      await page.getByRole('button', { name: /^Languages .* required$/ }).click()
      await expect(page.getByText(/Dwarvish.*Elvish/)).toBeVisible()
      await page.getByRole('button', { name: 'Compendium' }).click()
      await page.getByLabel('Search compendium').fill('Fireball')
      await page.getByRole('button').filter({ hasText: 'Fireball' }).first().click()
      await expect(
        page.getByRole('heading', { level: 2, name: 'Fireball', exact: true }),
      ).toBeVisible()
    })
    await test.step('save from the quit confirmation and reopen from disk', async () => {
      await page.getByRole('button', { name: 'Editor', exact: true }).click()
      await page.getByRole('link', { name: 'Characteristics', exact: true }).click()
      await page.getByPlaceholder('Player name', { exact: true }).fill('Saved on quit')
      await expect(page.getByTestId('character-save-status')).toHaveText('Unsaved changes')

      await electronApp.evaluate(({ app }) => app.quit())
      const confirmation = page.getByRole('alertdialog', { name: 'Save changes before closing?' })
      await expectDialogFitsWindow(confirmation)
      const windowClosed = page.waitForEvent('close')
      await confirmation.getByRole('button', { name: 'Save & close' }).click()
      await windowClosed

      if (child.exitCode === null && child.signalCode === null) {
        await new Promise<void>((resolve) => child.once('exit', () => resolve()))
      }
      expect(child.exitCode).toBe(0)
      const reopened = await electron.launch({
        args: launchArgs,
        env: environment,
        chromiumSandbox: process.platform === 'win32',
      })
      try {
        const reopenedPage = await reopened.firstWindow()
        await openCharacter(reopenedPage, 'SRD Legacy')
        await reopenedPage.getByRole('link', { name: 'Characteristics', exact: true }).click()
        await expect(reopenedPage.getByPlaceholder('Player name', { exact: true })).toHaveValue(
          'Saved on quit',
        )
      } finally {
        await reopened.close()
      }
    })
  } finally {
    if (child.exitCode === null && child.signalCode === null) await electronApp.close()
  }
})

test('keeps configured origin choices from Creator through both official PDFs', async ({
  browserName: _browserName,
}, testInfo) => {
  const dataRoot = resolve('data')
  test.skip(!existsSync(resolve(dataRoot, 'races.json')), 'requires configured 5etools data')
  test.setTimeout(180_000)
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[0] !== 'ELECTRON_RUN_AS_NODE' && entry[1] !== undefined,
    ),
  )
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${testInfo.outputPath('configured-origin-user-data')}`],
    env: environment,
    chromiumSandbox: process.platform === 'win32',
  })

  try {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] })
    }, dataRoot)
    const page = await app.firstWindow()
    page.setDefaultTimeout(20_000)
    await page.getByRole('button', { name: 'Get started' }).click({ timeout: 60_000 })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('link', { name: 'Game Data', exact: true }).click()
    const add = page.getByRole('button', { name: 'Add additional content', exact: true })
    await add.click()
    await page.getByRole('tab', { name: 'This Computer' }).click()
    await page.getByRole('button', { name: 'Browse folders' }).click()
    await expect(page.getByText(/^Found /)).toBeVisible({ timeout: 60_000 })
    await add.click()
    await expect(page.getByTestId('game-data-status')).toHaveText('Additional Content Loaded', {
      timeout: 60_000,
    })
    const library = page.getByRole('button', { name: 'Characters', exact: true })
    await library.click()

    const name = 'Aarakocra Origin Journey'
    const chooseRuinedFeat = async (name: string, source = 'XPHB') => {
      const picker = page.getByRole('dialog', { name: 'Choose a feat', exact: true })
      const otherPrinting = source === 'PHB' ? 'XPHB' : 'PHB'
      await expect(
        picker.getByRole('button', {
          name: new RegExp(`^(Alert|Skilled|Tough)\\s+${source}`, 'i'),
        }),
      ).toHaveCount(3)
      await expect(
        picker.getByRole('button', {
          name: new RegExp(`^(Alert|Skilled|Tough)\\s+${otherPrinting}`, 'i'),
        }),
      ).toHaveCount(0)
      await picker.getByRole('button', { name: new RegExp(`^${name}\\s+${source}`, 'i') }).click()
      await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
    }
    await createCharacter(page, {
      name,
      ruleset: /5\.5e Revised/,
      race: /Aarakocra\s+MPMM/,
      className: /Fighter\s+XPHB/,
      background: /Ruined\s+BMT/,
      revised: true,
      sourcePreset: 'Standard',
      enableSourcebook: /The Book of Many Things\s+BMT/,
      chooseRaceDetails: async (dialog) => {
        await dialog.getByRole('combobox', { name: 'Aarakocra spellcasting ability' }).click()
        await expect(page.getByRole('option')).toHaveText(['Intelligence', 'Wisdom', 'Charisma'])
        await page.getByRole('option', { name: 'Wisdom', exact: true }).click()
        await expect(
          dialog.getByRole('combobox', { name: 'Aarakocra spellcasting ability' }),
        ).toHaveText('Wisdom')
      },
      chooseBackgroundDetails: async (dialog) => {
        await dialog.getByRole('button', { name: 'Choose feat', exact: true }).click()
        await chooseRuinedFeat('Tough')
      },
    })

    const readCharacter = async () =>
      characterPersistenceSchema.array().parse(await readPersistedCharacters(page))[0]
    await expect.poll(async () => (await readCharacter())?.name).toBe(name)
    const created = await readCharacter()
    expect(created).toMatchObject({
      originSystem: '2024',
      race: 'Aarakocra',
      raceSource: 'MPMM',
      background: 'Ruined',
      backgroundSource: 'BMT',
      classProgression: [{ name: 'Fighter', source: 'XPHB', levels: 1 }],
    })
    const originChoice = (character: typeof created) =>
      character.provenance.choices.find(
        ({ domain, sourceTag }) => domain === 'feats' && sourceTag.sourceType === 'background',
      )
    const backgroundFeats = (character: typeof created) =>
      Object.entries(character.provenance.feats)
        .filter(([, tags]) => tags.some(({ sourceType }) => sourceType === 'background'))
        .map(([name]) => name)
    expect(originChoice(created)).toMatchObject({
      sourceTag: { sourceName: 'Ruined', sourceRef: 'BMT' },
      selectedRefs: [{ name: 'Tough', source: 'XPHB' }],
    })
    expect(backgroundFeats(created)).toEqual(['tough'])
    expect(created.spells.spellProfiles.find(({ type }) => type === 'racial')).toMatchObject({
      castingAbility: 'wis',
      spellsKnown: [],
    })

    await page.reload()
    await library.click()
    await openCharacter(page, name)
    await page.getByRole('link', { name: 'Build', exact: true }).click()
    await page.getByRole('link', { name: 'Background', exact: true }).click()
    await page.getByRole('button', { name: 'Remove Tough from Origin Feat', exact: true }).click()
    await page.getByRole('button', { name: 'Choose feat', exact: true }).click()
    await chooseRuinedFeat('Alert')
    await page.getByRole('banner').getByRole('button', { name: 'Save character' }).click()
    await expect
      .poll(async () => originChoice(await readCharacter())?.selectedRefs)
      .toEqual([{ name: 'Alert', source: 'XPHB' }])
    expect(backgroundFeats(await readCharacter())).toEqual(['alert'])
    await page.getByRole('button', { name: 'Editor', exact: true }).click()
    const spells = page.getByRole('link', { name: 'Spells', exact: true })
    const racial = page.getByRole('tab', { name: /^Racial/ })
    const racialSpells = page.getByRole('region', { name: 'Racial spells', exact: true })
    const racialCasting = page
      .getByText('Racial Spellcasting', { exact: true })
      .locator('../..')
      .filter({ has: page.getByText('Aarakocra', { exact: true }) })
    const wisdom = racialCasting.getByText('Wisdom', { exact: true })
    await spells.click()
    await racial.click()
    await expect(wisdom).toBeVisible()
    const gust = racialSpells.getByText(/^Gust of Wind$/i)
    await expect(gust).toHaveCount(0)

    for (const level of [2, 3]) {
      await page.getByRole('banner').getByRole('button', { name: 'Level up character' }).click()
      const wizard = page.getByRole('dialog', { name: 'Level up', exact: true })
      const next = wizard.getByRole('button', { name: 'Next', exact: true })
      await next.click()
      if (level === 3) {
        await wizard.getByRole('button', { name: 'Choose subclass' }).click()
        const picker = page.getByRole('dialog', { name: 'Choose a subclass' })
        await picker.getByRole('button', { name: /^Champion XPHB/ }).click()
        await picker.getByRole('button', { name: 'Confirm', exact: true }).click()
        await next.click()
      }
      await wizard.getByRole('button', { name: 'Review level' }).click()
      await wizard.getByRole('button', { name: 'Apply level' }).click()
      await expect(wizard).toBeHidden()
      if (level === 2) {
        await expect(racialSpells).toBeVisible()
        await expect(gust).toHaveCount(0)
      }
    }

    await page.getByRole('banner').getByRole('button', { name: 'Save character' }).click()
    await expect.poll(async () => (await readCharacter()).classProgression[0].levels).toBe(3)
    const learned = (await readCharacter()).spells.spellProfiles.find(
      ({ type }) => type === 'racial',
    )
    expect(learned?.spellsKnown.map((reference) => reference.toLowerCase())).toEqual([
      'gust of wind|phb',
    ])
    await page.reload()
    await library.click()
    await openCharacter(page, name)
    await spells.click()
    await racial.click()
    await expect(wisdom).toBeVisible()
    await racialSpells
      .getByRole('region', { name: 'Level 2', exact: true })
      .getByRole('button', { name: 'Gust of Wind', exact: true })
      .click()
    const spellPreview = page.getByRole('dialog', { name: 'Gust of Wind preview' })
    await expect(spellPreview.getByText(/^PHB p\. \d+$/)).toBeVisible()

    const choosePdfDestination = (path: string) =>
      app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: !filePath, filePath })
      }, path)
    const exportSheet = async (template: string, filename: string, verifyRecovery = false) => {
      await page.getByRole('button', { name: 'Character Sheet' }).click()
      await page.getByRole('link', { name: template }).click()
      await page.getByRole('button', { name: 'Generate preview' }).click()
      const pdfPath = testInfo.outputPath(filename)
      const download = page.getByRole('button', { name: 'Save PDF', exact: true })
      const saved = page.getByText('Character sheet PDF saved.', { exact: true }).last()
      if (verifyRecovery) {
        const invalidPayload = await page.evaluate(async () => {
          try {
            await window.electronAPI.savePdfFile('not-a-document.pdf', new Uint8Array([1, 2, 3]))
            return null
          } catch (error) {
            return String(error)
          }
        })
        expect(invalidPayload).toContain('Invalid PDF export')

        await choosePdfDestination('')
        await download.click({ timeout: 60_000 })
        await expect(download).toBeEnabled()
        await expect(saved).toHaveCount(0)

        await choosePdfDestination(resolve(testInfo.outputDir, 'missing-pdf-directory', filename))
        await download.click()
        await expect(page.getByText('Could not save the PDF.', { exact: false })).toBeVisible()
        await expect(saved).toHaveCount(0)
        await expect(download).toBeEnabled()
      }
      await choosePdfDestination(pdfPath)
      await download.click({ timeout: 60_000 })
      await expect(saved).toBeVisible()
      await expect.poll(() => existsSync(pdfPath)).toBe(true)
      return (await PDFDocument.load(await readFile(pdfPath))).getForm()
    }
    const form = await exportSheet('5.5e (2024) Wizards of the Coast', 'aarakocra.pdf', true)
    expect(form.getTextField('Text_2').getText()).toBe('Ruined')
    expect(form.getTextField('Text_3').getText()).toBe('Aarakocra')
    expect(form.getTextField('Text_60').getText()).toMatch(
      /Alert:.*(?:Initiative Proficiency|Initiative Swap)/i,
    )
    expect(form.getTextField('Text_60').getText()).not.toMatch(/(?:Tough|Skilled):/)
    expect(form.getTextField('Text_230').getText()).toBe('Wisdom')
    expect(form.getTextField('Text_122').getText()).toBe('Gust of Wind')
    expect(form.getTextField('Text_92').getText()).toBe('2')

    await library.click()
    const classicName = 'Legacy Ruined Origin Journey'
    await createCharacter(page, {
      name: classicName,
      ruleset: /5e Legacy/,
      race: /Half-Orc\s+PHB/,
      className: /Fighter\s+PHB/,
      background: /Ruined\s+BMT/,
      enableSourcebook: /The Book of Many Things\s+BMT/,
      backgroundLanguages: ['Dwarvish'],
      chooseBackgroundDetails: async (dialog) => {
        await dialog.getByRole('combobox', { name: /^Tool Proficiency ·/ }).click()
        await page.getByRole('option', { name: 'Dice Set', exact: true }).click()
        await dialog.getByRole('button', { name: 'Choose feat', exact: true }).click()
        await chooseRuinedFeat('Alert', 'PHB')
      },
    })
    const readClassic = async () =>
      characterPersistenceSchema
        .array()
        .parse(await readPersistedCharacters(page))
        .find((character) => character.name === classicName)
    await expect
      .poll(async () => {
        const saved = await readClassic()
        return saved && originChoice(saved)?.selectedRefs
      })
      .toEqual([{ name: 'Alert', source: 'PHB' }])
    const classic = (await readClassic())!
    expect(backgroundFeats(classic)).toEqual(['alert'])
    const initiative = `+${Math.floor((classic.abilityScores.dexterity - 10) / 2) + 5}`

    await page.reload()
    await library.click()
    await openCharacter(page, classicName)
    const summary = page.getByRole('region', { name: 'Character overview' })
    await expect(summary.getByText('Initiative', { exact: true }).locator('..')).toContainText(
      initiative,
    )
    const legacyForm = await exportSheet('5e (2014) Wizards of the Coast', 'ruined-2014.pdf')
    expect(legacyForm.getTextField('Initiative').getText()).toBe(initiative)
    expect(legacyForm.getTextField('Feat+Traits').getText()).toMatch(
      /^Alert:[^\n]*\+5 bonus to initiative\./m,
    )
  } finally {
    await app.close()
  }
})
