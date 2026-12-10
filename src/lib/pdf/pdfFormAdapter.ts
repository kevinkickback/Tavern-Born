import {
  closePath,
  defaultTextFieldAppearanceProvider,
  drawEllipse,
  fill,
  lineTo,
  moveTo,
  PDFButton,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  type PDFField,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFRef,
  PDFString,
  PDFTextField,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFillingRgbColor,
  setTextMatrix,
  TextAlignment,
} from '@cantoo/pdf-lib'
import { resolveOrganizationImageSrc } from '@/lib/character/organizationConstants'
import { getOfficial2014FontBounds } from '@/lib/pdf/official2014Text'
import { fitOfficial2024Text, getOfficial2024FontBounds } from '@/lib/pdf/official2024Text'
import {
  type AcroWidget,
  asFieldWithInternals,
  type FormWithInternals,
  hideFieldWidgets,
} from '@/lib/pdf/pdfFieldInternals'
import { applySheetImage } from '@/lib/pdf/pdfImageAdapter'
import { omitPdfPages } from '@/lib/pdf/pdfPageSelection'
import { fitPdfText } from '@/lib/pdf/pdfTextLayout'
import type {
  CharacterSheetCleanupProfile,
  CharacterSheetFieldMap,
  CharacterSheetTemplateId,
  SheetImageMode,
} from '@/lib/pdf/types'
import { resolvePortraitSrc } from '@/lib/portraitConstants'

const MPMB_BUTTON_KEEP_PATTERNS = [
  /^Portrait$/i,
  /^Symbol$/i,
  /^HeaderIcon$/i,
  /^Image\./i,
  /^Weight /i,
]
const AMMO_CHECKBOX_PATTERN = /^Ammo(Left|Right)\.(Top|Base|Bullet|Icon)\./
const CALCULATED_FIELDS = ['AC', 'Proficiency Bonus', 'HP Max'] as const
const OFFICIAL_2024_CENTERED_FIELDS = new Set([
  'Text_6', // Level
  'Text_7', // XP
  'Text_10', // Temporary HP
  'Text_11', // Maximum HP
  'Text_12', // Spent Hit Dice
  'Text_13', // Maximum Hit Dice
])
const MPMB_RULED_TEXT_FIELDS = new Set([
  'Class Features',
  'Personality Trait',
  'Ideal',
  'Bond',
  'Flaw',
  'Background Feature Description',
  'Racial Traits',
  'Extra.Notes',
  'Background_Organisation.Left',
  'Background_Organisation.Right',
  'Background_Appearance',
  'Background_Enemies',
  'Background_History',
  'P4.AScomp.Comp.Use.Features',
  'P4.AScomp.Comp.Use.Traits',
  'P4.AScomp.Cnote.Left',
  'P5.ASnotes.Notes.Left',
  'P5.ASnotes.Notes.Right',
])
const MPMB_LARGE_NUMBER_FIELDS = new Set([
  'HP Current',
  'Spell save DC 1',
  'Spell save DC 2',
  'Str Mod',
  'Dex Mod',
  'Con Mod',
  'Int Mod',
  'Wis Mod',
  'Cha Mod',
])
const MPMB_SPELL_ABILITY_MODIFIER_FIELDS = ['Spell DC 1 Mod', 'Spell DC 2 Mod'] as const
type FieldIndex = ReadonlyMap<string, PDFField>

import type { PortraitTransform } from '@/types/character'

export async function fillCharacterSheetPdf(
  templateBytes: ArrayBuffer | Uint8Array,
  fields: CharacterSheetFieldMap,
  options: Parameters<typeof fillCharacterSheetDocument>[2],
): Promise<Uint8Array> {
  return (await fillCharacterSheetDocument(templateBytes, fields, options)).save({
    updateFieldAppearances: false,
  })
}

export async function fillCharacterSheetDocument(
  templateBytes: ArrayBuffer | Uint8Array,
  fields: CharacterSheetFieldMap,
  options: {
    cleanupProfile?: CharacterSheetCleanupProfile
    templateId?: CharacterSheetTemplateId
    portraitFieldName?: string
    organizationImageFieldName?: string
    portrait?: string
    portraitTransform?: PortraitTransform
    organizationImage?: string
    imageMode?: SheetImageMode
    additionalSpellPages?: CharacterSheetFieldMap[]
    spellPageIndex?: number
    excludedPageIndices?: number[]
    onTextTruncated?: (fieldName: string) => void
    paragraphsReservedForOverflow?: ReadonlySet<string>
  },
): Promise<PDFDocument> {
  const input = templateBytes instanceof Uint8Array ? templateBytes : new Uint8Array(templateBytes)
  const pdfDoc = await PDFDocument.load(input, { ignoreEncryption: false })
  const form = pdfDoc.getForm()
  const cleanupProfile = options.cleanupProfile ?? 'standard'
  const missingFields: string[] = []
  const excludedPages = options.excludedPageIndices ?? []
  const excludedWidgets = new Set(
    excludedPages.flatMap((index) =>
      (pdfDoc.getPage(index).node.Annots()?.asArray() ?? []).map((ref) =>
        pdfDoc.context.lookup(ref),
      ),
    ),
  )
  const excludedFields = new Set(
    form
      .getFields()
      .filter((field) => {
        const widgets = field.acroField.getWidgets()
        return widgets.length > 0 && widgets.every((widget) => excludedWidgets.has(widget.dict))
      })
      .map((field) => field.getName()),
  )
  const onTextTruncated = (name: string) => {
    if (!excludedFields.has(name)) options.onTextTruncated?.(name)
  }
  fields = { textFields: { ...fields.textFields }, checkboxFields: { ...fields.checkboxFields } }
  for (const [index, spellFields] of (options.additionalSpellPages ?? []).entries()) {
    const prefix = `SpellPage${index + 2}__`
    await appendOfficial2014SpellPage(pdfDoc, prefix, options.spellPageIndex ?? 2)
    for (const [name, value] of Object.entries(spellFields.textFields))
      fields.textFields[prefix + name] = value
    for (const [name, value] of Object.entries(spellFields.checkboxFields))
      fields.checkboxFields[prefix + name] = value
  }

  // Page copies are complete. Reuse this document's first exact-name field through filling.
  const fieldIndex = new Map<string, PDFField>()
  for (const field of form.getFields()) {
    const name = field.getName()
    if (!fieldIndex.has(name)) fieldIndex.set(name, field)
  }

  for (const [fieldName, value] of Object.entries(fields.textFields)) {
    if (excludedFields.has(fieldName)) continue
    let handled = false
    try {
      const field = fieldIndex.get(fieldName)
      if (field instanceof PDFTextField) {
        field.removeMaxLength()
        field.setText(value)
        handled = true
      }
    } catch {
      // Some templates expose select fields as dropdowns.
    }
    if (!handled) {
      try {
        const dropdown = fieldIndex.get(fieldName)
        if (dropdown instanceof PDFDropdown) {
          const choices = dropdown.getOptions()
          if (value && !choices.includes(value)) dropdown.addOptions([value])
          if (value) dropdown.select(value)
          else dropdown.clear()
          handled = true
        }
      } catch {
        // Report missing and wrong-type fields together after validating the complete map.
      }
    }
    if (!handled) missingFields.push(fieldName)
  }

  for (const [fieldName, checked] of Object.entries(fields.checkboxFields)) {
    if (excludedFields.has(fieldName)) continue
    try {
      const checkbox = fieldIndex.get(fieldName)
      if (!(checkbox instanceof PDFCheckBox)) {
        missingFields.push(fieldName)
        continue
      }
      if (checked) checkbox.check()
      else checkbox.uncheck()
    } catch {
      missingFields.push(fieldName)
    }
  }

  if (missingFields.length > 0) {
    throw new Error(
      `PDF template is missing ${missingFields.length} required field${missingFields.length === 1 ? '' : 's'}: ${missingFields.join(', ')}`,
    )
  }

  if (cleanupProfile === 'mpmb-2014') {
    setMappedTextDefaults(fieldIndex, fields.textFields)
    clearAttackModDropdowns(fieldIndex)
    stripFormActions(form, fields)
    makeCalculatedFieldsEditable(fieldIndex)
    fitMpmbText(
      form,
      fieldIndex,
      fields.textFields,
      onTextTruncated,
      options.paragraphsReservedForOverflow,
    )
    enlargeMpmbSpellAbilityModifiers(form, fieldIndex)
    updateDirtyFieldAppearances(form)
    alignMpmbRuledText(form, fieldIndex)
    hideUnwantedFields(form)
  } else {
    if (options.templateId?.startsWith('2024'))
      fit2024TextAppearances(
        pdfDoc,
        options.templateId === '2024-official',
        onTextTruncated,
        options.paragraphsReservedForOverflow,
      )
    if (options.templateId === '2014-official' || options.templateId === 'dnd-beyond')
      fitStandardTextAppearances(
        form,
        options.templateId,
        onTextTruncated,
        options.paragraphsReservedForOverflow,
      )
    updateDirtyFieldAppearances(form)
  }
  replaceCheckboxOffAppearances(pdfDoc, form, options.templateId)
  if (options.portraitFieldName) {
    await applySheetImage(
      pdfDoc,
      fieldIndex.get(options.portraitFieldName),
      options.portrait,
      resolvePortraitSrc,
      options.imageMode,
      false,
      options.portraitTransform,
    )
  }
  if (options.organizationImageFieldName) {
    await applySheetImage(
      pdfDoc,
      fieldIndex.get(options.organizationImageFieldName),
      options.organizationImage,
      resolveOrganizationImageSrc,
      options.imageMode,
      cleanupProfile === 'mpmb-2014',
    )
  }
  // Keep the generated appearances' default font available to external readers after edits.
  const font = form.getDefaultFont()
  const resources =
    form.acroForm.dict.lookupMaybe(PDFName.of('DR'), PDFDict) ?? pdfDoc.context.obj({})
  const fonts = resources.lookupMaybe(PDFName.of('Font'), PDFDict) ?? pdfDoc.context.obj({})
  fonts.set(PDFName.of(font.name), font.ref)
  resources.set(PDFName.of('Font'), fonts)
  form.acroForm.dict.set(PDFName.of('DR'), resources)
  const output = await omitPdfPages(pdfDoc, excludedPages)
  return output
}

/** The official spell page uses flat terminal widgets; register each copy as an independent field. */
async function appendOfficial2014SpellPage(pdfDoc: PDFDocument, prefix: string, pageIndex: number) {
  const [page] = await pdfDoc.copyPages(pdfDoc, [pageIndex])
  pdfDoc.addPage(page)
  for (const ref of page.node.Annots()?.asArray() ?? []) {
    const widget = pdfDoc.context.lookup(ref)
    if (
      !(ref instanceof PDFRef) ||
      !(widget instanceof PDFDict) ||
      widget.get(PDFName.of('Subtype'))?.toString() !== '/Widget'
    )
      continue
    if (widget.has(PDFName.of('Parent')) || !widget.has(PDFName.of('FT'))) {
      throw new Error('The official 2014 spell page no longer uses independent form fields.')
    }
    const name = widget.lookup(PDFName.of('T'))
    if (!name || !('decodeText' in name) || typeof name.decodeText !== 'function') {
      throw new Error('The official 2014 spell page contains an unnamed field.')
    }
    widget.set(PDFName.of('T'), PDFHexString.fromText(prefix + name.decodeText()))
    widget.set(PDFName.of('P'), page.ref)
    pdfDoc.getForm().acroForm.addField(ref)
  }
}

/** Keep MPMB multiline text on the template's roughly 11 pt printed rules. */
function alignMpmbRuledText(form: ReturnType<PDFDocument['getForm']>, fieldIndex: FieldIndex) {
  const font = form.getDefaultFont()
  for (const name of MPMB_RULED_TEXT_FIELDS) {
    const field = fieldIndex.get(name)
    if (!(field instanceof PDFTextField) || !field.getText()) continue
    field.updateAppearances(font, (textField, widget, appearanceFont) => {
      const operators = defaultTextFieldAppearanceProvider(textField, widget, appearanceFont)
      if (!Array.isArray(operators)) return operators
      const positions = operators
        .map((operator, index) => ({ operator, index }))
        .filter(({ operator }) => operator.toString().endsWith(' Tm'))
        .map(({ operator, index }) => {
          const parts = operator.toString().split(' ')
          return { index, x: Number(parts[4]), y: Number(parts[5]) }
        })
      if (positions.length < 2) return operators
      const naturalGap = positions[0].y - positions[1].y
      const maxGap = (positions[0].y - 2) / (positions.length - 1)
      const lineGap = Math.max(naturalGap, Math.min(11, maxGap))
      return operators.map((operator, index) => {
        const line = positions.findIndex((position) => position.index === index)
        if (line < 0) return operator
        return setTextMatrix(1, 0, 0, 1, positions[line].x, positions[0].y - line * lineGap)
      })
    })
  }
}

function updateDirtyFieldAppearances(form: ReturnType<PDFDocument['getForm']>) {
  const font = form.getDefaultFont()
  for (const field of form.getFields()) {
    if (!form.fieldIsDirty(field.ref)) continue
    if (field instanceof PDFCheckBox) field.defaultUpdateAppearances()
    else if (field instanceof PDFTextField || field instanceof PDFDropdown) {
      field.defaultUpdateAppearances(font)
    }
  }
}

function withoutReservedParagraphs(value: string, reserved: ReadonlySet<string> | undefined) {
  if (!reserved?.size) return value
  return value
    .split('\n\n')
    .filter((paragraph) => !reserved.has(paragraph))
    .join('\n\n')
}

function fitMpmbText(
  form: ReturnType<PDFDocument['getForm']>,
  fieldIndex: FieldIndex,
  values: Record<string, string>,
  onTextTruncated: (name: string) => void,
  paragraphsReservedForOverflow?: ReadonlySet<string>,
) {
  const font = form.getDefaultFont()
  for (const name of Object.keys(values)) {
    const field = fieldIndex.get(name)
    if (!(field instanceof PDFTextField) || !field.getText()) continue
    const widget = field.acroField.getWidgets()[0]
    if (!widget) continue
    const { width, height } = widget.getRectangle()
    if (width < 1 || height < 1) continue
    const isLargeNumber = MPMB_LARGE_NUMBER_FIELDS.has(name)
    if (name === 'HP Current') field.disableMultiline()
    if (isLargeNumber) field.setAlignment(TextAlignment.Center)
    const value = field.getText() ?? ''
    const multiline = field.isMultiline()
    const bounds = {
      min: isLargeNumber ? 16 : multiline ? 8 : 7,
      max: isLargeNumber ? 18 : multiline ? 9 : 11,
      multiline,
      splitLongWords: name === 'P4.AScomp.Cnote.Left',
      preWrap: name === 'P4.AScomp.Cnote.Left',
    }
    const borderWidth = widget.getBorderStyle()?.getWidth() ?? 0
    const fitted = fitPdfText(value, font, width, height, bounds, borderWidth)
    const main =
      fitted.truncated && name === 'Class Features'
        ? withoutReservedParagraphs(value, paragraphsReservedForOverflow)
        : value
    const visible =
      main === value ? fitted : fitPdfText(main, font, width, height, bounds, borderWidth)
    field.setText(visible.text)
    field.setFontSize(visible.fontSize)
    const appearance = PDFString.of(field.acroField.getDefaultAppearance() ?? '')
    for (const item of field.acroField.getWidgets()) item.dict.set(PDFName.of('DA'), appearance)
    field.acroField.dict.set(PDFName.of('DV'), PDFHexString.fromText(visible.text))
    field.defaultUpdateAppearances(font)
    if (fitted.truncated) onTextTruncated(name)
  }
}

function enlargeMpmbSpellAbilityModifiers(
  form: ReturnType<PDFDocument['getForm']>,
  fieldIndex: FieldIndex,
) {
  const font = form.getDefaultFont()
  for (const name of MPMB_SPELL_ABILITY_MODIFIER_FIELDS) {
    const field = fieldIndex.get(name)
    if (!(field instanceof PDFDropdown) || field.getSelected().length === 0) continue
    field.setFontSize(7.5)
    const appearance = PDFString.of(field.acroField.getDefaultAppearance() ?? '')
    for (const widget of field.acroField.getWidgets()) widget.dict.set(PDFName.of('DA'), appearance)
    field.defaultUpdateAppearances(font)
  }
}

function fitStandardTextAppearances(
  form: ReturnType<PDFDocument['getForm']>,
  templateId: '2014-official' | 'dnd-beyond',
  onTextTruncated?: (fieldName: string) => void,
  paragraphsReservedForOverflow?: ReadonlySet<string>,
) {
  const font = form.getDefaultFont()
  for (const field of form.getFields()) {
    if (!(field instanceof PDFTextField) || !field.getText()) continue
    const widget = field.acroField.getWidgets()[0]
    if (!widget) continue
    const { width, height } = widget.getRectangle()
    const name = field.getName().replace(/^SpellPage\d+__/u, '')
    const bounds =
      templateId === 'dnd-beyond'
        ? {
            min: height < 13 ? 6 : 8,
            max: height < 13 ? 8 : height > 23 && !field.isMultiline() ? 14 : 10,
          }
        : getOfficial2014FontBounds(name, width, height)
    if (!bounds) continue
    if (!field.acroField.getDefaultAppearance())
      field.acroField.setDefaultAppearance(`/${font.name} ${bounds.max} Tf 0 g`)

    let fontSize = bounds.max
    {
      const value = field.getText() ?? ''
      const multiline = field.isMultiline()
      const borderWidth = widget.getBorderStyle()?.getWidth() ?? 0
      let fitted = fitPdfText(value, font, width, height, { ...bounds, multiline }, borderWidth)
      if (
        templateId === '2014-official' &&
        name === 'ProficienciesLang' &&
        multiline &&
        value.includes('\n')
      ) {
        const spaced = fitPdfText(
          value.replace(/\n/g, '\n\n'),
          font,
          width,
          height,
          { min: fitted.fontSize, max: fitted.fontSize, multiline },
          borderWidth,
        )
        if (!spaced.truncated) fitted = spaced
      }
      const main =
        fitted.truncated && (name === 'Features and Traits' || name.startsWith('FeaturesTraits'))
          ? withoutReservedParagraphs(value, paragraphsReservedForOverflow)
          : value
      const visible =
        main === value
          ? fitted
          : fitPdfText(main, font, width, height, { ...bounds, multiline }, borderWidth)
      fontSize = visible.fontSize
      if (visible.text !== value) field.setText(visible.text)
      if (fitted.truncated) onTextTruncated?.(field.getName())
    }
    field.setFontSize(fontSize)
    // Widget-local DA overrides the field font size in the appearance provider.
    const appearance = PDFString.of(field.acroField.getDefaultAppearance() ?? '')
    for (const appearanceWidget of field.acroField.getWidgets())
      appearanceWidget.dict.set(PDFName.of('DA'), appearance)
    field.defaultUpdateAppearances(font)
  }
}

function fit2024TextAppearances(
  pdfDoc: PDFDocument,
  official: boolean,
  onTextTruncated?: (fieldName: string) => void,
  paragraphsReservedForOverflow?: ReadonlySet<string>,
) {
  const form = pdfDoc.getForm()
  const font = form.getDefaultFont()
  for (const field of form.getFields()) {
    if (!(field instanceof PDFTextField)) continue
    const widget = field.acroField.getWidgets()[0]
    if (!widget) continue
    // All text is an overlay on printed artwork; opaque boxes erase rules and labels.
    for (const appearanceWidget of field.acroField.getWidgets())
      appearanceWidget.getAppearanceCharacteristics()?.dict.delete(PDFName.of('BG'))
    const bounds = getOfficial2024FontBounds(field.getName())
    if (bounds?.multiline) field.enableMultiline()
    else field.disableMultiline()
    const value = field.getText()
    if (!value) continue
    if (official && OFFICIAL_2024_CENTERED_FIELDS.has(field.getName()))
      field.setAlignment(TextAlignment.Center)
    const page = pdfDoc.getPages().find((candidate) => candidate.ref === widget.P())
    // Lost Loot uses a 1700-unit page. Match readable physical sizes to its larger coordinates.
    const scale = page && page.getWidth() > 1000 ? page.getWidth() / 603 : 1
    if (scale > 1) {
      const id = Number(/^Text_(\d+)$/.exec(field.getName())?.[1])
      const rect = widget.getRectangle()
      // The replica leaves room for two lines per spell row but its widgets use only one.
      if (id >= 92 && id <= 211) rect.height = 18 * scale
      if (id === 7) {
        rect.x -= 3 * scale
        rect.width = 30 * scale
      }
      if (id === 18) {
        rect.x -= 8 * scale
        rect.width = 45 * scale
      }
      widget.setRectangle(rect)
    }
    const { width, height } = widget.getRectangle()
    const fitField = (text: string) =>
      fitOfficial2024Text(
        field.getName(),
        text,
        font,
        width,
        height,
        widget.getBorderStyle()?.getWidth() ?? 0,
        scale,
      )
    const fitted = fitField(value)
    if (!fitted) continue
    // The full field goes to Notes on overflow. Keep each qualified note whole and in one place.
    const main =
      fitted.truncated && (field.getName() === 'Text_57' || field.getName() === 'Text_58')
        ? withoutReservedParagraphs(value, paragraphsReservedForOverflow)
        : value
    const visible = main === value ? fitted : (fitField(main) ?? { ...fitted, text: '' })
    if (visible.text !== value) field.setText(visible.text)
    field.setFontSize(visible.fontSize)
    const appearance = PDFString.of(field.acroField.getDefaultAppearance() ?? '')
    for (const appearanceWidget of field.acroField.getWidgets())
      appearanceWidget.dict.set(PDFName.of('DA'), appearance)
    const canonicalValue = field.acroField.getValue()
    if (canonicalValue && visible.appearanceText) {
      // Soft wraps belong to the printed appearance, not the editable field value.
      field.acroField.setValue(PDFHexString.fromText(visible.appearanceText))
      try {
        field.defaultUpdateAppearances(font)
      } finally {
        field.acroField.setValue(canonicalValue)
      }
    }
    if (fitted.truncated) onTextTruncated?.(field.getName())
  }
}

function hideUnwantedFields(form: ReturnType<PDFDocument['getForm']>) {
  for (const field of form.getFields()) {
    const name = field.getName()
    const isInteractiveButton =
      field instanceof PDFButton && !MPMB_BUTTON_KEEP_PATTERNS.some((pattern) => pattern.test(name))
    if (!isInteractiveButton && !AMMO_CHECKBOX_PATTERN.test(name)) continue
    const internals = asFieldWithInternals(field)
    if (!internals) continue
    try {
      hideFieldWidgets(internals)
    } catch {
      // Ignore template-specific widget failures.
    }
  }
}

function clearAttackModDropdowns(fieldIndex: FieldIndex) {
  for (let index = 1; index <= 5; index += 1) {
    try {
      const field = fieldIndex.get(`Attack.${index}.Mod`)
      if (field instanceof PDFDropdown) field.clear()
    } catch {
      // Field may not exist in all template revisions.
    }
  }
}

function setMappedTextDefaults(fieldIndex: FieldIndex, textFields: Record<string, string>) {
  const defaultValueKey = PDFName.of('DV')
  for (const [fieldName, value] of Object.entries(textFields)) {
    const internals = asFieldWithInternals(fieldIndex.get(fieldName))
    if (!internals) continue
    internals.acroField.dict.set(defaultValueKey, PDFHexString.fromText(value))
  }
}

function stripFormActions(
  form: ReturnType<PDFDocument['getForm']>,
  fields: CharacterSheetFieldMap,
) {
  const actionKey = PDFName.of('A')
  const actionsKey = PDFName.of('AA')
  const mappedFieldNames = new Set([
    ...Object.keys(fields.textFields),
    ...Object.keys(fields.checkboxFields),
  ])
  for (const field of form.getFields()) {
    const internals = asFieldWithInternals(field)
    if (!internals) continue
    const isMappedField = mappedFieldNames.has(field.getName())
    if (isMappedField) internals.acroField.dict.delete(actionKey)
    internals.acroField.dict.delete(actionsKey)
    for (const widget of internals.acroField.getWidgets() as AcroWidget[]) {
      if (isMappedField) widget.dict.delete(actionKey)
      widget.dict.delete(actionsKey)
    }
  }
  ;(form as unknown as FormWithInternals).acroForm.dict.delete(PDFName.of('CO'))
}

function makeCalculatedFieldsEditable(fieldIndex: FieldIndex) {
  const flagsKey = PDFName.of('Ff')
  for (const fieldName of CALCULATED_FIELDS) {
    try {
      const current = fieldIndex.get(fieldName)
      if (!(current instanceof PDFTextField)) continue
      const field = asFieldWithInternals(current)
      if (!field) continue
      const flags = field.acroField.dict.get(flagsKey) as { numberValue?: number } | undefined
      if (typeof flags?.numberValue === 'number') {
        field.acroField.dict.set(flagsKey, PDFNumber.of(flags.numberValue & ~1))
      }
    } catch {
      // Field may not exist for some template variations.
    }
  }
}

function replaceCheckboxOffAppearances(
  pdfDoc: PDFDocument,
  form: ReturnType<PDFDocument['getForm']>,
  templateId?: CharacterSheetTemplateId,
) {
  for (const field of form.getFields()) {
    const internals = asFieldWithInternals(field)
    if (!internals || !(field instanceof PDFCheckBox)) continue
    const checkbox = field
    for (const widget of internals.acroField.getWidgets() as AcroWidget[]) {
      const appearanceEntry = widget.dict.get(PDFName.of('AP')) as PDFObject | undefined
      const appearance = pdfDoc.context.lookup(appearanceEntry)
      if (!(appearance instanceof PDFDict)) continue
      const normalAppearance = pdfDoc.context.lookup(appearance.get(PDFName.of('N')))
      if (!(normalAppearance instanceof PDFDict) || !normalAppearance.has(PDFName.of('Off'))) {
        continue
      }
      const { width, height } = widget.getRectangle()
      const context = pdfDoc.context
      const emptyAppearance = context.formXObject([], {
        BBox: context.obj([0, 0, width, height]),
        Matrix: context.obj([1, 0, 0, 1, 0, 0]),
      })
      normalAppearance.delete(PDFName.of('Off'))
      const offAppearanceRef = context.register(emptyAppearance)
      normalAppearance.set(PDFName.of('Off'), offAppearanceRef)
      if (templateId?.startsWith('2024') || templateId === '2014-official') {
        const onValue = checkbox.acroField.getOnValue()
        if (!onValue) continue
        // The official template prints its own circles/diamonds. The default
        // checked appearance paints white over them. Fill the printed center
        // with ink instead of drawing an offset, font-dependent check mark.
        const fieldId = Number(/^Checkbox_(\d+)$/.exec(field.getName())?.[1])
        const centerX = width / 2
        const centerY = height / 2
        const circular = templateId === '2014-official' || (fieldId >= 8 && fieldId <= 32)
        const radius = Math.min(width, height) * (circular ? 0.29 : 0.34)
        const mark = circular
          ? drawEllipse({
              x: centerX,
              y: centerY,
              xScale: radius,
              yScale: radius,
              color: rgb(0, 0, 0),
              borderColor: undefined,
              borderWidth: 0,
            })
          : [
              pushGraphicsState(),
              setFillingRgbColor(0, 0, 0),
              moveTo(centerX, centerY + radius),
              lineTo(centerX + radius, centerY),
              lineTo(centerX, centerY - radius),
              lineTo(centerX - radius, centerY),
              closePath(),
              fill(),
              popGraphicsState(),
            ]
        const checkAppearance = context.formXObject(mark, {
          BBox: context.obj([0, 0, width, height]),
          Matrix: context.obj([1, 0, 0, 1, 0, 0]),
        })
        normalAppearance.set(onValue, context.register(checkAppearance))
        // Reuse the portable normal appearance while clicking or hovering, too.
        appearance.delete(PDFName.of('D'))
        appearance.delete(PDFName.of('R'))
      }
    }
  }
}
