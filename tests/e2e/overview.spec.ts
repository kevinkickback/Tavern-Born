import { expect, test } from '@playwright/test'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeClassFixture, makeRaceFixture, makeSpellFixture } from '../fixtures/gameDataFixtures'
import {
  MINIMAL_GAME_DATA,
  openCharacterFromHome,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

test('Portrait Overview uses live data and keeps long setup lists bounded', async ({
  page,
}, testInfo) => {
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
      ...Array.from({ length: 72 }, (_, index) => ({
        id: `pack-supply-${index}`,
        name: `Pack supply ${index + 1}`,
        type: 'G' as const,
        quantity: 1,
        equipped: false,
        description: 'A stored supply.',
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
  const details = page.getByRole('region', { name: 'Character details' })
  const body = page.locator('[data-slot="workspace-body"]')
  const allActions = page.getByRole('dialog', { name: 'Character setup' })
  const builder = page.getByRole('button', { name: 'Builder', exact: true })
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

  let summaryTop: number | undefined
  try {
    try {
      await builder.click()
      await expect.poll(() => overviewRequested).toBe(true)
      await expect(summary).toHaveCount(0)
      await expect(page.getByText('Loading character overview…')).toHaveCount(1)
      await expect(skeleton).toHaveAttribute('aria-hidden', 'true')
      await expect(skeleton.locator('button, a, input, [tabindex]')).toHaveCount(0)
      await expect(skeleton.getByText('Manual Adjustments', { exact: true })).toBeVisible()
      await page.screenshot({ path: testInfo.outputPath('overview-skeleton.png') })
    } finally {
      releaseOverview()
    }
    await expect.poll(() => sectionsRequested).toBe(true)
    await expect(summary.getByRole('heading', { name: actor.name })).toBeVisible()
    await expect(summary.getByRole('heading', { name: actor.name })).toHaveCSS('font-size', '36px')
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
    await expect(skeleton.getByText('Character details', { exact: true })).toBeVisible()
    summaryTop = (await summary.boundingBox())?.y
    await page.screenshot({ path: testInfo.outputPath('overview-skeleton-partial.png') })
  } finally {
    releaseSections()
  }

  await expect(summary.getByRole('heading', { name: actor.name })).toBeVisible()
  await expect(page.getByRole('group', { name: 'Overview layout' })).toHaveCount(0)
  await expect(attention.getByRole('listitem')).toHaveCount(3)
  await expect(skeleton).toHaveCount(0)
  await expect(page.locator('body')).not.toHaveAttribute('data-overview-route-fallback', 'true')
  expect((await summary.boundingBox())?.y).toBe(summaryTop)
  await expect(manual.getByRole('button', { name: /Add a level to/ })).toHaveCount(3)
  await expect(summary.getByRole('region', { name: 'Passive checks' })).toHaveCount(0)
  const tabs = details.getByRole('tablist', { name: 'Character detail sections' })
  const skills = tabs.getByRole('tab', { name: 'Skills', exact: true })
  await expect(skills).toHaveAttribute('aria-selected', 'true')
  const skillsPanel = details.getByRole('tabpanel', { name: 'Skills', exact: true })
  const armorHeading = await skillsPanel
    .getByRole('heading', { name: 'Armor', exact: true })
    .boundingBox()
  const skillHeading = await skillsPanel
    .getByRole('heading', { name: 'Skills', exact: true })
    .boundingBox()
  expect(skillHeading!.x).toBeGreaterThan(armorHeading!.x + armorHeading!.width)
  expect(skillHeading!.y).toBeCloseTo(armorHeading!.y, 0)
  const passiveBand = skillsPanel.getByRole('region', { name: 'Passive checks' })
  await expect(passiveBand.getByRole('term')).toHaveCount(3)
  expect((await passiveBand.boundingBox())!.y).toBeGreaterThan(
    skillHeading!.y + skillHeading!.height,
  )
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
  await expect(inventory.locator('details')).toHaveCount(0)
  await tabs.getByRole('tab', { name: 'Sources', exact: true }).click()
  await expect(details.getByRole('button', { name: 'Configure sources' })).toHaveCount(0)
  const sourceRows = details.getByRole('list', { name: 'Content sources' }).getByRole('listitem')
  await expect
    .poll(() =>
      details
        .getByRole('list', { name: 'Content sources' })
        .evaluate((list) => getComputedStyle(list).gridTemplateColumns.split(' ').length),
    )
    .toBe(5)
  await expect(sourceRows).toHaveCount(3)
  const supplement = sourceRows.filter({ hasText: "Xanathar's Guide to Everything" })
  await expect(supplement.getByText('XGE', { exact: true })).toBeVisible()
  await expect(supplement).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(sourceRows.filter({ hasText: 'CUSTOM' }).getByText('Unavailable')).toBeVisible()
  await page.screenshot({
    animations: 'disabled',
    path: testInfo.outputPath('overview-flat-sources.png'),
  })
  await skills.click()
  const adjustmentTabs = manual.getByRole('tablist', { name: 'Manual Adjustments' })
  const statsTab = adjustmentTabs.getByRole('tab', { name: 'Stats' })
  await expect(statsTab.locator('svg')).toBeVisible()
  await statsTab.click()
  const stats = manual.getByRole('tabpanel', { name: 'Stats' })
  const names = ['Manage Hit Points', 'Manage Armor Class', 'Manage Movement']
  const tileBoxes = []
  for (const name of names) {
    const tile = stats.getByRole('button', { name, exact: true })
    const box = (await tile.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeLessThanOrEqual(72)
    tileBoxes.push(box)
    await expect(tile.locator('svg')).toHaveCSS('width', '20px')
    await tile.click()
    await expect(page.getByRole('dialog', { name })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(tile).toBeFocused()
  }
  expect(tileBoxes[2].x).toBeGreaterThan(tileBoxes[1].x)
  expect(tileBoxes[2].y).toBe(tileBoxes[0].y)
  await page.screenshot({
    animations: 'disabled',
    path: testInfo.outputPath('overview-compact-stat-controls.png'),
  })
  await adjustmentTabs.getByRole('tab', { name: 'Levels' }).click()
  await page.screenshot({
    animations: 'disabled',
    path: testInfo.outputPath('portrait-dashboard.png'),
  })
  const showAll = attention.getByRole('button', { name: 'View all 15 actions' })
  await showAll.click()
  await expect(allActions.getByRole('listitem')).toHaveCount(15)
  await page.keyboard.press('Escape')
  await expect(showAll).toBeFocused()
  await expect(page.getByLabel('15 items to review')).toBeVisible()
  await tabs.getByRole('tab', { name: 'Equipment', exact: true }).click()
  const equipment = details.getByRole('tabpanel', { name: 'Equipment', exact: true })
  await expect(equipment.getByText('Currency', { exact: true })).toBeVisible()
  await equipment.getByRole('button', { name: 'Component Pouch ×1' }).focus()
  await expect(page.getByRole('dialog', { name: 'Component Pouch ×1 preview' })).toBeVisible()
  await page.keyboard.press('Escape')
  await manual.getByRole('button', { name: 'Add a level to Fighter' }).click()
  await expect(manual.getByText('Level 4 · PHB')).toBeVisible()
  await expect(page.getByTestId('character-save-status')).toHaveText('Unsaved changes')

  const portrait = summary.getByRole('img', { name: `${actor.name} portrait`, exact: true })
  await expect(portrait).toHaveCSS('object-position', '50% 25%')

  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect(page.getByTestId('character-save-status')).toHaveText('Character saved')
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await expect(manual.getByText('Level 4 · PHB')).toBeVisible()
  await expect(portrait).toHaveCSS('object-position', '50% 25%')

  await page.setViewportSize({ width: 1420, height: 1040 })
  await expect(body).toHaveCSS('scrollbar-gutter', 'stable both-edges')
  const skillTab = details.getByRole('tab', { name: 'Skills', exact: true })
  const sourcesTab = details.getByRole('tab', { name: 'Sources', exact: true })
  const equipmentTab = tabs.getByRole('tab', { name: 'Equipment', exact: true })
  const workspaceHeight = () => body.evaluate((element) => element.clientHeight)
  const contentHeight = () =>
    body.evaluate((element) => {
      const { paddingTop, paddingBottom } = getComputedStyle(element)
      return (
        element.firstElementChild!.getBoundingClientRect().height +
        Number.parseFloat(paddingTop) +
        Number.parseFloat(paddingBottom)
      )
    })
  await skillTab.click()
  const skillCardHeight = (await details.boundingBox())!.height
  await sourcesTab.click()
  expect((await details.boundingBox())!.height).toBeCloseTo(skillCardHeight, 0)
  const sourceContentHeight = await contentHeight()
  await equipmentTab.click()
  const equipmentContentHeight = await contentHeight()
  expect(equipmentContentHeight).toBeGreaterThan(sourceContentHeight)
  await sourcesTab.click()
  const availableHeight = Math.round((equipmentContentHeight + sourceContentHeight) / 2)
  await page.setViewportSize({
    width: 1420,
    height: 1040 - (await workspaceHeight()) + availableHeight,
  })
  const overflows = () => body.evaluate((element) => element.scrollHeight > element.clientHeight)
  await expect.poll(overflows).toBe(false)
  const shortPanelSummary = (await summary.boundingBox())!
  await equipmentTab.click()
  await expect.poll(overflows).toBe(true)
  const tallPanelSummary = (await summary.boundingBox())!
  expect(tallPanelSummary.x).toBe(shortPanelSummary.x)
  expect(tallPanelSummary.width).toBe(shortPanelSummary.width)

  const scrollTop = () => body.evaluate((element) => element.scrollTop)
  await body.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  const scrolled = await scrollTop()
  expect(scrolled).toBeGreaterThan(0)
  const tabsTop = (await tabs.boundingBox())!.y
  await sourcesTab.click()
  await expect(sourcesTab).toBeFocused()
  expect(await scrollTop()).toBeCloseTo(scrolled, 0)
  expect((await tabs.boundingBox())!.y).toBeCloseTo(tabsTop, 0)
  await page.keyboard.press('Home')
  await expect(skillTab).toBeFocused()
  await expect(skillTab).toHaveAttribute('aria-selected', 'true')
  expect(await scrollTop()).toBeCloseTo(scrolled, 0)

  await equipmentTab.click()
  const inventoryHeight = (await equipment.boundingBox())!.height
  await sourcesTab.click()
  const sources = details.getByRole('tabpanel', { name: 'Sources', exact: true })
  expect((await sources.boundingBox())!.height).toBeLessThan(inventoryHeight)
  const sourcesLayout = sources.locator('..')
  expect((await sourcesLayout.boundingBox())!.height).toBeCloseTo(inventoryHeight, 0)
  expect((await tabs.boundingBox())!.y).toBeCloseTo(tabsTop, 0)

  await body.evaluate((element) => {
    element.scrollTop = 0
  })
  await expect.poll(overflows).toBe(false)
  await expect
    .poll(async () => (await sourcesLayout.boundingBox())!.height)
    .toBeLessThan(inventoryHeight)

  await page.setViewportSize({ width: 960, height: 720 })
  await expect(portrait).toHaveCSS('object-position', '50% 25%')
  await expect(details.getByRole('tab', { name: 'Equipment', exact: true })).toBeVisible()
  await details.getByRole('tab', { name: 'Equipment', exact: true }).click()
  await expect(details.getByRole('button', { name: 'Lantern ×1', exact: true })).toBeVisible()
  await expect
    .poll(() => body.evaluate((element) => element.scrollWidth <= element.clientWidth))
    .toBe(true)
  const narrow = await summary.boundingBox()
  const workspace = await body.boundingBox()
  expect(narrow!.x + narrow!.width).toBeLessThanOrEqual(workspace!.x + workspace!.width)

  await page.getByRole('button', { name: 'Characters', exact: true }).click()
  await selectCharacterFromHome(page, 'Vaela at rest')
  await expect(summary.getByRole('heading', { name: 'Vaela at rest', exact: true })).toBeVisible()
  await expect(summary.getByRole('heading', { name: actor.name, exact: true })).toHaveCount(0)
  await expect(skillTab).toHaveAttribute('aria-selected', 'true')
  await expect(attention.getByText('No required actions')).toBeVisible()
  await expect(attention.getByRole('button', { name: /View all/ })).toHaveCount(0)
  await tabs.getByRole('tab', { name: 'Equipment', exact: true }).click()
  await expect(equipment.getByText('No equipment carried.')).toBeVisible()
})

test('Overview adapts to zero, one, and many setup choices and class levels', async ({
  page,
}, testInfo) => {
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
    { name: 'Overview five actions', actionCount: 5, classCount: 4 },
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
  const abilityScores = summary.locator('[data-slot="overview-ability-scores"]')
  const details = page.getByRole('region', { name: 'Character details' })
  const workspace = page.locator('[data-slot="workspace-body"]')
  const chooseCharacter = async (name: string) => {
    await page.getByRole('button', { name: 'Characters', exact: true }).click()
    await selectCharacterFromHome(page, name)
    await expect(summary.getByRole('heading', { name, exact: true })).toBeVisible()
  }
  const alignedPanels = async () => {
    const [head, left, right, below] = await Promise.all(
      [summary, attention, manual, details].map((item) => item.boundingBox()),
    )
    return (
      !!head &&
      !!left &&
      !!right &&
      !!below &&
      right.x > left.x &&
      left.y >= head.y + head.height &&
      Math.abs(right.y - left.y) <= 1 &&
      Math.abs(right.height - left.height) <= 1 &&
      below.y >= Math.max(left.y + left.height, right.y + right.height)
    )
  }
  const panelLayout = async () => {
    const [left, right, below] = await Promise.all(
      [attention, manual, details].map((item) => item.boundingBox()),
    )
    return {
      attentionHeight: Math.round(left!.height),
      manualHeight: Math.round(right!.height),
      detailsTop: Math.round(below!.y - left!.y),
    }
  }
  const expectStableTabs = async () => {
    const expected = await panelLayout()
    expect(expected.attentionHeight).toBe(expected.manualHeight)
    for (const name of ['Stats', 'Multiclass', 'Levels']) {
      await manual.getByRole('tab', { name }).click()
      await expect(manual.getByRole('tabpanel')).toHaveCount(1)
      await expect(manual.getByRole('tabpanel', { name })).toBeVisible()
      const inactivePanels = manual.locator('[role="tabpanel"][inert]')
      await expect(inactivePanels).toHaveCount(2)
      for (const panel of await inactivePanels.all()) {
        await expect(panel).toHaveCSS('opacity', '0')
      }
      await expect.poll(panelLayout).toEqual(expected)
    }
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
  await expect(portrait.locator('..')).toHaveCSS('aspect-ratio', 'auto')
  const save = page.getByRole('button', { name: 'Save character' })
  const levelUp = page.getByRole('button', { name: 'Level up character' })
  await expect(save.getByText('Save changes')).toBeVisible()
  await expect(levelUp.getByText('Level Up')).toBeVisible()
  await expect(attention.getByRole('heading', { name: 'All caught up' })).toBeVisible()
  await expect(attention.getByRole('heading').locator('svg')).toHaveClass(/\btext-success\b/)
  await expect(combatStats).toHaveCSS('border-top-width', '1px')
  const [statsBox, scoresBox] = await Promise.all([
    combatStats.boundingBox(),
    abilityScores.boundingBox(),
  ])
  expect(scoresBox!.y).toBeGreaterThanOrEqual(statsBox!.y + statsBox!.height)
  await expect(summary.getByText('Level 1 · Human', { exact: true })).toBeVisible()
  await expect(summary.getByText('Fighter', { exact: true })).toHaveCSS('font-weight', '400')
  await expect(summary.getByText('Soldier · 2014 rules', { exact: true })).toBeVisible()
  const strength = summary.getByTestId('overview-ability-strength')
  const score = strength.getByText('11', { exact: true })
  const modifier = strength.getByText('(+0)', { exact: true })
  await expect(score).toHaveCSS('font-size', '24px')
  await expect(modifier).toBeVisible()
  const [scoreBox, modifierBox] = await Promise.all([score.boundingBox(), modifier.boundingBox()])
  expect(modifierBox!.y).toBeGreaterThanOrEqual(scoreBox!.y + scoreBox!.height)
  await expect(abilityScores.getByRole('region', { name: 'Passive checks' })).toHaveCount(0)
  const skills = details.getByRole('tabpanel', { name: 'Skills', exact: true })
  const passives = skills.getByRole('region', { name: 'Passive checks' })
  await expect(passives.getByRole('term')).toHaveText(['Perception', 'Investigation', 'Insight'])
  await expect(passives.getByRole('definition')).toHaveText(['10', '10', '10'])
  await expect(summary.getByTestId('overview-movement-walk')).toHaveCount(0)
  for (const label of [
    'Armor Class',
    'Max HP',
    'Proficiency',
    'Initiative',
    'Passive Perception',
  ]) {
    await expect(combatStats.getByText(label, { exact: true }).locator('..')).toHaveCSS(
      'text-align',
      'center',
    )
  }
  const perception = combatStats.getByText('Passive Perception', { exact: true }).locator('..')
  await expect(perception.getByText('10', { exact: true })).toHaveCSS('font-size', '24px')
  await expect(attention.getByRole('list')).toHaveCount(0)
  await expect.poll(alignedPanels).toBe(true)
  const [attentionBox, manualBox] = await Promise.all([
    attention.boundingBox(),
    manual.boundingBox(),
  ])
  expect(attentionBox!.width).toBeGreaterThan(manualBox!.width * 1.5)
  const minimumHeight = (await attention.boundingBox())!.height
  expect(minimumHeight).toBeGreaterThanOrEqual(190)
  const attentionHeader = attention.getByRole('heading').locator('..')
  const neutralColor = await attentionHeader.evaluate(
    (header) => getComputedStyle(header).borderInlineStartColor,
  )
  for (const section of [attention, manual]) {
    await expect(section).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  }
  const controlsBand = attention.locator('..')
  const bandBackground = await controlsBand.evaluate(
    (band) => getComputedStyle(band).backgroundColor,
  )
  expect(bandBackground).not.toBe('rgba(0, 0, 0, 0)')
  await expect(attentionHeader).not.toHaveCSS('background-color', bandBackground)
  expect(
    await attentionHeader.evaluate((header) => {
      const style = getComputedStyle(header)
      return (
        style.getPropertyValue('--overview-attention-wash').trim() ===
        style.getPropertyValue('--surface-hover').trim()
      )
    }),
  ).toBe(true)
  await expect(details).toHaveCSS('background-color', bandBackground)
  const frame = await summary.evaluate((panel) => {
    const style = getComputedStyle(panel)
    return { radius: style.borderRadius, width: style.borderTopWidth, color: style.borderTopColor }
  })
  expect(frame.radius).not.toBe('0px')
  expect(frame.width).toBe('1px')
  for (const band of [controlsBand, details]) {
    await expect(band).toHaveCSS('border-radius', frame.radius)
    await expect(band).toHaveCSS('border-top-width', frame.width)
    await expect(band).toHaveCSS('border-top-color', frame.color)
    await expect(band).toHaveCSS('box-shadow', 'none')
  }
  await expect(empty).toHaveCSS('place-items', 'center')
  await expectStableTabs()
  await expect(skills.getByText('◆ Expertise · ● Proficient')).toBeVisible()
  await details.getByRole('tab', { name: 'Spells', exact: true }).click()
  await expect(details.getByRole('tabpanel')).toHaveCount(1)
  await page.screenshot({ path: testInfo.outputPath('overview-zero-actions.png') })

  await chooseCharacter(states[1].name)
  await expect(attention.getByRole('heading', { name: 'Needs attention' })).toBeVisible()
  await expect(attention.getByRole('listitem')).toHaveCount(1)
  await expect(attention.getByRole('listitem')).toHaveCSS('border-bottom-width', '1px')
  await expect(attention.getByText('1 required', { exact: true })).toBeVisible()
  await expect(attention.getByRole('button', { name: /View all/ })).toHaveCount(0)
  const action = attention.getByRole('link', { name: /Finish Language 1/ })
  const adjustmentHeader = manual.getByRole('heading', { name: 'Manual Adjustments' }).locator('..')
  await expect(attentionHeader).not.toHaveCSS(
    'background-color',
    await adjustmentHeader.evaluate((node) => getComputedStyle(node).backgroundColor),
  )
  await expect(action.locator('..')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(action).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  const restingColor = await action.evaluate((row) => getComputedStyle(row).backgroundColor)
  await action.hover()
  await expect
    .poll(() => action.evaluate((row) => getComputedStyle(row).backgroundColor))
    .not.toBe(restingColor)
  expect(
    await attentionHeader.evaluate((header) => getComputedStyle(header).borderInlineStartColor),
  ).not.toBe(neutralColor)
  await expect(manual.getByRole('button', { name: /Add a level to/ })).toHaveCount(2)
  await expect(
    manual.getByRole('button', { name: 'Add a level to Fighter' }).locator('../..'),
  ).toHaveCSS('border-bottom-width', '1px')
  await expect.poll(alignedPanels).toBe(true)
  expect((await attention.boundingBox())!.height).toBeGreaterThanOrEqual(minimumHeight)
  await details.getByRole('tab', { name: 'Equipment', exact: true }).click()
  await expect(details.getByRole('tabpanel', { name: 'Equipment' })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('overview-one-action.png') })

  await chooseCharacter(states[2].name)
  await expect(attention.getByRole('listitem')).toHaveCount(4)
  await expect(attention.getByRole('button', { name: 'View all 5 actions' })).toBeVisible()
  await expect(manual.getByRole('button', { name: 'View all 4 classes' })).toBeVisible()

  await chooseCharacter(states[3].name)
  await expect(attention.getByText('20 required', { exact: true })).toBeVisible()
  await expect(attention.getByRole('listitem')).toHaveCount(4)
  await expect(attention.getByRole('link', { name: /^Finish Language 5\b/ })).toHaveCount(0)
  await expect(attention.getByRole('list').locator('..')).toHaveCSS('overflow-y', 'clip')
  await expect.poll(alignedPanels).toBe(true)
  await expectStableTabs()
  await page.screenshot({ path: testInfo.outputPath('overview-many-actions.png') })
  const actionTrigger = attention.getByRole('button', { name: 'View all 20 actions' })
  await expect(actionTrigger).toHaveCSS('border-width', '0px')
  await expect(actionTrigger).toHaveCSS('align-self', 'flex-end')
  const actionTriggerBox = (await actionTrigger.boundingBox())!
  const lastActionBox = (await attention.getByRole('listitem').last().boundingBox())!
  expect(actionTriggerBox.x + actionTriggerBox.width).toBeCloseTo(
    lastActionBox.x + lastActionBox.width,
    0,
  )
  await actionTrigger.click()
  const allActions = page.getByRole('dialog', { name: 'Character setup' })
  await expect(allActions.getByRole('listitem')).toHaveCount(20)
  await allActions.getByRole('link', { name: /^Finish Language 20/ }).focus()
  await expect(allActions.getByRole('link', { name: /^Finish Language 20/ })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(actionTrigger).toBeFocused()

  const levels = manual.getByRole('tabpanel', { name: 'Levels' })
  await expect(levels.getByRole('button', { name: /Add a level to/ })).toHaveCount(3)
  const classTrigger = levels.getByRole('button', { name: 'View all 5 classes' })
  await classTrigger.click()
  const allClasses = page.getByRole('dialog', { name: 'Class levels' })
  await expect(allClasses.getByRole('button', { name: /Add a level to/ })).toHaveCount(5)
  await allClasses.getByRole('button', { name: 'Remove a level from Rogue' }).click()
  const remove = page.getByRole('alertdialog', { name: /Remove Level/i })
  await expect(remove).toBeVisible()
  await remove.getByRole('button', { name: /Remove/i }).click()
  await expect(allClasses.getByRole('button', { name: 'Add a level to Rogue' })).toHaveCount(0)
  await expect(remove).toBeHidden()
  await expect(allClasses.getByRole('heading', { name: 'Class levels' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(levels.getByRole('button', { name: 'View all 4 classes' })).toBeFocused()
  await levels.getByRole('button', { name: 'View all 4 classes' }).click()
  await allClasses.getByRole('button', { name: 'Remove a level from Monk' }).click()
  await remove.getByRole('button', { name: /Remove/i }).click()
  await expect(remove).toBeHidden()
  await expect(allClasses.getByRole('heading', { name: 'Class levels' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(manual.getByRole('heading', { name: 'Manual Adjustments' })).toBeFocused()
  await expect(levels.getByRole('button', { name: /View all/ })).toHaveCount(0)
  await expect(attention.getByRole('listitem')).toHaveCount(3)
  await expect.poll(alignedPanels).toBe(true)

  await details.getByRole('tab', { name: 'Resources' }).click()
  const resources = details.getByRole('tabpanel', { name: 'Resources' })
  const movement = resources.getByRole('heading', { name: 'Movement' })
  await expect(movement).toHaveCSS('text-transform', 'uppercase')
  for (const [mode, label] of Object.entries({
    walk: 'Walk 30 ft.',
    swim: 'Swim 25 ft.',
    fly: 'Fly 0 ft.',
    climb: 'Climb —',
  })) {
    await expect(resources.getByTestId(`overview-movement-${mode}`)).toHaveText(label)
  }
  await page.setViewportSize({ width: 740, height: 720 })
  const compactMovement = (await movement.boundingBox())!
  const compactScores = (await abilityScores.boundingBox())!
  expect(compactMovement.y).toBeGreaterThanOrEqual(compactScores.y + compactScores.height)
  await expect
    .poll(async () => {
      const [left, right] = await Promise.all([attention.boundingBox(), manual.boundingBox()])
      return !!left && !!right && Math.abs(right.x - left.x) <= 1 && right.y >= left.y + left.height
    })
    .toBe(true)
  expect(
    await workspace.evaluate((body) => body.scrollWidth - body.clientWidth),
  ).toBeLessThanOrEqual(1)
  await expectStableTabs()
  await manual.getByRole('tab', { name: 'Stats' }).click()
  const stats = manual.getByRole('tabpanel', { name: 'Stats' })
  for (const name of ['Manage Hit Points', 'Manage Armor Class', 'Manage Movement']) {
    const button = stats.getByRole('button', { name })
    await expect(button).toBeVisible()
    await expect(button).toHaveCSS('justify-content', 'center')
  }
  await page.screenshot({ path: testInfo.outputPath('overview-compact.png'), fullPage: true })
  await actionTrigger.click()
  await allActions.getByRole('link', { name: /^Finish Language 20/ }).click()
  await expect(page).toHaveURL(/\/build\/proficiencies\?attention=choice%3Atest-language-19/)

  await save.click()
  await expect(save).toBeDisabled()
  await page.setViewportSize({ width: 1600, height: 1000 })
  await expect(save.getByText('Save changes')).toBeVisible()
  await expect(levelUp.getByText('Level Up')).toBeVisible()
  await chooseCharacter(states[4].name)
  const equipmentRow = attention.getByRole('listitem').filter({
    has: page.getByRole('button', { name: 'Choose equipment here' }),
  })
  await expect(equipmentRow).toBeVisible()
  const equipmentHeight = async () => (await equipmentRow.boundingBox())!.height
  const wideEquipmentHeight = await equipmentHeight()
  await page.setViewportSize({ width: 620, height: 720 })
  await expect.poll(equipmentHeight).toBeGreaterThan(wideEquipmentHeight)
  await page.setViewportSize({ width: 1600, height: 1000 })
  await expect.poll(equipmentHeight).toBe(wideEquipmentHeight)
  await page.setViewportSize({ width: 740, height: 720 })
  await expect(attention.getByText('6 required', { exact: true })).toBeVisible()
  await expectStableTabs()
  expect((await attention.boundingBox())!.height).toBeLessThanOrEqual(320)
  const preview = attention.getByRole('list').locator('..')
  await expect(preview).toHaveCSS('overflow-y', 'clip')
  await expect
    .poll(() => attention.evaluate((panel) => panel.scrollHeight - panel.clientHeight))
    .toBeLessThanOrEqual(1)
  const thirdAction = attention.getByRole('link', { name: /^Finish Language 2/ })
  await thirdAction.focus()
  await expect(thirdAction).toBeInViewport()
  await expect(attention.getByRole('button', { name: 'View all 6 actions' })).toBeInViewport()
  await attention.getByRole('button', { name: 'View all 6 actions' }).click()
  const longAction = allActions.getByRole('link', { name: /^Finish Language 5/ })
  await expect(longAction.getByText(/Finish Language 5/)).toHaveCSS('white-space', 'normal')
  expect(pageErrors).toEqual([])
})

test('Overview keeps hover and keyboard previews, including from old Review bookmarks', async ({
  page,
}, testInfo) => {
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
  await expect(page.getByRole('link', { name: 'Open character sheet' })).toHaveCount(0)
  const overview = page.getByRole('main')
  await overview.getByRole('tab', { name: 'Equipment', exact: true }).click()
  const guide = overview.getByRole('button', { name: 'Training Guide ×1', exact: true })
  const compass = overview.getByRole('button', { name: 'Pocket Compass ×1', exact: true })
  const [guideBox, compassBox] = await Promise.all([guide.boundingBox(), compass.boundingBox()])
  expect(guideBox!.y).toBe(compassBox!.y)
  expect(guideBox!.x).not.toBe(compassBox!.x)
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
  const sections = panel.getByRole('tablist', { name: 'Character detail sections' })
  await expect(sections.getByRole('tab')).toHaveCount(8)
  await expect(panel.getByRole('tabpanel', { name: 'Skills', exact: true })).toBeVisible()

  const portrait = panel.getByRole('img', { name: 'Overview Portrait portrait' })
  await expect(portrait).toBeVisible()
  await expect
    .poll(() => portrait.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0)
  const presentation = await portrait.evaluate((image: HTMLImageElement) => ({
    objectFit: getComputedStyle(image).objectFit,
    objectPosition: getComputedStyle(image).objectPosition,
    transform: getComputedStyle(image).transform,
    frameWidth: image.parentElement?.getBoundingClientRect().width,
    frameHeight: image.parentElement?.getBoundingClientRect().height,
  }))
  expect(presentation.objectFit).toBe('cover')
  expect(presentation.objectPosition).toBe('50% 25%')
  expect(presentation.transform).toBe('none')
  expect(presentation.frameWidth).toBeGreaterThan(0)
  expect(presentation.frameHeight).toBeGreaterThan(0)
  await panel.screenshot({ path: testInfo.outputPath('overview.png') })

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
