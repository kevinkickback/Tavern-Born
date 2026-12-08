import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { AboutPanel } from '@/components/settings/AboutPanel'
import { AppearancePanel } from '@/components/settings/AppearancePanel'
import { DataSourceConfigurator } from '@/components/settings/DataSourceConfigurator'
import { GeneralPanel, type GeneralPanelProps } from '@/components/settings/GeneralPanel'
import { KeyboardShortcutsPanel } from '@/components/settings/KeyboardShortcutsPanel'
import { WorkspaceBody, WorkspacePage } from '@/components/workspace'
import { getSettingsSection } from '@/lib/navigation/settingsNavigation'

export function SettingsPage({ pendingUpdate, deferredUpdateNotice }: GeneralPanelProps) {
  const location = useLocation()
  const activePanel = getSettingsSection(location.search)
  const isShortcuts = activePanel.id === 'shortcuts'

  useEffect(() => {
    if (location.hash === '#game-data-update') {
      document.getElementById('game-data-update')?.focus()
    }
  }, [location])

  return (
    <WorkspacePage>
      <WorkspaceBody
        key={activePanel.id}
        role="region"
        aria-label={activePanel.label}
        tabIndex={isShortcuts ? 0 : undefined}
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
          {activePanel.id === 'data' && <DataSourceConfigurator />}
          {isShortcuts && <KeyboardShortcutsPanel />}
          {activePanel.id === 'about' && <AboutPanel />}
        </div>
      </WorkspaceBody>
    </WorkspacePage>
  )
}
