import { existsSync, readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { parseFeats, parseItems, parseOptionalFeatures } from '@/lib/5etools/parsers/basic'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import { replaceBonusFeatSelectionsCommand } from '@/lib/character/commands/featCommands'
import type { Class5e, ClassFeature, GameData } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeClassFixture, makeRaceFixture, makeSpellFixture } from '../fixtures/gameDataFixtures'
import { chooseSelectOption } from './helpers/select'
import {
  MINIMAL_GAME_DATA,
  openCharacterFromHome,
  readPersistedCharacters,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

test('Overview conjures and releases the pact weapon learned through a feat', async ({ page }) => {
  test.skip(!existsSync('data/optionalfeatures.json'), 'Configured 5etools data is required')
  const read = (file: string) => JSON.parse(readFileSync(`data/${file}.json`, 'utf8'))
  const source = 'XPHB'
  const wizard = parseClassDocument(read('class/class-wizard'), 'class/class-wizard.json')
  const feat = parseFeats(read('feats')).find(
    ({ name, source }) => name === 'Eldritch Adept' && source === 'TCE',
  )!
  const actor = makeCharacterFixture({
    name: 'Weapon pact from a feat',
    originSystem: '2024',
    allowedSources: ['XPHB', 'TCE'],
    abilityScores: {
      strength: 10,
      dexterity: 14,
      constitution: 12,
      intelligence: 14,
      wisdom: 10,
      charisma: 18,
    },
    classProgression: [{ name: 'Wizard', source, levels: 4 }],
    equipment: [],
  })
  const acquired = applyCharacterCommandResult(
    actor,
    replaceBonusFeatSelectionsCommand(actor, actor.provenance, [feat]),
  )
  acquired.specialFeats![0].options = {
    optionalFeatures: ['Pact of the Blade|XPHB'],
    spellcastingAbility: 'wis',
  }
  const itemsBase = (parseItems(read('items-base')) as GameData['itemsBase']).filter(
    ({ name, source }) => ['Rapier', 'Longbow'].includes(name) && source === 'XPHB',
  )
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-overview-pact-weapon',
    characters: [characterPersistenceSchema.parse(acquired)],
    gameData: {
      ...MINIMAL_GAME_DATA,
      feats: [feat],
      optionalfeatures: parseOptionalFeatures({
        optionalfeature: read('optionalfeatures').optionalfeature.filter(
          ({ name, source }: { name: string; source: string }) =>
            name === 'Pact of the Blade' && source === 'XPHB',
        ),
      }),
      itemsBase,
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
  await selectCharacterFromHome(page, acquired.name)
  await page.getByRole('tab', { name: 'Attacks & actions' }).click()
  await page.getByRole('button', { name: 'Choose pact weapon' }).click()
  const modal = page.getByRole('dialog', { name: 'Choose pact weapon' })
  await modal.getByRole('combobox', { name: 'Weapon', exact: true }).click()
  await expect(page.getByRole('listbox')).toBeVisible()
  await expect(page.getByRole('option', { name: 'Longbow (XPHB)' })).toHaveCount(0)
  await page.getByRole('option', { name: 'Rapier (XPHB)', exact: true }).click()
  await modal.getByRole('checkbox', { name: /use charisma/i }).check()
  await chooseSelectOption(
    modal.getByRole('combobox', { name: 'Damage type', exact: true }),
    'Radiant',
  )
  await modal.getByRole('button', { name: 'Save pact weapon' }).click()
  await expect(modal).toBeHidden()
  const panel = page.getByRole('tabpanel', { name: 'Attacks & actions' })
  await expect(panel.getByRole('button', { name: 'Rapier', exact: true })).toBeVisible()
  const save = page.getByRole('button', { name: 'Save character' })
  await save.click()
  await expect(save).toBeDisabled()
  const [saved] = characterPersistenceSchema.array().parse(await readPersistedCharacters(page))
  expect(saved.pactWeapons).toMatchObject([
    { kind: 'conjured', weapon: 'Rapier|XPHB', usePactAbility: true, damageType: 'R' },
  ])
  expect(saved.equipment).toEqual([])
  await panel.getByRole('button', { name: 'Edit pact weapon' }).click()
  await modal.getByRole('button', { name: 'Release weapon' }).click()
  await expect(panel.getByRole('button', { name: 'Rapier', exact: true })).toHaveCount(0)
})

test('stat dialogs keep their frame and footer stable while long content scrolls', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const actor = makeCharacterFixture({ name: 'Compact stats layout' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'compact-stat-dialogs',
    gameData: MINIMAL_GAME_DATA,
    characters: [actor],
  })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.setViewportSize({ width: 480, height: 480 })

  const stats = page.getByRole('complementary', { name: 'Manual Adjustments' })
  for (const [name, tabs, options, field, fixedToggle, fixedField] of [
    [
      'Manage hit points',
      ['Level log', 'Manual changes'],
      'More HP options',
      'Set maximum HP directly',
      'Keep maximum HP fixed',
      'Fixed maximum HP',
    ],
    [
      'Manage armor class',
      ['Manual changes'],
      'More AC options',
      'Set armor class directly',
      'Keep Armor Class fixed',
      'Fixed Armor Class',
    ],
    ['Manage movement', [], 'Exact movement overrides', 'Burrow'],
  ] as const) {
    const trigger = stats.getByRole('button', { name, exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name, exact: true })
    await expect(dialog.getByRole('heading', { name, exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    const firstControl = tabs.length
      ? dialog.getByRole('tab', { name: 'Overview', exact: true })
      : dialog.getByRole('textbox', { name: 'What caused it?' })
    await expect(firstControl).toBeFocused()

    const footer = dialog.getByRole('button', { name: 'Cancel', exact: true })
    await expect(footer).toBeInViewport()
    await dialog.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished))
    })
    const frame = await dialog.boundingBox()
    const footerBox = await footer.boundingBox()
    for (const tab of tabs) {
      await dialog.getByRole('tab', { name: tab, exact: true }).click()
      expect(await dialog.boundingBox()).toEqual(frame)
      expect(await footer.boundingBox()).toEqual(footerBox)
    }
    const placeholder = dialog.getByText('None yet.', { exact: true })
    await expect(placeholder).toBeVisible()
    const summary = dialog.getByText(options, { exact: true })
    await summary.click()
    const override = dialog.getByRole('spinbutton', { name: field, exact: true })
    await override.scrollIntoViewIfNeeded()
    await expect(override).toBeInViewport()
    expect(await dialog.boundingBox()).toEqual(frame)
    expect(await footer.boundingBox()).toEqual(footerBox)
    await page.setViewportSize({ width: 720, height: 640 })
    await summary.click()
    await summary.click()
    const scrollRange = () =>
      override.evaluate((input) => {
        for (let parent = input.parentElement; parent; parent = parent.parentElement) {
          if (getComputedStyle(parent).overflowY === 'auto')
            return parent.scrollHeight - parent.clientHeight
        }
        throw new Error('Missing stat dialog scroll area')
      })
    await expect.poll(scrollRange).toBe(0)
    await expect(placeholder).toBeInViewport()
    if (fixedToggle && fixedField) {
      await dialog.getByRole('switch', { name: fixedToggle }).click()
      await expect(dialog.getByRole('spinbutton', { name: fixedField })).toBeInViewport()
      await expect.poll(scrollRange).toBe(0)
    }
    await page.setViewportSize({ width: 480, height: 480 })
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
  }
})

test('Overview loads live character details and saves level changes', async ({ page }) => {
  await page.setViewportSize({ width: 1672, height: 1110 })
  const actor = makeCharacterFixture({
    name: 'Vaela Thorne',
    portrait: 'assets/images/characters/placeholder_char_card.jpg',
    allowedSources: ['PHB', 'XGE', 'CUSTOM'],
    variantRules: { abilityScoreMethod: 'custom' },
    classProgression: [
      { name: 'Fighter', source: 'PHB', levels: 3 },
      { name: 'Barbarian', source: 'PHB', levels: 3 },
      { name: 'Rogue', source: 'PHB', levels: 1 },
    ],
    currency: { cp: 0, sp: 0, ep: 0, gp: 28, pp: 0 },
    equipment: [
      {
        id: 'overview-pouch',
        name: 'Component Pouch',
        type: 'G',
        quantity: 1,
        equipped: false,
        description: 'Holds spell components.',
      },
      {
        id: 'overview-staff',
        name: 'Quarterstaff',
        type: 'M',
        quantity: 1,
        equipped: true,
        description: 'A simple melee weapon.',
      },
      {
        id: 'overview-lantern',
        name: 'Lantern',
        type: 'G',
        quantity: 1,
        equipped: false,
        description: 'Lights the way.',
      },
      ...Array.from({ length: 36 }, (_, index) => ({
        id: `pack-supply-${index}`,
        name: `Pack supply ${index + 1}`,
        type: 'G' as const,
        quantity: 1,
        equipped: false,
      })),
    ],
    features: [
      { id: 'overview-flight', name: 'Flight', source: 'PHB', description: 'Fly 30 ft.' },
      { id: 'overview-style', name: 'Dueling', source: 'PHB', description: 'A fighting style.' },
    ],
  })
  actor.proficiencies.skills = ['arcana', 'insight']
  const unrestricted = actor.spells.spellProfiles.find(({ type }) => type === 'special')!
  unrestricted.cantrips = ['Minor Illusion|PHB']
  const choices = Array.from({ length: 15 }, (_, index) => ({
    id: `prototype-language-${index}`,
    domain: 'languages' as const,
    sourceTag: {
      sourceType: 'background' as const,
      sourceName: 'Soldier',
      sourceRef: 'PHB',
      grantType: 'choice' as const,
      label: `Language ${index + 1}`,
    },
    chooseCount: 1,
    optionPool: ['Elvish'],
    selected: [],
    status: 'pending' as const,
  }))
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-overview-layouts',
    gameData: {
      ...MINIMAL_GAME_DATA,
      races: [
        makeRaceFixture({
          name: 'Human',
          source: 'PHB',
          speed: 30,
          additionalSpells: [{ ability: 'int', known: { 1: ['minor illusion|PHB#c'] } }],
        }),
      ],
      classes: actor.classProgression.map(({ name }) =>
        makeClassFixture({ name, casterProgression: undefined, classFeatures: [] }),
      ),
      spells: [makeSpellFixture({ name: 'Minor Illusion', level: 0, school: 'I' })],
      backgrounds: [{ name: 'Soldier', source: 'PHB' }],
      sources: [
        { abbreviation: 'PHB', name: "Player's Handbook", group: 'Test' },
        { abbreviation: 'XGE', name: "Xanathar's Guide to Everything", group: 'Test' },
      ],
    },
    characters: [
      { ...actor, provenance: { ...actor.provenance!, choices } },
      {
        ...actor,
        id: 'ready-layout-preview',
        name: 'Vaela at rest',
        portrait: undefined,
        equipment: [],
        manualActions: [
          {
            id: 'manual:focus',
            name: 'Focus',
            description: 'Take a moment to focus.',
            kind: 'action',
            active: true,
            source: { kind: 'manual', name: 'Focus' },
          },
          {
            id: 'manual:regroup',
            name: 'Regroup',
            description: 'Prepare to regroup.',
            kind: 'bonus-action',
            active: true,
            source: { kind: 'manual', name: 'Regroup' },
          },
        ],
      },
    ],
  })
  await page.reload()
  await openCharacterFromHome(page, actor.name)

  let overviewRequested = false
  let releaseOverview!: () => void
  const holdOverview = new Promise<void>((resolve) => {
    releaseOverview = resolve
  })
  await page.route('**/src/pages/build/overview/OverviewPage.tsx*', async (route) => {
    overviewRequested = true
    await holdOverview
    await route.continue()
  })
  let sectionsRequested = false
  let releaseSections!: () => void
  const holdSections = new Promise<void>((resolve) => {
    releaseSections = resolve
  })
  await page.route('**/src/pages/build/overview/OverviewSections.tsx*', async (route) => {
    sectionsRequested = true
    await holdSections
    await route.continue()
  })
  const attention = page.getByTestId('overview-attention')
  const manual = page.getByRole('complementary', { name: 'Manual Adjustments' })
  const summary = page.getByRole('region', { name: 'Character overview' })
  const details = page.getByRole('region', { name: 'Character Details' })
  const body = page.locator('[data-slot="workspace-body"]')
  const builder = page.getByRole('button', { name: 'Editor', exact: true })
  const skeleton = page.getByTestId('overview-sections-placeholder')
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (
        Array.from(document.querySelectorAll('[role="status"]')).some(
          (node) => node.textContent?.trim() === 'Loading page…' && node.getClientRects().length,
        )
      ) {
        document.body.dataset.overviewRouteFallback = 'true'
      }
    })
    observer.observe(document.body, { subtree: true, childList: true })
  })

  try {
    try {
      await builder.click()
      await expect.poll(() => overviewRequested).toBe(true)
      await expect(summary).toHaveCount(0)
      await expect(page.getByText('Loading character overview…')).toHaveCount(1)
      await expect(skeleton).toHaveAttribute('aria-hidden', 'true')
      await expect(skeleton.locator('button, a, input, [tabindex]')).toHaveCount(0)
      await expect(skeleton.getByText('Manual Adjustments', { exact: true })).toBeVisible()
    } finally {
      releaseOverview()
    }
    await expect.poll(() => sectionsRequested).toBe(true)
    await expect(summary.getByRole('heading', { name: actor.name })).toBeVisible()
    await expect(builder).not.toHaveAttribute('aria-busy', 'true')
    await expect(summary.getByText('Armor Class', { exact: true })).toBeVisible()
    await expect(summary.getByText('Passive Perception', { exact: true })).toBeVisible()
    await expect(summary.getByRole('region', { name: 'Passive checks' })).toHaveCount(0)
    await expect(attention).toHaveCount(0)
    await expect(details).toHaveCount(0)
    await expect(page.getByText('Loading character details…')).toHaveCount(1)
    await expect(skeleton).toHaveAttribute('aria-hidden', 'true')
    await expect(skeleton.locator('button, a, input, [tabindex]')).toHaveCount(0)
    await expect(skeleton.getByText('Manual Adjustments', { exact: true })).toBeVisible()
    await expect(skeleton.getByText('Character Details', { exact: true })).toBeVisible()
  } finally {
    releaseSections()
  }

  await expect(summary.getByRole('heading', { name: actor.name })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Overview layout' })).toHaveCount(0)
  await expect(attention.getByRole('listitem')).toHaveCount(3)
  await expect(skeleton).toHaveCount(0)
  await expect(page.locator('body')).not.toHaveAttribute('data-overview-route-fallback', 'true')
  await expect(manual.getByRole('button', { name: /Add a level to/ })).toHaveCount(0)
  await expect(summary.getByRole('region', { name: 'Passive checks' })).toHaveCount(0)
  const tabs = details.getByRole('tablist', { name: 'Character detail sections' })
  await expect(tabs.getByRole('tab', { name: 'Companions', exact: true })).toHaveCount(0)
  const skills = tabs.getByRole('tab', { name: 'Skills', exact: true })
  await expect(skills).toHaveAttribute('aria-selected', 'true')
  const skillsPanel = details.getByRole('tabpanel', { name: 'Skills', exact: true })
  await expect(skillsPanel.getByRole('region', { name: 'Passive checks' })).toHaveCount(0)
  await expect(skillsPanel.getByRole('region', { name: 'Tools' })).toBeVisible()
  await skills.focus()
  await page.keyboard.press('ArrowRight')
  const spells = details.getByRole('tabpanel', { name: 'Spells', exact: true })
  await expect(details.getByRole('region', { name: 'Passive checks' })).toHaveCount(0)
  await expect(spells.getByRole('button', { name: /Minor Illusion, Human/ })).toBeVisible()
  await expect(spells.getByRole('button', { name: /Minor Illusion, Bonus Spells/ })).toBeVisible()
  await tabs.getByRole('tab', { name: 'Equipment', exact: true }).click()
  const inventory = details.getByRole('tabpanel', { name: 'Equipment', exact: true })
  await expect(inventory.getByRole('button', { name: 'Lantern ×1', exact: true })).toBeVisible()
  await expect(inventory.getByText('28 GP')).toBeVisible()
  const inventoryHeading = inventory.getByRole('heading', { name: 'Inventory' })
  const currencyHeading = inventory.getByRole('heading', { name: 'Currency' })
  expect((await currencyHeading.boundingBox())!.x).toBeGreaterThan(
    (await inventoryHeading.boundingBox())!.x,
  )
  await tabs.getByRole('tab', { name: 'Sources', exact: true }).click()
  const sourceRows = details.getByRole('list', { name: 'Content sources' }).getByRole('listitem')
  await expect(sourceRows).toHaveCount(3)
  const supplement = sourceRows.filter({ hasText: "Xanathar's Guide to Everything" })
  await expect(supplement.getByText('XGE', { exact: true })).toBeVisible()
  await expect(sourceRows.filter({ hasText: 'CUSTOM' }).getByText('Unavailable')).toBeVisible()
  await skills.click()
  await expect(manual.getByRole('tablist')).toHaveCount(0)
  const stats = manual
  const names = ['Manage hit points', 'Manage armor class', 'Manage movement']
  for (const name of names) {
    const tile = stats.getByRole('button', { name, exact: true })
    await tile.click()
    await expect(page.getByRole('dialog', { name })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(tile).toBeFocused()
  }
  await expect(attention.getByRole('button', { name: 'View all 15 actions' })).toBeVisible()
  await expect(page.getByLabel('15 items to review')).toBeVisible()
  await tabs.getByRole('tab', { name: 'Equipment', exact: true }).click()
  const equipment = details.getByRole('tabpanel', { name: 'Equipment', exact: true })
  await expect(equipment.getByText('Currency', { exact: true })).toBeVisible()
  await equipment.getByRole('button', { name: 'Component Pouch ×1' }).focus()
  await expect(page.getByRole('dialog', { name: 'Component Pouch ×1 preview' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  const selectedClass = page.getByRole('region', { name: 'Selected class' })
  const levelToasts = page
    .locator('[data-sonner-toast]')
    .filter({ hasText: /^Fighter is now level/ })
  const firstGainTime = Date.now()
  for (const [level, elapsed] of [
    [4, 0],
    [5, 3_000],
    [6, 7_000],
  ]) {
    await page.clock.setFixedTime(new Date(firstGainTime + elapsed))
    await selectedClass.getByRole('button', { name: 'Add a level to Fighter' }).click()
    await expect(selectedClass.getByRole('status', { name: 'Class level' })).toHaveText(
      `Level ${level}`,
    )
    await expect(levelToasts).toHaveText(`Fighter is now level ${level}.`)
  }
  await expect(levelToasts).toHaveCount(0, { timeout: 7_000 })
  await selectedClass.getByRole('button', { name: 'Add a level to Fighter' }).click()
  await expect(levelToasts).toHaveText('Fighter is now level 7.')
  const bell = page.getByRole('button', { name: /^Notifications(?:, new activity)?$/ })
  await bell.press('Enter')
  const notifications = page.getByRole('dialog', { name: 'Notifications', exact: true })
  const classGroup = notifications.getByRole('button', {
    name: 'View grouped notifications: Class level gains',
    exact: true,
  })
  await expect(classGroup).toHaveText('')
  await expect(notifications).toContainText('4 notifications')
  await expect(notifications.getByRole('heading', { name: 'Notifications' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(notifications.getByRole('button', { name: 'Clear all' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(notifications.getByRole('button', { name: 'Close notifications' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(notifications.getByRole('region', { name: 'Recent notifications' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(classGroup).toBeFocused()
  await page.keyboard.press('Space')
  const results = page.getByRole('dialog', { name: 'Class level gains', exact: true })
  await expect(results.getByRole('heading', { name: 'Class level gains' })).toBeFocused()
  const backToNotifications = results.getByRole('button', { name: 'Back to notifications' })
  await page.keyboard.press('Tab')
  await expect(backToNotifications).toBeFocused()
  await expect(results.getByRole('listitem')).toHaveCount(4)
  await results
    .getByRole('button', { name: 'Delete notification: Fighter is now level 5.' })
    .press('Enter')
  await expect(results.getByRole('listitem')).toHaveCount(3)
  await expect(
    results.getByRole('button', { name: 'Delete notification: Fighter is now level 4.' }),
  ).toBeFocused()
  await backToNotifications.press('Enter')
  await expect(classGroup).toBeFocused()
  await notifications
    .getByRole('button', { name: 'Delete group: Class level gains' })
    .press('Enter')
  await expect(notifications).toContainText('No notifications yet.')
  await page.keyboard.press('Escape')
  await expect(bell).toBeFocused()
  await page.getByRole('link', { name: /^Overview\b/ }).click()
  await expect(page.getByTestId('character-save-status')).toHaveText('Unsaved changes')

  const portrait = summary.getByRole('img', { name: `${actor.name} portrait`, exact: true })
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect(page.getByTestId('character-save-status')).toHaveText('Character saved')
  await expect(
    page.locator('[data-sonner-toast]').filter({ hasText: 'Character saved' }),
  ).toHaveCount(0)
  await expect(bell).toHaveAccessibleName('Notifications')
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await expect(portrait).toHaveAttribute('src', /placeholder_char_card\.jpg$/)

  await page.setViewportSize({ width: 960, height: 720 })
  const equipmentTab = tabs.getByRole('tab', { name: 'Equipment', exact: true })
  const sourcesTab = tabs.getByRole('tab', { name: 'Sources', exact: true })
  const scrollRange = () => body.evaluate((element) => element.scrollHeight - element.clientHeight)
  await sourcesTab.click()
  await body.evaluate((element) => {
    element.scrollTop = 0
  })
  const shortRange = await scrollRange()
  await equipmentTab.click()
  const scrollTabsRight = details.getByRole('button', {
    name: 'Scroll character detail tabs right',
  })
  if ((await scrollTabsRight.isVisible()) && (await scrollTabsRight.isEnabled())) {
    await scrollTabsRight.click()
  }
  await expect(details.getByRole('button', { name: 'Lantern ×1', exact: true })).toBeVisible()
  await expect
    .poll(() => body.evaluate((element) => element.scrollWidth <= element.clientWidth))
    .toBe(true)
  const inventoryScroll = await body.evaluate((element, bottom) => {
    element.scrollTop = bottom + 20
    return element.scrollTop
  }, shortRange)
  expect(inventoryScroll).toBeGreaterThan(shortRange)
  await expect(sourcesTab).toBeInViewport()
  await sourcesTab.click()
  await expect(sourcesTab).toBeFocused()
  await expect(details.getByRole('tabpanel', { name: 'Sources' })).toBeVisible()
  await expect
    .poll(() => body.evaluate((element) => element.scrollTop))
    .toBeCloseTo(inventoryScroll, 0)
  await body.evaluate((element) => {
    element.scrollTop = 0
  })
  await expect.poll(scrollRange).toBeLessThan(inventoryScroll)
  await page.getByRole('button', { name: 'Characters', exact: true }).click()
  await selectCharacterFromHome(page, 'Vaela at rest')
  await expect(summary.getByRole('heading', { name: 'Vaela at rest', exact: true })).toBeVisible()
  await expect(summary.getByRole('heading', { name: actor.name, exact: true })).toHaveCount(0)
  await expect(skills).toHaveAttribute('aria-selected', 'true')
  await expect(attention.getByRole('heading', { name: 'Recommendations' })).toBeVisible()
  await expect(attention.getByText('No required actions')).toHaveCount(0)
  await expect(attention.getByRole('button', { name: /View all/ })).toHaveCount(0)
  await tabs.getByRole('tab', { name: 'Equipment', exact: true }).click()
  await expect(equipment.getByText('No equipment carried.')).toBeVisible()

  await page.setViewportSize({ width: 1672, height: 1110 })
  await tabs.getByRole('tab', { name: 'Attacks & actions' }).click()
  const actionPanel = details.getByRole('tabpanel', { name: 'Attacks & actions' })
  await expect(actionPanel.getByRole('heading', { name: 'Attacks', exact: true })).toHaveCount(0)
  const actionHeading = actionPanel.getByRole('heading', { name: 'Actions', exact: true })
  const bonusHeading = actionPanel.getByRole('heading', { name: 'Bonus Actions', exact: true })
  await expect(bonusHeading.locator('..')).toHaveCSS('border-inline-start-width', '1px')
  expect((await bonusHeading.boundingBox())!.x).toBeGreaterThan(
    (await actionHeading.boundingBox())!.x,
  )
  expect((await bonusHeading.boundingBox())!.y).toBeCloseTo(
    (await actionHeading.boundingBox())!.y,
    0,
  )
})

test('Overview keeps setup choices and class actions reachable at different widths', async ({
  page,
}) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.setViewportSize({ width: 1600, height: 1000 })
  const base = makeCharacterFixture({
    portrait: 'assets/images/characters/placeholder_char_card.jpg',
    variantRules: { abilityScoreMethod: 'custom' },
    movement: { speeds: { walk: 30, swim: 25, fly: 0 }, source: { kind: 'manual', name: 'Test' } },
  })
  const choices = Array.from({ length: 20 }, (_, index) => ({
    id: `test-language-${index}`,
    domain: 'languages' as const,
    sourceTag: {
      sourceType: 'background' as const,
      sourceName: 'Soldier',
      sourceRef: 'PHB',
      grantType: 'choice' as const,
      label: `Language ${index + 1}`,
    },
    chooseCount: 1,
    optionPool: ['Elvish'],
    selected: [],
    status: 'pending' as const,
  }))
  const classNames = ['Fighter', 'Barbarian', 'Monk', 'Test Class', 'Rogue']
  const classes = classNames.map((name) => ({ name, source: 'PHB', levels: 1 }))
  const states = [
    { name: 'Overview ready', actionCount: 0, classCount: 1 },
    { name: 'Overview one action', actionCount: 1, classCount: 2 },
    { name: 'Overview many actions', actionCount: 20, classCount: 5 },
    { name: 'Overview long actions', actionCount: 5, classCount: 2 },
  ]
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-workbench-overview',
    gameData: {
      ...MINIMAL_GAME_DATA,
      races: [makeRaceFixture({ name: 'Human', source: 'PHB', speed: 30 })],
      classes: classNames.map((name) =>
        makeClassFixture({
          name,
          casterProgression: undefined,
          classTableGroups: [],
          classFeatures: [],
        }),
      ),
      backgrounds: [
        { name: 'Soldier', source: 'PHB' },
        {
          name: 'Scout',
          source: 'PHB',
          startingEquipment: [{ a: [{ value: 100 }], b: [{ value: 200 }] }],
        },
      ],
      sources: [{ abbreviation: 'PHB', name: "Player's Handbook", group: 'Test' }],
    },
    characters: states.map(({ name, actionCount, classCount }) => ({
      ...base,
      id: name.toLowerCase().replace(/ /g, '-'),
      name,
      background: name === 'Overview long actions' ? 'Scout' : base.background,
      classProgression: classes.slice(0, classCount),
      provenance: {
        ...base.provenance!,
        choices: choices.slice(0, actionCount).map((choice) =>
          name === 'Overview long actions'
            ? {
                ...choice,
                sourceTag: {
                  ...choice.sourceTag,
                  sourceName: 'Scout',
                  label:
                    choice.sourceTag.label + ' from the campaign background options'.repeat(16),
                },
              }
            : choice,
        ),
      },
    })),
  })
  await page.reload()

  const attention = page.getByTestId('overview-attention')
  const manual = page.getByRole('complementary', { name: 'Manual Adjustments' })
  const summary = page.getByRole('region', { name: 'Character overview' })
  const combatStats = summary.locator('[data-slot="overview-combat-stats"]')
  const details = page.getByRole('region', { name: 'Character Details' })
  const workspace = page.locator('[data-slot="workspace-body"]')
  const chooseCharacter = async (name: string) => {
    await page.getByRole('button', { name: 'Characters', exact: true }).click()
    await selectCharacterFromHome(page, name)
    await expect(summary.getByRole('heading', { name, exact: true })).toBeVisible()
  }
  const expectTabbedActions = async () => {
    await expect(manual.getByRole('tablist')).toHaveCount(0)
    await expect(manual.getByRole('button', { name: 'Manage hit points' })).toBeVisible()
  }

  await selectCharacterFromHome(page, states[0].name)
  const empty = attention.getByText(
    'Your character has no pending choices at their current level.',
    {
      exact: true,
    },
  )
  await expect(empty).toBeVisible()
  const portrait = summary.getByRole('img', { name: /portrait$/ })
  await expect(portrait).toBeVisible()
  const save = page.getByRole('button', { name: 'Save character' })
  const levelUp = page.getByRole('button', { name: 'Level up character' })
  await expect(save).toBeVisible()
  await expect(levelUp).toBeVisible()
  await expect(attention.getByRole('heading', { name: 'All caught up' })).toBeVisible()
  await expect(
    summary.locator('p').filter({ hasText: /^Level 1 · Human · Fighter$/ }),
  ).toBeVisible()
  await expect(summary.getByText('Soldier · 2014 rules', { exact: true })).toBeVisible()
  const strength = summary.getByTestId('overview-ability-strength')
  await expect(strength.getByText('11', { exact: true })).toBeVisible()
  await expect(strength.getByText('(+0)', { exact: true })).toBeVisible()
  const skills = details.getByRole('tabpanel', { name: 'Skills', exact: true })
  await expect(skills.getByRole('region', { name: 'Tools' }).getByText('None')).toBeVisible()
  await details.getByRole('tab', { name: 'Resources' }).click()
  const passives = details
    .getByRole('tabpanel', { name: 'Resources' })
    .getByRole('region', { name: 'Passive checks' })
  await expect(passives.getByRole('term')).toHaveText(['Perception', 'Investigation', 'Insight'])
  await expect(passives.getByRole('definition')).toHaveText(['10', '10', '10'])
  await expect(combatStats.getByText('Passive Perception', { exact: true })).toBeVisible()
  await expect(attention.getByRole('list')).toHaveCount(0)
  await expectTabbedActions()
  await details.getByRole('tab', { name: 'Spells', exact: true }).click()
  await expect(details.getByRole('tabpanel')).toHaveCount(1)

  await chooseCharacter(states[1].name)
  await expect(attention.getByRole('heading', { name: 'Needs attention' })).toBeVisible()
  await expect(attention.getByRole('listitem')).toHaveCount(1)
  await expect(attention.getByText(/^\d+ required$/)).toHaveCount(0)
  await expect(attention.getByRole('button', { name: /View all/ })).toHaveCount(0)
  await expect(attention.getByRole('link', { name: /Finish Language 1/ })).toBeVisible()
  await expect(manual.getByRole('button', { name: /Add a level to/ })).toHaveCount(0)
  await details.getByRole('tab', { name: 'Equipment', exact: true }).click()
  await expect(details.getByRole('tabpanel', { name: 'Equipment' })).toBeVisible()

  await chooseCharacter(states[2].name)
  await expect(attention.getByRole('heading', { name: 'Needs attention' })).toBeVisible()
  const previewCount = await attention.getByRole('listitem').count()
  expect(previewCount).toBeGreaterThan(0)
  expect(previewCount).toBeLessThan(20)
  const actionTrigger = attention.getByRole('button', { name: 'View all 20 actions' })
  await actionTrigger.click()
  const allActions = page.getByRole('dialog', { name: 'Character setup' })
  const setupTitle = allActions.getByRole('heading', { name: 'Character setup' })
  await expect(setupTitle).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(allActions.getByRole('button', { name: 'Close', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(allActions.getByRole('link', { name: /^Finish Language 1\b/ })).toBeFocused()
  await expect(allActions.getByRole('listitem')).toHaveCount(20)
  await allActions.getByRole('link', { name: /^Finish Language 20/ }).focus()
  await expect(allActions.getByRole('link', { name: /^Finish Language 20/ })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(actionTrigger).toBeFocused()

  await page.getByRole('link', { name: 'Class', exact: true }).click()
  const switcher = page.getByRole('combobox', { name: 'Switch class' })
  const controls = page.getByRole('group', { name: 'Class level controls' })
  for (const name of ['Rogue', 'Monk']) {
    await switcher.click()
    await page.getByRole('option', { name: new RegExp(`^${name} · Level`) }).click()
    await controls.getByRole('button', { name: `Remove a level from ${name}` }).click()
    const remove = page.getByRole('alertdialog', { name: 'Remove Level' })
    await expect(remove).toBeVisible()
    await remove.getByRole('button', { name: 'Remove', exact: true }).click()
    await expect(remove).toBeHidden()
    await expect(controls).toBeFocused()
    await switcher.click()
    await expect(page.getByRole('option', { name: new RegExp(`^${name} · Level`) })).toHaveCount(0)
    await page.keyboard.press('Escape')
  }
  await page.getByRole('link', { name: /^Overview\b/ }).click()

  await details.getByRole('tab', { name: 'Resources' }).click()
  const resources = details.getByRole('tabpanel', { name: 'Resources' })
  for (const [mode, label] of Object.entries({
    walk: 'Walk 30 ft.',
    swim: 'Swim 25 ft.',
    fly: 'Fly 0 ft.',
    climb: 'Climb —',
  })) {
    await expect(resources.getByTestId(`overview-movement-${mode}`)).toHaveText(label)
  }
  await page.setViewportSize({ width: 740, height: 720 })
  expect(
    await workspace.evaluate((body) => body.scrollWidth - body.clientWidth),
  ).toBeLessThanOrEqual(1)
  const stats = manual
  for (const name of ['Manage hit points', 'Manage armor class', 'Manage movement']) {
    const button = stats.getByRole('button', { name })
    await expect(button).toBeVisible()
  }
  await actionTrigger.press('Enter')
  await expect(setupTitle).toBeFocused()
  await allActions.getByRole('link', { name: /^Finish Language 20/ }).press('Enter')
  await expect(page).toHaveURL(/\/build\/background\?attention=.*test-language-19/)

  await save.click()
  await expect(save).toBeDisabled()
  await page.setViewportSize({ width: 1600, height: 1000 })
  await chooseCharacter(states[3].name)
  await page.setViewportSize({ width: 740, height: 720 })
  const equipmentRow = attention.getByRole('listitem').filter({
    has: page.getByRole('link', { name: /^Finish Background starting equipment/ }),
  })
  await expect(equipmentRow).toBeVisible()
  await expect(attention.getByRole('heading', { name: 'Needs attention' })).toBeVisible()
  const thirdAction = attention.getByRole('link', { name: /^Finish Language 2/ })
  await thirdAction.focus()
  await expect(thirdAction).toBeInViewport()
  await expect(attention.getByRole('button', { name: 'View all 6 actions' })).toBeInViewport()
  await attention.getByRole('button', { name: 'View all 6 actions' }).click()
  const longAction = allActions.getByRole('link', { name: /^Finish Language 5/ })
  await expect(longAction).toBeVisible()
  await longAction.focus()
  await expect(longAction).toBeInViewport()
  expect(pageErrors).toEqual([])
})

test('Overview keeps hover and keyboard previews, including from old Review bookmarks', async ({
  page,
}) => {
  const character = makeCharacterFixture({
    name: 'Overview Portrait',
    portrait: 'assets/images/characters/placeholder_char_card.jpg',
    equipment: [
      {
        id: 'training-guide',
        name: 'Training Guide',
        type: 'G',
        quantity: 1,
        equipped: false,
        description: 'The field guide explains {@condition petrified|PHB}.',
      },
      {
        id: 'pocket-compass',
        name: 'Pocket Compass',
        type: 'G',
        quantity: 1,
        equipped: false,
        description: 'The needle points north.',
      },
    ],
  })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-overview-seed',
    gameData: {
      ...MINIMAL_GAME_DATA,
      conditions: [{ name: 'Petrified', source: 'PHB', entries: ['Turned to stone.'] }],
    },
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await expect(page).toHaveURL(/\/build\/overview$/)
  await expect(page.getByRole('heading', { name: character.name, exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Needs attention' })).toBeVisible()
  const overview = page.getByRole('main')
  await overview.getByRole('tab', { name: 'Equipment', exact: true }).click()
  const guide = overview.getByRole('button', { name: 'Training Guide ×1', exact: true })
  const compass = overview.getByRole('button', { name: 'Pocket Compass ×1', exact: true })
  await guide.hover()
  const hoveredGuide = page.getByRole('dialog', { name: 'Training Guide ×1 preview', exact: true })
  await expect(hoveredGuide.getByText(/The field guide explains/)).toBeVisible()
  await hoveredGuide.hover()
  await expect(hoveredGuide).toBeVisible()
  await compass.hover()
  await expect(hoveredGuide).toBeHidden()
  await expect(
    page
      .getByRole('dialog', { name: 'Pocket Compass ×1 preview' })
      .getByText('The needle points north.'),
  ).toBeVisible()
  await overview.getByRole('heading', { name: character.name, exact: true }).hover()
  await expect(page.getByRole('dialog', { name: 'Pocket Compass ×1 preview' })).toBeHidden()
  for (const route of ['/build/review', '/build/review?section=overview']) {
    await page.goto(`/#${route}`)
    await expect(page).toHaveURL(/\/build\/overview$/)
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible()
  }

  const panel = overview
  await expect(panel.getByRole('tabpanel', { name: 'Skills', exact: true })).toBeVisible()

  const portrait = panel.getByRole('img', { name: 'Overview Portrait portrait' })
  await expect(portrait).toBeVisible()
  await expect
    .poll(() => portrait.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0)
  await panel.getByRole('tab', { name: 'Equipment', exact: true }).click()
  const equipment = panel.getByRole('button', { name: 'Training Guide ×1', exact: true })
  await equipment.click()
  const item = page.getByRole('dialog', { name: 'Training Guide ×1 preview', exact: true })
  const conditionRef = item.getByRole('button', { name: /^petrified$/i })
  const condition = page.getByRole('dialog', { name: /^petrified preview$/i })
  await conditionRef.focus()
  await expect(condition).toBeVisible()
  await expect(condition.getByText('Turned to stone.')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(condition).toBeHidden()
  await expect(item).toBeVisible()
  await expect(conditionRef).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(item).toBeHidden()
  await expect(equipment).toBeFocused()
})
