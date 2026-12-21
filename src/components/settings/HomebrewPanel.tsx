import { type ChangeEvent, useId, useRef, useState } from 'react'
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
import { useGameDataStore } from '@/store/gameDataStore'
import type { GameData } from '@/types/5etools'
import { type InstalledHomebrewPack, MAX_HOMEBREW_PACK_BYTES } from '@/types/homebrew'

type Preview = Pick<
  Extract<ReturnType<typeof prepareHomebrewPack>, { ok: true }>,
  'metadata' | 'counts'
> & {
  basis: GameData
  document: string
  filename: string
  entries: { name: string; source: string; kind: 'Spell' | 'Item' }[]
}

const packName = (pack: InstalledHomebrewPack) => pack.sources.map(({ name }) => name).join(', ')

function Issues({ issues }: { issues: PackIssue[] }) {
  return (
    <ul className="space-y-1 text-sm text-muted-foreground">
      {issues.map(({ path, message }) => (
        <li key={`${path}:${message}`} className="break-words">
          {path && <span className="font-medium text-foreground">{path} · </span>}
          {message}
        </li>
      ))}
    </ul>
  )
}

export function HomebrewPanel() {
  const headingId = useId()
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
    (state) => !!state.cacheExpectation && !state.sessionBundledSource && !state.catalogDraftDirty,
  )
  const [preview, setPreview] = useState<Preview>()
  const [removal, setRemoval] = useState<{ pack: InstalledHomebrewPack; basis: GameData }>()
  const [issues, setIssues] = useState<PackIssue[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLButtonElement>(null)
  const ready = !!gameData && !!library && canChange && !catalogBusy && !busy

  async function pickFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || !gameData || !library) return
    setError('')
    setIssues([])
    if (file.size > MAX_HOMEBREW_PACK_BYTES) {
      setError('Choose a homebrew JSON file of 1 MiB or less.')
      return
    }
    setBusy(true)
    try {
      const document = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      const { prepareHomebrewPack } = await import('@/lib/5etools/homebrewPack')
      const result = prepareHomebrewPack(document, gameData, library.packs)
      if (!result.ok) {
        setError(`${file.name} could not be imported.`)
        setIssues(result.issues)
        return
      }
      setPreview({
        filename: file.name,
        basis: gameData,
        document,
        metadata: result.metadata,
        counts: result.counts,
        entries: [
          ...result.data.spells
            .slice(gameData.spells.length)
            .map(({ name, source }) => ({ name, source, kind: 'Spell' as const })),
          ...result.data.items
            .slice(gameData.items.length)
            .map(({ name, source }) => ({ name, source, kind: 'Item' as const })),
        ],
      })
    } catch {
      setError('Could not open a preview for this homebrew file.')
    } finally {
      setBusy(false)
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
          kind: 'install',
          document: preview.document,
          filename: preview.filename,
        })
        setPreview(undefined)
        toast.success('Homebrew pack installed.')
      } else if (removal) {
        await changeHomebrew(removal.basis, { kind: 'remove', id: removal.pack.id })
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
    <section aria-labelledby={headingId} className="mt-6 space-y-4 border-t pt-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id={headingId} className="text-base font-semibold">
            Homebrew
          </h2>
          <p className="text-sm text-muted-foreground">
            Import local 5eTools JSON packs with supported spells and adventuring gear.
          </p>
        </div>
        <Button
          ref={picker}
          variant="outline"
          disabled={!ready}
          onClick={() => input.current?.click()}
        >
          Import JSON pack
        </Button>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => void pickFile(event)}
        />
      </div>
      {!library && gameData && (
        <p role="status" className="text-sm text-muted-foreground">
          Your homebrew storage is unavailable.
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
          <ul className="divide-y" aria-label="Installed homebrew packs">
            {library.packs.map((pack) => (
              <li key={pack.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="min-w-0 flex-1 space-y-1 break-words">
                  <p className="text-sm font-medium">{packName(pack)}</p>
                  <p className="text-xs text-muted-foreground">{pack.filename}</p>
                  {blocked[pack.id] && (
                    <details className="text-sm">
                      <summary className="cursor-pointer">
                        Unavailable with current game data
                      </summary>
                      <Issues issues={blocked[pack.id]} />
                    </details>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Remove ${packName(pack)}`}
                  disabled={!ready}
                  onClick={() => {
                    if (!gameData) return
                    setError('')
                    setRemoval({ pack, basis: gameData })
                  }}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No homebrew packs installed.</p>
        ))}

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
              picker.current?.focus()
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
              </p>
              <ul className="space-y-1">
                {preview.metadata.sources.map(({ json, full, version }) => (
                  <li key={json} className="break-words">
                    <span className="font-medium">{full}</span> · {json} · v{version}
                  </li>
                ))}
              </ul>
              <ul
                aria-label="Pack contents"
                className="max-h-40 divide-y overflow-y-auto rounded-md border px-3"
              >
                {preview.entries.map(({ name, source, kind }) => (
                  <li
                    key={`${kind}|${name}|${source}`}
                    className="flex justify-between gap-3 py-1.5"
                  >
                    <span className="min-w-0 break-words">
                      {name} <span className="text-muted-foreground">· {source}</span>
                    </span>
                    <span className="text-muted-foreground">{kind}</span>
                  </li>
                ))}
              </ul>
              <p className="text-muted-foreground">
                After installing, enable the pack’s source on characters that use it.
              </p>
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
                Install pack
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
                Saved characters keep their selections. Spells and items that use this pack may be
                unavailable until you install it again.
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
    </section>
  )
}
