import fs from 'node:fs'
import path from 'node:path'
import { PDFDocument, PDFName, PDFRawStream } from '@cantoo/pdf-lib'
import { expect, type Locator, type Page, test } from '@playwright/test'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { characterPersistenceSchema, readSavedCharacter } from '@/types/characterSchema'
import { makeManagedClassSpellFixtures } from '../fixtures/managedClassSpellFixtures'
import {
  ensureStartupPromptResolved,
  MINIMAL_GAME_DATA,
  seedAppState,
  selectCharacterFromHome,
} from './helpers/startup'

function readCharacterFixture(name: string) {
  const saved = readSavedCharacter(
    JSON.parse(fs.readFileSync(path.resolve('tests/fixtures', name + '.tbc'), 'utf8')),
  )
  if (!saved.success) throw saved.error
  return saved.data
}

interface TemplateCase {
  accessibleName: string
  expectedFileName: string
  expectedPageCount: number
  id: '2014-official' | '2014-custom' | '2024-official' | '2024-custom'
}

const TEMPLATE_CASES: Record<'2014' | '2024', readonly TemplateCase[]> = {
  '2014': [
    {
      id: '2014-official',
      accessibleName: 'Official 2014',
      expectedFileName: 'Full-Coverage Test Character (2014).pdf',
      expectedPageCount: 4,
    },
    {
      id: '2014-custom',
      accessibleName: 'MorePurpleMoreBetter',
      expectedFileName: 'Full-Coverage Test Character (2014).pdf',
      expectedPageCount: 7,
    },
  ],
  '2024': [
    {
      id: '2024-official',
      accessibleName: 'Official 2024',
      expectedFileName: 'Full-Coverage Test Character (2024).pdf',
      expectedPageCount: 2,
    },
    {
      id: '2024-custom',
      accessibleName: 'Lost Loot',
      expectedFileName: 'Full-Coverage Test Character (2024).pdf',
      expectedPageCount: 2,
    },
  ],
}

async function expectOneLineOfHelp(control: Locator) {
  const help = await control.evaluate(async (trigger) => {
    await document.fonts.ready
    const description = document.getElementById(trigger.getAttribute('aria-describedby') ?? '')
    if (!description?.textContent?.trim()) return { text: 'Missing description', lines: 0 }
    const range = document.createRange()
    range.selectNodeContents(description)
    return { text: description.textContent, lines: range.getClientRects().length }
  })
  expect(help.lines, help.text).toBe(1)
}

async function exportTemplate(page: Page, template: TemplateCase, outputDirectory: string) {
  await page.getByRole('button', { name: 'Character Sheet' }).click()
  const templateNavigation = page.getByRole('complementary', {
    name: 'Character Sheet navigation',
  })
  await expect(templateNavigation.getByText('Templates', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: template.accessibleName }).click()
  await expect(page).toHaveURL(new RegExp(`/character-sheet/${template.id.replace('-', '/')}$`))
  const isClassic = template.id.startsWith('2014')
  const editionBadge = page.getByText(
    isClassic ? 'Originally designed for 5e (2014)' : 'Originally designed for 5.5e (2024)',
    { exact: true },
  )
  await expect(editionBadge).toBeVisible()
  await expect(editionBadge).toHaveClass(isClassic ? /amber-12/ : /blue-12/)
  const creatorLabel = page
    .getByRole('link', { name: template.accessibleName })
    .locator('span.truncate')
  await expect(creatorLabel).toBeVisible()
  expect(await creatorLabel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
    true,
  )

  const hint = page.getByRole('button', { name: 'Dismiss PDF options hint' })
  if (template.id === '2014-official') {
    await expect(hint).toBeVisible()
    await page.screenshot({
      path: path.join(outputDirectory, 'pages-hint.png'),
      animations: 'disabled',
    })
    await page.getByRole('button', { name: 'Optional pages', exact: true }).click()
    await page.keyboard.press('Escape')
    await expect(hint).toHaveCount(0)
  } else {
    await expect(hint).toHaveCount(0)
  }

  await page.getByRole('button', { name: 'Customize PDF', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Customize PDF' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Customize PDF' })).toHaveCSS('opacity', '1')
  await expect(page.getByRole('combobox', { name: 'Long text & extra entries' })).toHaveText(
    'Shorten with ellipsis',
  )
  await expect(
    page.getByRole('combobox', { name: 'Spell Page Layout' }),
  ).toHaveAccessibleDescription('Combined puts spells from different sources on the same page.')
  await expect(page.getByRole('combobox', { name: 'Images' })).toHaveCount(
    template.id.startsWith('2014') ? 1 : 0,
  )
  for (const name of ['Rules descriptions', 'Long text & extra entries', 'Spell Page Layout']) {
    await expectOneLineOfHelp(page.getByRole('combobox', { name }))
  }
  if (template.id === '2024-official') {
    await page.screenshot({
      path: path.join(outputDirectory, 'sheet-content.png'),
      animations: 'disabled',
    })
    const viewport = page.viewportSize()
    await page.setViewportSize({ width: 900, height: 520 })
    const dialog = page.getByRole('dialog', { name: 'Customize PDF' })
    await dialog.getByRole('combobox', { name: 'Rules descriptions' }).click()
    await page.getByRole('option', { name: 'Names only', exact: true }).click()
    await dialog.getByRole('combobox', { name: 'Long text & extra entries' }).click()
    await page.getByRole('option', { name: 'Shorten with ellipsis', exact: true }).click()
    const attacks = dialog.getByRole('region', { name: 'Weapons & Damage Cantrips', exact: true })
    await dialog.getByRole('button', { name: /^Weapons & Damage Cantrips/ }).click()
    await expect(attacks).toBeVisible()
    await dialog.getByRole('button', { name: /^Spells/ }).click()
    await expect(attacks).toHaveCount(0)
    await dialog.getByRole('button', { name: /^Spells/ }).click()
    await page.screenshot({
      path: path.join(outputDirectory, 'pdf-settings-compact.png'),
      animations: 'disabled',
    })
    const bounds = await dialog.boundingBox()
    expect(bounds?.y).toBeGreaterThanOrEqual(0)
    expect((bounds?.y ?? 0) + (bounds?.height ?? 0)).toBeLessThanOrEqual(520)
    await dialog.getByRole('combobox', { name: 'Rules descriptions' }).click()
    await page.getByRole('option', { name: 'Include descriptions', exact: true }).click()
    await dialog.getByRole('combobox', { name: 'Long text & extra entries' }).click()
    await page.getByRole('option', { name: 'Continue in notes', exact: true }).click()
    await expectOneLineOfHelp(dialog.getByRole('combobox', { name: 'Long text & extra entries' }))
    if (viewport) await page.setViewportSize(viewport)
  }
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await page.getByRole('button', { name: 'Generate preview' }).click()
  await expect(page.getByRole('button', { name: 'Regenerate' })).toBeEnabled({ timeout: 45_000 })
  await expect
    .poll(() => page.locator('canvas').count())
    .toBeGreaterThanOrEqual(template.expectedPageCount)
  await expect(page.getByText('Rendering preview…')).toHaveCount(0, { timeout: 45_000 })
  const generatedPageCount = await page.locator('canvas').count()
  if (template.id.startsWith('2024')) {
    for (const [index, canvas] of (await page.locator('canvas').all()).entries()) {
      const png = await canvas.evaluate(
        (element) => (element as HTMLCanvasElement).toDataURL('image/png').split(',')[1],
      )
      fs.writeFileSync(
        path.join(outputDirectory, `${template.id}-page-${index + 1}.png`),
        Buffer.from(png, 'base64'),
      )
    }
  }

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
  const download = await downloadPromise
  await expect(page.getByRole('alertdialog', { name: 'Before you download' })).toHaveCount(0)
  expect(download.suggestedFilename()).toBe(template.expectedFileName)

  const outputPath = path.join(outputDirectory, `${template.id}-${template.expectedFileName}`)
  await download.saveAs(outputPath)
  const output = await PDFDocument.load(fs.readFileSync(outputPath))
  expect(output.getPageCount()).toBe(generatedPageCount)
  expect(output.getForm().getFields().length).toBeGreaterThan(0)
  if (template.id === '2014-official') {
    const emblem = output.getForm().getButton('Faction Symbol Image')
    expect(emblem.acroField.getWidgets()[0].getRectangle().width).toBe(0)
    expect(output.getForm().getTextField('Spellcasting Class 2').getText()).toBe('Wizard')
    expect(
      output
        .getForm()
        .getFields()
        .filter((field) => /SpellPage\d+__Spellcasting Class 2$/.test(field.getName()))
        .map((field) => output.getForm().getTextField(field.getName()).getText()),
    ).toContain('Cleric')
  }
  if (template.id === '2014-custom') {
    expect(
      output.getForm().getButton('Symbol').acroField.getWidgets()[0].getRectangle().width,
    ).toBe(0)
    expect(output.getForm().getDropdown('Background_Faction.Text').getSelected()).toEqual([
      'The Harpers',
    ])
    expect(output.getForm().getTextField('Attack.1.Description').getText()).toBe('Versatile 1d10')
    expect(output.getForm().getTextField('Attack.2.Description').getText()).toBe(
      'Ammunition, Heavy, Two-Handed',
    )
    expect(output.getForm().getTextField('WotC__Spellcasting Class 2').getText()).toBe('Wizard')
    expect(
      output
        .getForm()
        .getFields()
        .filter((field) => /WotC__SpellPage\d+__Spellcasting Class 2$/.test(field.getName()))
        .map((field) => output.getForm().getTextField(field.getName()).getText()),
    ).toContain('Cleric')
  }
  return generatedPageCount
}

test('MPMB preview and download honor the three image modes', async ({ page }, info) => {
  await page.goto('/')
  const [portrait, emblem] = await page.evaluate(() => {
    const makeImage = (width: number, fill: string) => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = 29
      const painter = canvas.getContext('2d')!
      painter.fillStyle = fill
      painter.fillRect(0, 0, width, canvas.height)
      return canvas.toDataURL('image/png')
    }
    return [makeImage(31, '#d02040'), makeImage(37, '#28a8d0')]
  })
  const fixture = readCharacterFixture('equipment-e2e')
  const organizationName = 'The Lantern Circle'
  const organizationDescription = 'The circle keeps a light for travelers.'
  const character = characterPersistenceSchema.parse({
    ...fixture,
    portrait,
    details: {
      ...fixture.details,
      organizationSelectionKey: '__custom__',
      organizationCustomImage: emblem,
      organizationCustomName: organizationName,
      organizationCustomDescription: organizationDescription,
      allies: [{ id: 'lantern-guide', name: 'Mira', relationship: 'Guide', description: '' }],
    },
  })
  await seedAppState(page, {
    sourcePath: 'e2e-pdf-images',
    characters: [character],
    activeCharacterId: character.id,
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-pdf-images')
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/character-sheet/2014/custom')

  const template = await PDFDocument.load(fs.readFileSync('public/pdf/more-purple-more-better.pdf'))
  const bounds = template.getPage(3).getSize()
  const centers = ['Portrait', 'Symbol'].map((name) => {
    const { x, y, width, height } = template
      .getForm()
      .getButton(name)
      .acroField.getWidgets()[0]
      .getRectangle()
    return { x: (x + width / 2) / bounds.width, y: 1 - (y + height / 2) / bounds.height }
  })
  const originalSymbol = template
    .getForm()
    .getButton('Symbol')
    .acroField.getWidgets()[0]
    .getRectangle()
  for (const [label, filename] of [
    ['Color images', 'color'],
    ['Greyscale images', 'grayscale'],
    ['No images', 'none'],
  ] as const) {
    const customize = page.getByRole('button', { name: 'Customize PDF' })
    await customize.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Customize PDF' })
    const images = dialog.getByRole('combobox', { name: 'Images' })
    if (filename === 'color') {
      await expect(dialog.getByRole('heading', { name: 'Customize PDF' })).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(dialog.getByRole('combobox', { name: 'Rules descriptions' })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(customize).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(images).toHaveText(label)
      await expect(images).toHaveAccessibleDescription('Portrait and organization emblem.')
    } else {
      await images.click()
      await page.getByRole('option', { name: label }).click()
    }
    await dialog.getByRole('button', { name: 'Done' }).press('Enter')
    await expect(customize).toBeFocused()
    const downloadButton = page.getByRole('button', { name: 'Download PDF' })
    await expect(downloadButton).toBeDisabled()
    await page.getByRole('button', { name: 'Generate preview' }).press('Enter')
    const preview = page.getByRole('region', { name: 'PDF preview', exact: true })
    await expect(preview).toBeFocused()
    await expect(preview.getByRole('status').filter({ hasText: 'PDF preview ready.' })).toHaveText(
      'PDF preview ready.',
      { timeout: 30_000 },
    )
    const detailsPage = preview.getByRole('img', { name: /^PDF preview page 4 of / })
    await expect(detailsPage).toBeAttached({ timeout: 30_000 })
    const pixels = await detailsPage.evaluate((node: HTMLCanvasElement, points) => {
      const painter = node.getContext('2d')!
      return points.map(({ x, y }) =>
        Array.from(painter.getImageData(node.width * x, node.height * y, 1, 1).data).slice(0, 3),
      )
    }, centers)
    for (const rgb of pixels) {
      const spread = Math.max(...rgb) - Math.min(...rgb)
      if (filename === 'color') expect(spread).toBeGreaterThan(100)
      else if (filename === 'grayscale') {
        expect(spread).toBeLessThanOrEqual(1)
        expect(rgb[0]).toBeLessThan(200)
      } else expect(rgb).toEqual([255, 255, 255])
    }

    await expect(preview).toBeFocused()
    if (filename === 'color') {
      await page.keyboard.press('PageDown')
      await expect.poll(() => preview.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
      await page.keyboard.press('Home')
    }
    await page.keyboard.press('Shift+Tab')
    await expect(downloadButton).toBeFocused()
    if (filename === 'color') {
      const zoomOut = page.getByRole('button', { name: 'Zoom out' })
      await zoomOut.press('Enter')
      await expect(zoomOut).toBeFocused()
      await expect(zoomOut).toHaveAttribute('aria-disabled', 'true')
      const zoom = page.getByRole('group', { name: 'PDF preview zoom' })
      await expect(zoom.getByRole('status')).toHaveText('Zoom 75%')
      await page.getByRole('button', { name: 'Zoom in' }).press('Enter')
      await expect(zoom.getByRole('status')).toHaveText('Zoom 100%')
    }

    const download = page.waitForEvent('download')
    await downloadButton.press('Enter')
    const outputPath = info.outputPath(`mpmb-${filename}.pdf`)
    await (await download).saveAs(outputPath)
    const output = await PDFDocument.load(fs.readFileSync(outputPath))
    const form = output.getForm()
    for (const name of ['Portrait', 'Symbol']) {
      const widget = form.getButton(name).acroField.getWidgets()[0]
      expect(widget.getRectangle().width).toBe(0)
      expect(widget.dict.has(PDFName.of('AP'))).toBe(false)
    }
    const addedImages = output.context.enumerateIndirectObjects().flatMap(([, object]) => {
      if (
        !(object instanceof PDFRawStream) ||
        object.dict.get(PDFName.of('Subtype'))?.toString() !== '/Image'
      )
        return []
      if (object.dict.get(PDFName.of('Height'))?.toString() !== '29') return []
      return [object.dict.get(PDFName.of('Width'))?.toString()]
    })
    expect(addedImages.sort()).toEqual(filename === 'none' ? [] : ['31', '37'])
    if (filename === 'color') {
      const title = form.getDropdown('Background_Faction.Text')
      expect(title.getSelected()).toEqual([organizationName])
      const allies = form.getTextField('Background_Organisation.Left').getText()
      expect(allies).toContain(organizationDescription)
      expect(allies).toContain('Mira (Guide)')
      expect(allies).not.toContain(organizationName)
      expect(title.acroField.getWidgets()[0].getRectangle().y).toBeGreaterThan(
        originalSymbol.y + originalSymbol.height,
      )
    }
    expect(form.getTextField('PC Name').getText()).toBe(character.name)
    expect(form.getTextField('PC Name').isReadOnly()).toBe(false)
  }
  await page.goto('/')
  await ensureStartupPromptResolved(page, 'e2e-pdf-images')
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/character-sheet/2014/custom')
  await page.getByRole('button', { name: 'Customize PDF' }).click()
  await expect(page.getByRole('combobox', { name: 'Images' })).toHaveText('No images')
})

for (const edition of ['2014', '2024'] as const) {
  test(`@focused chooses and remembers the combined spellcasting ability for ${edition}`, async ({
    page,
  }) => {
    const source = edition === '2014' ? 'PHB' : 'XPHB'
    const fixture = readCharacterFixture('equipment-e2e')
    const character = characterPersistenceSchema.parse({
      ...fixture,
      name: 'Combined Spellcasting Test',
      originSystem: edition,
      initialClass: { name: 'Wizard', source },
      classProgression: [
        { name: 'Wizard', source, levels: 3 },
        { name: 'Sorcerer', source, levels: 6 },
      ],
      abilityScores: {
        strength: 10,
        dexterity: 10,
        constitution: 10,
        intelligence: 14,
        wisdom: 10,
        charisma: 18,
      },
      spells: {
        spellProfiles: fixture.spells.spellProfiles.filter(({ type }) => type === 'special'),
        spellSlots: {},
      },
    })
    const { data } = makeManagedClassSpellFixtures()
    const sourcePath = `e2e-combined-spellcasting-${edition}`
    await page.goto('/')
    await seedAppState(page, { sourcePath, characters: [character], gameData: data })
    await page.reload()
    await ensureStartupPromptResolved(page, sourcePath)
    await selectCharacterFromHome(page, character.name)
    await page.goto(`/#/character-sheet/${edition}/official`)

    const open = page.getByRole('button', { name: 'Customize PDF' })
    const dialog = page.getByRole('dialog', { name: 'Customize PDF' })
    const ability = dialog.getByRole('combobox', { name: 'Spellcasting ability' })
    const generate = page.getByRole('button', { name: 'Generate preview' })
    const downloadButton = page.getByRole('button', { name: 'Download PDF', exact: true })
    await open.click()
    await expect(ability).toHaveCount(0)
    await dialog.getByRole('combobox', { name: 'Spell Page Layout' }).click()
    await page.getByRole('option', { name: /^Combined spell/ }).click()
    await expect(ability).toHaveText('Automatic')
    await dialog.getByRole('button', { name: 'Done' }).click()
    await generate.click()
    await expect(page.locator('canvas').first()).toBeAttached({ timeout: 30_000 })

    await open.click()
    await ability.click()
    await expect(page.getByRole('option', { name: 'Charisma', exact: true })).toBeVisible()
    await page.getByRole('option', { name: 'Intelligence', exact: true }).click()
    await dialog.getByRole('button', { name: 'Done' }).click()
    await expect(downloadButton).toBeDisabled()
    await generate.click()
    await expect(page.locator('canvas').first()).toBeAttached({ timeout: 30_000 })

    const download = page.waitForEvent('download')
    await downloadButton.click()
    const pdf = await PDFDocument.load(fs.readFileSync(await (await download).path()))
    const fields =
      edition === '2014'
        ? ['SpellcastingAbility 2', 'SpellSaveDC  2', 'SpellAtkBonus 2']
        : ['Text_230', 'Text_86', 'Text_87']
    expect(fields.map((field) => pdf.getForm().getTextField(field).getText())).toEqual([
      'Intelligence',
      '14',
      '+6',
    ])

    await page.reload()
    await selectCharacterFromHome(page, character.name)
    await page.goto(`/#/character-sheet/${edition}/official`)
    await open.click()
    await expect(ability).toHaveText('Intelligence')
  })
}

test('@focused keeps all Beyond character pages and remembers the standalone spell sheet', async ({
  page,
}, info) => {
  const fixture = readCharacterFixture('equipment-e2e')
  const character = characterPersistenceSchema.parse({
    ...fixture,
    name: 'Beyond Preview',
    originSystem: '2024',
    details: { ...fixture.details, playerName: 'Table Player', backstory: 'A new beginning.' },
  })
  const sourcePath = 'e2e-pdf-beyond'
  await page.goto('/')
  await seedAppState(page, { sourcePath, characters: [character] })
  await page.evaluate((characterId) => {
    localStorage.setItem(
      'tb:sheet-export-preferences:v1',
      JSON.stringify({
        [`${characterId}:dnd-beyond`]: {
          pages: { features: false, profile: false, spells: false, companion: false, notes: false },
        },
      }),
    )
  }, character.id)
  await page.reload()
  await ensureStartupPromptResolved(page, sourcePath)
  await selectCharacterFromHome(page, character.name)
  await page.getByRole('button', { name: 'Character Sheet' }).click()
  await page.getByRole('link', { name: 'D&D Beyond' }).click()
  const editionBadge = page.getByText('Originally designed for 5e (2014)', { exact: true })
  await expect(editionBadge).toBeVisible()
  await expect(editionBadge).toHaveClass(/amber-12/)
  const placeholder = page.getByRole('heading', { name: 'Preview not generated' }).locator('..')
  await expect(placeholder.getByRole('button', { name: 'Generate preview' })).toBeVisible()
  const offset = await placeholder.evaluate((content) => {
    const body = content.closest('[data-slot="workspace-body"]')
    if (!body) throw new Error('The PDF preview body is missing.')
    const panel = body.getBoundingClientRect()
    const block = content.getBoundingClientRect()
    return Math.max(
      Math.abs(block.left + block.width / 2 - panel.left - panel.width / 2),
      Math.abs(block.top + block.height / 2 - panel.top - panel.height / 2),
    )
  })
  expect(offset).toBeLessThanOrEqual(2)
  const pagesButton = page.getByRole('button', { name: 'Optional pages' })
  const download = async (name: string) => {
    await page.getByRole('button', { name: 'Generate preview' }).click()
    await expect(page.getByRole('button', { name: 'Regenerate' })).toBeEnabled({ timeout: 45_000 })
    await expect(page.getByText('Rendering preview…')).toHaveCount(0, { timeout: 45_000 })
    const result = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download PDF' }).click()
    const file = info.outputPath(name)
    await (await result).saveAs(file)
    return PDFDocument.load(fs.readFileSync(file))
  }
  await pagesButton.click()
  await expect(page.getByRole('menuitemcheckbox')).toHaveCount(3)
  await expect(page.getByRole('menuitemcheckbox', { name: 'Features and equipment' })).toHaveCount(
    0,
  )
  await expect(page.getByRole('menuitemcheckbox', { name: 'Character details' })).toHaveCount(0)
  const spells = page.getByRole('menuitemcheckbox', { name: 'Spellcasting page' })
  await expect(spells).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Escape')
  const all = await download('beyond-base.pdf')
  expect(all.getPageCount()).toBe(3)
  expect(all.getForm().getTextField('PLAYER NAME').getText()).toBe('Table Player')
  expect(all.getForm().getTextField('CharacterName2').getText()).toBe('Beyond Preview')
  expect(all.getForm().getTextField('Backstory').getText()).toBe('A new beginning.')
  expect(all.getForm().getFieldMaybe('spellCastingClass0')).toBeUndefined()

  const customize = page.getByRole('button', { name: 'Customize PDF' })
  const style = page.getByRole('combobox', { name: 'Spell Sheet Design' })
  await customize.click()
  await expect(style).toHaveText('D&D Beyond')
  await style.click()
  await page.getByRole('option', { name: 'Official 2014' }).click()
  await page.getByRole('button', { name: 'Done' }).click()
  await pagesButton.click()
  await spells.click()
  await page.keyboard.press('Escape')
  const alternate = await download('beyond-with-official-spells.pdf')
  expect(alternate.getPageCount()).toBe(4)
  expect(alternate.getForm().getTextField('CharacterName2').getText()).toBe('Beyond Preview')
  expect(alternate.getForm().getTextField('Backstory').getText()).toBe('A new beginning.')
  expect(alternate.getForm().getFieldMaybe('spellCastingClass0')).toBeUndefined()
  expect(alternate.getForm().getFieldMaybe('Spellcasting Class 2')).toBeDefined()
  await page.reload()
  await selectCharacterFromHome(page, character.name)
  await page.goto('/#/character-sheet/dnd-beyond')
  await customize.click()
  await expect(style).toHaveText('Official 2014')
})

test('@focused exports every official and custom character-sheet template', async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000)
  const pdfWarnings: string[] = []
  page.on('console', (message) => {
    const text = message.text()
    if (/Unimplemented widget field type|Unknown command|Skipping command/.test(text)) {
      pdfWarnings.push(text)
    }
  })
  const characters = (['2014', '2024'] as const).map((edition) =>
    readCharacterFixture(`full-coverage-character-${edition}`),
  )
  const casting = makeManagedClassSpellFixtures()
  const targets = new Set([
    ...characters.flatMap((character) => [
      ...(character.managedClassSpellChoices ?? []).map((choice) =>
        getSpellReferenceKey(choice.target.name, choice.target.source),
      ),
      ...character.spells.spellProfiles
        .filter((profile) => profile.type === 'class')
        .flatMap((profile) => [...profile.preparedSpells, ...(profile.fixedSpells ?? [])])
        .map((reference) => getSpellReferenceKey(reference)),
    ]),
    ...['PHB', 'XPHB'].flatMap((source) =>
      ['Light', 'Detect Magic', 'Bless'].map((name) => getSpellReferenceKey(name, source)),
    ),
  ])

  const gameData = {
    ...MINIMAL_GAME_DATA,
    classes: casting.data.classes.filter((row) => ['Wizard', 'Cleric'].includes(row.name)),
    classFeatures: casting.data.classFeatures,
    classCastingSources: casting.data.classCastingSources,
    itemProperties: Object.entries({
      V: 'Versatile',
      A: 'Ammunition',
      H: 'Heavy',
      '2H': 'Two-Handed',
      F: 'Finesse',
      L: 'Light',
      T: 'Thrown',
      LD: 'Loading',
    }).map(([abbreviation, name]) => ({ abbreviation, name, source: 'PHB' })),
    // Leave unrelated native printings absent to retain the unknown-level Notes case.
    spells: casting.spells.filter((spell) =>
      targets.has(getSpellReferenceKey(spell.name, spell.source)),
    ),
    organizations: [
      {
        name: 'The Harpers',
        source: 'SCAG',
        description: 'A covert network.',
        imagePath: '/assets/images/factions/harpers-5e.webp',
      },
    ],
  }
  await page.goto('/')
  await seedAppState(page, {
    sourcePath: 'e2e-pdf-templates',
    characters,
    gameData,
  })
  await page.reload()
  await ensureStartupPromptResolved(page, 'e2e-pdf-templates')

  for (const [index, edition] of (['2014', '2024'] as const).entries()) {
    if (index > 0) await page.goto('/')
    const character = characters[index]
    await selectCharacterFromHome(page, String(character.name))

    for (const template of TEMPLATE_CASES[edition]) {
      // Viewport restoration can rerender canvases; use the already verified PDF page count.
      const pagesBeforeCompanion = await exportTemplate(page, template, testInfo.outputDir)
      if (template.id.startsWith('2024')) {
        // Both templates already retain native unknown levels and secondary casting in notes.
        const addedPages = 1
        await page.getByRole('button', { name: 'Optional pages', exact: true }).click()
        await expect(page.getByRole('menuitemcheckbox')).toHaveCount(2)
        await expect(
          page.getByRole('menuitemcheckbox', { name: 'Companion page' }),
        ).toHaveAttribute('aria-checked', 'false')
        await expect(page.getByRole('menuitemcheckbox', { name: 'Notes page' })).toHaveAttribute(
          'aria-checked',
          'true',
        )
        await page.getByRole('menuitemcheckbox', { name: 'Companion page' }).click()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('button', { name: 'Download PDF' })).toBeDisabled()
        await page.getByRole('button', { name: 'Generate preview' }).click()
        await expect(page.locator('canvas')).toHaveCount(pagesBeforeCompanion + addedPages, {
          timeout: 45_000,
        })
        const downloadEvent = page.waitForEvent('download')
        await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
        const download = await downloadEvent
        const outputPath = testInfo.outputPath(`${template.id}-optional-pages.pdf`)
        await download.saveAs(outputPath)
        const doc = await PDFDocument.load(fs.readFileSync(outputPath))
        expect(doc.getPageCount()).toBe(pagesBeforeCompanion + addedPages)
        const notesText = doc
          .getForm()
          .getFields()
          .filter((field) => /Notes\.(Left|Right)$/.test(field.getName()))
          .map((field) => doc.getForm().getTextField(field.getName()).getText() ?? '')
          .join('\n')
        expect(notesText).toContain('Additional spellcasting abilities')
        expect(notesText).toContain('spell level unknown')
        expect(
          doc.getForm().getTextField('Companion1__companion name').acroField.getWidgets()[0].P(),
        ).toBe(doc.getPage(2).ref)
        expect(
          doc.getForm().getTextField('P5.ASnotes.Notes.Left').acroField.getWidgets()[0].P(),
        ).toBe(doc.getPage(3).ref)
        if (template.id === '2024-official') {
          await page.getByRole('button', { name: 'Optional pages', exact: true }).click()
          await page.getByRole('menuitemcheckbox', { name: 'Notes page' }).click()
          await page.keyboard.press('Escape')
          await page.getByRole('button', { name: 'Generate preview' }).click()
          const omissionTitle = 'Additional spellcasting abilities left out of this PDF'
          const notes = page.locator('details').filter({ hasText: omissionTitle })
          await expect(notes.locator('summary')).toBeVisible()
          if (!(await page.getByText(omissionTitle, { exact: false }).isVisible())) {
            await notes.locator('summary').click()
          }
          await expect(page.getByText(omissionTitle, { exact: false })).toBeVisible()
          await expect(
            page.getByRole('button', { name: 'Download PDF', exact: true }),
          ).toBeEnabled()
        }
      }
      if (template.id === '2014-official' || template.id === '2014-custom') {
        const official = template.id === '2014-official'
        await page.getByRole('button', { name: 'Optional pages', exact: true }).click()
        if (!official)
          await expect(
            page.getByRole('menuitemcheckbox', { name: 'Companion page' }),
          ).toHaveAttribute('aria-checked', 'false')
        await page.screenshot({
          path: testInfo.outputPath(`${template.id}-page-menu.png`),
          animations: 'disabled',
        })
        await page
          .getByRole('menuitemcheckbox', { name: official ? 'Spellcasting page' : 'Notes page' })
          .click()
        if (!official)
          await page.getByRole('menuitemcheckbox', { name: 'Spellcasting page' }).click()
        else if (
          (await page
            .getByRole('menuitemcheckbox', { name: 'Notes page' })
            .getAttribute('aria-checked')) === 'true'
        )
          await page.getByRole('menuitemcheckbox', { name: 'Notes page' }).click()
        await page.keyboard.press('Escape')
        await expect(page.getByRole('button', { name: 'Download PDF' })).toBeDisabled()
        await page.getByRole('button', { name: 'Generate preview' }).click()
        await expect(page.getByRole('button', { name: 'Regenerate' })).toBeEnabled({
          timeout: 45_000,
        })
        await expect(page.locator('canvas')).toHaveCount(official ? 2 : 4, { timeout: 45_000 })
        const downloadEvent = page.waitForEvent('download')
        await page.getByRole('button', { name: 'Download PDF', exact: true }).click()
        const download = await downloadEvent
        const outputPath = testInfo.outputPath(`${template.id}-optional-pages.pdf`)
        await download.saveAs(outputPath)
        const output = await PDFDocument.load(fs.readFileSync(outputPath))
        expect(output.getPageCount()).toBe(official ? 2 : 4)
        expect(
          output
            .getForm()
            .getFields()
            .some((field) =>
              official
                ? field.getName().startsWith('Spellcasting') ||
                  field.getName().startsWith('SpellPage')
                : field.getName().startsWith('P4.AScomp.') ||
                  field.getName().startsWith('P5.ASnotes.'),
            ),
        ).toBe(false)
      }
    }
  }

  await page.goto('/#/character-sheet/2014/official')
  const pdfControls = page.locator('header').filter({
    has: page.getByRole('button', { name: 'Customize PDF', exact: true }),
  })
  await expect(
    pdfControls.getByText('Originally designed for 5e (2014)', { exact: true }),
  ).toBeVisible()
  await expect(
    pdfControls.getByText('Different from character ruleset', { exact: true }),
  ).toHaveCount(0)
  expect(pdfWarnings).toEqual([])
})
