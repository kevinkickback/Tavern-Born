import { WorkspaceBody, WorkspacePage } from '@/components/workspace'
import { useCharacterStore } from '@/store/characterStore'
import { createOverviewChunk } from './createOverviewChunk'
import { OverviewSectionsPlaceholder } from './OverviewSkeleton'

const useOverviewPage = createOverviewChunk(() => import('./OverviewPage'))

export function OverviewRoute() {
  const hasPortrait = useCharacterStore((state) => !!state.activeCharacter?.portrait)
  const page = useOverviewPage()
  if (page && page !== 'unavailable') return <page.BuildOverviewPage />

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
