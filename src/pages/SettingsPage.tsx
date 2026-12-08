import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { AboutPanel } from '@/components/settings/AboutPanel'
import { AppearancePanel } from '@/components/settings/AppearancePanel'
import { DataSourceConfigurator } from '@/components/settings/DataSourceConfigurator'
import { GeneralPanel, type GeneralPanelProps } from '@/components/settings/GeneralPanel'
import { WorkspaceBody, WorkspacePage } from '@/components/workspace'
import { getSettingsSection } from '@/lib/navigation/settingsNavigation'

export function SettingsPage({ pendingUpdate, deferredUpdateNotice }: GeneralPanelProps) {
  const location = useLocation()
  const activePanel = getSettingsSection(location.search)
  const dataRegion = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (activePanel.id === 'data' && location.hash === '#game-data-update') {
      const target = document.getElementById('game-data-update') ?? dataRegion.current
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
        tabIndex={activePanel.id === 'data' ? -1 : undefined}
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
          {activePanel.id === 'about' && <AboutPanel />}
        </div>
      </WorkspaceBody>
    </WorkspacePage>
  )
}
