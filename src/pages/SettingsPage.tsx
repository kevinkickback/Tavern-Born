import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { AboutPanel } from '@/components/settings/AboutPanel'
import { AppearancePanel } from '@/components/settings/AppearancePanel'
import { DataSourceConfigurator } from '@/components/settings/DataSourceConfigurator'
import { GeneralPanel, type GeneralPanelProps } from '@/components/settings/GeneralPanel'
import { HomebrewPanel } from '@/components/settings/HomebrewPanel'
import { KeyboardShortcutsPanel } from '@/components/settings/KeyboardShortcutsPanel'
import { PlaytestPanel } from '@/components/settings/PlaytestPanel'
import { WorkspaceBody, WorkspacePage } from '@/components/workspace'
import { getSettingsSection } from '@/lib/navigation/settingsNavigation'

export function SettingsPage({ pendingUpdate, deferredUpdateNotice }: GeneralPanelProps) {
  const location = useLocation()
  const activePanel = getSettingsSection(location.search)
  const dataRegion = useRef<HTMLDivElement>(null)
  const isShortcuts = activePanel.id === 'shortcuts'

  useEffect(() => {
    if (
      activePanel.id === 'data' &&
      ['#game-data-update', '#playtest-data'].includes(location.hash)
    ) {
      const target =
        (location.hash === '#playtest-data'
          ? dataRegion.current?.querySelector<HTMLElement>('[data-playtest-settings]')
          : document.getElementById('game-data-update')) ?? dataRegion.current
      target?.focus()
    }
  }, [activePanel.id, location])

  return (
    <WorkspacePage>
      <WorkspaceBody
        key={activePanel.id}
        role="region"
        aria-label={activePanel.label}
        ref={activePanel.id === 'data' ? dataRegion : undefined}
        tabIndex={isShortcuts ? 0 : activePanel.id === 'data' ? -1 : undefined}
        className={
          isShortcuts
            ? 'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary'
            : undefined
        }
      >
        <div className="mx-auto w-full max-w-4xl px-6 py-5">
          {activePanel.id === 'general' && (
            <GeneralPanel
              pendingUpdate={pendingUpdate}
              deferredUpdateNotice={deferredUpdateNotice}
            />
          )}
          {activePanel.id === 'appearance' && <AppearancePanel />}
          {activePanel.id === 'data' && (
            <div className="space-y-6 divide-y-2 divide-border">
              <DataSourceConfigurator />
              <div className="pt-4">
                <PlaytestPanel />
              </div>
              <div className="pt-4">
                <HomebrewPanel />
              </div>
            </div>
          )}
          {isShortcuts && <KeyboardShortcutsPanel />}
          {activePanel.id === 'about' && <AboutPanel />}
        </div>
      </WorkspaceBody>
    </WorkspacePage>
  )
}
