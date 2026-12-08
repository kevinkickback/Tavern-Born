import { Crop, Image, Images, Trash, Upload, X } from '@phosphor-icons/react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { PortraitCardPreview } from '@/components/character/PortraitCardPreview'
import { Button } from '@/components/ui/button'
import { SplitPane } from '@/components/ui/SplitPane'
import { Slider } from '@/components/ui/slider'
import { WorkspacePaneHeader } from '@/components/workspace'
import { readCharacterImage } from '@/lib/characterImageUpload'
import {
  DEFAULT_PDF_PORTRAIT_TRANSFORM,
  DEFAULT_PORTRAIT_TRANSFORM,
  getPdfPortraitFraming,
  PDF_PORTRAIT_ASPECT_RATIO,
  PLACEHOLDER_PORTRAITS,
  resolvePortraitSrc,
} from '@/lib/portraitConstants'
import {
  deleteSavedPortrait,
  listSavedPortraits,
  type SavedPortrait,
  savePortrait,
} from '@/lib/portraitLibrary'
import { cn } from '@/lib/utils'
import { toast } from '@/store/notificationToast'
import type { CharacterClassEntry, OriginSystem, PortraitTransform } from '@/types/character'

const portraitSliders = [
  { field: 'zoom', label: 'Zoom', min: 50, max: 400, unit: '%' },
  { field: 'panX', label: 'Pan X', min: -240, max: 240, unit: 'px' },
  { field: 'panY', label: 'Pan Y', min: -240, max: 240, unit: 'px' },
] as const

const portraitPreviewModes = [
  { value: 'card', label: 'Character Card' },
  { value: 'pdf', label: 'PDF Portrait' },
] as const

type PortraitPreviewMode = (typeof portraitPreviewModes)[number]['value']

interface PortraitPickerProps {
  portrait?: string | null
  transform?: PortraitTransform
  pdfTransform?: PortraitTransform
  previewMode?: PortraitPreviewMode
  onPreviewModeChange?: (mode: PortraitPreviewMode) => void
  name?: string
  level?: number
  race?: string
  classes?: readonly CharacterClassEntry[]
  originSystem?: OriginSystem
  gender?: string
  lastModified?: string
  onPortraitChange: (portrait: string | null) => void
  onTransformChange: (transform: PortraitTransform) => void
  onPdfTransformChange?: (transform: PortraitTransform | undefined) => void
  identity?: ReactNode
}

export function PortraitPicker({
  portrait,
  transform,
  pdfTransform,
  previewMode = 'card',
  onPreviewModeChange,
  name,
  level,
  race,
  classes,
  originSystem,
  gender,
  lastModified,
  onPortraitChange,
  onTransformChange,
  onPdfTransformChange,
  identity,
}: PortraitPickerProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const selectionVersionRef = useRef(0)
  const mountedRef = useRef(false)
  const [previewCollapsed, setPreviewCollapsed] = useState(false)
  const [libraryCollapsed, setLibraryCollapsed] = useState(false)
  const [previewWidth, setPreviewWidth] = useState<number | null>(null)
  const [savedPortraits, setSavedPortraits] = useState<SavedPortrait[]>([])
  const [libraryLoading, setLibraryLoading] = useState(true)
  const [draftTransform, setDraftTransform] = useState<PortraitTransform>(
    () => transform ?? DEFAULT_PORTRAIT_TRANSFORM,
  )
  const [draftPdfTransform, setDraftPdfTransform] = useState(
    () => pdfTransform ?? DEFAULT_PDF_PORTRAIT_TRANSFORM,
  )
  const pdfPreview = previewMode === 'pdf'
  const t = pdfPreview ? draftPdfTransform : draftTransform
  const framing = getPdfPortraitFraming(draftPdfTransform)
  const isCreator = Boolean(identity)

  useEffect(() => {
    setDraftTransform(transform ?? DEFAULT_PORTRAIT_TRANSFORM)
  }, [transform])

  useEffect(() => {
    setDraftPdfTransform(pdfTransform ?? DEFAULT_PDF_PORTRAIT_TRANSFORM)
  }, [pdfTransform])

  useEffect(() => {
    mountedRef.current = true
    let active = true
    listSavedPortraits()
      .then((images) => {
        if (active) setSavedPortraits(images)
      })
      .catch(() => toast.error('Saved portraits could not be loaded.'))
      .finally(() => {
        if (active) setLibraryLoading(false)
      })
    return () => {
      active = false
      mountedRef.current = false
      selectionVersionRef.current += 1
    }
  }, [])

  const resetCardTransform = () => {
    setDraftTransform(DEFAULT_PORTRAIT_TRANSFORM)
    onTransformChange(DEFAULT_PORTRAIT_TRANSFORM)
  }

  const resetPdfTransform = () => {
    setDraftPdfTransform(DEFAULT_PDF_PORTRAIT_TRANSFORM)
    onPdfTransformChange?.(undefined)
  }

  const resetImageTransforms = () => {
    resetCardTransform()
    resetPdfTransform()
  }

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0]
    if (!file) return
    e.currentTarget.value = ''
    const selectionVersion = ++selectionVersionRef.current
    void readCharacterImage(file, 'portrait')
      .then(async (image) => {
        if (mountedRef.current && selectionVersion === selectionVersionRef.current) {
          onPortraitChange(image)
          resetImageTransforms()
        }
        const saved = await savePortrait(image)
        if (mountedRef.current) setSavedPortraits(saved)
      })
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : 'Portrait could not be saved.', {
          history: { title: 'Portrait could not be saved.' },
        }),
      )
  }

  const handleDeleteSaved = (id: string) => {
    void deleteSavedPortrait(id)
      .then((saved) => {
        setSavedPortraits(saved)
        toast.success('Removed from gallery. Character portraits are unchanged.')
      })
      .catch(() => toast.error('Uploaded portrait could not be deleted.'))
  }

  const handleClear = () => {
    selectionVersionRef.current += 1
    onPortraitChange(null)
    resetImageTransforms()
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const handlePlaceholder = (src: string) => {
    selectionVersionRef.current += 1
    onPortraitChange(src)
    resetImageTransforms()
  }

  const handleTransformPreview = (updates: Partial<PortraitTransform>) => {
    const preview = pdfPreview ? setDraftPdfTransform : setDraftTransform
    preview((current) => ({ ...current, ...updates }))
  }

  const handleTransformCommit = (updates: Partial<PortraitTransform>) => {
    const next = { ...t, ...updates }
    if (pdfPreview) {
      setDraftPdfTransform(next)
      onPdfTransformChange?.(next)
    } else {
      setDraftTransform(next)
      onTransformChange(next)
    }
  }

  const clearPortraitButton = (
    <Button
      type="button"
      variant="outline"
      size={isCreator ? 'sm' : 'default'}
      onClick={handleClear}
      disabled={!portrait}
      className={isCreator ? 'h-8 flex-1 text-xs' : 'w-full'}
    >
      <X className={cn('size-4', !isCreator && 'mr-2')} />
      Clear portrait
    </Button>
  )

  const resetViewButton = (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      onClick={pdfPreview ? resetPdfTransform : resetCardTransform}
      disabled={!portrait}
      className={cn('h-8 text-xs', isCreator ? 'flex-1' : 'w-full')}
    >
      Reset view
    </Button>
  )

  const headingRule = 'after:h-px after:flex-1 after:bg-border'
  const controls = (
    <div
      data-slot="portrait-image-controls"
      className={cn(
        'mx-auto min-w-0 w-full space-y-3',
        isCreator ? 'pt-2' : 'border-t border-border pt-3',
      )}
      style={
        pdfPreview || previewWidth === null ? undefined : { width: previewWidth, maxWidth: '100%' }
      }
    >
      <div
        className={cn('flex items-center gap-2 text-muted-foreground', isCreator && headingRule)}
      >
        <Crop className="h-3.5 w-3.5" weight="duotone" aria-hidden="true" />
        <span className="text-[11px] font-bold uppercase tracking-wider">
          {isCreator ? 'Adjust portrait' : 'Image Controls'}
        </span>
      </div>
      <div className="space-y-2.5">
        {portraitSliders.map(({ field, label, min, max, unit }) => (
          <div key={field} className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground w-10 shrink-0">{label}</span>
            <Slider
              thumbLabel={label}
              value={[t[field]]}
              onValueChange={(value) => handleTransformPreview({ [field]: value[0] })}
              onValueCommit={(value) => handleTransformCommit({ [field]: value[0] })}
              min={min}
              max={max}
              step={5}
              disabled={!portrait}
              className="flex-1"
            />
            <span className="text-xs font-medium tabular-nums w-10 text-right shrink-0">
              {t[field]}
              {unit}
            </span>
          </div>
        ))}
      </div>
      {isCreator ? (
        <div className="flex flex-wrap gap-2">
          {resetViewButton}
          {clearPortraitButton}
        </div>
      ) : (
        resetViewButton
      )}
    </div>
  )
  const preview = (
    <section className={cn('flex w-full flex-col overflow-hidden', !isCreator && 'h-full')}>
      <WorkspacePaneHeader
        title={isCreator ? 'Portrait Preview' : 'Preview'}
        icon={isCreator ? undefined : <Image className="size-4 text-primary" weight="duotone" />}
        className={cn(
          !isCreator && libraryCollapsed && '@min-[840px]:pr-20',
          isCreator && ['h-auto border-0 bg-transparent px-0', headingRule],
        )}
      >
        {onPreviewModeChange && (
          <fieldset
            aria-label="Preview mode"
            className="ml-auto grid shrink-0 grid-cols-2 gap-0.5 rounded-md border border-border bg-workspace-detail p-0.5"
          >
            {portraitPreviewModes.map(({ value, label }) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant="ghost"
                aria-pressed={previewMode === value}
                className="h-7 px-2 text-xs text-muted-foreground aria-pressed:bg-primary/15 aria-pressed:text-primary aria-pressed:shadow-xs"
                onClick={() => onPreviewModeChange(value)}
              >
                {label}
              </Button>
            ))}
          </fieldset>
        )}
      </WorkspacePaneHeader>
      <div
        data-slot="portrait-preview-content"
        className={cn(
          'grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-4',
          isCreator ? 'gap-3 px-0 pt-3' : 'p-4',
          libraryCollapsed
            ? 'grid-rows-[minmax(0,1fr)_auto] overflow-hidden'
            : 'content-start grid-rows-[auto_auto] overflow-y-auto',
        )}
      >
        {pdfPreview ? (
          <div
            className="flex h-[min(28rem,50vh)] max-h-full min-h-0 items-center justify-center [container-type:size]"
            role="img"
            aria-label="Portrait PDF preview"
          >
            <div
              className="relative overflow-hidden rounded-md bg-card shadow-sm ring-1 ring-border"
              style={{
                aspectRatio: PDF_PORTRAIT_ASPECT_RATIO,
                width: 'min(100%, ' + PDF_PORTRAIT_ASPECT_RATIO * 100 + 'cqh)',
              }}
            >
              {portrait ? (
                <img
                  src={resolvePortraitSrc(portrait)}
                  alt=""
                  className="absolute inset-0 size-full object-contain"
                  style={{
                    transform:
                      'translate(' +
                      framing.x * 100 +
                      '%, ' +
                      framing.y * 100 +
                      '%) scale(' +
                      framing.scale +
                      ') rotate(' +
                      framing.rotation +
                      'deg)',
                  }}
                />
              ) : (
                <Image
                  className="absolute inset-0 m-auto size-12 text-muted-foreground"
                  aria-hidden
                />
              )}
            </div>
          </div>
        ) : (
          <PortraitCardPreview
            image={portrait}
            name={name}
            level={level}
            race={race}
            classes={classes}
            originSystem={originSystem}
            gender={gender}
            lastModified={lastModified}
            transform={t}
            fit={libraryCollapsed ? 'contain' : 'width'}
            onWidthChange={setPreviewWidth}
          />
        )}

        {controls}
      </div>
    </section>
  )
  const library = (
    <section
      className={cn(
        'flex w-full flex-col overflow-hidden',
        isCreator
          ? 'rounded-lg border border-border bg-workspace-pane md:min-h-32 md:flex-1'
          : 'h-full',
      )}
    >
      <WorkspacePaneHeader
        title={isCreator ? 'Portrait Library' : 'Portrait library'}
        icon={isCreator ? undefined : <Images className="size-4 text-primary" weight="duotone" />}
        className={cn(
          !isCreator && 'pr-20',
          isCreator && [
            'h-auto border-0 bg-transparent px-2 pt-2 [&_h2]:text-base [&_h2]:normal-case [&_h2]:tracking-normal [&_h2]:text-foreground',
            'after:h-px after:flex-1 after:bg-border-strong',
          ],
        )}
      />
      <div className={cn('flex min-h-0 flex-1 flex-col', isCreator ? 'p-2 pt-3' : 'gap-4 p-4')}>
        <div
          className={cn(
            'grid flex-1 content-start overflow-y-auto pr-1',
            isCreator
              ? 'auto-rows-max grid-cols-4 gap-2 md:min-h-0 [&>*]:aspect-[7/6]'
              : 'grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3',
          )}
        >
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={libraryLoading}
            className="relative flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-muted-foreground transition-colors hover:border-accent/60 hover:bg-surface-hover hover:text-primary"
          >
            <Upload className="h-5 w-5" />
            <span className="text-xs leading-tight">Upload</span>
          </button>

          {savedPortraits.map((saved, index) => (
            <div key={saved.id} className="relative aspect-square">
              <button
                type="button"
                onClick={() => handlePlaceholder(saved.src)}
                aria-label={`Choose uploaded portrait ${index + 1}`}
                aria-pressed={portrait === saved.src}
                className={cn(
                  'size-full cursor-pointer overflow-hidden rounded-lg border transition-colors',
                  portrait === saved.src
                    ? 'border-accent bg-surface-selected ring-1 ring-accent/50'
                    : 'border-border hover:border-accent/50 hover:bg-surface-hover',
                )}
              >
                <img
                  src={saved.src}
                  alt={`Uploaded portrait ${index + 1}`}
                  className="size-full object-cover"
                />
              </button>
              <button
                type="button"
                onClick={() => handleDeleteSaved(saved.id)}
                aria-label={`Delete uploaded portrait ${index + 1}`}
                title="Delete from gallery"
                className="absolute right-1 top-1 flex size-7 cursor-pointer items-center justify-center rounded-md bg-surface-raised/90 text-foreground shadow-sm hover:bg-destructive hover:text-destructive-foreground"
              >
                <Trash className="size-4" aria-hidden="true" />
              </button>
            </div>
          ))}

          {PLACEHOLDER_PORTRAITS.map((src, i) => (
            <button
              key={src}
              type="button"
              onClick={() => handlePlaceholder(src)}
              aria-pressed={Boolean(portrait && resolvePortraitSrc(portrait) === src)}
              className={cn(
                'relative aspect-square cursor-pointer overflow-hidden rounded-lg border transition-colors',
                portrait && resolvePortraitSrc(portrait) === src
                  ? 'border-accent bg-surface-selected ring-1 ring-accent/50'
                  : 'border-border hover:border-accent/50 hover:bg-surface-hover',
              )}
            >
              <img src={src} alt={`Placeholder ${i + 1}`} className="w-full h-full object-cover" />
            </button>
          ))}
        </div>

        {!isCreator && clearPortraitButton}
      </div>
    </section>
  )

  return (
    <>
      {isCreator ? (
        <div className="grid min-h-full md:h-full md:min-h-[31rem] md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-6 md:min-h-0">
            <div className="shrink-0">{identity}</div>
            {library}
          </div>
          <aside className="min-w-0 border-t border-border bg-workspace-canvas p-4 sm:p-6 md:border-t-0 md:border-l">
            {preview}
          </aside>
        </div>
      ) : (
        <SplitPane
          className="h-full overflow-visible"
          leftClassName="bg-workspace-detail"
          rightClassName="bg-workspace-pane"
          leftWidth="var(--workspace-master-width)"
          leftCollapsed={previewCollapsed}
          rightCollapsed={libraryCollapsed}
          onLeftCollapsedChange={setPreviewCollapsed}
          onRightCollapsedChange={setLibraryCollapsed}
          compactLeftLabel="Preview"
          compactRightLabel="Portrait library"
          left={preview}
          right={library}
        />
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleUpload}
        className="hidden"
      />
    </>
  )
}
