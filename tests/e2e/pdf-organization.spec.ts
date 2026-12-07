import fs from 'node:fs'
import path from 'node:path'
import { PDFDocument } from '@cantoo/pdf-lib'
import { expect, test } from '@playwright/test'
import { asFieldWithInternals } from '@/lib/pdf/pdfFieldInternals'
import {
  ensureStartupPromptResolved,
  MINIMAL_GAME_DATA,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

test('2014 PDF replaces the organization placeholder with the selected emblem', async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000)
  const fixture = JSON.parse(
    fs.readFileSync(path.resolve('tests/fixtures/full-coverage-character-2014.tbc'), 'utf8'),
  ) as Record<string, unknown>
  const character = {
    ...fixture,
    details: {
      ...(fixture.details as Record<string, unknown>),
      organizationSelectionKey: 'Harpers|SCAG',
      organizationCustomImage: '',
    },
  }

  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-pdf-organization',
    characters: [character],
    gameData: {
      ...MINIMAL_GAME_DATA,
      organizations: [
        {
          name: 'Harpers',
          source: 'SCAG',
          description: 'A covert network.',
          imagePath: '/assets/images/factions/harpers-5e.webp',
        },
      ],
    },
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-pdf-organization')
  await selectCharacterFromHome(page, String(fixture.name))
  await page.getByRole('button', { name: 'Character Sheet' }).click()
  await page.getByRole('link', { name: 'MorePurpleMoreBetter' }).click()

  await page.getByRole('button', { name: 'Generate preview' }).click()
  await expect(page.getByRole('button', { name: 'Regenerate' })).toBeEnabled({ timeout: 30_000 })

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF' }).click()
  const download = await downloadPromise
  const outputPath = testInfo.outputPath('2014-organization-icon.pdf')
  await download.saveAs(outputPath)

  const output = await PDFDocument.load(fs.readFileSync(outputPath))
  const symbol = asFieldWithInternals(output.getForm().getButton('Symbol'))
  expect(symbol?.acroField.getWidgets()[0]?.getRectangle().width).toBe(0)
  await testInfo.attach('2014 organization icon PDF', {
    path: outputPath,
    contentType: 'application/pdf',
  })
})

test('2014 exports place a custom organization title above its emblem and preserve the description', async ({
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

  for (const template of [
    {
      id: 'wotc',
      label: 'Official 2014',
      asset: 'official-2014.pdf',
      symbol: 'Faction Symbol Image',
      allies: 'Allies',
    },
    {
      id: 'mpmb',
      label: 'MorePurpleMoreBetter',
      asset: 'more-purple-more-better.pdf',
      symbol: 'Symbol',
      allies: 'Background_Organisation.Left',
    },
  ]) {
    await page.getByRole('link', { name: template.label }).click()
    await page.getByRole('button', { name: 'Generate preview' }).click()
    await expect(page.getByRole('button', { name: 'Regenerate' })).toBeEnabled({ timeout: 30_000 })
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download PDF' }).click()
    const file = testInfo.outputPath(template.id + '-custom-organization.pdf')
    await (await downloadPromise).saveAs(file)
    const output = await PDFDocument.load(fs.readFileSync(file))
    const form = output.getForm()
    const title =
      template.id === 'wotc'
        ? form.getTextField('FactionName')
        : form.getDropdown('Background_Faction.Text')
    expect('getText' in title ? title.getText() : title.getSelected()[0]).toBe(name)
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
  }
})
