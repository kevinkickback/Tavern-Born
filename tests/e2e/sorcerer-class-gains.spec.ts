import { readFileSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'
import { composeGameDataLayers } from '@/lib/5etools/contentLayers'
import { parseOptionalFeatures } from '@/lib/5etools/parsers/basic'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { makeBundledClassCastingLayer } from '../fixtures/classCastingFixtures'
import { makeOptionalDeclarationLayer } from '../fixtures/optionalClassDeclarationFixtures'
import { readPersistedCharacters, seedAppState, selectCharacterFromHome } from './helpers/startup'

test('Classic level gains show Warlock invocations and the Rogue Sneak Attack unlock once', async ({
  page,
}) => {
  const gameData = composeGameDataLayers([
    makeBundledClassCastingLayer('class/class-warlock.json'),
    makeBundledClassCastingLayer('class/class-rogue.json'),
  ])
  gameData.optionalfeatures = parseOptionalFeatures(
    JSON.parse(readFileSync('resources/srd/data/optionalfeatures.json', 'utf8')),
  )
  const actor = makeCharacterFixture({
    name: 'Classic Warlock',
    allowedSources: ['PHB'],
    classProgression: [{ name: 'Warlock', source: 'PHB', levels: 1 }],
  })
  await page.goto('/')
  await seedAppState(page, { sourcePath: 'e2e-classic-level-gains', gameData, characters: [actor] })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.setViewportSize({ width: 1000, height: 900 })
  await page.getByRole('button', { name: 'Level up character' }).click()
  const wizard = page.getByRole('dialog', { name: 'Level Up', exact: true })
  const gains = wizard.getByRole('region', { name: 'Level gains' })
  const wizardSize = () =>
    wizard.evaluate(({ clientHeight, clientWidth }) => ({ clientHeight, clientWidth }))
  const fullSize = await wizardSize()
  const gainsSize = () =>
    gains.evaluate(({ clientHeight, scrollHeight }) => ({ clientHeight, scrollHeight }))
  const advanceSize = await gainsSize()
  expect(advanceSize.clientHeight).toBe(advanceSize.scrollHeight)
  const invocations = gains.getByText('Invocations Known', { exact: true }).locator('..')
  await expect(invocations.locator('dd')).toHaveText('0 → 2')
  await expect(gains.getByText(/Eldritch Invocations/)).toHaveCount(0)
  const multiclass = wizard.getByRole('tab', { name: 'Multiclass' })
  const ignore = wizard.getByRole('switch', { name: 'Ignore requirements' })
  await multiclass.click()
  await expect(gains.getByText('Choose a class to preview its first level.')).toBeVisible()
  const placeholderSize = await gainsSize()
  expect(placeholderSize.clientHeight).toBe(placeholderSize.scrollHeight)
  expect(placeholderSize.clientHeight).toBeLessThan(advanceSize.clientHeight)
  const [tabs, toggle] = await Promise.all([multiclass.boundingBox(), ignore.boundingBox()])
  expect(toggle!.y - (tabs!.y + tabs!.height)).toBeGreaterThanOrEqual(10)
  await ignore.click()
  await wizard.getByRole('combobox').click()
  await page.getByRole('option', { name: /^Rogue\s*\(PHB\)/ }).click()
  await expect(gains.getByText(/Sneak Attack/)).toHaveCount(1)
  const rogueSize = await gainsSize()
  expect(rogueSize.clientHeight).toBe(rogueSize.scrollHeight)
  expect(rogueSize.clientHeight).toBeGreaterThan(placeholderSize.clientHeight)
  expect(await wizardSize()).toEqual(fullSize)
  await expect(
    gains.getByText('Sneak Attack', { exact: true }).locator('..').locator('dd'),
  ).toHaveText('1d6')

  const next = wizard.getByRole('button', { name: 'Next', exact: true })
  const apply = wizard.getByRole('button', { name: 'Apply level', exact: true })
  const review = wizard.getByRole('button', { name: 'Review level', exact: true })
  await next.click()
  await expect(review.or(apply)).toBeVisible()
  if (await review.isVisible()) await review.click()
  await expect(wizard.getByText('Skill Proficiencies · 1 choice', { exact: true })).toBeVisible()
  await wizard.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Level up character' }).click()
  await page.setViewportSize({ width: 680, height: 460 })
  const compact = await gainsSize()
  expect(compact.clientHeight).toBeLessThan(advanceSize.clientHeight)
  expect(compact.scrollHeight).toBeGreaterThan(compact.clientHeight)
  await next.hover({ trial: true })
  const footerPosition = await next.boundingBox()
  await gains.press('End')
  await expect.poll(() => gains.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await expect(next).toBeInViewport({ ratio: 1 })
  expect(await next.boundingBox()).toEqual(footerPosition)
})

async function openLevel(page: Page, level: number) {
  return page.getByRole('region', { name: `Level ${level} options` })
}

async function levelUp(page: Page, level: number, className: 'Sorcerer' | 'Warlock') {
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  const selectedClass = page.getByRole('region', { name: 'Selected class' })
  if (!(await selectedClass.getByRole('heading').textContent())?.startsWith(className)) {
    await page.getByRole('combobox', { name: 'Switch class' }).click()
    await page.getByRole('option', { name: new RegExp(`^${className} · Level`) }).click()
  }
  const controls = page.getByRole('group', { name: 'Class level controls' })
  await controls
    .getByRole('button', { name: `Add a level to ${className}`, exact: true })
    .first()
    .click()
  await expect(selectedClass.getByRole('status', { name: 'Class level' })).toHaveText(
    `Level ${level}`,
  )
  await page.getByRole('link', { name: 'Class', exact: true }).click()
}

async function chooseMetamagic(page: Page, level: number, names: string[]) {
  const group = (await openLevel(page, level)).getByRole('group', {
    name: 'Metamagic',
    exact: true,
  })
  await group.getByRole('button', { name: 'Choose', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText(`0/${names.length} selections`, { exact: true })).toBeVisible()
  const search = dialog.getByRole('textbox', { name: /search/i })
  await search.fill('Twinned Spell')
  await expect(
    dialog.locator('button[aria-pressed]').filter({ hasText: 'Twinned Spell' }),
  ).toHaveCount(0)
  for (const name of names) {
    await search.fill(name)
    const card = dialog.locator('button[aria-pressed]').filter({ hasText: name })
    await card.click({ position: { x: 8, y: 8 } })
    await expect(card).toHaveAttribute('aria-pressed', 'true')
  }
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(group.getByText('Complete', { exact: true })).toBeVisible()
}

async function openFeature(page: Page, level: number, feature: string, rules: RegExp) {
  const item = page
    .getByRole('region', { name: 'Class features' })
    .getByRole('button', { name: feature, exact: true })
  await expect(item.getByText(`Lvl ${level}`, { exact: true })).toBeVisible()
  await item.click()
  await expect(page.getByRole('heading', { name: feature, exact: true })).toBeVisible()
  await expect(page.getByText(rules).first()).toBeVisible()
}

for (const edition of ['2014', '2024'] as const) {
  test(`@focused ${edition} Sorcerer edits earned Metamagic and opens its later subclass features through save and reopen`, async ({
    page,
  }) => {
    test.setTimeout(90_000)
    const classic = edition === '2014'
    const source = classic ? 'PHB' : 'XPHB'
    const initialLevel = classic ? 3 : 2
    const subclass = classic ? 'Draconic Bloodline' : 'Draconic Sorcery'
    const capstone = classic ? 'Draconic Presence' : 'Dragon Companion'
    const wingsRules = classic
      ? /flying speed equal to your current speed/i
      : /fly speed of 60 feet/i
    const capstoneRules = classic ? /aura of awe or fear/i : /without a Material component/i
    const at10 = classic ? ['Careful Spell'] : ['Careful Spell', 'Distant Spell']
    const at17 = classic ? ['Empowered Spell'] : ['Empowered Spell', 'Extended Spell']
    const initial = ['Heightened Spell', 'Twinned Spell']
    const gameData = makeBundledClassCastingLayer('class/class-sorcerer.json')
    gameData.optionalfeatures = parseOptionalFeatures(
      JSON.parse(readFileSync('resources/srd/data/optionalfeatures.json', 'utf8')),
    )
    const actor = makeCharacterFixture({
      name: `Draconic Sorcerer ${edition}`,
      originSystem: edition,
      allowedSources: [source],
      classProgression: [{ name: 'Sorcerer', source, levels: 9, subclass, subclassSource: source }],
      classChoiceSelections: [
        {
          choiceId: `class:sorcerer|${source.toLowerCase()}|choice:metamagic|${initialLevel}`,
          label: 'Metamagic',
          kind: 'optional-feature',
          className: 'Sorcerer',
          classSource: source,
          classLevel: initialLevel,
          selected: initial.map((name) => ({
            entityType: 'optionalFeature',
            name,
            source,
            slotLevel: initialLevel,
          })),
        },
      ],
    })

    await page.goto('/')
    await seedAppState(page, {
      sourcePath: `e2e-sorcerer-gains-${edition}`,
      gameData,
      characters: [actor],
    })
    await page.reload()
    await selectCharacterFromHome(page, actor.name)
    await page.getByRole('link', { name: 'Class', exact: true }).click()

    for (let level = 10; level <= 18; level++) {
      await levelUp(page, level, 'Sorcerer')
      if (level === 10) await chooseMetamagic(page, 10, at10)
      if (level === 14) await openFeature(page, 14, 'Dragon Wings', wingsRules)
      if (level === 17) await chooseMetamagic(page, 17, at17)
      if (level === 18) await openFeature(page, 18, capstone, capstoneRules)
    }

    await page.getByRole('button', { name: 'Save character', exact: true }).click()
    const expected = [
      ...initial.map((name) => `${initialLevel}|${name}|${source}`),
      ...at10.map((name) => `10|${name}|${source}`),
      ...at17.map((name) => `17|${name}|${source}`),
    ].sort()
    await expect
      .poll(async () => {
        const row = (await readPersistedCharacters(page)).find(
          (value) => (value as { id: string }).id === actor.id,
        )
        const saved = characterPersistenceSchema.parse(row)
        return saved.classChoiceSelections
          ?.find((choice) => choice.label === 'Metamagic')
          ?.selected.map((choice) => `${choice.slotLevel}|${choice.name}|${choice.source}`)
          .sort()
      })
      .toEqual(expected)

    await page.reload()
    await selectCharacterFromHome(page, actor.name)
    await page.getByRole('link', { name: 'Class', exact: true }).click()
    for (const [level, names] of [
      [initialLevel, initial],
      [10, at10],
      [17, at17],
    ] as const) {
      const group = (await openLevel(page, level)).getByRole('group', {
        name: 'Metamagic',
        exact: true,
      })
      await expect(group.getByText('Complete', { exact: true })).toBeVisible()
      for (const name of names) await expect(group.getByText(name, { exact: true })).toBeVisible()
    }
    await openFeature(page, 14, 'Dragon Wings', wingsRules)
    await openFeature(page, 18, capstone, capstoneRules)
  })
}

test('@focused classic Battle Master chooses Maneuvers at the earned Fighter levels', async ({
  page,
}) => {
  test.setTimeout(90_000)
  const gameData = makeOptionalDeclarationLayer('class/class-fighter.json', (document) => {
    document.subclassFeature.push({
      name: 'Additional Maneuvers',
      className: 'Fighter',
      classSource: 'PHB',
      subclassShortName: 'Battle Master',
      subclassSource: 'PHB',
      source: 'PHB',
      level: 7,
      entries: ['At 7th level, you learn two additional maneuvers of your choice.'],
    })
    document.classFeature.push({
      name: 'Martial Archetype feature',
      className: 'Fighter',
      classSource: 'PHB',
      source: 'PHB',
      level: 18,
      entries: ['At 18th level, you gain a feature granted by your Martial Archetype.'],
    })
  })
  const cls = gameData.classes.find((entry) => entry.name === 'Fighter' && entry.source === 'PHB')
  const subclass = cls?.subclasses?.find(
    (entry) => entry.name === 'Battle Master' && entry.source === 'PHB',
  )
  const maneuvers = subclass?.normalizedRules?.choices.find(
    (choice) => choice.label === 'Maneuvers',
  )
  if (!maneuvers) throw new Error('Missing the configured Battle Master progression')
  const initial = ['Precision Attack', 'Trip Attack', 'Menacing Attack']
  const actor = makeCharacterFixture({
    name: 'Battle Master with earned maneuvers',
    allowedSources: ['PHB'],
    classProgression: [
      {
        name: 'Fighter',
        source: 'PHB',
        levels: 18,
        subclass: 'Battle Master',
        subclassSource: 'PHB',
      },
    ],
    classChoiceSelections: [
      {
        choiceId: maneuvers.id,
        label: 'Maneuvers',
        kind: 'optional-feature',
        className: 'Fighter',
        classSource: 'PHB',
        subclassName: 'Battle Master',
        subclassSource: 'PHB',
        classLevel: 3,
        selected: initial.map((name) => ({
          entityType: 'optionalFeature',
          name,
          source: 'PHB',
          slotLevel: 3,
        })),
      },
    ],
  })
  await page.goto('/')
  await seedAppState(page, { sourcePath: 'e2e-battle-master-gains', gameData, characters: [actor] })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  const attention = page.getByTestId('overview-attention')
  await attention.getByRole('button', { name: /^View all \d+ actions$/ }).click()
  const actions = page.getByRole('dialog', { name: 'Character setup' })
  await actions.getByRole('link', { name: /^Finish Maneuvers/ }).click()
  await expect(actions).toBeHidden()
  const selection = page
    .getByRole('listitem')
    .filter({ hasText: 'Maneuvers' })
    .filter({ hasText: 'Level 7' })
    .getByRole('button', { name: 'Select Maneuvers', exact: true })
  await expect(selection).toBeFocused()
  await selection.click()
  const dialog = page.getByRole('dialog')
  const search = dialog.getByRole('textbox', { name: /search/i })
  await search.fill('Precision Attack')
  await expect(
    dialog.locator('button[aria-pressed]').filter({ hasText: 'Precision Attack' }),
  ).toHaveCount(0)
  for (const name of ['Disarming Attack', 'Pushing Attack']) {
    await search.fill(name)
    await dialog
      .locator('button[aria-pressed]')
      .filter({ hasText: name })
      .click({ position: { x: 8, y: 8 } })
  }
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(dialog).toBeHidden()
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  const group = (await openLevel(page, 7)).getByRole('group', { name: 'Maneuvers', exact: true })
  await expect(group.getByText('Complete', { exact: true })).toBeVisible()
  await group.getByRole('button', { name: 'Additional Maneuvers', exact: true }).click()
  await expect(
    page.getByRole('heading', { level: 3, name: 'Additional Maneuvers', exact: true }),
  ).toBeVisible()
  for (const level of [10, 15]) {
    await (await openLevel(page, level))
      .getByRole('group', { name: 'Maneuvers', exact: true })
      .getByRole('button', { name: 'Choose', exact: true })
      .click()
    const picker = page.getByRole('dialog', { name: 'Choose Maneuvers', exact: true })
    await expect(picker.getByText(/^0\/2\b/)).toBeVisible()
    await picker.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(picker).toBeHidden()
  }
  await expect(
    (await openLevel(page, 18)).getByRole('group', { name: 'Maneuvers', exact: true }),
  ).toHaveCount(0)
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect
    .poll(async () => {
      const row = (await readPersistedCharacters(page)).find(
        (value) => (value as { id: string }).id === actor.id,
      )
      return characterPersistenceSchema
        .parse(row)
        .classChoiceSelections?.find((choice) => choice.choiceId === maneuvers.id)
        ?.selected.map((option) => option.slotLevel)
    })
    .toEqual([3, 3, 3, 7, 7])
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  await page.getByRole('link', { name: 'Class', exact: true }).click()
  for (const level of [3, 7]) {
    await expect(
      (await openLevel(page, level))
        .getByRole('group', { name: 'Maneuvers', exact: true })
        .getByText('Complete', { exact: true }),
    ).toBeVisible()
  }
})

for (const edition of ['2014', '2024'] as const) {
  test(`@focused ${edition} Warlock chooses and reopens additional Invocations at level 5`, async ({
    page,
  }) => {
    const classic = edition === '2014'
    const source = classic ? 'PHB' : 'XPHB'
    const initial = classic
      ? ['Armor of Shadows', 'Beast Speech']
      : ['Armor of Shadows', 'Mask of Many Faces', 'Eldritch Mind']
    const gained = classic ? ['Mask of Many Faces'] : ["Devil's Sight", 'Otherworldly Leap']
    const subclass = classic ? 'The Fiend' : 'Fiend Patron'
    const initialLevel = classic ? 2 : 1
    const choiceId = `class:warlock|${source.toLowerCase()}|choice:eldritch-invocations|${initialLevel}`
    const gameData = makeBundledClassCastingLayer('class/class-warlock.json')
    gameData.optionalfeatures = parseOptionalFeatures(
      JSON.parse(readFileSync('resources/srd/data/optionalfeatures.json', 'utf8')),
    )
    const actor = makeCharacterFixture({
      name: `Fiend Warlock ${edition}`,
      originSystem: edition,
      allowedSources: [source],
      classProgression: [{ name: 'Warlock', source, levels: 4, subclass, subclassSource: source }],
      classChoiceSelections: [
        {
          choiceId,
          label: 'Eldritch Invocations',
          kind: 'optional-feature',
          className: 'Warlock',
          classSource: source,
          classLevel: initialLevel,
          selected: initial.map((name, index) => ({
            entityType: 'optionalFeature',
            name,
            source,
            slotLevel: index === 0 ? initialLevel : 2,
          })),
        },
      ],
    })

    await page.goto('/')
    await seedAppState(page, {
      sourcePath: `e2e-warlock-gains-${edition}`,
      gameData,
      characters: [actor],
    })
    await page.reload()
    await selectCharacterFromHome(page, actor.name)
    await page.getByRole('link', { name: 'Class', exact: true }).click()
    await levelUp(page, 5, 'Warlock')
    const group = (await openLevel(page, 5)).getByRole('group', {
      name: 'Eldritch Invocations',
      exact: true,
    })
    await group.getByRole('button', { name: 'Choose', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Choose Eldritch Invocations' })
    await expect(
      dialog.getByText(`${initial.length}/${initial.length + gained.length} selections`, {
        exact: true,
      }),
    ).toBeVisible()
    const search = dialog.getByRole('textbox', { name: /search/i })
    for (const name of gained) {
      await search.fill(name)
      await dialog
        .locator('button[aria-pressed]')
        .filter({ hasText: name })
        .click({ position: { x: 8, y: 8 } })
    }
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).click()
    await expect(dialog).toBeHidden()
    await page.getByRole('button', { name: 'Save character', exact: true }).click()

    const expected = [
      ...initial.map((name, index) => `${index === 0 ? initialLevel : 2}|${name}`),
      ...gained.map((name) => `5|${name}`),
    ].sort()
    await expect
      .poll(async () => {
        const row = (await readPersistedCharacters(page)).find(
          (value) => (value as { id: string }).id === actor.id,
        )
        return characterPersistenceSchema
          .parse(row)
          .classChoiceSelections?.find((choice) => choice.choiceId === choiceId)
          ?.selected.map((option) => `${option.slotLevel}|${option.name}`)
          .sort()
      })
      .toEqual(expected)

    await page.reload()
    await selectCharacterFromHome(page, actor.name)
    await page.getByRole('link', { name: 'Class', exact: true }).click()
    const reopened = (await openLevel(page, 5)).getByRole('group', {
      name: 'Eldritch Invocations',
      exact: true,
    })
    await expect(reopened.getByText('Complete', { exact: true })).toBeVisible()
    for (const name of gained) await expect(reopened.getByText(name, { exact: true })).toBeVisible()
  })
}
