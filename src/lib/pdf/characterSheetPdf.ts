import { PDFDocument, PDFTextField } from '@cantoo/pdf-lib'
import {
  formatActionEntry,
  getAmmunitionRows,
  mapCharacterSheet2014,
  mapCompanionSheet2014,
} from '@/lib/pdf/characterSheetMapping2014'
import {
  mapCharacterSheet2014Official,
  mapOfficial2014SpellPage,
  paginateOfficial2014SpellPages,
} from '@/lib/pdf/characterSheetMapping2014Official'
import { mapCharacterSheet2024, WEAPON_NOTES_START_2024 } from '@/lib/pdf/characterSheetMapping2024'
import { mapBeyondMain, mapBeyondSpellPages } from '@/lib/pdf/characterSheetMappingBeyond'
import {
  getCharacterSheetTemplate,
  getDefaultCharacterSheetTemplateId,
  resolveSpellSheetStyle,
} from '@/lib/pdf/characterSheetTemplates'
import {
  type CharacterSheetViewModel,
  withFeatureLabelsForActionNotes,
  withoutSheetDescriptions,
} from '@/lib/pdf/characterSheetViewModel'
import { fillCharacterSheetDocument } from '@/lib/pdf/pdfFormAdapter'
import type {
  CharacterSheetFieldMap,
  CharacterSheetPageOptions,
  CharacterSheetTemplateId,
  SheetContentChoices,
  SheetExportReport,
  SheetOverflowSection,
  SheetPresentationOptions,
} from '@/lib/pdf/types'
import { DEFAULT_SHEET_PRESENTATION_OPTIONS } from '@/lib/pdf/types'
import {
  type CharacterSheetSupplementBytes,
  getCharacterSheetAssetPlan,
} from './characterSheetAssets'
import { CHARACTER_SHEET_CAPACITIES } from './characterSheetCapacities'
import { formatSheetResource } from './classResourceSheetRules'
import { addCombinedPactSlotTracker } from './combinedSpellSlotsPdf'
import { createCompanionSheetDocument } from './companionSheetPdf'
import { getOfficial2014SectionText } from './official2014Text'
import { get2024FieldLabel } from './official2024Text'
import { appendPdfForm } from './pdfAssembly'
import { compactSheetText, isCombinedSpellOverflow, planSheetContent } from './sheetContent'
import { addNotesReferences, appendSheetNotes } from './sheetNotes'

export {
  CHARACTER_SHEET_TEMPLATES,
  getCharacterSheetTemplate,
} from '@/lib/pdf/characterSheetTemplates'
export type { CharacterSheetViewModel } from '@/lib/pdf/characterSheetViewModel'
export {
  createCharacterSheetViewModel,
  projectCharacterSheetViewModel,
} from '@/lib/pdf/characterSheetViewModel'
export type { CharacterSheetFieldMap, CharacterSheetTemplateId } from '@/lib/pdf/types'

// Fitting can insert hard line breaks into otherwise complete text. Compare words, retaining all
// punctuation/qualifiers; reports still bind the exact original current note text.
const comparableNoteText = (text: string) => text.replace(/\s+/gu, ' ').trim()

const customActionDetails = [
  ['action', 'Action'],
  ['bonus-action', 'Bonus Action'],
  ['reaction', 'Reaction'],
] as const

export function buildCharacterSheetFieldMap(
  viewModel: CharacterSheetViewModel,
  templateId: CharacterSheetTemplateId = getDefaultCharacterSheetTemplateId(),
): CharacterSheetFieldMap {
  const template = getCharacterSheetTemplate(templateId)
  if (template.mappingId === 'dnd-beyond') return mapBeyondMain(viewModel)
  if (template.mappingId === '2014-custom') return mapCharacterSheet2014(viewModel)
  if (template.mappingId === '2014-official') return mapCharacterSheet2014Official(viewModel)
  return mapCharacterSheet2024(viewModel, template.variant)
}

export async function generateFilledCharacterSheetPdf(
  viewModel: CharacterSheetViewModel,
  templateBytes: ArrayBuffer | Uint8Array,
  templateId: CharacterSheetTemplateId = getDefaultCharacterSheetTemplateId(),
  options: {
    onTextTruncated?: (fieldName: string) => void
    pages?: CharacterSheetPageOptions
    supplements?: CharacterSheetSupplementBytes
    content?: SheetContentChoices
    text?: SheetPresentationOptions
    loadNotes?: () => Promise<Uint8Array>
    onReport?: (report: SheetExportReport) => void
  } = {},
): Promise<Uint8Array> {
  const template = getCharacterSheetTemplate(templateId)
  const beyond = templateId === 'dnd-beyond'
  const spellSheetStyle = resolveSpellSheetStyle(templateId, options.text?.spellSheetStyle)
  const continueInNotes =
    (options.text?.overflow ?? DEFAULT_SHEET_PRESENTATION_OPTIONS.overflow) === 'notes'
  const plan = getCharacterSheetAssetPlan(viewModel, templateId, options.pages, spellSheetStyle)
  const references = options.pages?.companionReferences === true
  const empoweredIds = new Set(
    references
      ? viewModel.companions.flatMap(({ referenceOf }) => (referenceOf ? [referenceOf] : []))
      : [],
  )
  const hasRevisedFamiliar = viewModel.companions.some(
    ({ revisedFamiliar, creature }) => revisedFamiliar && creature,
  )
  viewModel = {
    ...viewModel,
    companions: viewModel.companions.filter((companion) => {
      if (companion.id && empoweredIds.has(companion.id)) return false
      if (companion.battleFamiliar && !companion.referenceOf && hasRevisedFamiliar) return false
      return companion.referenceOnly ? references : options.pages?.companion !== false
    }),
  }
  const selection = planSheetContent(
    options.text?.descriptions === 'names' ? withoutSheetDescriptions(viewModel) : viewModel,
    templateId,
    options.content,
    options.pages,
    options.text,
  )
  const original = viewModel
  const paragraphsReservedForOverflow =
    continueInNotes && options.pages?.notes !== false
      ? new Set(original.proficiencyCheckNotes?.map((row) => compactSheetText(row.text)))
      : undefined
  viewModel = selection.viewModel
  if (
    template.id === '2014-custom' &&
    options.pages?.notes !== false &&
    options.text?.descriptions !== 'names'
  ) {
    // Selected actions have their own Notes even in ellipsis mode.
    // With continuation, unselected actions also carry their rules in Notes.
    const printedActions = continueInNotes ? original.actions : viewModel.actions
    const ids = printedActions
      .filter((action) => {
        if (
          !action.active ||
          !action.description ||
          !customActionDetails.some(([kind]) => action.kind === kind)
        )
          return false
        if (action.source.kind !== 'class' && action.source.kind !== 'subclass') return false
        const matchingRule = original.declaredClassFeatureSummaries?.some(
          (row) =>
            (action.source.kind === 'subclass' || row.actionNotesSource === 'class') &&
            row.actionId === action.id &&
            row.text === `${action.name}: ${action.description}`,
        )
        if (!matchingRule) return false
        const group = selection.groups.find((row) => row.id === action.kind)
        return (
          !!group &&
          (group.selected.includes(action.id) ||
            (continueInNotes &&
              group.entries.some((row) => row.id === action.id) &&
              selection.overflow.some((row) => row.id === `content:${group.id}`)))
        )
      })
      .map((action) => action.id)
    viewModel = withFeatureLabelsForActionNotes(viewModel, new Set(ids))
  }
  const fullMap =
    template.edition === '2024' && spellSheetStyle !== 'built-in'
      ? mapCharacterSheet2024(viewModel, template.variant, false)
      : buildCharacterSheetFieldMap(viewModel, templateId)
  const actionDetails: SheetOverflowSection[] = []
  if (template.id === '2014-official')
    Object.assign(fullMap.textFields, getOfficial2014SectionText(viewModel))
  if (template.id === '2014-custom') {
    viewModel.feats.forEach((feat, index) => {
      fullMap.textFields[`Feat Description ${index + 1}`] = feat.description
    })
    viewModel.magicItems.forEach((item, index) => {
      fullMap.textFields[`Extra.Magic Item Description ${index + 1}`] = item.description ?? ''
    })
    for (const [kind, label] of customActionDetails) {
      const details = viewModel.actions
        .filter((action) => action.kind === kind && action.active)
        .map((action) => ({ name: action.name, text: formatActionEntry(action, true) }))
        .filter((entry) => entry.text !== entry.name)
      if (details.length)
        actionDetails.push({
          id: `action-details:${kind}`,
          title: `${label} details`,
          text: details.map((entry) => entry.text).join('\n\n'),
        })
    }
    // Let real geometry decide the split; remove the mapper's historical character estimates.
    fullMap.textFields['Racial Traits'] = [
      viewModel.racialTraitsSummary,
      viewModel.additionalMovementSummary === '—'
        ? ''
        : `Additional movement: ${viewModel.additionalMovementSummary}`,
    ]
      .filter(Boolean)
      .join('\n')
    // The main field receives the complete racial text; the adapter moves any
    // text that does not fit into overflow. Notes are assembled from overflow.
    fullMap.textFields['P5.ASnotes.Notes.Left'] = ''
    const ammunition = getAmmunitionRows(original).slice(2)
    if (ammunition.length)
      selection.overflow.push({
        id: 'capacity:ammunition',
        title: 'Additional ammunition',
        text: ammunition.map((row) => `${row.name}: ${row.amount}`).join('\n'),
      })
    const organization = original.organizationDetailsSummary
      .split(/\n+/)
      .filter(Boolean)
      .slice(2)
      .join('\n')
    if (organization)
      selection.overflow.push({
        id: 'organization',
        title: 'Organization details',
        text: organization,
      })
  }
  const overflow: SheetOverflowSection[] = [...selection.overflow, ...actionDetails]
  const shortened: string[] = []
  const noteReferences: string[] = []
  const companionTextOverflow = new Set<string>()
  const compactWeaponNotes = new Map<string, CharacterSheetViewModel['weaponRows'][number]>(
    template.edition === '2024'
      ? viewModel.weaponRows.flatMap((row, index) =>
          row.compactNotes ? [[`Text_${WEAPON_NOTES_START_2024 + index}`, row] as const] : [],
        )
      : [],
  )
  const representedMainTexts: string[] = []
  const printedFeatureTexts: string[] = []
  const clippedResourceLabels = new Set<string>()
  const custom2014 = template.id === '2014-custom'
  const summaryFields = beyond
    ? ['FeaturesTraits1', 'FeaturesTraits2', 'FeaturesTraits3']
    : template.edition === '2024'
      ? ['Text_57', 'Text_58']
      : [custom2014 ? 'Class Features' : 'Features and Traits']
  const resourceCapacity = CHARACTER_SHEET_CAPACITIES['2014-custom'].classResources
  const officialSpellMap = mapOfficial2014SpellPage(viewModel)
  const spellNames = new Set([
    ...Object.keys(officialSpellMap.textFields),
    ...Object.keys(officialSpellMap.checkboxFields),
  ])
  const kind = (name: string) =>
    name.startsWith('P4.AScomp.')
      ? 'companion'
      : name.startsWith('P5.ASnotes.')
        ? 'notes'
        : template.id === '2014-official' && spellNames.has(name)
          ? 'spells'
          : 'main'
  const selectMap = (
    map: CharacterSheetFieldMap,
    select: (name: string) => boolean,
  ): CharacterSheetFieldMap => ({
    textFields: Object.fromEntries(Object.entries(map.textFields).filter(([name]) => select(name))),
    checkboxFields: Object.fromEntries(
      Object.entries(map.checkboxFields).filter(([name]) => select(name)),
    ),
  })
  const output = await PDFDocument.create()
  const parts = plan
    .filter((part) => part.id !== 'notes')
    .flatMap<{
      id: Exclude<(typeof plan)[number]['id'], 'notes'>
      spellFields?: CharacterSheetFieldMap
      index: number
    }>((part) =>
      part.id === 'spells' && spellSheetStyle === 'dnd-beyond'
        ? mapBeyondSpellPages(viewModel).map((spellFields, index) => ({
            ...part,
            spellFields,
            index,
          }))
        : [{ ...part, spellFields: undefined, index: 0 }],
    )
  let firstStandaloneSpellPage: number | undefined
  for (const part of parts) {
    const source = part.id === 'main' ? templateBytes : options.supplements?.[part.id]
    if (!source) throw new Error(`The ${part.id} page template is required for this export.`)
    if (part.id === 'companion' && template.id !== '2014-custom') {
      await appendPdfForm(
        output,
        await createCompanionSheetDocument(
          source,
          viewModel,
          (label) => shortened.push(label),
          (title, text, field) => {
            const id = `text-limit:${field}`
            if (field.endsWith('__personality') || field.endsWith('__companion name'))
              companionTextOverflow.add(id)
            overflow.push({ id, title, text })
            noteReferences.push(field)
          },
        ),
      )
      continue
    }
    if (part.id === 'companion' && template.id === '2014-custom') {
      const companions = viewModel.companions.length ? viewModel.companions : [{ name: '' }]
      for (const [index, companion] of companions.entries()) {
        const { fields, additionalAttacks } = mapCompanionSheet2014(viewModel, companion)
        const prefix = index === 0 ? '' : `Companion${index + 1}__`
        const doc = await fillCharacterSheetDocument(source, fields, {
          templateId: '2014-custom',
          cleanupProfile: 'mpmb-2014',
          onTextTruncated: (name) => {
            shortened.push(prefix + name)
            const id = `text-limit:${prefix}${name}`
            const isCompanionNotes = name === 'P4.AScomp.Cnote.Left' && !!companion.notes
            const isCompanionName = name === 'P4.AScomp.Comp.Desc.Name' && !!companion.baseName
            if (isCompanionNotes || isCompanionName) companionTextOverflow.add(id)
            const label = isCompanionNotes
              ? 'Companion notes'
              : isCompanionName
                ? 'Companion name'
                : name.replace('P4.AScomp.Comp.Use.', '').replace('P4.AScomp.', '')
            overflow.push({
              id,
              title: `${companion.name || `Companion ${index + 1}`}: ${label}`,
              text: fields.textFields[name],
            })
            noteReferences.push(prefix + name)
          },
        })
        if (additionalAttacks)
          overflow.push({
            id: `companion-attacks:${index}`,
            title: `${companion.name}: attacks`,
            text: additionalAttacks,
          })
        await appendPdfForm(output, doc, prefix)
      }
      continue
    }
    let fields = selectMap(fullMap, (name) => kind(name) === part.id)
    let additionalSpellPages: CharacterSheetFieldMap[] | undefined
    if (part.id === 'spells') {
      firstStandaloneSpellPage ??= output.getPageCount()
      if (part.spellFields) fields = part.spellFields
      else {
        const [first, ...remaining] = paginateOfficial2014SpellPages(viewModel)
        fields = mapOfficial2014SpellPage(viewModel, first)
        additionalSpellPages = remaining.map((page) => mapOfficial2014SpellPage(viewModel, page))
      }
    }
    for (const [name, value] of Object.entries(fields.textFields))
      fields.textFields[name] = compactSheetText(value)
    const mpmb = template.id === '2014-custom' && part.id !== 'spells'
    const prefix =
      part.spellFields && part.index
        ? `SpellPage${part.index + 1}__`
        : part.id === 'spells' &&
            spellSheetStyle === 'official-2014' &&
            template.id === '2014-custom'
          ? 'WotC__'
          : ''
    const includesPortrait = part.id === 'main'
    const doc = await fillCharacterSheetDocument(source, fields, {
      templateId:
        part.id === 'spells'
          ? spellSheetStyle === 'dnd-beyond'
            ? 'dnd-beyond'
            : '2014-official'
          : template.id,
      cleanupProfile: mpmb ? 'mpmb-2014' : 'standard',
      portrait: includesPortrait ? viewModel.character.portrait : undefined,
      portraitTransform: includesPortrait ? viewModel.character.pdfPortraitTransform : undefined,
      portraitFieldName: includesPortrait ? template.portraitFieldName : undefined,
      organizationImage: part.id === 'main' ? viewModel.organizationImage : undefined,
      organizationImageFieldName:
        part.id === 'main' ? template.organizationImageFieldName : undefined,
      imageMode: options.text?.images,
      additionalSpellPages,
      spellPageIndex: 0,
      paragraphsReservedForOverflow: part.id === 'main' ? paragraphsReservedForOverflow : undefined,
      onTextTruncated: (name) => {
        const weapon = part.id === 'main' ? compactWeaponNotes.get(name) : undefined
        if (weapon) {
          overflow.push({
            id: `weapon-notes:${name}`,
            title: `${weapon.name} weapon notes`,
            text: weapon.notes,
          })
          return
        }
        const extra = /^SpellPage(\d+)__(.*)$/.exec(name)
        const value = extra
          ? additionalSpellPages?.[Number(extra[1]) - 2]?.textFields[extra[2]]
          : fields.textFields[name]
        shortened.push(part.spellFields ? prefix + name : name)
        if (value) {
          const title =
            template.edition === '2024' && part.id === 'main'
              ? get2024FieldLabel(name, template.variant === 'official')
              : name
                  .replace(/^SpellPage\d+__/, '')
                  .replace('Feat+Traits', 'Additional features and traits')
          overflow.push({ id: `text-limit:${prefix}${name}`, title, text: value })
          noteReferences.push(prefix + name)
        }
      },
    })
    if (part.id === 'main') {
      for (const field of doc.getForm().getFields()) {
        if (field instanceof PDFTextField && summaryFields.includes(field.getName()))
          printedFeatureTexts.push(comparableNoteText(field.getText() ?? ''))
        if (
          custom2014 &&
          field instanceof PDFTextField &&
          /^Limited Feature \d+$/.test(field.getName()) &&
          comparableNoteText(field.getText() ?? '') !== fields.textFields[field.getName()]
        )
          clippedResourceLabels.add(field.getName())
        if (
          field instanceof PDFTextField &&
          fields.textFields[field.getName()] !== undefined &&
          !shortened.includes(field.getName())
        )
          representedMainTexts.push(comparableNoteText(field.getText() ?? ''))
      }
    }
    await appendPdfForm(output, doc, prefix)
  }
  if (viewModel.combinedSpellLayout) {
    const spellPage =
      spellSheetStyle === 'built-in'
        ? output.getPage(1)
        : firstStandaloneSpellPage !== undefined
          ? output.getPage(firstStandaloneSpellPage)
          : undefined
    if (spellPage)
      await addCombinedPactSlotTracker(
        output,
        spellPage,
        spellSheetStyle === 'built-in'
          ? templateId
          : spellSheetStyle === 'dnd-beyond'
            ? 'dnd-beyond'
            : '2014-official',
        viewModel.spellSlots.mergedPactWithUsage,
      )
  }
  const summarizedResources = custom2014
    ? original.classResourceRows.slice(0, resourceCapacity)
    : original.classResourceRows
  const resourceLabelNotes = new Set<string>()
  const missingResources = summarizedResources.flatMap((row, index) => {
    if (!row.inherited && !row.featOwner) return []
    const field = `Limited Feature ${index + 1}`
    if (clippedResourceLabels.has(field)) {
      const id = `text-limit:${field}`
      const section = {
        id,
        title: `${field} — Resource counter`,
        text: formatSheetResource(row, original.classResourceRows),
      }
      const position = overflow.findIndex((item) => item.id === id)
      if (position < 0) overflow.push(section)
      else overflow[position] = section
      resourceLabelNotes.add(id)
      return []
    }
    const text = formatSheetResource(row, original.classResourceRows, !custom2014)
    const normalized = comparableNoteText(text)
    const missing =
      !printedFeatureTexts.some((value) => value.includes(normalized)) &&
      !(
        continueInNotes &&
        overflow.some((section) => comparableNoteText(section.text).includes(normalized))
      )
    return missing ? [text] : []
  })
  if (missingResources.length)
    overflow.push({
      id: 'resource-counter-details',
      title: 'Class resource counters and recovery',
      text: missingResources.join('\n\n'),
    })
  const uniqueOverflow = [
    ...new Map(
      overflow.filter((section) => section.text.trim()).map((section) => [section.id, section]),
    ).values(),
  ]
  const requiredNotes = uniqueOverflow.filter(
    (section) =>
      section.id.startsWith('unknown-spell-levels:') ||
      section.id.startsWith('weapon-notes:') ||
      (options.text?.spellLayout === 'combined' && isCombinedSpellOverflow(section.id)) ||
      section.id === 'capacity:spellcasting-profiles' ||
      section.id === 'resource-counter-details' ||
      resourceLabelNotes.has(section.id) ||
      companionTextOverflow.has(section.id) ||
      (section.id === 'capacity:class-resources' &&
        original.classResourceRows
          .slice(resourceCapacity)
          .some((row) => row.inherited || row.featOwner)) ||
      actionDetails.some((detail) => detail.id === section.id),
  )
  const includeNotes =
    options.pages?.notes !== false &&
    (plan.some((part) => part.id === 'notes') ||
      actionDetails.length > 0 ||
      requiredNotes.length > 0 ||
      (continueInNotes && uniqueOverflow.length > 0))
  const notesContent = continueInNotes ? uniqueOverflow : requiredNotes
  let notesPageCount = 0
  if (includeNotes) {
    const source = options.supplements?.notes ?? (await options.loadNotes?.())
    if (!source)
      throw new Error('The notes page template is required to preserve additional content.')
    const notes = await appendSheetNotes(output, source, notesContent)
    notesPageCount = notes.count
    if (notesContent.length) addNotesReferences(output, noteReferences, notes.sectionPages)
  }
  if (!includeNotes && continueInNotes) {
    for (const name of new Set(shortened)) options.onTextTruncated?.(name)
  }
  options.onReport?.({
    notesPageCount,
    preserved: includeNotes ? notesContent : [],
    omitted: uniqueOverflow.filter((section) => !includeNotes || !notesContent.includes(section)),
    representedProficiencyCheckNotes: (original.proficiencyCheckNotes ?? []).filter(
      (row) =>
        representedMainTexts.some((text) => text.includes(comparableNoteText(row.text))) ||
        (includeNotes &&
          notesContent.some((section) =>
            comparableNoteText(section.text).includes(comparableNoteText(row.text)),
          )),
    ),
  })
  output.setTitle(viewModel.character.name)
  return output.save({ updateFieldAppearances: false })
}
