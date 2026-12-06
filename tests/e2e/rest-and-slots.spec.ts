import { readFileSync } from 'node:fs'
import { PDFDocument } from '@cantoo/pdf-lib'
import { expect, test } from '@playwright/test'
import { composeGameDataLayers } from '@/lib/5etools/contentLayers'
import { prepareCharacterDownload, prepareLibraryDownload } from '@/lib/character/characterTransfer'
import { characterPersistenceSchema } from '@/types/characterSchema'
import { CURRENT_CHARACTER_SCHEMA_VERSION } from '../../src/lib/schema/characterSchemaVersion'
import { makeCharacterFixture } from '../fixtures/characterFixtures'
import {
  makeBundledClassCastingLayer,
  makeClassCastingLayer,
} from '../fixtures/classCastingFixtures'
import { prepareCharacterImport } from '../fixtures/validatedCharacterTransfer'
import {
  ensureStartupPromptResolved,
  readPersistedCharacters,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

const SOURCE_PATH = 'e2e-rest-slot-seed'

const gameData = makeClassCastingLayer('class/class-wizard.json')

const emptyCharacter = makeCharacterFixture()
const character = characterPersistenceSchema.parse(
  makeCharacterFixture({
    id: 'rest-slot-e2e-1',
    schemaVersion: CURRENT_CHARACTER_SCHEMA_VERSION,
    name: 'Rest Slot E2E',
    classProgression: [{ name: 'Wizard', source: 'PHB', levels: 2 }],
    hitPointsInitialized: true,
    hitPointGains: [],
    hitPointAdjustments: [],
    armorClassAdjustments: [],
    movement: {
      speeds: { walk: 30 },
      source: { kind: 'manual', name: 'Test movement' },
    },
    movementAdjustments: [],
    movementOverrides: {},
    portraitTransform: { zoom: 1, panX: 0, panY: 0, rotation: 0 },
    classChoiceSelections: [],
    manualEffects: [],
    suppressedEffectIds: [],
    effectFlags: {},
    manualActions: [],
    spells: {
      ...emptyCharacter.spells,
      spellProfiles: [
        {
          id: 'class:Wizard|PHB',
          type: 'class',
          label: 'Wizard (Lv 2)',
          className: 'Wizard',
          classSource: 'PHB',
          cantrips: [],
          spellsKnown: [],
          preparedSpells: [],
          alwaysPrepared: false,
        },
        ...(emptyCharacter.spells.spellProfiles ?? []).filter(
          (profile) => profile.id === 'special:unrestricted',
        ),
      ],
    },
  }),
)

async function openCharacterSpells(page: import('@playwright/test').Page) {
  await ensureStartupPromptResolved(page, SOURCE_PATH, gameData)
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('link', { name: 'Spells' }).click()
  await expect(page).toHaveURL(/\/spells$/)
}

test('spell-slot capacity is display-only in the Builder', async ({ page }) => {
  await page.goto('/')
  await ensureStartupPromptResolved(page, SOURCE_PATH, gameData)
  await seedAppState(page, {
    sourcePath: SOURCE_PATH,
    gameData,
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await openCharacterSpells(page)

  await expect(page.getByText('Spell Slots')).toBeVisible()
  await expect(page.getByText('Level 1 slots')).toBeVisible()
  await expect(page.getByRole('button', { name: /spend one .* spell slot/i })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /restore one .* spell slot/i })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Preview a rest' })).toHaveCount(0)
})

test('Hit Points, Hit Dice and class resources survive acknowledged Save and transfer', async ({
  page,
}) => {
  const source = 'e2e-runtime-history'
  const data = composeGameDataLayers([
    gameData,
    makeBundledClassCastingLayer('class/class-fighter.json'),
  ])
  const actor = characterPersistenceSchema.parse({
    ...character,
    id: 'runtime-history',
    name: 'Runtime History',
    initialClass: { name: 'Fighter', source: 'PHB' },
    classProgression: [
      { name: 'Fighter', source: 'PHB', levels: 2 },
      { name: 'Wizard', source: 'PHB', levels: 2 },
    ],
    classResources: { 'dormant-counter': 2 },
  })
  await page.goto('/')
  await ensureStartupPromptResolved(page, source, data)
  await seedAppState(page, { sourcePath: source, gameData: data, characters: [actor] })
  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  const read = async () =>
    characterPersistenceSchema.array().parse(await readPersistedCharacters(page))[0]
  const before = await read()

  const openHP = page.getByRole('button', { name: 'Manage hit points', exact: true })
  const hp = page.getByRole('dialog', { name: 'Manage hit points' })
  await openHP.click()
  await hp.getByLabel('Current HP', { exact: true }).fill('0')
  await hp.getByLabel('Temporary HP', { exact: true }).fill('3')
  await hp.getByRole('tab', { name: 'Level log' }).click()
  await hp.getByRole('spinbutton', { name: 'Hit die result for Fighter level 2 (PHB)' }).fill('8')
  await hp.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(hp).toBeHidden()
  await openHP.click()
  await hp.getByLabel('Current HP', { exact: true }).fill('5')
  await page.evaluate(async () => {
    const path = '/src/store/characterStore.ts'
    const { useCharacterStore } = await import(path)
    const state = useCharacterStore.getState()
    const active = state.activeCharacter
    state.updateCharacter(active.id, { details: { ...active.details, eyes: 'Amber' } })
  })
  await expect(hp.getByLabel('Current HP', { exact: true })).toHaveValue('5')
  await hp.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText(/Hit point changes could not be saved/)).toBeVisible()
  await hp.getByRole('button', { name: 'Cancel', exact: true }).click()

  await page.goto('/#/details/conditions')
  await page.getByRole('button', { name: 'Spend one Fighter hit die' }).click()
  await page.getByRole('button', { name: 'Spend one Wizard hit die' }).click()
  await page.getByRole('button', { name: 'Restore one Wizard hit die' }).click()
  await page.getByRole('tab', { name: 'Class Resources', exact: true }).click()
  await page.getByRole('button', { name: 'Spend one Second Wind', exact: true }).click()
  await page.getByRole('button', { name: 'Spend one Action Surge', exact: true }).click()
  await page.getByRole('button', { name: 'Restore all', exact: true }).click()
  await page.getByRole('button', { name: 'Restore all', exact: true }).click()
  expect(await read()).toEqual(before)

  await page.getByRole('link', { name: 'Build', exact: true }).click()
  const history = page.getByRole('region', { name: 'Build history' })
  const hitPoints = history.getByRole('button', { name: /^Changed hit points/ })
  await expect(hitPoints).toContainText('Unsaved')
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'character-storage') {
        IDBObjectStore.prototype.put = put
        throw new DOMException('Injected write failure', 'QuotaExceededError')
      }
      return put.call(this, value, key)
    }
  })
  const save = page.getByRole('button', { name: 'Save character', exact: true })
  await save.click()
  await expect(page.getByText('Could not save character', { exact: true })).toBeVisible()
  expect(await read()).toEqual(before)
  await expect(hitPoints).toContainText('Unsaved')
  await save.click()
  await expect(save).toBeDisabled()
  await expect(hitPoints).toBeVisible()
  await expect(hitPoints).not.toContainText('Unsaved')
  const saved = await read()
  expect(saved.hitPoints).toEqual({ current: 0, temporary: 3 })
  expect(saved.details.eyes).toBe('Amber')
  expect(saved.hitDiceUsed).toEqual({ 'fighter|phb': 1 })
  expect(saved.classResources).toMatchObject({ 'dormant-counter': 2 })
  const entries = saved.history?.entries ?? []
  expect(entries.map(({ kind }) => kind)).toEqual([
    'hit-points',
    'hit-point-die',
    'hit-dice-used',
    'hit-dice-used',
    'hit-dice-used',
    'class-resource',
    'class-resource',
    'class-resource',
    'class-resource',
  ])
  expect(entries[0].operationId).toBe(entries[1].operationId)
  expect(entries[1]).toMatchObject({
    owner: { name: 'Fighter', source: 'PHB' },
    level: 2,
    after: { dieResult: 8 },
  })
  expect(entries[entries.length - 2].operationId).toBe(entries[entries.length - 1].operationId)
  expect(new Set(entries.map(({ id }) => id)).size).toBe(entries.length)

  await page.reload()
  await selectCharacterFromHome(page, actor.name)
  expect((await read()).history).toEqual(saved.history)
  await page.getByRole('link', { name: 'Build', exact: true }).click()
  await expect(hitPoints).toBeVisible()
  await hitPoints.click()
  await history.getByRole('link', { name: 'Open Overview', exact: true }).click()
  await expect(openHP).toBeVisible()
  for (const file of [prepareCharacterDownload(saved), prepareLibraryDownload([saved])]) {
    const restored = prepareCharacterImport(
      file.text,
      file.filename,
      (value) => characterPersistenceSchema.safeParse(value).error?.message ?? null,
    )
    expect(restored.failures).toEqual([])
    expect(restored.characters[0].character.history).toEqual(saved.history)
  }
  await page.goto('/#/character-sheet/2014/official')
  await page.getByRole('button', { name: 'Generate preview' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
  const output = await PDFDocument.load(readFileSync(await (await download).path()))
  const form = output.getForm()
  expect(form.getTextField('HPCurrent').getText()).toBe('0')
  expect(form.getTextField('HPTemp').getText()).toBe('3')
  expect(form.getTextField('HDTotal').getText()).toBe('3')
})
