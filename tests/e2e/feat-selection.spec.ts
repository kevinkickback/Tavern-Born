import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { parseFeats } from '@/lib/5etools/parsers/basic'
import { parseClassDocument } from '@/lib/5etools/parsers/classes'
import { applyCharacterCommandResult } from '@/lib/character/commands/featCommandSupport'
import { replaceBonusFeatSelectionsCommand } from '@/lib/character/commands/featCommands'
import type { Class5e, ClassFeature, Feat5e, GameData } from '@/types/5etools'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import { MINIMAL_GAME_DATA, seedAppState, selectCharacterFromHome } from './helpers/startup'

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
  await page.goto('/#/feats?feat=Archery&source=XPHB&view=bonus')
  await expect(page.getByText('Prerequisites unmet', { exact: true })).toBeVisible()
  await expect(page.getByText('Requires feature: Fighting Style').first()).toBeVisible()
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

  await page.getByRole('button', { name: 'Add Bonus Feat' }).click()
  const dialog = page.getByRole('dialog', { name: 'Select Feats' })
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
