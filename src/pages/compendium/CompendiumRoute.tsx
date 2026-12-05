import { useLayoutEffect } from 'react'
import { Button } from '@/components/ui/button'
import {
  MasterDetail,
  WorkspaceBody,
  WorkspacePage,
  WorkspacePaneHeader,
  WorkspaceToolbar,
} from '@/components/workspace'
import { createProgressiveChunk } from '@/hooks/ui/createProgressiveChunk'
import { useCharacterStore } from '@/store/characterStore'
import type { GameData } from '@/types/5etools'

const RESULT_WIDTHS = ['w-24', 'w-40', 'w-32', 'w-28', 'w-20', 'w-48']

const useCompendiumPage = createProgressiveChunk(() => import('./CompendiumPage'))

export async function preloadCompendium(getCurrentCatalog: () => GameData | null) {
  const { module } = await useCompendiumPage.preload()
  const catalog = getCurrentCatalog()
  if (catalog) module.getCachedCompendiumEntries(catalog)
}

export function CompendiumRoute({ onReady }: { onReady: (ready: boolean) => void }) {
  const page = useCompendiumPage()
  useLayoutEffect(() => {
    if (page) onReady(true)
  }, [onReady, page])
  if (!page) return <CompendiumSkeleton />
  if ('error' in page) return <CompendiumUnavailable />
  return <page.module.CompendiumPage />
}

function CompendiumUnavailable() {
  const hasUnsavedChanges = useCharacterStore((state) => state.hasUnsavedChanges())
  const reload = () => {
    if (!useCharacterStore.getState().hasUnsavedChanges()) window.location.reload()
  }
  return (
    <WorkspacePage>
      <WorkspaceBody className="space-y-3 p-4">
        <div role="alert">
          <h2 className="font-semibold">Compendium couldn’t load</h2>
          {hasUnsavedChanges && <p>Save your character before reloading.</p>}
        </div>
        <Button variant="outline" onClick={reload} disabled={hasUnsavedChanges}>
          Reload app
        </Button>
      </WorkspaceBody>
    </WorkspacePage>
  )
}

function CompendiumSkeleton() {
  return (
    <>
      <WorkspacePage aria-hidden="true" data-testid="compendium-skeleton">
        <WorkspaceToolbar className="h-11 gap-3 border-border-subtle">
          <div className="h-9 min-w-0 flex-1 rounded-md border border-border-strong bg-workspace-pane px-3">
            <div className="mt-3 h-2.5 w-1/2 max-w-64 rounded-full bg-muted" />
          </div>
          <div className="h-9 w-32 rounded-md bg-muted" />
        </WorkspaceToolbar>
        <WorkspaceBody className="overflow-hidden p-3">
          <MasterDetail
            className="gap-3 overflow-visible"
            masterWidth="clamp(21rem, 36vw, 28rem)"
            masterClassName="overflow-hidden rounded-lg border border-border bg-workspace-pane"
            detailClassName="overflow-hidden rounded-lg border border-border bg-workspace-detail"
            master={
              <>
                <WorkspacePaneHeader title="Results" />
                <div className="divide-y divide-border">
                  {RESULT_WIDTHS.map((width) => (
                    <div key={width} className="flex items-start justify-between gap-3 px-3 py-2">
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className={`h-3 max-w-full rounded-full bg-muted ${width}`} />
                        <div className="h-2.5 w-2/3 rounded-full bg-muted" />
                      </div>
                      <div className="h-2.5 w-10 shrink-0 rounded-full bg-muted" />
                    </div>
                  ))}
                </div>
              </>
            }
            detail={
              <>
                <WorkspacePaneHeader title="Entry details" />
                <div className="mx-auto max-w-3xl space-y-3 p-4 lg:p-6">
                  <div className="h-5 w-40 rounded bg-muted" />
                  <div className="h-2.5 w-2/3 rounded-full bg-muted" />
                  <div className="h-2.5 w-3/5 rounded-full bg-muted" />
                </div>
              </>
            }
          />
        </WorkspaceBody>
      </WorkspacePage>
      <span role="status" className="sr-only">
        Loading Compendium…
      </span>
    </>
  )
}
