import { expect, type Page, test } from '@playwright/test'
import { makeClassFixture, makeGameDataFixture } from '../fixtures/gameDataFixtures'
import { applyHomebrewEntry, saveHomebrewDraft, waitForHomebrewWork } from './helpers/homebrew'
import { seedAppState } from './helpers/startup'

async function openDraft(page: Page) {
  await page.setViewportSize({ width: 1080, height: 768 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'homebrew-save-lifecycle',
    currentCache: true,
    characters: [],
    gameData: makeGameDataFixture({ classes: [makeClassFixture({ source: 'XPHB' })] }),
  })
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Primary workspaces' })
    .getByRole('button', { name: 'Homebrew', exact: true })
    .click()
  await page.getByRole('button', { name: 'New spell', exact: true }).click()
  const editor = page.getByRole('region', { name: 'Homebrew editor' })
  const left = editor.locator('[data-slot=split-pane-left]')
  const name = left.getByRole('textbox', { name: 'Name', exact: true, includeHidden: true })
  await name.fill('Saved Harbor Light')
  await left
    .getByRole('textbox', { name: 'Rules text', exact: true })
    .fill('A steady light marks the harbor.')
  await left.getByRole('combobox', { name: 'Search class printings' }).fill('Wizard')
  await page.getByRole('option', { name: 'Wizard (XPHB)', exact: true }).click()
  await left.getByRole('button', { name: 'Add class', exact: true }).click()
  const save = editor
    .locator('[data-slot=workspace-toolbar]')
    .getByRole('button', { name: 'Save', exact: true })
  return { editor, left, name, save }
}

async function showPane(page: Page, name: 'Editor' | 'Preview') {
  const editor = page.getByRole('region', { name: 'Homebrew editor' })
  await expect(
    editor.getByRole('textbox', { name: 'Name', exact: true, includeHidden: true }),
  ).toBeAttached()
  const panes = editor.getByRole('tablist', { name: 'Workspace pane', exact: true })
  await expect(panes).toBeVisible()
  await panes.getByRole('tab', { name, exact: true }).click()
}

async function openJson(page: Page) {
  await showPane(page, 'Preview')
  await page
    .getByRole('region', { name: 'Homebrew editor' })
    .getByRole('tab', { name: 'JSON', exact: true })
    .click()
}

test('raw Save and leave strictly reopens incomplete work, preserves the usable replacement and clears a discarded appended entry', async ({
  page,
}) => {
  const { editor, left, name } = await openDraft(page)
  await name.fill('')
  await openJson(page)
  const json = editor.getByRole('textbox', { name: 'Entry JSON text', exact: true })
  const raw = '  {\n  "spell": [  '
  await json.fill(raw)
  await expect(name).toBeDisabled()
  await page.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await page
    .getByRole('alertdialog', { name: 'Save this spell before leaving?' })
    .getByRole('button', { name: 'Save & leave', exact: true })
    .click()
  const entries = page.getByRole('list', { name: 'Homebrew entries', exact: true })
  await expect(entries).toContainText('Untitled spell Draft')
  await page.reload()
  await page.getByRole('button', { name: 'Continue Untitled spell', exact: true }).click()
  await openJson(page)
  await expect(json).toHaveValue(raw)
  await editor.getByRole('button', { name: 'Use form JSON', exact: true }).click()
  await expect(name).toBeEnabled()
  await json.focus()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(json).toHaveValue(raw)
  await expect(name).toBeDisabled()
  await editor.getByRole('button', { name: 'Use form JSON', exact: true }).click()
  await showPane(page, 'Editor')
  await name.fill('Saved Harbor Light')
  await applyHomebrewEntry(page, 'Add spell')
  const readUsable = () =>
    page.evaluate(async () => {
      const path = '/src/store/gameDataStore.ts'
      const { useGameDataStore } = await import(path)
      const state = useGameDataStore.getState()
      return {
        documents: state.homebrewLibrary?.packs.map((pack: { document: string }) => pack.document),
        spell: state.gameData?.spells.find(
          (spell: { name: string }) => spell.name === 'Saved Harbor Light',
        ),
      }
    })
  const usable = await readUsable()
  expect(usable.spell).toBeDefined()
  await openJson(page)
  const replacement = JSON.parse(await json.inputValue())
  replacement.spell[0].entries = ['Unfinished replacement rules.']
  await json.fill(JSON.stringify(replacement))
  await json.fill('{ unfinished replacement')
  await saveHomebrewDraft(page)
  expect(await readUsable()).toEqual(usable)
  await page.reload()
  await expect.poll(readUsable).toEqual(usable)
  await openJson(page)
  await expect(json).toHaveValue('{ unfinished replacement')
  await page.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'New spell', exact: true }).click()
  await showPane(page, 'Editor')
  await name.fill('Discarded appended spell')
  await waitForHomebrewWork(page)
  await editor.getByRole('button', { name: 'Entry actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Discard unfinished entry', exact: true }).click()
  await page
    .getByRole('alertdialog', { name: 'Discard this unfinished entry?', exact: true })
    .getByRole('button', { name: 'Discard entry', exact: true })
    .click()
  await expect(page.getByRole('region', { name: 'My homebrew', exact: true })).toBeVisible()
  await page.reload()
  await expect(entries.getByRole('listitem')).toHaveCount(1)
  await expect(entries).not.toContainText('Discarded appended spell')
  await expect.poll(readUsable).toEqual(usable)
  await page.getByRole('link', { name: 'Items', exact: true }).click()
  await expect(left.getByRole('textbox', { name: 'Name', exact: true })).toHaveCount(0)
})

test('pending catalog saves a separate checkpoint and a failed durable write retains work for retry', async ({
  page,
}) => {
  const { editor, name, save } = await openDraft(page)
  await page.evaluate(async () => {
    const path = '/src/store/gameDataStore.ts'
    const { useGameDataStore } = await import(path)
    const state = useGameDataStore.getState()
    useGameDataStore.setState({
      pendingCatalog: {
        candidate: {
          config: state.dataSourceConfig,
          identity: state.dataSourceConfig,
          data: state.homebrewBase,
          keys: [],
          warnings: [],
        },
        expectedCache: state.cacheExpectation,
        expectedHomebrewRevision: state.homebrewLibrary.revision,
        reason: 'update',
        removals: [],
      },
    })
  })
  await save.click()
  const feedback = page.getByRole('dialog', { name: 'Saved — needs review', exact: true })
  await expect(feedback).toContainText('pending game-data update')
  await expect(feedback.getByRole('heading')).toBeFocused()
  await expect(feedback.getByRole('button', { name: 'Done', exact: true })).toBeInViewport()
  await feedback.getByRole('button', { name: 'Done', exact: true }).click()
  await expect(save).toBeFocused()
  await waitForHomebrewWork(page)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    ;(window as Window & { restoreHomebrewWrites?: () => void }).restoreHomebrewWrites = () => {
      IDBObjectStore.prototype.put = put
    }
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'tb:homebrew-editor-drafts')
        throw new DOMException('Injected draft failure', 'QuotaExceededError')
      return put.call(this, value, key)
    }
  })
  await name.fill('Pending Harbor Light')
  await expect(
    editor.getByText('Could not save work on this device', { exact: true }),
  ).toBeVisible()
  await save.click()
  await expect(page.getByText('Could not save your draft', { exact: true })).toBeVisible()
  await expect(feedback).toBeHidden()
  await expect(name).toHaveValue('Pending Harbor Light')
  await expect(save).toBeFocused()
  await page.evaluate(() =>
    (window as Window & { restoreHomebrewWrites?: () => void }).restoreHomebrewWrites?.(),
  )
  await save.click()
  await expect(feedback).toBeVisible()
  await feedback.getByRole('button', { name: 'Done', exact: true }).click()
  await page.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(page.getByRole('list', { name: 'Homebrew entries' })).toContainText('Needs review')
  await page.getByRole('button', { name: 'Continue Pending Harbor Light', exact: true }).click()
  await expect(name).toHaveValue('Pending Harbor Light')
})

test('new autosaved work stays in the library after failed discard and Keep editing', async ({
  page,
}) => {
  const { editor, left } = await openDraft(page)
  await applyHomebrewEntry(page)
  const rules = left.getByRole('textbox', { name: 'Rules text', exact: true, includeHidden: true })
  await rules.fill('The first saved edit.')
  await waitForHomebrewWork(page)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    ;(window as Window & { restoreHomebrewWrites?: () => void }).restoreHomebrewWrites = () => {
      IDBObjectStore.prototype.put = put
    }
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'tb:homebrew-editor-drafts')
        throw new DOMException('Injected discard failure', 'QuotaExceededError')
      return put.call(this, value, key)
    }
  })
  await editor.getByRole('button', { name: 'Entry actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Discard changes', exact: true }).click()
  const dialog = page.getByRole('alertdialog')
  await dialog.getByRole('button', { name: 'Discard changes', exact: true }).click()
  await expect(page.getByText('Could not discard changes', { exact: true })).toBeVisible()
  await page.evaluate(() =>
    (window as Window & { restoreHomebrewWrites?: () => void }).restoreHomebrewWrites?.(),
  )
  await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click()
  await rules.fill('The newer saved edit remains visible.')
  await waitForHomebrewWork(page)
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const path = '/src/lib/homebrew/editorDraft.ts'
        const { readEditorDrafts } = await import(path)
        return (await readEditorDrafts()).some((draft: { document: unknown }) =>
          JSON.stringify(draft.document).includes('The newer saved edit remains visible.'),
        )
      }),
    )
    .toBe(true)
  await openJson(page)
  const json = editor.getByRole('textbox', { name: 'Entry JSON text', exact: true })
  const unfinished = '{ newer recovery edit'
  await json.fill(unfinished)
  await waitForHomebrewWork(page)
  await page.getByRole('link', { name: 'My homebrew', exact: true }).click()
  await page
    .getByRole('alertdialog', { name: 'Save this spell before leaving?' })
    .getByRole('button', { name: 'Save & leave', exact: true })
    .click()
  await page.getByRole('button', { name: 'Edit Saved Harbor Light', exact: true }).click()
  await openJson(page)
  await expect(json).toHaveValue(unfinished)
  await expect(rules).toHaveValue('The newer saved edit remains visible.')
  await page.reload()
  await openJson(page)
  await expect(json).toHaveValue(unfinished)
  await expect(rules).toHaveValue('The newer saved edit remains visible.')
})

test('a failed local edit remains recoverable until durable discard restores the existing entry', async ({
  page,
}) => {
  const { name } = await openDraft(page)
  const editor = page.getByRole('region', { name: 'Homebrew editor', includeHidden: true })
  const left = editor.locator('[data-slot=split-pane-left]')
  await applyHomebrewEntry(page)
  const rules = left.getByRole('textbox', { name: 'Rules text', exact: true, includeHidden: true })
  await expect(rules).toBeEnabled()
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    ;(window as Window & { restoreHomebrewWrites?: () => void }).restoreHomebrewWrites = () => {
      IDBObjectStore.prototype.put = put
    }
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === 'tb:homebrew-editor-drafts')
        throw new DOMException('Injected discard failure', 'QuotaExceededError')
      return put.call(this, value, key)
    }
  })
  await rules.fill('Unsaved replacement')
  const retry = editor.getByRole('button', {
    name: 'Retry local save',
    exact: true,
    includeHidden: true,
  })
  await expect(retry).toBeVisible()
  await editor.getByRole('button', { name: 'Entry actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Discard changes', exact: true }).click()
  const discard = page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Discard changes', exact: true })
  await discard.click()
  await expect(page.getByText('Could not discard changes', { exact: true })).toBeVisible()
  await expect(rules).toHaveValue('Unsaved replacement')
  await expect(retry).toBeVisible()
  await page.evaluate(() =>
    (window as Window & { restoreHomebrewWrites?: () => void }).restoreHomebrewWrites?.(),
  )
  await discard.click()
  await expect(page.getByRole('alertdialog')).toBeHidden()
  await expect(name).toHaveValue('Saved Harbor Light')
  await expect(rules).toHaveValue('A steady light marks the harbor.')
  await expect(retry).toBeHidden()
  await expect(editor.getByText('In library', { exact: true })).toBeVisible()
  await page.reload()
  await expect(name).toHaveValue('Saved Harbor Light')
  await expect(rules).toHaveValue('A steady light marks the harbor.')
  await expect(retry).toBeHidden()
})
