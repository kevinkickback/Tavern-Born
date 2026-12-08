import {
  Backpack,
  IdentificationCard,
  PawPrint,
  SlidersHorizontal,
  Sparkle,
  Sword,
} from '@phosphor-icons/react'
import { type FormEvent, type Ref, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { GameContent } from '@/components/editor/GameContent'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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
import type { GameData } from '@/types/5etools'
import type { Character } from '@/types/character'
import {
  CompanionActionFields,
  CompanionEquipmentFields,
  CompanionStatsFields,
  CompanionTraitFields,
} from './CompanionFormPreviews'
import { CompanionRoster } from './CompanionRoster'
import { CustomCompanionEditorForm } from './CustomCompanionForms'
import './companions.css'

type EarnedCompanionRow = ReturnType<typeof getCompanionRows>[number]
type CompanionRow = ReturnType<typeof getCharacterCompanionRoster>['managed'][number]
type CompanionStats = ReturnType<typeof getCharacterCompanionStats>
type CompanionDraft = {
  session: symbol
  sourceData: GameData | null
  character: Character
  name: string
  notes: string
}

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
  const nameInput = useRef<HTMLInputElement>(null)
  const id = useId()
  const [drafts, setDrafts] = useState<Record<string, CompanionDraft>>({})
  const stored = drafts[companion.id]
  const draft = stored?.session === editSession ? stored : undefined
  const name = draft?.name ?? companion.details?.name ?? ''
  const notes = draft?.notes ?? companion.notes ?? ''
  const hasChanges = name !== (companion.details?.name ?? '') || notes !== (companion.notes ?? '')

  function edit(field: 'name' | 'notes', value: string) {
    setDrafts((current) => ({
      ...current,
      [companion.id]: {
        ...(draft ?? { session: editSession, sourceData, character, name, notes }),
        [field]: value,
      },
    }))
  }

  function clearDraft() {
    setDrafts((current) => {
      const next = { ...current }
      delete next[companion.id]
      return next
    })
    nameInput.current?.focus({ preventScroll: true })
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || !hasChanges) return
    const state = useCharacterStore.getState()
    const current = state.activeCharacter
    const catalogs = calculation.lookups.primary.classChoiceFeatureCatalogs
    const previous = draft.character.companionDetails?.[companion.id]
    const latest = current?.companionDetails?.[companion.id]
    if (
      !current ||
      state.editSession !== draft.session ||
      !hasCurrentCharacterSourceContext(
        current,
        draft.character,
        useGameDataStore.getState().gameData,
        draft.sourceData,
      ) ||
      previous?.name !== latest?.name ||
      previous?.notes !== latest?.notes ||
      !getCompanionRows(
        current,
        catalogs?.classes ?? calculation.classChoices.classes,
        catalogs,
      ).some((row) => row.id === companion.id && row.beastMaster && row.creature)
    ) {
      toast.error('The companion changed. Review its current details before editing again.')
      clearDraft()
      return
    }

    const { name, notes } = draft
    if ((latest?.name ?? '') !== name.trim() || (latest?.notes ?? '') !== notes.trim()) {
      state.updateCharacter(current.id, {
        companionDetails: updateCompanionDetails(current.companionDetails, companion.id, {
          name,
          notes,
        }),
      })
    }
    clearDraft()
  }

  if (!companion.creature) {
    return <p className="p-5 text-muted-foreground">Restore the companion’s source to edit it.</p>
  }

  return (
    <form aria-label="Companion profile" className="space-y-5 p-5" onSubmit={apply}>
      <h3 className="text-xl font-semibold">Profile</h3>
      <div className="space-y-2">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          ref={nameInput}
          id={`${id}-name`}
          maxLength={COMPANION_NAME_MAX_LENGTH}
          placeholder={companion.baseName}
          value={name}
          onChange={(event) => edit('name', event.target.value)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-notes`}>Notes</Label>
        <Textarea
          id={`${id}-notes`}
          className="companion-profile-notes"
          maxLength={COMPANION_NOTES_MAX_LENGTH}
          value={notes}
          onChange={(event) => edit('notes', event.target.value)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-appearance`}>Appearance</Label>
        <Textarea
          key={companion.id}
          id={`${id}-appearance`}
          aria-describedby={`${id}-profile-help`}
          className="companion-profile-appearance"
          placeholder="Describe markings, colors, or distinctive features."
        />
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
        <Button type="submit" disabled={!hasChanges}>
          Apply changes
        </Button>
        <Button type="button" variant="ghost" disabled={!hasChanges} onClick={clearDraft}>
          Discard edits
        </Button>
      </div>
      <p id={`${id}-profile-help`} className="text-sm text-muted-foreground">
        Apply and save to keep the name and notes. Appearance is a preview.
      </p>
    </form>
  )
}

const previewTabs = [
  ['stats', 'Stats', SlidersHorizontal, CompanionStatsFields],
  ['actions', 'Actions', Sword, CompanionActionFields],
  ['traits', 'Traits', Sparkle, CompanionTraitFields],
  ['equipment', 'Equipment', Backpack, CompanionEquipmentFields],
] as const

function isEditableCompanion(companion: CompanionRow) {
  return companion.kind === 'manual' || (companion.kind === 'choice' && companion.beastMaster)
}

function CompanionEditor({
  character,
  companion,
  calculation,
  stats,
  onRemoved,
}: {
  character: Character
  companion: CompanionRow
  calculation: CharacterCalculationContext
  stats: CompanionStats
  onRemoved: () => void
}) {
  if (companion.kind !== 'manual' && (companion.kind !== 'choice' || !companion.beastMaster)) {
    return (
      <TabsContent value="profile" className="p-5 text-muted-foreground">
        {companion.creature
          ? `This companion’s stats come from ${companion.label}.`
          : 'Restore the companion’s source to view its stats.'}
      </TabsContent>
    )
  }
  return (
    <>
      <TabsContent
        value="profile"
        forceMount
        className="companion-tab-panel min-h-0 overflow-y-auto"
      >
        {'custom' in companion ? (
          <CustomCompanionEditorForm
            key={companion.id}
            characterId={character.id}
            companion={companion.custom}
            section="profile"
            onRemoved={onRemoved}
          />
        ) : (
          <CompanionProfile character={character} companion={companion} calculation={calculation} />
        )}
      </TabsContent>
      <div key={companion.id} className="contents">
        {previewTabs.map(([value, label, , Fields]) => (
          <TabsContent
            key={value}
            value={value}
            forceMount
            className="companion-tab-panel min-h-0 overflow-y-auto"
          >
            {value === 'stats' && 'custom' in companion ? (
              <CustomCompanionEditorForm
                characterId={character.id}
                companion={companion.custom}
                section="stats"
              />
            ) : (
              <div className="space-y-5 p-5">
                <h3 className="text-xl font-semibold">{label}</h3>
                <p className="text-sm text-muted-foreground">Preview fields aren’t saved.</p>
                <Fields stats={stats} />
              </div>
            )}
          </TabsContent>
        ))}
      </div>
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
  const recursiveLookup = useRecursiveLookup()
  const { stat, spellAttackBonus } = stats
  const { core, details } = getCompanionStatFacts(stats)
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
        {'custom' in companion ? null : (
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
          {stat.sections.map((section) => (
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
          ))}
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
  const profileTab = useRef<HTMLButtonElement>(null)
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
  const canCustomize = !!companion && isEditableCompanion(companion)
  const activeSection =
    !companion || section === 'roster' ? 'roster' : canCustomize ? section : 'profile'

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

  function openNewCompanion(id: string) {
    selectCompanion(id)
    setSection('profile')
    setCompactPane('left')
    requestAnimationFrame(() => profileTab.current?.focus({ preventScroll: true }))
  }

  function returnToRoster() {
    navigate(COMPANIONS_PATH, { replace: true })
    setSection('roster')
    setCompactPane('left')
    requestAnimationFrame(() => addButton.current?.focus())
  }

  return (
    <WorkspacePage className="p-3">
      <h1 className="sr-only">Companions</h1>
      <WorkspaceBody className="flex overflow-hidden">
        <Tabs value={activeSection} onValueChange={setSection} className="min-h-0 flex-1 gap-0">
          <SplitPane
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
                  className={collapsedPane === 'right' ? '@min-[840px]:pr-20' : undefined}
                >
                  <div className="h-full min-w-0 flex-1 overflow-x-auto">
                    <TabsList
                      aria-label="Companion editor sections"
                      className="companion-header-tabs"
                    >
                      <TabsTrigger value="roster">
                        <PawPrint aria-hidden />
                        Roster
                      </TabsTrigger>
                      <TabsTrigger value="profile" ref={profileTab} disabled={!companion}>
                        <IdentificationCard aria-hidden />
                        Profile
                      </TabsTrigger>
                      {previewTabs.map(([value, label, Icon]) => (
                        <TabsTrigger key={value} value={value} disabled={!canCustomize}>
                          <Icon aria-hidden />
                          {label}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </div>
                </WorkspacePaneHeader>
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                  <TabsContent
                    value="roster"
                    forceMount
                    className="companion-tab-panel min-h-0 overflow-y-auto"
                  >
                    <CompanionRoster
                      characterId={character.id}
                      companions={rows}
                      selectedId={companion?.id}
                      addButton={addButton}
                      onSelect={showDetails}
                      onCreated={openNewCompanion}
                    />
                  </TabsContent>
                  {companion && stats && (
                    <CompanionEditor
                      character={character}
                      companion={companion}
                      calculation={calculation}
                      stats={stats}
                      onRemoved={returnToRoster}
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
