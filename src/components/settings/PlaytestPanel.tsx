import { useState } from 'react'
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
import { Section } from '@/components/workspace'
import {
  discardLocalCatalogGrant,
  hasPlaytestFolderReader,
  pickLocalCatalogFolder,
} from '@/lib/5etools/localCatalogAccess'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { GameData } from '@/types/5etools'
import type { PlaytestSnapshot } from '@/types/playtest'

type Review = { basis: GameData; snapshot?: PlaytestSnapshot; result: GameData }

export function PlaytestPanel() {
  const data = useGameDataStore((state) => state.gameData)
  const installed = useGameDataStore((state) => state.homebrewLibrary?.playtest)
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
  const [busy, setBusy] = useState(false)
  const [review, setReview] = useState<Review>()
  const [issue, setIssue] = useState<string>()
  const sources = data?.sources.filter((source) => source.group === 'playtest') ?? []
  const withdrawn =
    review?.basis.sources.filter(
      (source) =>
        source.group === 'playtest' &&
        !review.result.sources.some(
          (next) => next.abbreviation === source.abbreviation && next.hasCharacterOptions !== false,
        ),
    ) ?? []
  const affected = withdrawn.length
    ? useCharacterStore
        .getState()
        .characters.filter((character) =>
          character.classProgression.some((entry) =>
            withdrawn.some(
              ({ abbreviation }) =>
                entry.source?.toUpperCase() === abbreviation ||
                entry.subclassSource?.toUpperCase() === abbreviation,
            ),
          ),
        )
    : []

  async function reviewChange(remove: boolean) {
    if (!data || blocked || busy) return
    setBusy(true)
    setIssue(undefined)
    let grant: string | undefined
    try {
      let snapshot: PlaytestSnapshot | undefined
      if (!remove) {
        const selection = await pickLocalCatalogFolder()
        if (!selection) return
        grant = selection.grant
        const { previewPlaytestFolder } = await import('@/lib/5etools/playtestCatalog')
        snapshot = await previewPlaytestFolder(selection)
        if (
          snapshot.folder === installed?.folder &&
          snapshot.fingerprint === installed?.fingerprint
        ) {
          toast.success('The Playtest Data snapshot is up to date.')
          return
        }
      }
      const result = await useGameDataStore.getState().previewPlaytest(data, snapshot)
      setReview({ basis: data, snapshot, result })
    } catch (error) {
      setIssue(error instanceof Error ? error.message : 'Could not read the playtest folder.')
    } finally {
      discardLocalCatalogGrant(grant)
      setBusy(false)
    }
  }

  async function apply() {
    if (!review || busy) return
    setBusy(true)
    setIssue(undefined)
    try {
      await useGameDataStore.getState().changePlaytest(review.basis, review.snapshot)
      toast.success(review.snapshot ? 'Playtest Data applied.' : 'Playtest folder removed.')
      setReview(undefined)
    } catch (error) {
      setIssue(error instanceof Error ? error.message : 'Could not apply the Playtest Data change.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section
      aria-label="Playtest Data"
      data-playtest-settings
      tabIndex={-1}
      title="Playtest Data"
      description="Add the 5etools Prerelease folder, then enable its sources on each character in Rules."
    >
      <div className="space-y-3">
        {installed && (
          <p className="break-all text-sm text-muted-foreground">
            {installed.folder}
            {installed.fingerprint && ` · Snapshot ${installed.fingerprint.slice(0, 12)}`}
          </p>
        )}
        {!installed && sources.length > 0 && (
          <p className="text-sm text-muted-foreground">Provided by Game Data</p>
        )}
        {sources.length > 0 && (
          <ul className="space-y-1 text-sm">
            {sources.map((source) => (
              <li key={source.abbreviation}>{source.name}</li>
            ))}
          </ul>
        )}
        {!review && (issue || error) && (
          <p role="alert" className="text-sm text-destructive">
            {issue ?? error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!hasPlaytestFolderReader() || blocked || busy || !data}
            onClick={() => void reviewChange(false)}
          >
            {installed ? 'Check or Replace Playtest Folder' : 'Add Playtest Folder'}
          </Button>
          {installed && (
            <Button
              variant="ghost"
              disabled={blocked || busy}
              onClick={() => void reviewChange(true)}
            >
              Remove Playtest Folder
            </Button>
          )}
        </div>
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
                {review.snapshot ? 'Review Playtest Data' : 'Remove Playtest Folder'}
              </DialogTitle>
              <DialogDescription>
                {review.snapshot
                  ? 'This release supports the Artificer and Horror Subclasses playtest packages. Companion setup remains unavailable for the UA Reanimator.'
                  : 'Sources supplied only by this folder may become unavailable. Saved character references are kept.'}
              </DialogDescription>
            </DialogHeader>
            <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
              {review.result.sources
                .filter((source) => source.group === 'playtest')
                .map((source) => (
                  <li key={source.abbreviation}>{source.name}</li>
                ))}
            </ul>
            {withdrawn.length > 0 && (
              <p className="text-sm">
                Unavailable after applying: {withdrawn.map(({ name }) => name).join(', ')}
              </p>
            )}
            {affected.length > 0 && (
              <p className="text-sm">
                Affected characters: {affected.map(({ name }) => name).join(', ')}
              </p>
            )}
            {issue && (
              <p role="alert" className="text-sm text-destructive">
                {issue}
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setReview(undefined)}>
                Cancel
              </Button>
              <Button disabled={busy} onClick={() => void apply()}>
                {review.snapshot ? 'Apply Playtest Data' : 'Remove Playtest Folder'}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </Section>
  )
}
