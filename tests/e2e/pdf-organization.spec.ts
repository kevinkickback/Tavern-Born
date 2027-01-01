import fs from 'node:fs'
import path from 'node:path'
import { PDFDocument } from '@cantoo/pdf-lib'
import { expect, test } from '@playwright/test'
import { asFieldWithInternals } from '@/lib/pdf/pdfFieldInternals'
import {
  ensureStartupPromptResolved,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

test('Official 2014 exports place a custom organization title above its emblem and preserve the description', async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000)
  const fixture = JSON.parse(
    fs.readFileSync(path.resolve('tests/fixtures/full-coverage-character-2014.tbc'), 'utf8'),
  ) as Record<string, unknown>
  const name = 'The Lantern Circle'
  const description = 'The circle keeps a light for travelers.'
  const image = fs.readFileSync('public/assets/images/factions/harpers-5e.webp').toString('base64')
  const character = {
    ...fixture,
    details: {
      ...(fixture.details as Record<string, unknown>),
      organizationSelectionKey: '__custom__',
      organizationCustomName: name,
      organizationCustomDescription: description,
      organizationCustomImage: 'data:image/webp;base64,' + image,
      allies: [{ id: 'lantern-guide', name: 'Mira', relationship: 'Guide', description: '' }],
    },
  }
  const sourcePath = 'e2e-pdf-custom-organization'
  await page.goto('/')
  await seedAppState(page, { sourcePath, characters: [character] })
  await page.reload()
  await ensureStartupPromptResolved(page, sourcePath)
  await selectCharacterFromHome(page, String(fixture.name))
  await page.getByRole('button', { name: 'Character Sheet' }).click()

  const template = {
    id: 'wotc',
    label: 'Official 2014',
    asset: 'official-2014.pdf',
    symbol: 'Faction Symbol Image',
    allies: 'Allies',
  }
  await page.getByRole('link', { name: template.label }).click()
  await page.getByRole('button', { name: 'Generate preview' }).click()
  await expect(page.getByRole('button', { name: 'Regenerate' })).toBeEnabled({ timeout: 30_000 })
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF' }).click()
  const file = testInfo.outputPath(template.id + '-custom-organization.pdf')
  await (await downloadPromise).saveAs(file)
  const output = await PDFDocument.load(fs.readFileSync(file))
  const form = output.getForm()
  const title = form.getTextField('FactionName')
  expect(title.getText()).toBe(name)
  expect(form.getTextField(template.allies).getText()).toContain(description)
  expect(form.getTextField(template.allies).getText()).toContain('Mira (Guide)')
  expect(form.getTextField(template.allies).getText()).not.toContain(name)
  const titleWidget = asFieldWithInternals(title)?.acroField.getWidgets()[0]
  expect(titleWidget).toBeDefined()
  const base = await PDFDocument.load(fs.readFileSync('public/pdf/' + template.asset))
  const emblem = asFieldWithInternals(base.getForm().getButton(template.symbol))
    ?.acroField.getWidgets()[0]
    ?.getRectangle()
  expect(titleWidget!.getRectangle().y).toBeGreaterThan(emblem!.y + emblem!.height)
  const paintedEmblem = asFieldWithInternals(
    form.getButton(template.symbol),
  )?.acroField.getWidgets()[0]
  expect(paintedEmblem?.getRectangle().width).toBe(0)
})
