import fs from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { CURRENT_CHARACTER_SCHEMA_VERSION } from '../../src/lib/schema/characterSchemaVersion'
import {
  ensureStartupPromptResolved,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

test('import -> edit portrait -> save -> reload persists character changes', async ({ page }) => {
  const fixturePath = path.resolve('tests/fixtures/equipment-e2e.tbc')
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf-8')) as {
    id: string
    name: string
  }

  const baseCharacter = {
    id: 'lifecycle-seed-1',
    schemaVersion: CURRENT_CHARACTER_SCHEMA_VERSION,
    name: 'Seed Character',
    originSystem: '2014',
    race: 'Human',
    raceSource: 'PHB',
    racialDefenses: {
      context: { parent: { name: 'Human', source: 'PHB' } },
      resist: { ownerType: 'race', values: [] },
      immune: { ownerType: 'race', values: [] },
      conditionImmune: { ownerType: 'race', values: [] },
    },
    background: 'Soldier',
    backgroundSource: 'PHB',
    currency: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
    experiencePoints: 0,
    classProgression: [{ name: 'Fighter', source: 'PHB', levels: 1 }],
    abilityScores: {
      strength: 10,
      dexterity: 10,
      constitution: 10,
      intelligence: 10,
      wisdom: 10,
      charisma: 10,
    },
    proficiencies: {
      armor: [],
      weapons: [],
      tools: [],
      skills: [],
      expertise: [],
      languages: ['Common'],
      savingThrows: [],
    },
    features: [],
    feats: [],
    spells: {
      spellProfiles: [
        {
          id: 'special:unrestricted',
          type: 'special',
          label: 'Special (Unrestricted)',
          cantrips: [],
          spellsKnown: [],
          preparedSpells: [],
          alwaysPrepared: true,
        },
      ],
      spellSlots: {
        1: { max: 0, used: 0 },
        2: { max: 0, used: 0 },
        3: { max: 0, used: 0 },
        4: { max: 0, used: 0 },
        5: { max: 0, used: 0 },
        6: { max: 0, used: 0 },
        7: { max: 0, used: 0 },
        8: { max: 0, used: 0 },
        9: { max: 0, used: 0 },
      },
    },
    equipment: [],
    hitPoints: { current: 10, temporary: 0 },
    movement: {
      speeds: { walk: 30 },
      source: { kind: 'manual', name: 'E2E seed' },
    },
    details: {},
    provenance: {
      proficiencies: {
        armor: {},
        weapons: {},
        tools: {},
        languages: {},
        skills: {},
        savingThrows: {},
      },
      abilityBonuses: [],
      features: {},
      feats: {},
      spells: {},
      equipment: {},
      choices: [],
    },
    createdAt: '2026-01-01T00:00:00.000Z',
    lastModified: '2026-01-01T00:00:00.000Z',
  }

  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-lifecycle-seed')

  await seedAppState(page, {
    sourcePath: 'e2e-lifecycle-seed',
    characters: [baseCharacter],
  })

  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-lifecycle-seed')

  const importButton = page.getByRole('button', { name: 'Import', exact: true })
  const fileChooserPromise = page.waitForEvent('filechooser')
  await importButton.press('Enter')
  const fileChooser = await fileChooserPromise
  await fileChooser.setFiles(fixturePath)

  await expect(page.getByText('Character imported successfully', { exact: true })).toBeVisible()
  await expect(importButton).toBeFocused()
  await expect(page.getByRole('dialog', { name: 'Character import results' })).toHaveCount(0)
  const missingRules = page.getByRole('dialog', {
    name: 'Additional content unavailable',
    exact: true,
  })
  await expect(missingRules).toHaveCount(0)

  await page.getByRole('heading', { name: fixture.name, exact: true }).click()
  await expect(missingRules).toContainText(fixture.name)
  await expect(missingRules.getByRole('list', { name: 'Unavailable saved rules' })).toBeVisible()
  await missingRules.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByRole('banner').getByText(fixture.name, { exact: true })).toHaveCount(0)
  await page.getByRole('heading', { name: fixture.name, exact: true }).click()
  await missingRules.getByRole('link', { name: 'Game Data settings' }).click()
  await expect(page).toHaveURL(/\/settings\?section=data$/)
  await expect(page.getByRole('link', { name: 'Game Data', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await page.goBack()
  const builder = page.getByRole('complementary', { name: 'Editor navigation' })
  await selectCharacterFromHome(page, fixture.name)
  await builder.getByRole('link', { name: 'Portrait' }).click()
  await expect(page).toHaveURL(/\/details\/portrait$/)

  const placeholderButton = page
    .locator('button', {
      has: page.locator('img[alt="Placeholder 1"]'),
    })
    .first()
  await placeholderButton.click()

  const saveButton = page.getByRole('button', { name: 'Save character', exact: true })
  await expect(saveButton).toBeEnabled()
  await saveButton.press('Enter')
  await expect(saveButton).toBeDisabled()
  await expect(saveButton).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByRole('button', { name: 'Level up character' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(saveButton).not.toBeFocused()

  // Ensure persisted storage has the updated portrait before a full reload.
  await page.waitForFunction(
    async ({ characterId }) => {
      return await new Promise<boolean>((resolve, reject) => {
        const request = indexedDB.open('keyval-store')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('keyval', 'readonly')
          const store = tx.objectStore('keyval')
          const read = store.get('character-storage')
          read.onerror = () => reject(read.error)
          read.onsuccess = () => {
            const payload = read.result as
              | {
                  state?: {
                    characters?: Array<{ id?: string; portrait?: string }>
                  }
                }
              | undefined
            const persisted = payload?.state?.characters?.find(
              (character) => character.id === characterId,
            )
            resolve(
              typeof persisted?.portrait === 'string' &&
                persisted.portrait.includes('placeholder_char_card'),
            )
            db.close()
          }
        }
      })
    },
    { characterId: fixture.id },
    { timeout: 10000 },
  )

  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-lifecycle-seed')

  await page.getByRole('button', { name: 'Characters' }).click()
  await expect(page).toHaveURL(/\/$/)
  await selectCharacterFromHome(page, fixture.name)
  await builder.getByRole('link', { name: 'Portrait' }).click()
  await expect(page).toHaveURL(/\/details\/portrait$/)

  await expect(page.getByRole('button', { name: 'Clear' })).toBeEnabled()
})
