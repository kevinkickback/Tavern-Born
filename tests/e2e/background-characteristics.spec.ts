import { expect, test } from '@playwright/test'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { MINIMAL_GAME_DATA, seedAppState, selectCharacterFromHome } from './helpers/startup'

test('classic background suggestions can be added to custom personality text and saved', async ({
  page,
}) => {
  const character = makeCharacterFixture({
    name: 'Background Suggestions',
    allowedSources: ['PHB', 'XPHB'],
  })
  const suggestions = [
    {
      type: 'entries',
      name: 'Suggested Characteristics',
      entries: [
        {
          type: 'table',
          colLabels: ['d8', 'Personality Trait'],
          rows: [['1', 'I listen before I speak.']],
        },
        {
          type: 'table',
          colLabels: ['d6', 'Ideal'],
          rows: [['1', '{@b Duty.} I keep my word.']],
        },
      ],
    },
  ]
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-background-characteristics',
    characters: [character],
    gameData: {
      ...MINIMAL_GAME_DATA,
      backgrounds: [
        { name: 'Soldier', source: 'PHB', entries: suggestions },
        { name: 'Soldier', source: 'XPHB', edition: 'one' },
      ],
    },
  })
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/details/characteristics')
  const personality = page.getByRole('tab', { name: 'Personality' })
  await personality.click()
  const traits = page.getByRole('textbox', { name: 'Personality Traits' })
  await traits.fill('I carry a sketchbook.')
  await page
    .getByRole('combobox', { name: 'Add a background suggestion for Personality Traits' })
    .click()
  await page.getByRole('option', { name: 'I listen before I speak.' }).click()
  await expect(traits).toHaveValue('I carry a sketchbook.\nI listen before I speak.')
  await page.getByRole('combobox', { name: 'Add a background suggestion for Ideals' }).click()
  await page.getByRole('option', { name: 'Duty. I keep my word.' }).click()
  await expect(page.getByRole('textbox', { name: 'Ideals' })).toHaveValue('Duty. I keep my word.')
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(save).toBeDisabled()
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/details/characteristics')
  await personality.click()
  await expect(traits).toHaveValue('I carry a sketchbook.\nI listen before I speak.')
})
