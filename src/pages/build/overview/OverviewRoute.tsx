import { startTransition, useEffect, useState } from 'react'
import { WorkspaceBody, WorkspacePage } from '@/components/workspace'
import { useCharacterStore } from '@/store/characterStore'
import { OverviewSectionsPlaceholder } from './OverviewSkeleton'

type OverviewPageModule = typeof import('./OverviewPage')
let loadedPage: OverviewPageModule | undefined

export function OverviewRoute() {
  const hasPortrait = useCharacterStore((state) => !!state.activeCharacter?.portrait)
  const [page, setPage] = useState<OverviewPageModule | 'unavailable' | undefined>(loadedPage)

  useEffect(() => {
    if (page) return
    let detached = false
    void import('./OverviewPage').then(
      (module) => {
        loadedPage = module
        if (!detached) startTransition(() => setPage(module))
      },
      () => {
        if (!detached) setPage('unavailable')
      },
    )
    return () => {
      detached = true
    }
  }, [page])

  if (page && page !== 'unavailable') {
    const { BuildOverviewPage } = page
    return <BuildOverviewPage />
  }

  return (
    <WorkspacePage>
      <WorkspaceBody className="bg-workspace-pane p-4 [scrollbar-gutter:stable_both-edges]">
        <div className="@container mx-auto w-full max-w-7xl">
          <div className="grid min-w-0 gap-4 pb-4">
            {page === 'unavailable' ? (
              <p
                role="alert"
                className="rounded-lg border border-border px-4 py-3 text-muted-foreground"
              >
                Character overview couldn’t load.
              </p>
            ) : (
              <OverviewSectionsPlaceholder fullPage hasPortrait={hasPortrait} />
            )}
          </div>
        </div>
      </WorkspaceBody>
    </WorkspacePage>
  )
}
