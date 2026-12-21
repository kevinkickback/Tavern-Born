import { useSearchParams } from 'react-router-dom'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { WorkspaceBody, WorkspacePage } from '@/components/workspace'
import { getReadinessFocus } from '@/lib/navigation/readinessFocus'
import { SourcesPanel } from '@/pages/rules/SourcesPanel'

export function SourcesPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const focus = getReadinessFocus(searchParams)
  const view = !focus && searchParams.get('view') === 'homebrew' ? 'homebrew' : 'sources'

  return (
    <WorkspacePage>
      <WorkspaceBody className="flex flex-col overflow-hidden">
        <Tabs
          value={view}
          onValueChange={(value) => {
            const next = new URLSearchParams(searchParams)
            if (value === 'homebrew') setSearchParams({ view: value }, { replace: true })
            else {
              next.delete('view')
              setSearchParams(next, { replace: true })
            }
          }}
          className="min-h-0 flex-1 gap-0"
        >
          <SourcesPanel
            readinessFocus={focus}
            view={view}
            navigation={
              <TabsList
                aria-label="Additional Content"
                variant="underline"
                className="shrink-0 px-4"
              >
                <TabsTrigger value="sources">Sources</TabsTrigger>
                <TabsTrigger value="homebrew">Homebrew</TabsTrigger>
              </TabsList>
            }
          />
        </Tabs>
      </WorkspaceBody>
    </WorkspacePage>
  )
}
