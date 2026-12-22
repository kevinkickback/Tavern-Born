import {
  ArrowClockwise,
  ArrowsLeftRight,
  CheckCircle,
  Database,
  FolderOpen,
  XCircle,
} from '@phosphor-icons/react'
import { useEffect, useId, useState } from 'react'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TabsContent } from '@/components/ui/tabs'
import { Section } from '@/components/workspace'
import {
  discardLocalCatalogGrant,
  hasPlaytestFolderReader,
  pickLocalCatalogFolder,
} from '@/lib/5etools/localCatalogAccess'
import { parseRemoteDataSourceUrl } from '@/lib/5etools/urlUtils'
import {
  getCachedGameDataAvailabilityIndex,
  getUnavailableCharacterContent,
} from '@/lib/character/additionalContentAvailability'
import { useAppPreferencesStore } from '@/store/appPreferencesStore'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import {
  type PlaytestReview,
  samePlaytestContent,
  usePlaytestRefreshStore,
} from '@/store/playtestRefreshStore'
import {
  CatalogAutoCheck,
  CatalogSourceSummary,
  CatalogSourceTabs,
  formatCatalogDate,
} from './CatalogSourceControls'

function messageFor(error: unknown) {
  return error instanceof Error ? error.message : 'Could not check Playtest Data.'
}

export function PlaytestPanel() {
  const data = useGameDataStore((state) => state.gameData)
  const library = useGameDataStore((state) => state.homebrewLibrary)
  const installed = library?.playtest
  const usingIncluded = useGameDataStore((state) => state.usingIncludedPlaytest)
  const error = useGameDataStore((state) => state.playtestError)
  const blocked = useGameDataStore(
    (state) =>
      !state.cacheExpectation ||
      state.isLoading ||
      state.isCatalogActivating ||
      state.isBackgroundRefreshing ||
      !!state.pendingCatalog ||
      !!state.sessionBundledSource,
  )
  const refresh = usePlaytestRefreshStore()
  const auto = useAppPreferencesStore((state) => state.autoRefreshPlaytestData)
  const setAuto = useAppPreferencesStore((state) => state.setAutoRefreshPlaytestData)
  const [editing, setEditing] = useState(false)
  const [type, setType] = useState<'local' | 'remote'>('remote')
  const [url, setUrl] = useState('')
  const [folder, setFolder] = useState('')
  const [busy, setBusy] = useState(false)
  const [validating, setValidating] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [candidate, setCandidate] = useState<PlaytestReview>()
  const [review, setReview] = useState<PlaytestReview>()
  const [affected, setAffected] = useState<string[]>()
  const [issue, setIssue] = useState<string>()
  const urlId = useId()
  const folderId = useId()

  const showEditor = editing
  const revision = library?.revision
  const sources = data?.sources.filter((source) => source.group === 'playtest') ?? []
  const compatible =
    candidate?.basis === data && candidate.revision === revision ? candidate : undefined
  const unchanged = samePlaytestContent(installed, compatible?.snapshot)
  const withdrawn =
    review?.basis.sources.filter(
      (source) =>
        source.group === 'playtest' &&
        source.hasCharacterOptions !== false &&
        !review.result.sources.some(
          (next) => next.abbreviation === source.abbreviation && next.hasCharacterOptions !== false,
        ),
    ) ?? []
  const hasSavedCharacters = useCharacterStore((state) => state.characters.length > 0)
  const checkedAt =
    refresh.receipt?.url === installed?.remote?.url &&
    refresh.receipt?.fingerprint === installed?.fingerprint
      ? refresh.receipt?.at
      : undefined
  const visibleIssue =
    !review &&
    (issue ?? (!showEditor ? ((checkedAt ? refresh.error : undefined) ?? error) : undefined))

  useEffect(() => {
    if (
      !showEditor ||
      type !== 'remote' ||
      !url.trim() ||
      !data ||
      revision === undefined ||
      blocked
    )
      return
    const parsed = parseRemoteDataSourceUrl(url, 'root')
    if (parsed.kind === 'invalid') return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setValidating(true)
      try {
        const { previewRemotePlaytest } = await import('@/lib/5etools/playtestCatalog')
        const snapshot = await previewRemotePlaytest(
          url,
          AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
        )
        controller.signal.throwIfAborted()
        const result = await useGameDataStore.getState().previewPlaytest(data, snapshot)
        if (!controller.signal.aborted) setCandidate({ basis: data, revision, snapshot, result })
      } catch (error) {
        if (!controller.signal.aborted) setIssue(messageFor(error))
      } finally {
        if (!controller.signal.aborted) setValidating(false)
      }
    }, 500)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
      setValidating(false)
    }
  }, [attempt, blocked, data, revision, showEditor, type, url])

  function clearPreview() {
    setCandidate(undefined)
    setIssue(undefined)
  }

  function showReview(candidate?: PlaytestReview) {
    setAffected(undefined)
    setIssue(undefined)
    setReview(candidate)
  }

  function checkSavedCharacters() {
    if (!review) return
    const previous = getCachedGameDataAvailabilityIndex(review.basis)
    const proposed = getCachedGameDataAvailabilityIndex(review.result)
    const key = ({ name, source }: { name: string; source?: string }) =>
      JSON.stringify([name.trim().toLowerCase(), (source ?? '').trim().toLowerCase()])
    setAffected(
      useCharacterStore.getState().characters.flatMap((character) => {
        const alreadyMissing = new Set(
          Array.from(getUnavailableCharacterContent(character, previous), key),
        )
        for (const reference of getUnavailableCharacterContent(character, proposed)) {
          if (!alreadyMissing.has(key(reference))) return [character.name]
        }
        return []
      }),
    )
  }

  function editSource() {
    clearPreview()
    setType(installed?.folder ? 'local' : 'remote')
    setFolder('')
    setUrl(installed?.remote?.url ?? '')
    setEditing(true)
  }

  async function stageFolder() {
    if (!data || revision === undefined || blocked || busy) return
    setBusy(true)
    clearPreview()
    let grant: string | undefined
    try {
      const selection = await pickLocalCatalogFolder()
      if (!selection) return
      grant = selection.grant
      setFolder(selection.path)
      const { previewPlaytestFolder } = await import('@/lib/5etools/playtestCatalog')
      const snapshot = await previewPlaytestFolder(selection)
      const result = await useGameDataStore.getState().previewPlaytest(data, snapshot)
      setCandidate({ basis: data, revision, snapshot, result })
    } catch (error) {
      setIssue(messageFor(error))
    } finally {
      discardLocalCatalogGrant(grant)
      setBusy(false)
    }
  }

  async function prepareRemoval() {
    if (!data || revision === undefined || blocked || busy) return
    setIssue(undefined)
    setBusy(true)
    try {
      const result = await useGameDataStore.getState().previewPlaytest(data, undefined)
      showReview({ basis: data, revision, result })
    } catch (error) {
      setIssue(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  async function apply() {
    if (!review || busy || blocked) return
    setBusy(true)
    setIssue(undefined)
    try {
      const current = useGameDataStore.getState()
      if (
        current.gameData !== review.basis ||
        current.homebrewLibrary?.revision !== review.revision
      )
        throw new Error('Game Data changed. Check the playtest source again.')
      await current.changePlaytest(review.basis, review.snapshot)
      toast.success(review.snapshot ? 'Playtest Data applied.' : 'Custom playtest source removed.')
      setReview(undefined)
      setEditing(false)
      setCandidate(undefined)
      setFolder('')
      setUrl('')
      usePlaytestRefreshStore.getState().dismiss()
    } catch (error) {
      setIssue(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  async function checkForUpdates() {
    if (installed?.folder) {
      editSource()
      await stageFolder()
      return
    }
    const outcome = await refresh.check()
    if (outcome === 'current') toast.success('Playtest Data is up to date.')
  }

  return (
    <Section
      aria-label="Playtest Data"
      data-playtest-settings
      tabIndex={-1}
      title="Playtest Data"
      description={
        import.meta.env.BUNDLED_PLAYTEST
          ? 'Enable available playtest sources for your character in Rules.'
          : 'Add the 5etools Prerelease repository, then enable its sources in Rules.'
      }
    >
      <div className="space-y-4">
        {installed && !showEditor ? (
          <CatalogSourceSummary
            type={installed.remote ? 'remote' : 'local'}
            title={installed.remote ? 'Online Playtest Data' : 'Playtest Data on This Computer'}
            status={error ? 'Configured' : 'Active'}
            rows={[
              ['Location', installed.remote?.url ?? installed.folder],
              ['Last Updated', formatCatalogDate(installed.updatedAt)],
              [
                'Last Checked',
                formatCatalogDate(
                  checkedAt ?? (installed.remote ? installed.updatedAt : undefined),
                ),
              ],
              [
                'Snapshot',
                installed.remote?.revision?.slice(0, 12) ?? installed.fingerprint?.slice(0, 12),
              ],
            ]}
          />
        ) : showEditor ? (
          <CatalogSourceTabs
            value={type}
            disabled={busy}
            onChange={(next) => {
              clearPreview()
              setType(next)
            }}
          >
            <TabsContent value="remote" className="mt-4 space-y-2">
              <Label htmlFor={urlId}>Web Address</Label>
              <Input
                id={urlId}
                type="url"
                maxLength={2048}
                placeholder="https://github.com/TheGiddyLimit/unearthed-arcana"
                value={url}
                onChange={(event) => {
                  clearPreview()
                  setUrl(event.target.value)
                }}
                onBlur={() => {
                  const parsed = parseRemoteDataSourceUrl(url, 'root')
                  if (url.trim() && parsed.kind === 'invalid') setIssue(parsed.error)
                }}
              />
            </TabsContent>
            <TabsContent value="local" className="mt-4 space-y-2">
              <Label htmlFor={folderId}>Folder</Label>
              <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                <Input
                  id={folderId}
                  value={folder}
                  placeholder="Browse for a folder"
                  readOnly
                  className="min-w-0 flex-1"
                />
                <Button
                  variant="outline"
                  onClick={() => void stageFolder()}
                  disabled={!hasPlaytestFolderReader() || blocked || busy}
                >
                  <FolderOpen className="size-4" aria-hidden />
                  {busy ? 'Checking folder…' : 'Browse folders'}
                </Button>
              </div>
            </TabsContent>
          </CatalogSourceTabs>
        ) : (
          <CatalogSourceSummary
            type="bundled"
            title={
              usingIncluded
                ? 'Included Playtest Data'
                : sources.length
                  ? 'Playtest Data from Game Data'
                  : 'No Playtest Source'
            }
            status={
              sources.some(({ hasCharacterOptions }) => hasCharacterOptions !== false)
                ? 'Active'
                : usingIncluded
                  ? 'Configured'
                  : 'Not configured'
            }
            rows={
              usingIncluded
                ? [['Location', 'Included with Tavern Born']]
                : sources.length
                  ? [['Location', 'Game Data']]
                  : [
                      ['Location', 'No source configured'],
                      ['Last Updated', 'Not yet'],
                      ['Last Checked', 'Not yet'],
                    ]
            }
          />
        )}
        <div
          aria-live="polite"
          className={validating || compatible || visibleIssue ? 'text-sm' : 'sr-only'}
        >
          {validating && <p className="text-muted-foreground">Checking compatibility…</p>}
          {!validating && compatible && (
            <p className="flex items-center gap-2 text-success">
              <CheckCircle className="size-4" aria-hidden />
              {unchanged ? 'Playtest Data is up to date.' : 'Compatible playtest data found.'}
            </p>
          )}
          {visibleIssue && (
            <p role="alert" className="flex items-start gap-2 text-destructive">
              <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              {visibleIssue}
            </p>
          )}
        </div>
        {!showEditor && refresh.pending && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-workspace-pane p-3">
            <p className="text-sm">A Playtest Data update is ready to review.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" size="sm" onClick={() => refresh.dismiss(true)}>
                Dismiss
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={blocked}
                onClick={() => showReview(refresh.pending)}
              >
                Review update
              </Button>
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {showEditor ? (
            <>
              {installed && (
                <Button
                  variant="outline"
                  className="mr-auto border-warning/50"
                  disabled={blocked || busy}
                  onClick={() => void prepareRemoval()}
                >
                  Remove playtest data
                </Button>
              )}
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  clearPreview()
                  setEditing(false)
                }}
              >
                Cancel
              </Button>
              {type === 'remote' &&
                issue &&
                parseRemoteDataSourceUrl(url, 'root').kind !== 'invalid' && (
                  <Button
                    variant="outline"
                    disabled={blocked || validating}
                    onClick={() => {
                      clearPreview()
                      setAttempt(attempt + 1)
                    }}
                  >
                    Check source again
                  </Button>
                )}
              <Button
                variant="outline"
                className={
                  compatible && !unchanged
                    ? 'border-success bg-success text-success-foreground hover:bg-success/90'
                    : ''
                }
                disabled={!compatible || unchanged || blocked || busy || validating}
                onClick={() => showReview(compatible)}
              >
                <Database className="size-4" aria-hidden />
                {installed ? 'Use this source' : 'Add playtest data'}
              </Button>
            </>
          ) : (
            <>
              {installed?.remote && (
                <CatalogAutoCheck
                  label="Check automatically for Playtest Data updates"
                  checked={auto}
                  onCheckedChange={setAuto}
                />
              )}
              <Button
                variant="outline"
                disabled={blocked || !data || refresh.checking}
                onClick={editSource}
              >
                <ArrowsLeftRight className="size-4" aria-hidden />
                {installed || usingIncluded || sources.length
                  ? 'Change playtest data'
                  : 'Add playtest data'}
              </Button>
              {installed && (
                <Button
                  variant="outline"
                  disabled={blocked || refresh.checking || !!refresh.pending}
                  onClick={() => void checkForUpdates()}
                >
                  <ArrowClockwise
                    className={refresh.checking ? 'size-4 motion-safe:animate-spin' : 'size-4'}
                    aria-hidden
                  />
                  {refresh.checking
                    ? 'Checking for updates…'
                    : installed.folder
                      ? 'Check folder for updates'
                      : 'Check for updates'}
                </Button>
              )}
            </>
          )}
        </div>
        {!showEditor && sources.length > 0 && (
          <details className="border-t border-border pt-3 text-sm">
            <summary className="cursor-pointer font-medium">
              Available playtest sources ({sources.length})
            </summary>
            <ul className="mt-2 space-y-1 text-muted-foreground">
              {sources.map(({ abbreviation, name }) => (
                <li key={abbreviation}>{name}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
      <Dialog
        open={!!review}
        onOpenChange={(open) => {
          if (!open && !busy) setReview(undefined)
        }}
      >
        {review && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {review.snapshot ? 'Review Playtest Data' : 'Remove Playtest Data'}
              </DialogTitle>
              <DialogDescription>
                {review.snapshot
                  ? 'This source supplies the supported Artificer and Horror Subclasses packages. Companion setup remains unavailable for the UA Reanimator.'
                  : 'The app will use the remaining playtest sources. Saved character references are kept.'}
              </DialogDescription>
            </DialogHeader>
            <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
              {review.result.sources
                .filter(({ group }) => group === 'playtest')
                .map((source) => (
                  <li key={source.abbreviation}>{source.name}</li>
                ))}
            </ul>
            {withdrawn.length > 0 && (
              <p className="text-sm">
                Unavailable after applying: {withdrawn.map(({ name }) => name).join(', ')}
              </p>
            )}
            {hasSavedCharacters &&
              (affected ? (
                <p role="status" className="text-sm">
                  {affected.length
                    ? `Saved characters losing access to content: ${affected.join(', ')}`
                    : 'No checked saved character loses access to content.'}
                </p>
              ) : (
                <div>
                  <Button variant="outline" onClick={checkSavedCharacters}>
                    Check saved characters
                  </Button>
                </div>
              ))}
            {issue && (
              <p role="alert" className="text-sm text-destructive">
                {issue}
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setReview(undefined)}>
                Cancel
              </Button>
              <Button disabled={busy || blocked} onClick={() => void apply()}>
                {review.snapshot ? 'Apply Playtest Data' : 'Remove Playtest Data'}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </Section>
  )
}
