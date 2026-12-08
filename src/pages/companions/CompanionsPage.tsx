import {
  BookOpenText,
  IdentificationCard,
  PawPrint,
  SlidersHorizontal,
} from '@phosphor-icons/react'
import { type Ref, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { GameContent } from '@/components/editor/GameContent'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ScrollableTabStrip } from '@/components/ui/ScrollableTabStrip'
import { type CompactPane, SplitPane } from '@/components/ui/SplitPane'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  WorkspaceBody,
  WorkspaceDetailContent,
  WorkspacePage,
  WorkspacePaneHeader,
} from '@/components/workspace'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { hasCurrentCharacterSourceContext } from '@/lib/character/characterSourceContext'
import {
  getCharacterCompanionRoster,
  getCompanionRows,
  updateCompanionDetails,
} from '@/lib/character/companionDetails'
import {
  formatCompanionRuleEntry,
  getCharacterCompanionStats,
  getCompanionStatFacts,
} from '@/lib/character/companionStats'
import { COMPANIONS_PATH, companionDetailsPath } from '@/lib/navigation/companionNavigation'
import { withStableContentKeys } from '@/lib/renderer/stableContentKeys'
import {
  COMPANION_NAME_MAX_LENGTH,
  COMPANION_NOTES_MAX_LENGTH,
} from '@/lib/schema/companionTextLimits'
import { cn } from '@/lib/utils'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Character } from '@/types/character'
import { CompanionRoster } from './CompanionRoster'
import { CustomCompanionEditorForm } from './CustomCompanionForms'
import { useCompanionLiveField } from './useCompanionLiveField'
import './companions.css'

type EarnedCompanionRow = ReturnType<typeof getCompanionRows>[number]
type CompanionRow = ReturnType<typeof getCharacterCompanionRoster>['managed'][number]
type CompanionStats = ReturnType<typeof getCharacterCompanionStats>
function CompanionProfile({
  character,
  companion,
  calculation,
}: {
  character: Character
  companion: EarnedCompanionRow
  calculation: CharacterCalculationContext
}) {
  const sourceData = useGameDataStore((state) => state.gameData)
  const editSession = useCharacterStore((state) => state.editSession)
  const id = useId()
  const name = useCompanionLiveField(companion.details?.name ?? '', (value) => edit('name', value))
  const notes = useCompanionLiveField(companion.details?.notes ?? '', (value) =>
    edit('notes', value),
  )

  function edit(field: 'name' | 'notes', value: string) {
    const state = useCharacterStore.getState()
    const current = state.activeCharacter
    const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
    if (
      !current ||
      state.editSession !== editSession ||
      !hasCurrentCharacterSourceContext(
        current,
        character,
        useGameDataStore.getState().gameData,
        sourceData,
      ) ||
      !getCompanionRows(
        current,
        catalogs?.classes ?? calculation.classChoices.classes,
        catalogs,
      ).some((row) => row.id === companion.id && row.beastMaster && row.creature)
    ) {
      return false
    }

    const details = current.companionDetails?.[companion.id]
    if ((details?.[field] ?? '') === value.trim()) return true
    state.updateCharacter(current.id, {
      companionDetails: updateCompanionDetails(current.companionDetails, companion.id, {
        ...details,
        [field]: value,
      }),
    })
    return useCharacterStore.getState().activeCharacter !== current
  }

  if (!companion.creature) {
    return <p className="p-5 text-muted-foreground">Restore the companion’s source to edit it.</p>
  }

  return (
    <section aria-label="Companion profile" className="companion-editor-section">
      <div className="space-y-2">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          maxLength={COMPANION_NAME_MAX_LENGTH}
          placeholder={companion.baseName}
          {...name}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-notes`}>Notes</Label>
        <Textarea
          id={`${id}-notes`}
          className="companion-profile-notes"
          maxLength={COMPANION_NOTES_MAX_LENGTH}
          {...notes}
        />
      </div>
    </section>
  )
}

const editorTabs = [
  ['profile', 'Profile', IdentificationCard],
  ['stats', 'Stats', SlidersHorizontal],
  ['rules', 'Rules', BookOpenText],
] as const

function CompanionEditor({
  character,
  companion,
  calculation,
  stats,
}: {
  character: Character
  companion: CompanionRow
  calculation: CharacterCalculationContext
  stats: CompanionStats
}) {
  return (
    <>
      <TabsContent
        value="profile"
        forceMount
        className="companion-tab-panel min-h-0 overflow-y-auto"
      >
        {companion.kind === 'manual' ? (
          <CustomCompanionEditorForm
            key={companion.id}
            characterId={character.id}
            companion={companion.custom}
            section="profile"
          />
        ) : companion.kind === 'choice' && companion.beastMaster ? (
          <CompanionProfile
            key={companion.id}
            character={character}
            companion={companion}
            calculation={calculation}
          />
        ) : (
          <section aria-label="Companion profile" className="companion-editor-section">
            <h3 className="text-xl font-semibold">{companion.name}</h3>
            <p className="text-sm text-muted-foreground">
              {companion.creature
                ? `Granted by ${companion.label} · ${companion.source}`
                : 'Restore the companion’s source to view its profile.'}
            </p>
          </section>
        )}
      </TabsContent>
      <TabsContent value="stats" className="companion-tab-panel min-h-0 overflow-y-auto">
        {companion.kind === 'manual' ? (
          <CustomCompanionEditorForm
            key={companion.id}
            characterId={character.id}
            companion={companion.custom}
            section="stats"
          />
        ) : (
          <section aria-label="Source statistics" className="companion-editor-section">
            <p className="text-sm text-muted-foreground">
              {stats.stat
                ? `Statistics from ${companion.label}.`
                : 'Restore the companion’s source to view its statistics.'}
            </p>
            {stats.stat && <CompanionStatSummary stats={stats} />}
          </section>
        )}
      </TabsContent>
      <TabsContent value="rules" className="companion-tab-panel min-h-0 overflow-y-auto">
        <CompanionRulesPanel companion={companion} stats={stats} />
      </TabsContent>
    </>
  )
}

function CompanionRulesPanel({
  companion,
  stats,
}: {
  companion: CompanionRow
  stats: CompanionStats
}) {
  const lookup = useRecursiveLookup()
  const sections = stats.stat?.sections ?? []
  const rawGear = stats.creature?.gear
  const gear = (Array.isArray(rawGear) ? rawGear : [rawGear]).filter(
    (entry): entry is string => typeof entry === 'string',
  )
  return (
    <section aria-label="Companion rules" className="companion-editor-section">
      {(companion.kind !== 'manual' || companion.custom.preset) && stats.creature && (
        <p className="text-sm text-muted-foreground">
          {stats.creature.name} · {companion.source}
        </p>
      )}
      <CompanionRuleSections sections={sections} spellAttackBonus={stats.spellAttackBonus} />
      {gear.length > 0 && (
        <section className="space-y-2 border-t border-border pt-3">
          <h3 className="text-lg font-semibold">Equipment</h3>
          <GameContent
            entry={{ type: 'list', items: gear.map((uid) => `{@item ${uid}}`) }}
            recursiveLookup={lookup}
          />
        </section>
      )}
      {!sections.length && !gear.length && (
        <p className="text-sm text-muted-foreground">
          {stats.stat
            ? 'This companion has no listed actions, traits, or equipment.'
            : 'Restore the companion’s source to view its rules.'}
        </p>
      )}
    </section>
  )
}

function CompanionRuleSections({
  sections,
  spellAttackBonus,
}: {
  sections: NonNullable<CompanionStats['stat']>['sections']
  spellAttackBonus: CompanionStats['spellAttackBonus']
}) {
  const recursiveLookup = useRecursiveLookup()
  return sections.map((section) => (
    <section key={section.id} className="space-y-1.5 border-t border-border pt-3">
      <h3 className="text-lg font-semibold">{section.title}</h3>
      {withStableContentKeys([...section.intro, ...section.entries], section.id).map(
        ({ entry, key }) => (
          <GameContent
            key={key}
            entry={formatCompanionRuleEntry(entry, spellAttackBonus)}
            recursiveLookup={recursiveLookup}
          />
        ),
      )}
    </section>
  ))
}

function CompanionStatSummary({ stats }: { stats: CompanionStats }) {
  const recursiveLookup = useRecursiveLookup()
  const { stat } = stats
  if (!stat) return null
  const { core, details } = getCompanionStatFacts(stats)
  return (
    <>
      <dl className="companion-core-stats grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border">
        {core.map(({ label, value }) => (
          <div key={label} className="space-y-1 bg-surface-raised px-2 py-2 text-center">
            <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {label}
            </dt>
            <dd
              className={cn(
                'wrap-anywhere whitespace-pre-line font-medium tabular-nums',
                label !== 'Movement' && 'text-2xl leading-tight font-semibold',
                label === 'Max HP' && 'text-red-800 dark:text-red-400',
              )}
            >
              {value || '—'}
            </dd>
          </div>
        ))}
      </dl>
      {stat.abilities.some((ability) => ability.score != null) && (
        <dl
          aria-label="Ability scores"
          className="companion-ability-totals grid grid-cols-3 gap-px overflow-hidden rounded-md border border-border bg-border"
        >
          {stat.abilities.map((ability) => (
            <div key={ability.key} className="bg-surface-raised px-2 py-1.5 text-center">
              <dt className="text-xs font-semibold text-muted-foreground">{ability.label}</dt>
              <dd className="font-medium tabular-nums">{ability.score ?? '—'}</dd>
              <dd className="text-xs tabular-nums text-muted-foreground">{ability.modifier}</dd>
            </div>
          ))}
        </dl>
      )}
      {details.length > 0 && (
        <dl aria-label="Additional creature statistics" className="space-y-2">
          {details.map(({ label, value }) => (
            <div key={label} className="flex flex-wrap items-baseline gap-x-2">
              <dt className="font-semibold">{label}</dt>
              <dd className="min-w-0">
                <GameContent entry={value} recursiveLookup={recursiveLookup} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  )
}

function CompanionDetail({
  companion,
  stats,
  headingRef,
  editorSection,
}: {
  companion: CompanionRow
  stats: CompanionStats
  headingRef: Ref<HTMLHeadingElement>
  editorSection?: string
}) {
  const { stat, spellAttackBonus } = stats
  const formName = companion.creature?.name
  return (
    <article aria-label="Companion sheet" className="@container min-w-0 space-y-5">
      <header className="space-y-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="min-w-0 wrap-anywhere font-display text-2xl font-semibold"
          >
            {companion.name}
          </h3>
          <Badge variant="outline">
            {companion.kind === 'manual' ? companion.manualCompanionType : companion.label}
          </Badge>
        </div>
        {stat?.subtitle && <p>{stat.subtitle}</p>}
        {(companion.kind !== 'manual' || companion.custom.preset) && (
          <p className="wrap-anywhere text-muted-foreground">
            {[
              companion.baseName,
              formName === companion.baseName ? undefined : formName,
              companion.source,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
      </header>
      {stat ? (
        <>
          <div
            className={cn(
              'space-y-5',
              editorSection === 'stats' &&
                companion.kind !== 'manual' &&
                'companion-detail-duplicate',
            )}
          >
            <CompanionStatSummary stats={stats} />
          </div>
          <div
            className={cn('space-y-5', editorSection === 'rules' && 'companion-detail-duplicate')}
          >
            <CompanionRuleSections sections={stat.sections} spellAttackBonus={spellAttackBonus} />
          </div>
        </>
      ) : (
        <p className="text-muted-foreground">
          The exact companion rules are unavailable. Restore their source to view stats.
        </p>
      )}
      {companion.notes && (
        <section className="space-y-1.5 border-t border-border pt-3">
          <h3 className="text-lg font-semibold">Notes</h3>
          <p className="wrap-anywhere whitespace-pre-wrap">{companion.notes}</p>
        </section>
      )}
    </article>
  )
}

export function CompanionsPage() {
  const character = useCharacterStore((state) => state.activeCharacter)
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
  const [section, setSection] = useState('roster')
  const [compactPane, setCompactPane] = useState<CompactPane>('left')
  const [collapsedPane, setCollapsedPane] = useState<CompactPane>()
  const addButton = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const rosterSelection = useRef<{ id: string; trigger: HTMLButtonElement }>(null)
  const rows = useMemo(() => {
    const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
    return getCharacterCompanionRoster(
      character,
      catalogs?.classes ?? calculation.classChoices.classes,
      catalogs,
    ).managed
  }, [character, calculation])
  const requested =
    search.get('character') === character.id
      ? rows.find((row) => row.id === search.get('companion'))
      : undefined
  const requestId = requested?.id
  const fromRoster = location.state?.companionPicker === true
  useLayoutEffect(() => {
    if (!requestId || fromRoster) return
    setCompactPane('right')
    setCollapsedPane((pane) => (pane === 'right' ? undefined : pane))
    const frame = requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [requestId, fromRoster])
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

  const companion = requested ?? rows[0]
  const stats = companion && getCharacterCompanionStats(companion, calculation)
  const activeSection = companion ? section : 'roster'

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

  function selectNewCompanion(id: string) {
    selectCompanion(id)
    setCompactPane('left')
  }

  function onCompanionRemoved(id: string) {
    if (companion?.id === id) navigate(COMPANIONS_PATH, { replace: true })
    requestAnimationFrame(() => addButton.current?.focus())
  }

  return (
    <WorkspacePage className="p-3">
      <h1 className="sr-only">Companions</h1>
      <WorkspaceBody className="flex overflow-hidden">
        <Tabs value={activeSection} onValueChange={setSection} className="min-h-0 flex-1 gap-0">
          <SplitPane
            className="companion-workspace"
            leftCollapsed={collapsedPane === 'left'}
            rightCollapsed={collapsedPane === 'right'}
            onLeftCollapsedChange={(collapsed) => setCollapsedPane(collapsed ? 'left' : undefined)}
            onRightCollapsedChange={(collapsed) =>
              setCollapsedPane(collapsed ? 'right' : undefined)
            }
            compactPane={compactPane}
            onCompactPaneChange={setCompactPane}
            compactLeftLabel="Editor"
            compactRightLabel="Details"
            leftCollapseLabel="editor"
            left={
              <div className="@container flex h-full min-h-0 flex-col">
                <WorkspacePaneHeader
                  ariaLabel="Companion editor"
                  className={cn(
                    'companion-pane-header',
                    collapsedPane === 'right' && '@min-[840px]:pr-20',
                  )}
                >
                  <ScrollableTabStrip
                    active={activeSection}
                    label="companion tabs"
                    stackNarrowControls
                  >
                    <TabsList
                      aria-label="Companion editor sections"
                      className="companion-header-tabs"
                    >
                      <TabsTrigger value="roster">
                        <PawPrint aria-hidden />
                        Roster
                      </TabsTrigger>
                      {editorTabs.map(([value, label, Icon]) => (
                        <TabsTrigger key={value} value={value} disabled={!companion}>
                          <Icon aria-hidden />
                          {label}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </ScrollableTabStrip>
                </WorkspacePaneHeader>
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  <TabsContent
                    value="roster"
                    forceMount
                    className="companion-tab-panel min-h-0 overflow-y-auto"
                  >
                    <CompanionRoster
                      character={character}
                      companions={rows}
                      selectedId={companion?.id}
                      addButton={addButton}
                      onSelect={showDetails}
                      onCreated={selectNewCompanion}
                      onRemoved={onCompanionRemoved}
                    />
                  </TabsContent>
                  {companion && stats && (
                    <CompanionEditor
                      character={character}
                      companion={companion}
                      calculation={calculation}
                      stats={stats}
                    />
                  )}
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
                        headingRef={heading}
                        editorSection={collapsedPane === 'left' ? undefined : activeSection}
                      />
                    ) : (
                      <p className="text-muted-foreground">No companion selected.</p>
                    )}
                  </WorkspaceDetailContent>
                </div>
              </>
            }
          />
        </Tabs>
      </WorkspaceBody>
    </WorkspacePage>
  )
}
