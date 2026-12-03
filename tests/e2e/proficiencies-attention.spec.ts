import { expect, test } from '@playwright/test'
import { parseBackgrounds } from '@/lib/5etools/parsers/basic'
import type { GameData } from '@/types/5etools'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { MINIMAL_GAME_DATA, seedAppState, selectCharacterFromHome } from './helpers/startup'

const GAME_DATA: GameData = {
  ...MINIMAL_GAME_DATA,
  backgrounds: parseBackgrounds([
    { name: 'Acolyte', source: 'PHB', languageProficiencies: [{ anyStandard: 2 }] },
  ]) as GameData['backgrounds'],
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

const sourceTag = {
  sourceType: 'background' as const,
  sourceName: 'Acolyte',
  sourceRef: 'PHB',
  grantType: 'choice' as const,
  label: 'Acolyte',
}
const languageChoiceId = 'background:acolyte:languages:any:0'

test('legacy proficiency links open the exact Build decision or the Overview reference', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const baseCharacter = makeCharacterFixture({
    id: 'proficiency-attention-character',
    name: 'Proficiency Attention',
    background: 'Acolyte',
    backgroundSource: 'PHB',
  })
  const character = {
    ...baseCharacter,
    provenance: {
      ...baseCharacter.provenance!,
      choices: [
        {
          id: languageChoiceId,
          domain: 'languages' as const,
          sourceTag,
          chooseCount: 2,
          optionPool: [],
          selected: [],
          status: 'pending' as const,
        },
        {
          id: 'fixture-skill',
          domain: 'skills' as const,
          sourceTag,
          chooseCount: 1,
          optionPool: ['Acrobatics', 'Arcana'],
          selected: [],
          status: 'pending' as const,
        },
      ],
    },
  }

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
  const initialLeft = (await leftPane.boundingBox())!
  expect(Math.abs(initialLeft.width - (await rightPane.boundingBox())!.width)).toBeLessThan(2)
  await expect(
    page.getByRole('separator', { name: 'Resize Build panes', includeHidden: true }),
  ).toHaveCount(0)
  await expect(rightPane).toBeVisible()
  await expect(rightPane).toHaveText('')
  await expect(rightPane.locator('button, a, input, [tabindex]')).toHaveCount(0)
  await expect(page.getByText(/required choices complete/)).toHaveCount(0)
  await page.getByRole('button', { name: 'Collapse details panel' }).click()
  await expect(rightPane).toBeHidden()
  await page.getByRole('button', { name: 'Expand details panel' }).click()
  await expect(rightPane).toBeVisible()
  await expect(rightPane).toHaveText('')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(
    `/#/build/proficiencies?attention=${encodeURIComponent(`choice:${languageChoiceId}`)}`,
  )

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
  const language = page.getByRole('button', { name: 'Select Languages', exact: true })
  await expect(language).toBeFocused()
  await expect(language).toHaveAccessibleDescription('Acolyte (PHB)')
  const workspaces = page.getByRole('tablist', { name: 'Workspace pane' })
  const details = workspaces.getByRole('tab', { name: 'Details', exact: true })
  await details.click()
  await expect(details).toHaveAttribute('aria-selected', 'true')
  await expect(leftPane).toBeHidden()
  await expect(rightPane).toBeVisible()
  await expect(rightPane).toHaveText('')
  await workspaces.getByRole('tab', { name: 'Selections', exact: true }).click()
  const skillGroup = page.getByRole('button', { name: /^Skill Proficiencies .* required$/ })
  await expect(skillGroup).toHaveAttribute('aria-expanded', 'false')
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
  await languageChoices.click()
  await expect(page.getByRole('option', { name: 'Common' })).toHaveCount(0)
  await page.getByRole('option', { name: 'Elvish' }).click()
  await languageChoices.click()
  await page.getByRole('option', { name: 'Gnomish' }).click()
  await expect(
    leftPane
      .locator('h3')
      .filter({ hasText: 'Languages' })
      .getByText('0 / 1 required', { exact: true }),
  ).toBeVisible()
  await picker.getByRole('button', { name: 'Done' }).click()
  const skills = page.getByRole('button', { name: 'Select Skill Proficiencies', exact: true })
  await expect(skills).toBeFocused()
  await expect(language).toHaveCount(0)
  await page.getByRole('button', { name: 'Save character' }).click()

  await groupBy.click()
  await page.getByRole('option', { name: 'Source' }).click()
  await expect(
    page.getByRole('button', { name: /^Background: Acolyte .* required$/ }),
  ).toBeVisible()
  await groupBy.click()
  await page.getByRole('option', { name: 'Choice Type' }).click()
  await filter.click()
  await expect(attention).toHaveAttribute('aria-pressed', 'true')
  await filterOptions.getByRole('button', { name: 'Completed', exact: true }).click()
  await search.fill('elvish')
  const changeLanguage = page.getByRole('button', { name: 'Change Languages', exact: true })
  await changeLanguage.click()
  await expect(picker.getByRole('button', { name: /Remove Elvish/ })).toHaveCount(0)
  await languageChoices.click()
  await expect(page.getByRole('option')).toHaveText(['Elvish', 'Gnomish', 'Dwarvish'])
  await page.getByRole('option', { name: 'Dwarvish' }).click()
  await picker.getByRole('button', { name: /Remove Dwarvish/ }).click()
  await expect(languageChoices).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Save character', includeHidden: true }),
  ).toBeDisabled()
  await picker.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(changeLanguage).toBeFocused()
  await expect(page.getByText('Elvish, Gnomish', { exact: true })).toBeVisible()
  await expect(page.getByText('Dwarvish', { exact: true })).toHaveCount(0)
  await changeLanguage.click()
  await languageChoices.click()
  await page.getByRole('option', { name: 'Dwarvish' }).click()
  await languageChoices.click()
  await page.getByRole('option', { name: 'Gnomish' }).click()
  await picker.getByRole('button', { name: 'Done' }).click()
  await expect(search).toBeFocused()
  await page.getByRole('button', { name: 'Save character' }).click()
  await search.fill('dwarvish')
  await expect(changeLanguage).toBeVisible()
  const group = page.getByRole('button', { name: /^Languages .* required$/ })
  await group.click()
  await expect(group).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('button', { name: 'Change Languages' })).toHaveCount(0)

  await page.goto('/#/build/proficiencies?attention=choice%3Afixture-skill')
  await expect(skills).toBeFocused()
  await expect(search).toBeEmpty()
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/build/proficiencies?attention=choice%3Afixture-skill')
  await expect(skills).toBeFocused()
  await page.setViewportSize({ width: 900, height: 720 })
  await details.click()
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
  await page.goto('/#/build/proficiencies')
  await expect(page).toHaveURL(/#\/build\/overview\?tab=skills&proficiencies=1$/)
  const reference = page.getByRole('region', { name: 'Proficiencies & Languages' })
  await expect(reference.getByText(/^(Dwarvish, Gnomish|Gnomish, Dwarvish)$/)).toBeVisible()
  await expect(reference.getByText(/\bElvish\b/)).toHaveCount(0)
  const sources = reference.getByRole('button', { name: /^Sources \d+$/ })
  await expect(sources).toHaveAttribute('aria-expanded', 'false')
  await sources.click()
  await expect(sources).toHaveAttribute('aria-expanded', 'true')
  await reference.getByRole('link', { name: 'Manage proficiencies' }).click()
  await expect(page).toHaveURL(/#\/build\/overview\/proficiencies$/)
  await expect(page.getByRole('tablist', { name: 'Proficiency category' })).toBeVisible()
})
