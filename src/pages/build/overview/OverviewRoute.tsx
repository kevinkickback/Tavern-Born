import { WorkspaceBody, WorkspacePage } from '@/components/workspace'
import { createProgressiveChunk } from '@/hooks/ui/createProgressiveChunk'
import { useCharacterStore } from '@/store/characterStore'
import { OverviewSectionsPlaceholder } from './OverviewSkeleton'

const useOverviewPage = createProgressiveChunk(() => import('./OverviewPage'))

export function OverviewRoute() {
  const hasPortrait = useCharacterStore((state) => !!state.activeCharacter?.portrait)
  const page = useOverviewPage()
  if (page && 'module' in page) return <page.module.BuildOverviewPage />

  return (
    <WorkspacePage>
      <WorkspaceBody className="bg-workspace-pane p-4 [scrollbar-gutter:stable_both-edges]">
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
