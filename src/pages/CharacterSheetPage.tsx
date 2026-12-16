import {
  ArrowsClockwise,
  CaretDown,
  DownloadSimple,
  FilePdf,
  GearSix,
  Minus,
  Plus,
  Warning,
} from '@phosphor-icons/react'
import {
  type MouseEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { PdfCanvasPreview } from '@/components/PdfCanvasPreview'
import { CharacterSheetAttribution } from '@/components/pdf/CharacterSheetAttribution'
import { SheetContentDialog } from '@/components/pdf/SheetContentDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  AnchoredHint,
  WorkspaceBody,
  WorkspacePage,
  WorkspacePaneHeader,
} from '@/components/workspace'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useFilteredGameData } from '@/hooks/data/useFilteredGameData'
import {
  useBackgroundLookup,
  useClassFeatureLookup,
  useClassLookup,
  useItemLookup,
  useItemPropertyLookup,
  useOptionalFeatureLookup,
  useOrganizations,
  useRaceLookup,
  useSpellLookup,
} from '@/hooks/data/useGameData'
import { useAnchoredHintPosition } from '@/hooks/ui/useAnchoredHintPosition'
import { useAsyncAction } from '@/hooks/ui/useAsyncAction'
import { desktopShortcutAriaKey, useDesktopShortcut } from '@/hooks/ui/useDesktopShortcut'
import { getBundledFileUrl } from '@/lib/assetUrls'
import { getOriginEditionLabel } from '@/lib/calculations/originSystem'
import {
  type CharacterSheetSupplementBytes,
  createPdfAssetLoader,
  getCharacterSheetAssetPlan,
  PDF_PAGE_ASSETS,
} from '@/lib/pdf/characterSheetAssets'
import { getOptionalCharacterSheetPages } from '@/lib/pdf/characterSheetPages'
import {
  type CharacterSheetTemplateId,
  type CharacterSheetViewModel,
  generateFilledCharacterSheetPdf,
  getCharacterSheetTemplate,
  projectCharacterSheetViewModel,
} from '@/lib/pdf/characterSheetPdf'
import { resolveSpellSheetStyle } from '@/lib/pdf/characterSheetTemplates'
import { getPdfExportPreflight, getPdfPreviewNotes } from '@/lib/pdf/exportPreflight'
import { isCombinedSpellOverflow, planSheetContent } from '@/lib/pdf/sheetContent'
import {
  type CharacterSheetPageOptions,
  DEFAULT_SHEET_PRESENTATION_OPTIONS,
  type SheetContentChoices,
  type SheetExportReport,
  type SheetPresentationOptions,
} from '@/lib/pdf/types'
import { validateSourceReferences } from '@/lib/readiness/sourceReadiness'
import { isHintDismissed, setHintDismissed, subscribeToHintReset } from '@/lib/storage/hints'
import {
  readSheetExportPreferences,
  writeSheetExportPreferences,
} from '@/lib/storage/sheetExportPreferences'
import { useCharacterStore } from '@/store/characterStore'
import { toast } from '@/store/notificationToast'
import { NoCharCard } from './_shared'

const EMPTY_PAGE_CHOICES: CharacterSheetPageOptions = {}
const EMPTY_CONTENT_CHOICES: SheetContentChoices = {}
const EMPTY_WARNINGS: string[] = []
const PAGES_HINT_ID = 'character-sheet-options-v2'

function getSafeFileName(name: string): string {
  const safeName = name
    .trim()
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/\p{Cc}/gu, '')
    .replace(/[. ]+$/g, '')
  if (!safeName) return 'Unnamed Character'
  return /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(safeName) ? `_${safeName}` : safeName
}

interface CharacterSheetPageProps {
  templateId: CharacterSheetTemplateId
}

const loadPdfAsset = createPdfAssetLoader(async (path) => {
  const response = await fetch(getBundledFileUrl(path))
  if (!response.ok)
    throw new Error(`Unable to load PDF template (${response.status} ${response.statusText})`)
  return new Uint8Array(await response.arrayBuffer())
})

export function CharacterSheetPage({ templateId }: CharacterSheetPageProps) {
  const [showPagesHint, setShowPagesHint] = useState(() => !isHintDismissed(PAGES_HINT_ID))
  const dismissPagesHint = useCallback(() => {
    setHintDismissed(PAGES_HINT_ID, true)
    setShowPagesHint(false)
  }, [])
  useEffect(() => subscribeToHintReset(() => setShowPagesHint(true)), [])
  const character = useCharacterStore((state) => state.activeCharacter)
  const hasUnsavedChanges = useCharacterStore((state) => state.hasUnsavedChanges())
  const unsavedNoticeId = useId()
  const unsavedDescription = hasUnsavedChanges ? unsavedNoticeId : undefined
  const { state } = useLocation()
  const navigationType = useNavigationType()
  const focusPreviewOnArrival = navigationType !== 'POP' && state?.focusPdfPreview === true
  const classesByKey = useClassLookup()
  const classFeaturesByKey = useClassFeatureLookup()
  const optionalFeaturesByKey = useOptionalFeatureLookup()
  const racesByKey = useRaceLookup()
  const backgroundsByKey = useBackgroundLookup()
  const spellsByKey = useSpellLookup()
  const filteredData = useFilteredGameData()
  const itemLookup = useItemLookup()
  const itemPropertyByAbbr = useItemPropertyLookup()
  const organizations = useOrganizations()
  const [preferences, setPreferences] = useState(readSheetExportPreferences)
  useEffect(() => writeSheetExportPreferences(preferences), [preferences])
  const [contentOpen, setContentOpen] = useState(false)
  const customizeButton = useRef<HTMLButtonElement>(null)
  const previewViewport = useRef<HTMLDivElement>(null)
  const previewAction = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    if (focusPreviewOnArrival) previewAction.current?.focus()
  }, [focusPreviewOnArrival])
  const [generated, setGenerated] = useState<{
    bytes: Uint8Array
    truncatedFields: string[]
    viewModel: CharacterSheetViewModel
    templateId: CharacterSheetTemplateId
    pageKey: string
    report?: SheetExportReport
  } | null>(null)
  const [isGenerating, setIsGenerating] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [zoom, setZoom] = useState(100)
  const { isPending: isSaving, run: runPdfSave } = useAsyncAction()
  const cancelRef = useRef<{ canceled: boolean } | null>(null)
  const selectedTemplate = useMemo(() => getCharacterSheetTemplate(templateId), [templateId])
  const calculation = useCharacterCalculationContext(character)
  const viewModel = useMemo(
    () =>
      calculation
        ? projectCharacterSheetViewModel(calculation, {
            sourceCatalog: filteredData.sources,
            classChoiceFeatureCatalogs: calculation.lookups.primary.classChoiceFeatureCatalogs,
            classesByKey,
            classFeaturesByKey,
            optionalFeaturesByKey,
            racesByKey,
            backgroundsByKey,
            spellsByKey,
            featsByKey: calculation.lookups.primary.featsByKey,
            itemLookup,
            itemPropertyByAbbr,
            organizations,
          })
        : null,
    [
      backgroundsByKey,
      calculation,
      classFeaturesByKey,
      classesByKey,
      itemPropertyByAbbr,
      itemLookup,
      filteredData.sources,
      organizations,
      optionalFeaturesByKey,
      racesByKey,
      spellsByKey,
    ],
  )

  const selectionContext = `${character?.id}:${selectedTemplate.id}`
  const pageChoices = preferences[selectionContext]?.pages ?? EMPTY_PAGE_CHOICES
  const contentChoices = preferences[selectionContext]?.content ?? EMPTY_CONTENT_CHOICES
  const textOptions: SheetPresentationOptions =
    preferences[selectionContext]?.text ?? DEFAULT_SHEET_PRESENTATION_OPTIONS
  const { spellLayout, combinedSpellcastingAbility } = textOptions
  const spellSheetStyle = resolveSpellSheetStyle(templateId, textOptions.spellSheetStyle)
  const contentPlan = useMemo(
    () =>
      viewModel
        ? planSheetContent(viewModel, templateId, contentChoices, pageChoices, {
            spellLayout,
            combinedSpellcastingAbility,
            spellSheetStyle,
          })
        : null,
    [
      viewModel,
      templateId,
      contentChoices,
      pageChoices,
      spellLayout,
      combinedSpellcastingAbility,
      spellSheetStyle,
    ],
  )
  const baseOptionalPages = viewModel
    ? getOptionalCharacterSheetPages(viewModel, templateId, pageChoices, spellSheetStyle)
    : []
  const pageKey = JSON.stringify([pageChoices, contentChoices, textOptions])
  const pagesHintPosition = useAnchoredHintPosition({
    enabled: showPagesHint && baseOptionalPages.length > 0 && !isGenerating && !contentOpen,
    selector: '[data-pdf-pages-menu]',
    horizontalAlign: 'end',
  })
  const currentPreview =
    generated?.viewModel === viewModel &&
    generated?.templateId === templateId &&
    generated?.pageKey === pageKey
      ? generated
      : null
  const optionalPages = baseOptionalPages.map((page) =>
    page.id === 'notes' && pageChoices.notes === undefined
      ? {
          ...page,
          included:
            page.included ||
            (currentPreview?.report?.notesPageCount ?? 0) > 0 ||
            (textOptions.spellLayout === 'combined' &&
              !!contentPlan?.overflow.some((section) => isCombinedSpellOverflow(section.id))) ||
            (textOptions.overflow === 'notes' && (contentPlan?.overflow.length ?? 0) > 0),
        }
      : page,
  )
  function changeOptionalPage(id: keyof CharacterSheetPageOptions, enabled: boolean) {
    setPreferences((current) => ({
      ...current,
      [selectionContext]: {
        ...current[selectionContext],
        content: contentChoices,
        pages: { ...pageChoices, [id]: enabled },
      },
    }))
    setErrorMessage(null)
  }
  const pdfBytes = currentPreview?.bytes ?? null
  const truncatedFields = currentPreview?.truncatedFields ?? EMPTY_WARNINGS

  useEffect(() => {
    return () => {
      if (cancelRef.current) cancelRef.current.canceled = true
    }
  }, [])

  const characterName = character?.name?.trim() || 'Unnamed Character'
  const downloadName = `${getSafeFileName(characterName)}.pdf`
  const pdfExportLabel =
    import.meta.env.TAURI_DESKTOP || typeof window.electronAPI?.savePdfFile === 'function'
      ? 'Save PDF'
      : 'Download PDF'
  const exportNotes = useMemo(
    () =>
      currentPreview && viewModel
        ? getPdfPreviewNotes(
            getPdfExportPreflight(
              templateId,
              viewModel,
              calculation
                ? {
                    issues: validateSourceReferences(calculation.character, calculation).filter(
                      (issue) => issue.section === 'sources',
                    ),
                  }
                : undefined,
              calculation?.effects.declarations ?? [],
              calculation?.effects.resolutionContext,
              truncatedFields,
              pageChoices,
              currentPreview?.report,
              textOptions.spellLayout === 'combined' ? contentPlan?.viewModel : undefined,
              spellSheetStyle,
            ),
            textOptions.images,
          )
        : [],
    [
      calculation,
      templateId,
      truncatedFields,
      viewModel,
      pageChoices,
      currentPreview,
      contentPlan,
      spellSheetStyle,
      textOptions.images,
      textOptions.spellLayout,
    ],
  )
  const [firstExportNote, ...otherExportNotes] = exportNotes

  const handleGenerate = useCallback(
    async (event: MouseEvent<HTMLButtonElement>) => {
      if (!character || !viewModel) return
      if (document.activeElement === event.currentTarget) {
        previewViewport.current?.focus({ preventScroll: true })
      }

      if (cancelRef.current) cancelRef.current.canceled = true
      const handle = { canceled: false }
      cancelRef.current = handle

      try {
        setIsGenerating(true)
        setErrorMessage(null)

        const plan = getCharacterSheetAssetPlan(
          viewModel,
          templateId,
          pageChoices,
          spellSheetStyle,
          contentChoices,
        )
        const loaded = await Promise.all(
          plan.map(async (part) => ({ id: part.id, bytes: await loadPdfAsset(part.path) })),
        )
        const templateBytes = loaded[0].bytes
        const supplements: CharacterSheetSupplementBytes = Object.fromEntries(
          loaded.slice(1).map((part) => [part.id, part.bytes]),
        )
        const shortened: string[] = []
        let report: SheetExportReport | undefined
        const filledBytes = await generateFilledCharacterSheetPdf(
          viewModel,
          templateBytes,
          templateId,
          {
            onTextTruncated: (fieldName) => shortened.push(fieldName),
            pages: pageChoices,
            supplements,
            content: contentChoices,
            text: textOptions,
            loadNotes: () => loadPdfAsset(PDF_PAGE_ASSETS.notes),
            onReport: (result) => {
              report = result
            },
          },
        )

        if (!handle.canceled) {
          setGenerated({
            bytes: filledBytes,
            truncatedFields: shortened,
            viewModel,
            templateId,
            pageKey,
            report,
          })
        }
      } catch (error) {
        console.error('[PDF] generation failed', { error, characterId: character.id })
        const message =
          error instanceof Error ? error.message : 'Failed to generate character sheet PDF.'
        if (!handle.canceled) {
          setErrorMessage(message)
          setGenerated(null)
        }
      } finally {
        if (!handle.canceled) setIsGenerating(false)
      }
    },
    [
      character,
      templateId,
      viewModel,
      pageChoices,
      pageKey,
      contentChoices,
      textOptions,
      spellSheetStyle,
    ],
  )

  const handleDownload = () => {
    if (!pdfBytes || isGenerating || isSaving) return
    if (import.meta.env.TAURI_DESKTOP || window.electronAPI?.savePdfFile) {
      void runPdfSave(
        async () => {
          const saved = import.meta.env.TAURI_DESKTOP
            ? await import('@/lib/storage/tauriFileExport').then(({ saveTauriExport }) =>
                saveTauriExport(downloadName, pdfBytes),
              )
            : await window.electronAPI.savePdfFile(downloadName, pdfBytes)
          if (saved) {
            toast.success('Character sheet PDF saved.')
          }
        },
        () => toast.error('Could not save the PDF. Try again or choose a different location.'),
      )
      return
    }

    const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = downloadName
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)

    toast.info('Character sheet PDF download started.')
  }

  const canExportWithShortcut = !!viewModel && !isGenerating && !isSaving
  const exportShortcut = canExportWithShortcut ? desktopShortcutAriaKey('p') : undefined
  useDesktopShortcut('p', canExportWithShortcut, () => {
    if (pdfBytes) handleDownload()
    else previewAction.current?.focus()
  })

  if (!character) {
    return <NoCharCard icon={<FilePdf weight="duotone" />} noun="generate a character sheet PDF" />
  }

  return (
    <WorkspacePage>
      <WorkspacePaneHeader
        ariaLabel="Character sheet controls"
        className="h-auto min-h-[var(--workspace-pane-header-height)] flex-wrap py-2"
      >
        <FilePdf className="size-5 shrink-0 text-primary" weight="fill" />
        <p className="min-w-0 flex-1 truncate text-sm font-semibold" title={selectedTemplate.name}>
          {selectedTemplate.name}
        </p>

        <Badge variant={`edition-${selectedTemplate.designEdition}`} className="h-6">
          Originally designed for {getOriginEditionLabel(selectedTemplate.designEdition)}
        </Badge>

        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            className="h-8"
            ref={customizeButton}
            disabled={isGenerating}
            onClick={() => {
              dismissPagesHint()
              setContentOpen(true)
            }}
          >
            <GearSix className="size-4" />
            Customize PDF
          </Button>
          {optionalPages.length > 0 && (
            <DropdownMenu
              onOpenChange={(open) => {
                if (open) dismissPagesHint()
              }}
            >
              <DropdownMenuTrigger asChild>
                <Button
                  data-pdf-pages-menu
                  variant="outline"
                  size="sm"
                  disabled={isGenerating}
                  className="h-8 gap-1.5"
                >
                  Optional pages
                  <CaretDown className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {optionalPages.map((page) => (
                  <DropdownMenuCheckboxItem
                    key={page.id}
                    checked={page.included}
                    disabled={isGenerating}
                    onSelect={(event) => event.preventDefault()}
                    onCheckedChange={(checked) => changeOptionalPage(page.id, checked === true)}
                    className="cursor-pointer"
                  >
                    {page.label}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleGenerate}
            disabled={isGenerating || !pdfBytes}
            className="h-8 gap-1.5"
          >
            <ArrowsClockwise
              className={`size-4 ${isGenerating ? 'motion-safe:animate-spin' : ''}`}
              weight="bold"
            />
            Regenerate
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleDownload}
            aria-keyshortcuts={pdfBytes ? exportShortcut : undefined}
            aria-describedby={unsavedDescription}
            disabled={isGenerating || !pdfBytes}
            aria-disabled={isSaving || undefined}
            aria-busy={isSaving || undefined}
            className="h-8 gap-1.5 aria-disabled:cursor-wait aria-disabled:opacity-50"
          >
            <DownloadSimple className="size-4" weight="bold" />
            {isSaving ? 'Saving PDF…' : pdfExportLabel}
          </Button>
        </div>
      </WorkspacePaneHeader>
      <AnchoredHint
        position={pagesHintPosition}
        width={300}
        onDismiss={dismissPagesHint}
        dismissLabel="Dismiss PDF options hint"
      >
        Use Customize PDF to choose entries and description settings. Optional pages adds or removes
        companion, spell, and notes pages where available.
      </AnchoredHint>

      {hasUnsavedChanges && (
        <p
          id={unsavedNoticeId}
          className="shrink-0 border-b border-border-subtle bg-surface-raised px-4 py-2 text-sm text-muted-foreground"
        >
          Includes unsaved edits
        </p>
      )}

      <WorkspaceBody
        ref={previewViewport}
        role="region"
        aria-label="PDF preview"
        tabIndex={pdfBytes && !isGenerating ? 0 : -1}
        className="focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <p className="sr-only" role="status" aria-atomic="true">
          {isGenerating && 'Generating PDF preview…'}
        </p>
        {!!viewModel?.unavailableCompanions?.length && (
          <p className="mx-4 mt-3 text-sm text-muted-foreground">
            Companion sources unavailable for export. {viewModel.unavailableCompanions.join(', ')}
          </p>
        )}
        {!isGenerating && firstExportNote && (
          <details className="mx-4 mt-3 rounded-md border border-border px-3 py-2 text-sm">
            <summary className="cursor-pointer font-medium text-warning-foreground">
              {firstExportNote.title}
              {otherExportNotes.length > 0 && ` (+${otherExportNotes.length} more)`}
            </summary>
            <ul className="mt-2 space-y-2 text-xs">
              <li className="text-muted-foreground">{firstExportNote.detail}</li>
              {otherExportNotes.map(({ id, title, detail }) => (
                <li key={id}>
                  <p className="font-medium">{title}</p>
                  <p className="text-muted-foreground">{detail}</p>
                </li>
              ))}
            </ul>
          </details>
        )}
        {currentPreview?.report && currentPreview.report.preserved.length > 0 && (
          <p className="px-4 py-2 text-xs text-muted-foreground" role="status">
            Additional content preserved on {currentPreview.report.notesPageCount} notes{' '}
            {currentPreview.report.notesPageCount === 1 ? 'page' : 'pages'}.
          </p>
        )}
        <div className="mx-auto flex min-h-full w-full max-w-[var(--workspace-collection-max-width)] flex-col">
          {isGenerating && (
            <div className="flex flex-1 items-center justify-center p-8">
              <div className="flex items-center gap-2 text-sm text-muted-foreground" aria-hidden>
                <ArrowsClockwise className="size-4 motion-safe:animate-spin" weight="bold" />
                Generating PDF preview…
              </div>
            </div>
          )}

          {!isGenerating && errorMessage && (
            <div className="flex flex-1 items-center justify-center p-8">
              <div className="max-w-md space-y-3 text-center">
                <div role="alert" className="space-y-3">
                  <Warning
                    className="mx-auto size-8 text-destructive"
                    weight="duotone"
                    aria-hidden
                  />
                  <p className="text-sm font-semibold">Preview could not be generated</p>
                  <p className="text-sm text-muted-foreground">{errorMessage}</p>
                </div>
                <Button
                  ref={previewAction}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleGenerate}
                  aria-keyshortcuts={exportShortcut}
                  aria-describedby={unsavedDescription}
                >
                  Try again
                </Button>
              </div>
            </div>
          )}

          {!isGenerating && !errorMessage && !pdfBytes && (
            <div className="flex flex-1 items-center justify-center p-8">
              <div className="max-w-sm text-center">
                <FilePdf className="mx-auto size-10 text-muted-foreground/45" weight="duotone" />
                <h2 className="mt-3 text-sm font-semibold">Preview not generated</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Preview and export your character sheet as a PDF. Customize PDF controls content
                  and descriptions; Optional pages lets you choose extra pages.
                </p>
                <Button
                  ref={previewAction}
                  type="button"
                  size="sm"
                  onClick={handleGenerate}
                  aria-keyshortcuts={exportShortcut}
                  aria-describedby={unsavedDescription}
                  className="mt-4 gap-1.5"
                >
                  <ArrowsClockwise className="size-4" />
                  Generate preview
                </Button>
              </div>
            </div>
          )}

          {!isGenerating && !errorMessage && pdfBytes && (
            <PdfCanvasPreview pdfBytes={pdfBytes} zoom={zoom} />
          )}
        </div>
      </WorkspaceBody>

      <SheetContentDialog
        open={contentOpen}
        onOpenChange={setContentOpen}
        returnFocusRef={customizeButton}
        groups={contentPlan?.groups ?? []}
        choices={contentChoices}
        text={textOptions}
        supportsImages={
          !!(selectedTemplate.portraitFieldName || selectedTemplate.organizationImageFieldName)
        }
        spellSheetStyle={spellSheetStyle}
        supportsBuiltInSpells={selectedTemplate.edition === '2024'}
        showSpellLayout={
          !!viewModel &&
          (viewModel.spellcastingSources.length > 0 || viewModel.spellRows.length > 0)
        }
        spellcastingAbilities={contentPlan?.spellcastingAbilities ?? []}
        companionPages={baseOptionalPages.filter(
          (page) => page.id === 'companion' || page.id === 'companionReferences',
        )}
        onCompanionPageChange={(id, enabled) => changeOptionalPage(id, enabled)}
        onTextChange={(text) => {
          setPreferences((current) => ({
            ...current,
            [selectionContext]: { pages: pageChoices, content: contentChoices, text },
          }))
          setErrorMessage(null)
        }}
        onChange={(content) => {
          setPreferences((current) => ({
            ...current,
            [selectionContext]: { pages: pageChoices, content, text: textOptions },
          }))
          setErrorMessage(null)
        }}
      />
      <CharacterSheetAttribution template={selectedTemplate}>
        <fieldset className="mr-1 flex h-8 items-center rounded-md border border-border bg-background">
          <legend className="sr-only">PDF preview zoom</legend>
          <button
            type="button"
            aria-label="Zoom out"
            aria-disabled={zoom <= 75 || undefined}
            onClick={() => setZoom((current) => Math.max(75, current - 25))}
            className="flex size-8 cursor-pointer items-center justify-center rounded-l-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
          >
            <Minus className="size-3.5" />
          </button>
          <span
            role="status"
            aria-atomic="true"
            className="w-11 text-center text-xs font-medium tabular-nums"
          >
            <span className="sr-only">Zoom </span>
            {zoom}%
          </span>
          <button
            type="button"
            aria-label="Zoom in"
            aria-disabled={zoom >= 200 || undefined}
            onClick={() => setZoom((current) => Math.min(200, current + 25))}
            className="flex size-8 cursor-pointer items-center justify-center rounded-r-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
          >
            <Plus className="size-3.5" />
          </button>
        </fieldset>
      </CharacterSheetAttribution>
    </WorkspacePage>
  )
}
