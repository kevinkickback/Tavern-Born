import { type Ref, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { GameContent } from '@/components/editor/GameContent'
import { Badge } from '@/components/ui/badge'
import { type CompactPane, SplitPane } from '@/components/ui/SplitPane'
import {
  WorkspaceBody,
  WorkspaceDetailContent,
  WorkspacePage,
  WorkspacePaneHeader,
} from '@/components/workspace'
import { useCharacterCalculationContext } from '@/hooks/character/useCharacterCalculationContext'
import { useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getCharacterCompanionRoster } from '@/lib/character/companionDetails'
import {
  formatCompanionRuleEntry,
  getCharacterCompanionStats,
  getCompanionStatFacts,
} from '@/lib/character/companionStats'
import { COMPANIONS_PATH, companionDetailsPath } from '@/lib/navigation/companionNavigation'
import { withStableContentKeys } from '@/lib/renderer/stableContentKeys'
import { cn } from '@/lib/utils'
import { useCharacterStore } from '@/store/characterStore'
import type { Character } from '@/types/character'
import { CompanionRoster } from './CompanionRoster'
import './companions.css'

type CompanionRow = ReturnType<typeof getCharacterCompanionRoster>['managed'][number]
type CompanionStats = ReturnType<typeof getCharacterCompanionStats>
function CompanionEquipment({ stats }: { stats: CompanionStats }) {
  const lookup = useRecursiveLookup()
  const rawGear = stats.creature?.gear
  const gear = (Array.isArray(rawGear) ? rawGear : [rawGear]).filter(
    (entry): entry is string => typeof entry === 'string',
  )
  if (!gear.length) return null
  return (
    <section className="space-y-2 border-t border-border pt-3">
      <h3 className="text-lg font-semibold">Equipment</h3>
      <GameContent
        entry={{ type: 'list', items: gear.map((uid) => `{@item ${uid}}`) }}
        recursiveLookup={lookup}
      />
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
}: {
  companion: CompanionRow
  stats: CompanionStats
  headingRef: Ref<HTMLHeadingElement>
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
          <CompanionStatSummary stats={stats} />
          {companion.kind === 'manual' && (
            <dl className="companion-runtime-stats">
              <div>
                <dt>Current HP</dt>
                <dd>{companion.currentHp ?? '—'}</dd>
              </div>
              <div>
                <dt>Temporary HP</dt>
                <dd>{companion.temporaryHp}</dd>
              </div>
              <div>
                <dt>Ruleset</dt>
                <dd>{companion.ruleset}</dd>
              </div>
            </dl>
          )}
          <CompanionRuleSections sections={stat.sections} spellAttackBonus={spellAttackBonus} />
          <CompanionEquipment stats={stats} />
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
                      headingRef={heading}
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
