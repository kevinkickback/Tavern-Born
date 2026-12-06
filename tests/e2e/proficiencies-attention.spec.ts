import { expect, test } from '@playwright/test'
import { parseBackgrounds, parseItems } from '@/lib/5etools/parsers/basic'
import { prepareToolProficiencySources } from '@/lib/5etools/toolProficiencySource'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import { resolveConcreteToolChoiceCommand } from '@/lib/character/commands/featCommands'
import { buildToolSubtypeOptionsByKind } from '@/lib/character/toolProficiencyChoices'
import { applyBackgroundGrants } from '@/lib/provenance'
import type { GameData } from '@/types/5etools'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import {
  MINIMAL_GAME_DATA,
  readPersistedCharacters,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

const acolyte = {
  name: 'Acolyte',
  source: 'PHB',
  languageProficiencies: [{ anyStandard: 2 }],
  skillProficiencies: [{ choose: { from: ['Acrobatics', 'Arcana'], count: 1 } }],
}

const GAME_DATA: GameData = {
  ...MINIMAL_GAME_DATA,
  backgrounds: parseBackgrounds([acolyte]) as GameData['backgrounds'],
  skills: [
    { name: 'Acrobatics', ability: 'dex' },
    { name: 'Arcana', ability: 'int' },
  ],
  languages: [
    { name: 'Common', source: 'PHB', type: 'standard' },
    { name: 'Dwarvish', source: 'PHB', type: 'standard' },
    { name: 'Elvish', source: 'PHB', type: 'standard' },
    { name: 'Gnomish', source: 'PHB', type: 'standard' },
  ],
  sources: [{ abbreviation: 'PHB', name: "Player's Handbook", group: 'core', year: 2014 }],
}

const attentionLink = (choiceId: string) =>
  `/#/build/proficiencies?attention=${encodeURIComponent(`choice:${choiceId}`)}`

test('Background keeps a saved tool in its category after its source is filtered', async ({
  page,
}) => {
  const background = {
    name: 'Urban Bounty Hunter',
    source: 'SCAG',
    toolProficiencies: [
      { choose: { from: ['gaming set', 'musical instrument', "thieves' tools"], count: 2 } },
    ],
  }
  const backgrounds = parseBackgrounds([background]) as GameData['backgrounds']
  const parsedItems = parseItems({
    item: [
      { name: 'Bandore', source: 'FRHoF', type: 'INS|XPHB', rarity: 'none', weight: 3 },
      { name: 'Flute', source: 'XPHB', type: 'INS|XPHB', rarity: 'none', weight: 1 },
      { name: 'Dice Set', source: 'XPHB', type: 'GS|XPHB', rarity: 'none', weight: 0.1 },
    ],
  }) as GameData['items']
  const items = prepareToolProficiencySources(parsedItems, parsedItems)
  const actor = makeCharacterFixture({
    name: 'Retained Tool Pick',
    originSystem: '2024',
    allowedSources: ['XPHB', 'SCAG', 'FRHoF'],
    background: background.name,
    backgroundSource: background.source,
  })
  actor.provenance = applyBackgroundGrants(backgrounds[0], actor.provenance)
  const choice = actor.provenance.choices.find(({ domain }) => domain === 'tools')!
  const character = {
    ...applyCharacterCommandResult(
      actor,
      resolveConcreteToolChoiceCommand(
        actor,
        choice,
        'Bandore',
        true,
        buildToolSubtypeOptionsByKind({ items }),
      ),
    ),
    allowedSources: ['XPHB', 'SCAG'],
  }
  expect(character.proficiencies.tools.map((name) => name.toLowerCase())).toContain('bandore')
  await page.goto('/')
  await seedAppState(page, {
    gameData: {
      ...MINIMAL_GAME_DATA,
      backgrounds,
      items,
      sources: [
        { abbreviation: 'XPHB', name: "Player's Handbook", group: 'core', year: 2024 },
        {
          abbreviation: 'SCAG',
          name: "Sword Coast Adventurer's Guide",
          group: 'supplement',
          year: 2015,
        },
        { abbreviation: 'FRHoF', name: 'Heroes of Faerûn', group: 'supplement', year: 2025 },
      ],
    },
    sourcePath: 'e2e-retained-tool-source',
    characters: [character],
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Background', exact: true }).click()
  const first = page.getByRole('combobox', {
    name: /^Tool Proficiency · Urban Bounty Hunter .* · Choice 1$/,
  })
  const second = page.getByRole('combobox', {
    name: /^Tool Proficiency · Urban Bounty Hunter .* · Choice 2$/,
  })
  await expect(first).toHaveText('Bandore')
  await second.click()
  await expect(page.getByRole('option', { name: 'Flute', exact: true })).toHaveCount(0)
  await page.getByRole('option', { name: 'Dice Set', exact: true }).click()
  await expect(second).toHaveText('Dice Set')
  await page.getByRole('button', { name: 'Save character', exact: true }).click()
  await expect
    .poll(async () => {
      const [saved] = await readPersistedCharacters(page)
      return (saved as typeof character).provenance.choices
        .find(({ id }) => id === choice.id)
        ?.selected.map((name) => name.toLowerCase())
    })
    .toEqual(['bandore', 'dice set'])
})

test('legacy proficiency links open the exact Build decision or the Build page', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const character = makeCharacterFixture({
    id: 'proficiency-attention-character',
    name: 'Proficiency Attention',
    background: acolyte.name,
    backgroundSource: acolyte.source,
  })
  character.provenance = applyBackgroundGrants(acolyte, character.provenance)
  const languageChoice = character.provenance.choices.find(({ domain }) => domain === 'languages')!
  const skillChoice = character.provenance.choices.find(({ domain }) => domain === 'skills')!

  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-proficiency-attention-seed',
    gameData: GAME_DATA,
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.evaluate(() => localStorage.setItem('tb:layout:build:choices-width', '62'))
  await page.getByRole('link', { name: 'Build', exact: true }).click()
  const leftPane = page.locator('[data-slot="split-pane-left"]')
  const rightPane = page.locator('[data-slot="split-pane-right"]')
  const emptyHistory = rightPane.getByText('No history yet.')
  const initialLeft = (await leftPane.boundingBox())!
  expect(Math.abs(initialLeft.width - (await rightPane.boundingBox())!.width)).toBeLessThan(2)
  await expect(
    page.getByRole('separator', { name: 'Resize Build panes', includeHidden: true }),
  ).toHaveCount(0)
  await expect(rightPane).toBeVisible()
  await expect(emptyHistory).toBeVisible()
  await expect(page.getByText(/required choices complete/)).toHaveCount(0)
  await page.getByRole('button', { name: 'Collapse history panel' }).click()
  await expect(rightPane).toBeHidden()
  await page.getByRole('button', { name: 'Expand history panel' }).click()
  await expect(rightPane).toBeVisible()
  await expect(emptyHistory).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(attentionLink(languageChoice.id))

  await expect(page).toHaveURL(/#\/build\/choices\?attention=/)
  await expect(page.getByRole('link', { name: 'Build', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(page.getByRole('link', { name: /Overview.*items to review/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Character Build' })).toHaveCount(0)
  const selectionsHeader = leftPane.locator('header')
  await expect(selectionsHeader.getByText(/^\d+ choices$/)).toHaveCount(0)
  const groupBy = selectionsHeader.getByRole('combobox', { name: 'Group by' })
  const search = selectionsHeader.getByRole('searchbox', { name: 'Search choices' })
  const filter = selectionsHeader.getByRole('button', { name: 'Filter choices' })
  const filterOptions = leftPane.getByRole('group', { name: 'Choice status' })
  await expect(groupBy).toHaveText('Choice Type')
  await expect(search).toBeVisible()
  expect((await groupBy.boundingBox())!.width).toBeLessThanOrEqual(176)
  await expect(filter).toHaveAttribute('aria-expanded', 'false')
  await expect(filterOptions).toBeHidden()
  await page.setViewportSize({ width: 900, height: 720 })
  await page.evaluate(async () => {
    const preferencesPath = '/src/store/appPreferencesStore.ts'
    const { useAppPreferencesStore } = await import(preferencesPath)
    useAppPreferencesStore.getState().setUiScale(120)
  })
  await expect
    .poll(() =>
      page.locator('main').evaluate(({ scrollWidth, clientWidth }) => scrollWidth - clientWidth),
    )
    .toBeLessThanOrEqual(1)
  const language = page.getByRole('button', { name: 'Choose Languages', exact: true })
  await expect(language).toBeFocused()
  await expect(language).toHaveAccessibleDescription('Acolyte (PHB)')
  const workspaces = page.getByRole('tablist', { name: 'Workspace pane' })
  const history = workspaces.getByRole('tab', { name: 'History', exact: true })
  await history.click()
  await expect(history).toHaveAttribute('aria-selected', 'true')
  await expect(leftPane).toBeHidden()
  await expect(rightPane).toBeVisible()
  await expect(emptyHistory).toBeVisible()
  await workspaces.getByRole('tab', { name: 'Selections', exact: true }).click()
  const skillGroup = page.getByRole('button', { name: /^Skill Proficiencies .* required$/ })
  await expect(skillGroup).toHaveAttribute('aria-expanded', 'false')
  await expect(skillGroup.locator('svg[aria-hidden="true"]')).toHaveCount(2)
  await skillGroup.click()
  await filter.click()
  await expect(filter).toHaveAttribute('aria-expanded', 'true')
  await expect(filterOptions).toBeVisible()
  const searchBounds = (await search.boundingBox())!
  expect((await filterOptions.boundingBox())!.y).toBeGreaterThanOrEqual(
    searchBounds.y + searchBounds.height,
  )
  const attention = filterOptions.getByRole('button', { name: 'Needs Attention', exact: true })
  await attention.click()
  await filter.click()
  await expect(filterOptions).toBeHidden()
  await expect(filter).toHaveAccessibleDescription('Status filter: Needs Attention')
  await language.click()
  const picker = page.getByRole('dialog', { name: 'Languages' })
  const languageChoices = picker.getByRole('combobox', { name: /Language Proficiency/ })
  await languageChoices.nth(0).click()
  await expect(page.getByRole('option', { name: 'Common' })).toHaveCount(0)
  await page.getByRole('option', { name: 'Elvish' }).click()
  await languageChoices.nth(1).click()
  await expect(page.getByRole('option', { name: 'Elvish' })).toHaveCount(0)
  await page.getByRole('option', { name: 'Gnomish' }).click()
  await expect(
    leftPane
      .locator('h3')
      .filter({ hasText: 'Languages' })
      .getByText('0 / 1 required', { exact: true }),
  ).toBeVisible()
  await picker.getByRole('button', { name: 'Apply' }).click()
  const skills = page.getByRole('button', { name: 'Choose Skill Proficiencies', exact: true })
  await expect(skills).toBeFocused()
  await expect(language).toHaveCount(0)
  await page.getByRole('button', { name: 'Save character' }).click()

  await groupBy.click()
  await page.getByRole('option', { name: 'Source' }).click()
  const sourceGroup = page.getByRole('button', { name: /^Background: Acolyte .* required$/ })
  await expect(sourceGroup).toBeVisible()
  await expect(sourceGroup.locator('svg[aria-hidden="true"]')).toHaveCount(2)
  await groupBy.click()
  await page.getByRole('option', { name: 'Choice Type' }).click()
  await filter.click()
  await expect(attention).toHaveAttribute('aria-pressed', 'true')
  await filterOptions.getByRole('button', { name: 'Completed', exact: true }).click()
  await search.fill('elvish')
  const changeLanguage = page.getByRole('button', { name: 'Change Languages', exact: true })
  await changeLanguage.click()
  const first = languageChoices.nth(0)
  const second = languageChoices.nth(1)
  await expect(first).toHaveText('Elvish')
  await expect(second).toHaveText('Gnomish')
  await first.press('c')
  await expect(first).toHaveText('Elvish')
  await first.click()
  await expect(page.getByRole('option', { name: 'Gnomish' })).toHaveCount(0)
  await page.getByRole('option', { name: 'Clear selection' }).click()
  await expect(first).toHaveText('Choose language')
  await expect(second).toHaveText('Gnomish')
  await first.click()
  await page.getByRole('option', { name: 'Dwarvish' }).click()
  await expect(
    page.getByRole('button', { name: 'Save character', includeHidden: true }),
  ).toBeDisabled()
  await picker.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(changeLanguage).toBeFocused()
  await expect(page.getByText('Elvish, Gnomish', { exact: true })).toBeVisible()
  await expect(page.getByText('Dwarvish', { exact: true })).toHaveCount(0)
  await changeLanguage.click()
  await first.click()
  await page.getByRole('option', { name: 'Dwarvish' }).click()
  await expect(second).toHaveText('Gnomish')
  await picker.getByRole('button', { name: 'Apply' }).click()
  await expect(search).toBeFocused()
  await page.getByRole('button', { name: 'Save character' }).click()
  await search.fill('dwarvish')
  await expect(changeLanguage).toBeVisible()
  const group = page.getByRole('button', { name: /^Languages .* required$/ })
  await group.click()
  await expect(group).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('button', { name: 'Change Languages' })).toHaveCount(0)

  await page.goto(attentionLink(skillChoice.id))
  await expect(skills).toBeFocused()
  await expect(search).toBeEmpty()
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.goto(attentionLink(skillChoice.id))
  await expect(skills).toBeFocused()
  await page.setViewportSize({ width: 900, height: 720 })
  await history.click()
  await expect(rightPane).toBeVisible()
  await page.setViewportSize({ width: 1600, height: 900 })
  await skills.click()
  const skillPicker = page.getByRole('dialog', { name: 'Skill Proficiencies' })
  await expect(skillPicker).toBeVisible()
  await page.setViewportSize({ width: 900, height: 720 })
  await skillPicker.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(skills).toBeFocused()
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.getByRole('button', { name: 'Collapse selections panel' }).click()
  await expect(leftPane).toBeHidden()
  await page.setViewportSize({ width: 900, height: 720 })
  await skills.click()
  await expect(skillPicker).toBeVisible()
  await page.setViewportSize({ width: 1600, height: 900 })
  await skillPicker.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(skills).toBeFocused()
  await page.goto('/#/build/overview/proficiencies')
  await expect(page).toHaveURL(/#\/build\/choices$/)
})
