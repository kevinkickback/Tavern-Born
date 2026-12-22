import { BookOpen, Books, Flask } from '@phosphor-icons/react'
import * as TabsPrimitive from '@radix-ui/react-tabs'
import { useSearchParams } from 'react-router-dom'
import { Tabs } from '@/components/ui/tabs'
import { WorkspaceBody, WorkspacePage } from '@/components/workspace'
import { getReadinessFocus } from '@/lib/navigation/readinessFocus'
import { SourcesPanel } from '@/pages/rules/SourcesPanel'

const SOURCE_TABS = [
  { value: 'sources', label: 'Official Sources', icon: Books },
  { value: 'playtest', label: 'Playtest', icon: Flask },
  { value: 'homebrew', label: 'Homebrew', icon: BookOpen },
] as const

export function SourcesPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const focus = getReadinessFocus(searchParams)
  const requestedView = searchParams.get('view')
  const view =
    requestedView === 'playtest' || requestedView === 'homebrew' ? requestedView : 'sources'

  return (
    <WorkspacePage>
      <WorkspaceBody className="flex flex-col overflow-hidden">
        <Tabs
          value={view}
          onValueChange={(value) => {
            const next = new URLSearchParams(searchParams)
            next.delete('attention')
            if (value === 'sources') next.delete('view')
            else next.set('view', value)
            setSearchParams(next, { replace: true })
          }}
          className="min-h-0 flex-1 gap-0"
        >
          <SourcesPanel
            readinessFocus={focus}
            view={view}
            navigation={
              <div className="h-full min-w-0 flex-1 overflow-x-auto">
                <TabsPrimitive.List
                  aria-label="Additional Content"
                  className="inline-flex h-full min-w-max items-stretch gap-5"
                >
                  {SOURCE_TABS.map(({ value, label, icon: Icon }) => (
                    <TabsPrimitive.Trigger
                      key={value}
                      value={value}
                      className="relative flex h-full cursor-pointer items-center gap-2 border-b-2 border-transparent px-1 text-xs font-semibold text-muted-foreground transition-colors hover:border-border hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-foreground"
                    >
                      <Icon
                        className={
                          view === value ? 'size-4 shrink-0 text-primary' : 'size-4 shrink-0'
                        }
                        weight={view === value ? 'fill' : 'regular'}
                      />
                      {label}
                    </TabsPrimitive.Trigger>
                  ))}
                </TabsPrimitive.List>
              </div>
            }
          />
        </Tabs>
      </WorkspaceBody>
    </WorkspacePage>
  )
}
