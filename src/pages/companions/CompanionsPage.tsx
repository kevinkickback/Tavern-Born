import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { type CompactPane, SplitPane } from '@/components/ui/SplitPane'
import {
  WorkspaceBody,
  WorkspaceDetailContent,
  WorkspacePage,
  WorkspacePaneHeader,
} from '@/components/workspace'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getCalculatedCompanionRoster, needsCompanionSetup } from '@/lib/character/companionDetails'
import { getCharacterCompanionStats } from '@/lib/character/companionStats'
import {
  getManualCompanionRiderSize,
  getManualMountWarning,
} from '@/lib/character/manualCompanionAdvice'
import { COMPANIONS_PATH, companionDetailsPath } from '@/lib/navigation/companionNavigation'
import { cn } from '@/lib/utils'
import { useEditingCharacter } from '@/store/characterEditingContext'
import type { Character } from '@/types/character'
import { CompanionDetail } from './CompanionDetail'
import { CompanionRoster } from './CompanionRoster'
import './companions.css'

export function CompanionsPage() {
  const character = useEditingCharacter()
  const calculation = useCharacterCalculationContext(character)
  if (!character || !calculation) return null

  return <CompanionWorkspace key={character.id} character={character} calculation={calculation} />
}

function CompanionWorkspace({
  character,
  calculation,
}: {
  character: Character
  calculation: CharacterCalculationContext
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const [search] = useSearchParams()
  const [compactPane, setCompactPane] = useState<CompactPane>('left')
  const [collapsedPane, setCollapsedPane] = useState<CompactPane>()
  const addButton = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const handledSetup = useRef<string>(undefined)
  const rosterSelection = useRef<{ id: string; trigger: HTMLButtonElement }>(null)
  const rows = useMemo(
    () => getCalculatedCompanionRoster(calculation, character).managed,
    [calculation, character],
  )
  const requested =
    search.get('character') === character.id
      ? rows.find((row) => row.id === search.get('companion'))
      : undefined
  const requestId = requested?.id
  const setupRequest =
    requestId && search.get('setup') === '1'
      ? {
          id: requestId,
          claim: () => {
            if (handledSetup.current === location.key) return false
            handledSetup.current = location.key
            return true
          },
        }
      : undefined
  const openingSetup = !!setupRequest
  const fromRoster = location.state?.companionPicker === true
  useLayoutEffect(() => {
    if (!requestId || fromRoster) return
    if (openingSetup) {
      setCompactPane('left')
      setCollapsedPane((pane) => (pane === 'left' ? undefined : pane))
      return
    }
    setCompactPane('right')
    setCollapsedPane((pane) => (pane === 'right' ? undefined : pane))
    const frame = requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [requestId, fromRoster, openingSetup])
  useLayoutEffect(() => {
    const selection = rosterSelection.current
    if (
      !selection ||
      requestId !== selection.id ||
      location.state?.companionPicker !== true ||
      compactPane !== 'right'
    ) {
      return
    }
    rosterSelection.current = null
    if (!selection.trigger.getClientRects().length) heading.current?.focus()
  }, [requestId, location, compactPane])

  const companion = requested ?? rows.find((row) => !needsCompanionSetup(row))
  const stats =
    companion && getCharacterCompanionStats(companion, calculation, { hideSourceRules: true })

  function selectCompanion(id: string) {
    navigate(companionDetailsPath(character.id, id), {
      replace: true,
      state: { companionPicker: true },
    })
  }

  function showDetails(id: string, trigger: HTMLButtonElement) {
    rosterSelection.current = { id, trigger }
    selectCompanion(id)
    setCompactPane('right')
    setCollapsedPane((pane) => (pane === 'right' ? undefined : pane))
  }

  function selectNewCompanion(id: string, focusAdd = false) {
    selectCompanion(id)
    setCompactPane('left')
    if (focusAdd) requestAnimationFrame(() => addButton.current?.focus())
  }

  function onCompanionRemoved(id: string) {
    if (companion?.id === id) navigate(COMPANIONS_PATH, { replace: true })
    requestAnimationFrame(() => addButton.current?.focus())
  }

  return (
    <WorkspacePage className="p-3">
      <h1 className="sr-only">Companions</h1>
      <WorkspaceBody className="flex overflow-hidden">
        <SplitPane
          leftCollapsed={collapsedPane === 'left'}
          rightCollapsed={collapsedPane === 'right'}
          onLeftCollapsedChange={(collapsed) => setCollapsedPane(collapsed ? 'left' : undefined)}
          onRightCollapsedChange={(collapsed) => setCollapsedPane(collapsed ? 'right' : undefined)}
          compactPane={compactPane}
          onCompactPaneChange={setCompactPane}
          compactLeftLabel="Roster"
          compactRightLabel="Details"
          leftCollapseLabel="roster"
          left={
            <div className="@container flex h-full min-h-0 flex-col">
              <WorkspacePaneHeader
                title="Roster"
                className={cn(collapsedPane === 'right' && '@min-[840px]:pr-20')}
              />
              <div className="min-h-0 flex-1 overflow-y-auto">
                <CompanionRoster
                  character={character}
                  calculation={calculation}
                  companions={rows}
                  selectedId={companion?.id}
                  setupRequest={setupRequest}
                  addButton={addButton}
                  onSelect={showDetails}
                  onCreated={selectNewCompanion}
                  onRemoved={onCompanionRemoved}
                />
              </div>
            </div>
          }
          right={
            <>
              <WorkspacePaneHeader title="Companion details" />
              <div className="min-h-0 flex-1 overflow-auto">
                <WorkspaceDetailContent>
                  {companion && stats ? (
                    <CompanionDetail
                      key={companion.id}
                      companion={companion}
                      stats={stats}
                      mountWarning={
                        companion.kind === 'manual'
                          ? getManualMountWarning(
                              companion.custom,
                              getManualCompanionRiderSize(calculation),
                            )
                          : undefined
                      }
                      headingRef={heading}
                      linkSources
                    />
                  ) : (
                    <p className="text-muted-foreground">No companion selected.</p>
                  )}
                </WorkspaceDetailContent>
              </div>
            </>
          }
        />
      </WorkspaceBody>
    </WorkspacePage>
  )
}
