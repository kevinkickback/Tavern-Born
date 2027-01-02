import { type ChangeEvent, type ReactNode, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { PackIssue, prepareHomebrewPack } from '@/lib/5etools/homebrewPack'
import {
  type HomebrewImportPlan,
  planHomebrewImport,
  reviewImportPlan,
} from '@/lib/homebrew/collectionImport'
import { homebrewCollection } from '@/lib/homebrew/collectionModel'
import { useGameDataStore } from '@/store/gameDataStore'
import type { GameData } from '@/types/5etools'
import {
  type InstalledHomebrewPack,
  MAX_HOMEBREW_PACK_BYTES,
  MAX_HOMEBREW_PACK_MIB,
} from '@/types/homebrew'

type Preview = Pick<
  Extract<ReturnType<typeof prepareHomebrewPack>, { ok: true }>,
  'metadata' | 'counts' | 'partial'
> & {
  basis: GameData
  libraryRevision: string | null
  document: string
  filename: string
  importPlan: HomebrewImportPlan
  original: { text: string; filename: string }
  mixedEditions?: boolean
  entries: { id?: string; name: string; source: string; kind: string; requiredSources?: string[] }[]
}

type ImportParser = Parameters<typeof reviewImportPlan>[4]

function HomebrewPackIssues({ issues }: { issues: PackIssue[] }) {
  return (
    <ul className="space-y-1 text-sm text-muted-foreground">
      {issues.slice(0, 32).map(({ path, message }) => (
        <li key={`${path}:${message}`} className="break-words">
          {path && <span className="font-medium text-foreground">{path} · </span>}
          {message}
        </li>
      ))}
    </ul>
  )
}

export function HomebrewPackImporter({
  children,
  onImported,
  getInstalledFocus,
}: {
  children: (controls: {
    ready: boolean
    pick: (trigger: HTMLButtonElement) => void
    feedback: ReactNode
  }) => ReactNode
  onImported?: (pack: InstalledHomebrewPack, bundleId?: string) => void
  getInstalledFocus?: () => HTMLElement | null
}) {
  const gameData = useGameDataStore((state) => state.gameData)
  const library = useGameDataStore((state) => state.homebrewLibrary)
  const catalogBusy = useGameDataStore(
    (state) =>
      state.isLoading ||
      state.isBackgroundRefreshing ||
      state.isCatalogActivating ||
      !!state.pendingCatalog,
  )
  const canChange = useGameDataStore(
    (state) => !!state.cacheExpectation && !state.sessionBundledSource,
  )
  const hasCharacterDraft = useGameDataStore((state) => state.catalogDraftDirty)
  const [preview, setPreview] = useState<Preview>()
  const [issues, setIssues] = useState<PackIssue[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [updateExisting, setUpdateExisting] = useState(false)
  const parser = useRef<ImportParser | undefined>(undefined)
  const input = useRef<HTMLInputElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const fileAction = useRef<{ trigger: HTMLButtonElement }>(null)
  const installedFromFile = useRef(false)
  const ready = !!gameData && !!library && canChange && !hasCharacterDraft && !catalogBusy && !busy

  function pick(trigger: HTMLButtonElement) {
    installedFromFile.current = false
    fileAction.current = { trigger }
    input.current?.click()
  }

  async function pickFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    const { gameData, homebrewBase, homebrewLibrary: library } = useGameDataStore.getState()
    if (!file || !gameData || !homebrewBase || !library) return
    setError('')
    setIssues([])
    if (file.size > MAX_HOMEBREW_PACK_BYTES) {
      setError(`Choose a homebrew JSON file of ${MAX_HOMEBREW_PACK_MIB} MiB or less.`)
      return
    }
    setBusy(true)
    try {
      const document = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      parser.current = await import('@/lib/5etools/homebrewPack')
      const plan = planHomebrewImport(document, file.name, library, false)
      setUpdateExisting(false)
      const summary = reviewImportPlan(plan, library, gameData, homebrewBase, parser.current)
      if (!summary.ok) {
        setError(`${file.name} could not be imported.`)
        setIssues(summary.issues)
        return
      }
      setPreview({
        filename: file.name,
        basis: gameData,
        libraryRevision: library.revision,
        document,
        ...summary,
        importPlan: plan,
        original: { text: document, filename: file.name },
      })
    } catch (failure) {
      setError(
        failure instanceof SyntaxError
          ? 'Expected a valid JSON document.'
          : failure instanceof Error
            ? failure.message
            : 'Could not open a preview for this homebrew file.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function installPreview() {
    if (!preview) return
    setBusy(true)
    setError('')
    try {
      const { changeHomebrew } = useGameDataStore.getState()
      if (!library) throw new Error('Open your saved homebrew library first.')
      const plan = planHomebrewImport(
        preview.original.text,
        preview.original.filename,
        library,
        updateExisting,
      )
      const pack = await changeHomebrew(preview.basis, {
        kind: 'import',
        documents: plan.documents,
        bundle: plan.bundle,
        bundleIdentities: plan.bundleIdentities,
        bundleReferenceSources: plan.bundleReferenceSources,
        expectedLibraryRevision: preview.libraryRevision,
      })
      installedFromFile.current = !!pack
      if (pack) {
        const before = new Set(homebrewCollection(library).bundles.map(({ id }) => id))
        const after = homebrewCollection(useGameDataStore.getState().homebrewLibrary ?? library)
        const bundle = after.bundles.find(({ id }) => id === plan.bundle?.id || !before.has(id))
        onImported?.(pack, bundle?.id)
      }
      setPreview(undefined)
      toast.success('Homebrew added to your library.')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the homebrew change.')
    } finally {
      setBusy(false)
    }
  }

  const feedback = (
    <>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(event) => void pickFile(event)}
      />
      {!library && gameData && (
        <p role="status" className="text-sm text-muted-foreground">
          Your homebrew storage is unavailable.
        </p>
      )}
      {error && !preview && (
        <div role="alert" className="space-y-2 rounded-md border p-3">
          <p className="text-sm font-medium">{error}</p>
          <HomebrewPackIssues issues={issues} />
        </div>
      )}
    </>
  )
  return (
    <>
      {children({ ready, pick, feedback })}
      <Dialog
        open={!!preview}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setPreview(undefined)
            setError('')
          }
        }}
      >
        {preview && (
          <DialogContent
            initialFocusRef={title}
            closeDisabled={busy}
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              const trigger = fileAction.current?.trigger
              const target = installedFromFile.current
                ? (getInstalledFocus?.() ?? trigger)
                : trigger
              target?.focus({ preventScroll: true })
            }}
          >
            <DialogHeader>
              <DialogTitle ref={title} tabIndex={-1} className="outline-none">
                Review homebrew import
              </DialogTitle>
              <DialogDescription className="break-all">{preview.filename}</DialogDescription>
            </DialogHeader>
            {preview.importPlan && (
              <div className="space-y-2 rounded-md border p-3 text-sm">
                <p>
                  {preview.importPlan.added} new entries · {preview.importPlan.skipped} existing
                  entries skipped
                </p>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={updateExisting}
                    disabled={busy}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked
                      try {
                        const base = useGameDataStore.getState().homebrewBase
                        if (preview.original && library && base && parser.current) {
                          const plan = planHomebrewImport(
                            preview.original.text,
                            preview.original.filename,
                            library,
                            checked,
                          )
                          const summary = reviewImportPlan(
                            plan,
                            library,
                            preview.basis,
                            base,
                            parser.current,
                          )
                          if (!summary.ok) {
                            setIssues(summary.issues)
                            throw new Error(summary.issues[0].message)
                          }
                          setUpdateExisting(checked)
                          setPreview({ ...preview, ...summary, importPlan: plan })
                          setError('')
                        }
                      } catch (error) {
                        setError(
                          error instanceof Error ? error.message : 'Could not review this import.',
                        )
                      }
                    }}
                  />
                  Update matching entries with this file’s saved versions. Unrelated entries stay
                  unchanged.
                </label>
                {updateExisting && (
                  <p>{preview.importPlan.updated} matching entries will be updated.</p>
                )}
              </div>
            )}

            <div className="space-y-2 text-sm">
              <p>
                {preview.mixedEditions
                  ? 'Mixed rules editions'
                  : `${preview.metadata.edition === 'one' ? '2024' : '2014'} rules`}{' '}
                · {preview.counts.spells} {preview.counts.spells === 1 ? 'spell' : 'spells'} ·{' '}
                {preview.counts.items} {preview.counts.items === 1 ? 'item' : 'items'}
                {!!preview.counts.feats &&
                  ` · ${preview.counts.feats} ${preview.counts.feats === 1 ? 'feat' : 'feats'}`}
                {!!preview.counts.psionics &&
                  ` · ${preview.counts.psionics} ${preview.counts.psionics === 1 ? 'psionic talent' : 'psionic talents'}`}
                {!!preview.counts.creatures &&
                  ` · ${preview.counts.creatures} ${preview.counts.creatures === 1 ? 'creature' : 'creatures'}`}
                {!!preview.counts.classes &&
                  ` · ${preview.counts.classes} ${preview.counts.classes === 1 ? 'class' : 'classes'}`}
                {!!preview.counts.subclasses &&
                  ` · ${preview.counts.subclasses} ${preview.counts.subclasses === 1 ? 'subclass' : 'subclasses'}`}
                {!!preview.counts.species && ` · ${preview.counts.species} species`}
                {!!preview.counts.subspecies && ` · ${preview.counts.subspecies} subspecies`}
                {!!preview.counts.backgrounds &&
                  ` · ${preview.counts.backgrounds} ${preview.counts.backgrounds === 1 ? 'background' : 'backgrounds'}`}
                {!!preview.counts.optionalFeatures &&
                  ` · ${preview.counts.optionalFeatures} ${preview.counts.optionalFeatures === 1 ? 'class option' : 'class options'}`}
                {!!preview.partial && ` · ${preview.partial.references.length} reference entries`}
              </p>
              {preview.partial &&
                (preview.partial.references.length > 0 || preview.partial.skipped > 0) && (
                  <p
                    role="status"
                    className="rounded-md border border-warning/35 bg-warning/10 p-2"
                  >
                    {!!preview.partial.references.length && (
                      <>Reference entries provide searchable rules text in the Compendium. </>
                    )}
                    {!!preview.partial.skipped &&
                      `${preview.partial.skipped} entries could not be imported. `}
                    {!!preview.partial.skippedBookChapters &&
                      `${preview.partial.skippedBookChapters} book ${preview.partial.skippedBookChapters === 1 ? 'chapter' : 'chapters'} could not be imported.`}
                  </p>
                )}
              {!!preview.counts.optionalFeatures && (
                <p className="text-muted-foreground">
                  Maneuvers and invocations appear in their class pickers. Supported invocation
                  spells appear on the character sheet. Apply other written effects at the table.
                </p>
              )}
              <ul aria-label="Printing metadata" className="max-h-28 space-y-1 overflow-y-auto">
                {preview.metadata.sources.map(({ json, full, version }) => (
                  <li key={json} className="break-words">
                    <span className="font-medium">{full}</span> · {json}
                    {version === 'Unspecified' ? ' · Version unspecified' : ` · v${version}`}
                  </li>
                ))}
              </ul>
              <ul
                aria-label="Content pack contents"
                className="max-h-40 divide-y overflow-y-auto rounded-md border px-3"
              >
                {preview.entries.map(({ id, name, source, kind, requiredSources }) => (
                  <li
                    key={id ?? `${kind}|${name}|${source}`}
                    className="flex justify-between gap-3 py-1.5"
                  >
                    <span className="min-w-0 break-words">
                      {name} <span className="text-muted-foreground">· {source}</span>
                      {requiredSources && (
                        <span className="block text-xs text-muted-foreground">
                          Enable {requiredSources.join(', ')} in Rules → Additional Content.
                        </span>
                      )}
                    </span>
                    <span className="text-muted-foreground">{kind}</span>
                  </li>
                ))}
              </ul>
              {Object.values(preview.counts).some(Boolean) && (
                <p className="text-sm text-muted-foreground">
                  {preview.importPlan.bundle
                    ? 'Enable this content pack in Additional Content or the character creator.'
                    : 'Add this entry to a content pack, then enable the pack in Additional Content or the character creator.'}
                </p>
              )}
            </div>
            {error && (
              <p role="alert" className="text-sm">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setPreview(undefined)
                  setError('')
                }}
              >
                Cancel
              </Button>
              <Button disabled={!ready} onClick={() => void installPreview()}>
                Import
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </>
  )
}
