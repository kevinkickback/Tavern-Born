import { useEffect } from 'react'
import { WorkspaceBody, WorkspacePage } from '@/components/workspace'
import { createProgressiveChunk } from '@/hooks/ui/createProgressiveChunk'
import { useCharacterStore } from '@/store/characterStore'
import { OverviewSectionsPlaceholder } from './OverviewSkeleton'
import { useOverviewSections } from './overviewChunks'

const useOverviewPage = createProgressiveChunk(() => import('./OverviewPage'))

export function OverviewRoute() {
  useEffect(() => {
    // Start both independent downloads together instead of waiting for the summary to mount.
    void useOverviewSections.preload().catch(() => {})
  }, [])
  const hasPortrait = useCharacterStore((state) => !!state.activeCharacter?.portrait)
  const page = useOverviewPage()
  if (page && 'module' in page) return <page.module.BuildOverviewPage />

  return (
    <WorkspacePage>
      <WorkspaceBody className="p-4 [scrollbar-gutter:stable_both-edges]">
        <div className="@container mx-auto w-full max-w-7xl">
          <div className="grid min-w-0 gap-4 pb-4">
            {page ? (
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
