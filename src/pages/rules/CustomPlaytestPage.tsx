import { Link, Navigate } from 'react-router-dom'
import { PlaytestPanel } from '@/components/settings/PlaytestPanel'
import { WorkspaceBody, WorkspacePage, WorkspacePaneHeader } from '@/components/workspace'
import { useGameDataStore } from '@/store/gameDataStore'

export function CustomPlaytestPage() {
  const library = useGameDataStore((state) => state.homebrewLibrary)
  if (library && !library.playtest) return <Navigate to="/sources" replace />

  return (
    <WorkspacePage>
      <WorkspacePaneHeader title="Unearthed Arcana">
        <Link className="ml-auto text-sm text-primary underline underline-offset-2" to="/sources">
          Back to Official Sources
        </Link>
      </WorkspacePaneHeader>
      <WorkspaceBody>
        <div className="mx-auto w-full max-w-4xl px-6 py-5">
          {library ? <PlaytestPanel /> : <p role="status">Loading Playtest Data…</p>}
        </div>
      </WorkspaceBody>
    </WorkspacePage>
  )
}
