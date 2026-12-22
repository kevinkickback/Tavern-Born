import { CheckCircle, FileJs } from '@phosphor-icons/react'
import { type ChangeEvent, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Section } from '@/components/workspace'
import type { PackIssue, prepareHomebrewPack } from '@/lib/5etools/homebrewPack'
import { downloadFile, safeFilenameBase } from '@/lib/storage/fileDownload'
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
  replacing?: InstalledHomebrewPack
  entries: { id?: string; name: string; source: string; kind: string; requiredSources?: string[] }[]
}

const packName = (pack: InstalledHomebrewPack) => pack.sources.map(({ name }) => name).join(', ')

function Issues({ issues }: { issues: PackIssue[] }) {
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

export function HomebrewPanel() {
  const gameData = useGameDataStore((state) => state.gameData)
  const library = useGameDataStore((state) => state.homebrewLibrary)
  const blocked = useGameDataStore((state) => state.homebrewBlocked)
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
  const [removal, setRemoval] = useState<{
    pack: InstalledHomebrewPack
    basis: GameData
    libraryRevision: string | null
  }>()
  const [issues, setIssues] = useState<PackIssue[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [exportingPack, setExportingPack] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLButtonElement>(null)
  const fileAction = useRef<{ trigger: HTMLButtonElement; replacing?: InstalledHomebrewPack }>(null)
  const ready = !!gameData && !!library && canChange && !hasCharacterDraft && !catalogBusy && !busy
  const referenceSources = new Set(
    gameData?.homebrewReferences?.map(({ source }) => source.toUpperCase()),
  )

  function packStatus(pack: InstalledHomebrewPack) {
    if (!pack.selection) return 'Active'
    const { spell, item, feat, subclass, race, subrace, background, optionalfeature } =
      pack.selection
    if (
      ![spell, item, feat, subclass, race, subrace, background, optionalfeature].some(
        (indexes) => indexes?.length,
      )
    )
      return 'Reference only'
    return pack.sources.some(({ id }) => referenceSources.has(id.toUpperCase()))
      ? 'Mixed content'
      : 'Character options'
  }

  async function pickFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    const { homebrewBase } = useGameDataStore.getState()
    const replacing = fileAction.current?.replacing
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
      const { prepareHomebrewPack } = await import('@/lib/5etools/homebrewPack')
      const result = prepareHomebrewPack(
        document,
        replacing ? homebrewBase : gameData,
        library.packs,
        replacing,
        true,
      )
      if (!result.ok) {
        setError(`${file.name} could not be imported.`)
        setIssues(result.issues)
        return
      }
      setPreview({
        filename: file.name,
        basis: gameData,
        libraryRevision: library.revision,
        document,
        ...(replacing && { replacing }),
        metadata: result.metadata,
        counts: result.counts,
        partial: result.partial,
        entries: [
          ...(result.counts.spells ? result.data.spells.slice(-result.counts.spells) : []).map(
            ({ name, source }) => ({ name, source, kind: 'Spell' as const }),
          ),
          ...(result.counts.items ? result.data.items.slice(-result.counts.items) : []).map(
            ({ name, source }) => ({ name, source, kind: 'Item' as const }),
          ),
          ...(result.partial?.additionalOptions ?? []),
          ...(result.partial?.references ?? []).map(({ id, name, source, category }) => ({
            id,
            name,
            source,
            kind: `${category} · Reference`,
          })),
        ],
      })
    } catch {
      setError('Could not open a preview for this homebrew file.')
    } finally {
      setBusy(false)
    }
  }

  async function exportPack(pack: InstalledHomebrewPack) {
    setExportingPack(pack.id)
    try {
      const filename = `${safeFilenameBase(pack.filename.replace(/\.json$/i, '').slice(0, 240), 'homebrew')}.json`
      if (import.meta.env.TAURI_DESKTOP) {
        const { saveTauriExport } = await import('@/lib/storage/tauriFileExport')
        if (!(await saveTauriExport(filename, pack.document))) return
      } else {
        downloadFile(filename, new Blob([pack.document], { type: 'application/json' }))
      }
      toast.success('Homebrew pack exported.')
    } catch (failure) {
      toast.error(
        failure instanceof Error ? failure.message : 'Could not export the homebrew pack.',
      )
    } finally {
      setExportingPack(undefined)
    }
  }
  async function apply() {
    if (!preview && !removal) return
    setBusy(true)
    setError('')
    try {
      const { changeHomebrew } = useGameDataStore.getState()
      if (preview) {
        await changeHomebrew(preview.basis, {
          ...(preview.replacing
            ? { kind: 'replace', id: preview.replacing.id }
            : { kind: 'install' }),
          document: preview.document,
          filename: preview.filename,
          expectedLibraryRevision: preview.libraryRevision,
          ...(preview.partial && { allowMixed: true }),
        })
        setPreview(undefined)
        toast.success(preview.replacing ? 'Homebrew pack updated.' : 'Homebrew pack installed.')
      } else if (removal) {
        await changeHomebrew(removal.basis, {
          kind: 'remove',
          id: removal.pack.id,
          expectedLibraryRevision: removal.libraryRevision,
        })
        setRemoval(undefined)
        toast.success('Homebrew pack removed.')
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the homebrew change.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section
      aria-label="Homebrew"
      title="Homebrew"
      description="Import local 5eTools JSON packs with character options and Compendium references."
    >
      <div className="space-y-4">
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
        {hasCharacterDraft && (
          <p role="status" className="text-sm text-muted-foreground">
            Save or discard character edits before changing homebrew packs.
          </p>
        )}
        {error && !preview && !removal && (
          <div role="alert" className="space-y-2 rounded-md border p-3">
            <p className="text-sm font-medium">{error}</p>
            <Issues issues={issues} />
          </div>
        )}
        {library &&
          (library.packs.length ? (
            <ul className="space-y-3" aria-label="Installed homebrew packs">
              {library.packs.map((pack) => (
                <li
                  key={pack.id}
                  className="space-y-3 rounded-md border border-border bg-workspace-pane p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
                      <FileJs className="size-4 shrink-0 text-muted-foreground" />
                      <span className="break-all">{packName(pack)}</span>
                    </p>
                    {blocked[pack.id] ? (
                      <Badge variant="outline">
                        {pack.selection ? 'Check availability' : 'Unavailable'}
                      </Badge>
                    ) : (
                      <Badge className="gap-1">
                        <CheckCircle className="size-3.5" /> {packStatus(pack)}
                      </Badge>
                    )}
                  </div>
                  <dl className="space-y-1 break-all text-xs text-muted-foreground">
                    <div>
                      <dt className="inline font-medium">File</dt>{' '}
                      <dd className="inline">{pack.filename}</dd>
                    </div>
                    <div>
                      <dt className="inline font-medium">Sources</dt>{' '}
                      <dd className="inline">
                        {pack.sources
                          .map(
                            ({ id, version }) =>
                              `${id} · ${version === 'Unspecified' ? 'Version unspecified' : `v${version}`}`,
                          )
                          .join(', ')}
                      </dd>
                    </div>
                  </dl>
                  {blocked[pack.id] && (
                    <details className="text-sm">
                      <summary className="cursor-pointer">
                        {pack.selection
                          ? 'Entries unavailable with current game data'
                          : 'Unavailable with current game data'}
                      </summary>
                      <Issues issues={blocked[pack.id]} />
                    </details>
                  )}
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Export ${packName(pack)}`}
                      disabled={exportingPack !== undefined}
                      onClick={() => void exportPack(pack)}
                    >
                      Export JSON
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Update ${packName(pack)}`}
                      disabled={!ready}
                      onClick={(event) => {
                        fileAction.current = { trigger: event.currentTarget, replacing: pack }
                        input.current?.click()
                      }}
                    >
                      Update from file
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Remove ${packName(pack)}`}
                      disabled={!ready}
                      onClick={() => {
                        if (!gameData) return
                        setError('')
                        setRemoval({ pack, basis: gameData, libraryRevision: library.revision })
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No homebrew packs installed.</p>
          ))}
        <div className="flex justify-end">
          <Button
            ref={picker}
            variant="outline"
            disabled={!ready}
            onClick={(event) => {
              fileAction.current = { trigger: event.currentTarget }
              input.current?.click()
            }}
          >
            Import JSON pack
          </Button>
        </div>
      </div>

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
            closeDisabled={busy}
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              const trigger = fileAction.current?.trigger
              if (trigger?.isConnected) trigger.focus()
              else picker.current?.focus()
            }}
          >
            <DialogHeader>
              <DialogTitle>Preview homebrew pack</DialogTitle>
              <DialogDescription className="break-all">{preview.filename}</DialogDescription>
            </DialogHeader>
            <div className="space-y-2 text-sm">
              <p>
                {preview.metadata.edition === 'one' ? '2024' : '2014'} rules ·{' '}
                {preview.counts.spells} {preview.counts.spells === 1 ? 'spell' : 'spells'} ·{' '}
                {preview.counts.items} {preview.counts.items === 1 ? 'item' : 'items'}
                {!!preview.counts.feats &&
                  ` · ${preview.counts.feats} ${preview.counts.feats === 1 ? 'feat' : 'feats'}`}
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
              <ul aria-label="Pack sources" className="max-h-28 space-y-1 overflow-y-auto">
                {preview.metadata.sources.map(({ json, full, version }) => (
                  <li key={json} className="break-words">
                    <span className="font-medium">{full}</span> · {json}
                    {version === 'Unspecified' ? ' · Version unspecified' : ` · v${version}`}
                  </li>
                ))}
              </ul>
              <ul
                aria-label="Pack contents"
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
              {(preview.replacing || Object.values(preview.counts).some(Boolean)) && (
                <p className="text-muted-foreground">
                  {preview.replacing
                    ? 'Updating keeps the existing source IDs. Entries removed from the pack may become unavailable to saved characters.'
                    : 'After installing, enable the pack’s source on characters that use it.'}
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
              <Button disabled={!ready} onClick={() => void apply()}>
                {preview.replacing
                  ? 'Apply pack update'
                  : preview.partial
                    ? 'Install available content'
                    : 'Install pack'}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      <AlertDialog
        open={!!removal}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setRemoval(undefined)
            setError('')
          }
        }}
      >
        {removal && (
          <AlertDialogContent
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              picker.current?.focus()
            }}
          >
            <AlertDialogHeader>
              <AlertDialogTitle className="break-words">
                Remove {packName(removal.pack)}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                Saved characters keep their selections. Options from this pack may be unavailable
                until you install it again.
              </AlertDialogDescription>
            </AlertDialogHeader>
            {error && (
              <p role="alert" className="text-sm">
                {error}
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>Keep pack</AlertDialogCancel>
              <Button variant="destructive" disabled={!ready} onClick={() => void apply()}>
                Remove pack
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </Section>
  )
}
