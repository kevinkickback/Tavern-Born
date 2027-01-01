import { expect, type Page } from '@playwright/test'
import { chooseSelectOption } from './select'

const bundleContexts = new WeakMap<Page, { name: string; edition: '2014' | '2024' }>()

export async function openHomebrewSections(page: Page, labels: readonly string[]) {
  for (const label of labels) {
    const closed = page.locator('details:not([open]) > summary').filter({ hasText: label })
    if (await closed.count()) await closed.click()
  }
}

export async function createHomebrewBundle(
  page: Page,
  name: string,
  _abbreviation: string,
  edition: '2014' | '2024' = '2024',
  description = '',
) {
  await page.getByRole('tab', { name: 'Content Packs', exact: true }).click()
  await page.getByRole('button', { name: 'New content pack', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Create content pack', exact: true })
  await dialog.getByLabel('Content pack name').fill(name)
  await dialog.getByLabel('Description (optional)').fill(description)
  await dialog.getByRole('button', { name: 'Create content pack', exact: true }).click()
  await expect(dialog).toBeHidden()
  bundleContexts.set(page, { name, edition })
  await page.getByRole('tab', { name: 'Individual Entries', exact: true }).click()
  await page.getByRole('button', { name: 'Filter homebrew', exact: true }).click()
  await chooseSelectOption(page.getByRole('combobox', { name: 'Content pack', exact: true }), name)
  await page.getByRole('button', { name: 'Filter homebrew', exact: true }).click()
}

export async function waitForHomebrewWork(page: Page) {
  await expect(
    page
      .getByRole('region', { name: 'Homebrew editor' })
      .getByText('Saved on this device', { exact: true }),
  ).toBeVisible()
}

export async function saveHomebrewDraft(page: Page) {
  await page
    .getByRole('region', { name: 'Homebrew editor' })
    .locator('[data-slot=workspace-toolbar]')
    .getByRole('button', { name: 'Save', exact: true })
    .click()
  const feedback = page.getByRole('dialog', { name: /^(Draft saved|Saved — needs review)$/ })
  await expect(feedback).toBeVisible()
  await feedback.getByRole('button', { name: 'Done', exact: true }).click()
}

export async function applyHomebrewEntry(page: Page, label = 'Save') {
  const editor = page.getByRole('region', { name: 'Homebrew editor' })
  await editor
    .locator('[data-slot=workspace-toolbar]')
    .getByRole('button', { name: 'Save', exact: true })
    .click()
  const review = page.getByRole('alertdialog')
  const saved = editor.getByRole('button', { name: 'Save', exact: true })
  const published = editor
    .locator('[data-slot=workspace-toolbar]')
    .getByText('In library', { exact: true })
  await expect
    .poll(async () => (await review.isVisible()) || (await published.isVisible()))
    .toBe(true)
  if (await review.isVisible()) {
    const confirm = review.getByRole('button', { name: label, exact: true })
    if (label === 'Save' && !(await confirm.count()))
      await review.getByRole('button', { name: /^(Add .+|Save changes)$/ }).click()
    else await confirm.click()
  }
  await expect(published).toBeVisible()
  await expect(saved).toBeDisabled()
  const context = bundleContexts.get(page)
  if (context) {
    await openHomebrewSections(page, ['Organization'])
    await editor.getByRole('checkbox', { name: context.name, exact: true }).check()
  }
}

export async function newHomebrewEntry(page: Page, label: string) {
  const editor = page.getByRole('region', { name: 'Homebrew editor' })
  await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible()
  if (await editor.isVisible()) {
    const name = editor
      .locator('[data-slot=split-pane-left]')
      .getByRole('textbox', { name: /^(Name|Variant name)$/ })
    const values = await name.evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLInputElement).value),
    )
    if (values.length && !values[0].trim()) return
    const add = editor
      .locator('[data-slot=workspace-toolbar]')
      .getByRole('button', { name: 'Save', exact: true })
    if ((await add.count()) && (await add.isEnabled())) await applyHomebrewEntry(page)
  }
  await page.getByRole('button', { name: label, exact: true }).click()
  const context = bundleContexts.get(page)
  if (context) {
    await expect(
      editor.locator('details > summary').filter({ hasText: /^Organization$/ }),
    ).toBeVisible()
    const closedOrganization = editor
      .locator('details:not([open]) > summary')
      .filter({ hasText: /^Organization$/ })
    if (await closedOrganization.count()) await closedOrganization.click()
    await chooseSelectOption(
      editor.getByRole('combobox', { name: 'Rules edition' }),
      context.edition,
    )
    await expect(editor.getByRole('checkbox', { name: context.name, exact: true })).toBeDisabled()
  }
}
