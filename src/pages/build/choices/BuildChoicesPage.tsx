import {
  Barbell,
  CaretRight,
  Chats,
  ClipboardText,
  FunnelSimple,
  type Icon,
  IdentificationCard,
  ListChecks,
  MagicWand,
  Medal,
  PersonSimple,
  Shield,
  ShieldCheck,
  Sparkle,
  Star,
  Sword,
  Translate,
  TrendUp,
  WarningCircle,
  Wrench,
} from '@phosphor-icons/react'
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { type CompactPane, SplitPane } from '@/components/ui/SplitPane'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  WorkspaceBody,
  WorkspacePage,
  WorkspacePaneHeader,
  WorkspacePaneSearch,
} from '@/components/workspace'
import { useCharacterReadiness } from '@/hooks/character/useCharacterReadiness'
import {
  BUILD_CHOICES_PATH,
  type BuildChoice,
  buildChoiceDestination,
  buildProficiencyChoiceTypes,
  buildProvenanceChoiceTypes,
  findBuildChoice,
  needsBuildAttention,
} from '@/lib/character/buildChoices'
import { formatProficiencyLabel } from '@/lib/displayLabels'
import { getReadinessFocus } from '@/lib/navigation/readinessFocus'
import { cn } from '@/lib/utils'
import { NoCharCard } from '@/pages/_shared'
import { useCharacterStore } from '@/store/characterStore'
import { BuildHistoryPane } from './BuildHistoryPane'

const BuildChoiceEditor = lazy(() =>
  import('./BuildChoiceEditor').then(({ BuildChoiceEditor }) => ({ default: BuildChoiceEditor })),
)

const choiceStatuses: Record<BuildChoice['status'], string> = {
  complete: 'Complete',
  empty: 'Not selected',
  incomplete: 'Selection required',
  invalid: 'Review selection',
  unavailable: 'Source unavailable',
}

const filters = [
  { value: 'all', label: 'All' },
  { value: 'attention', label: 'Needs Attention' },
  { value: 'completed', label: 'Completed' },
] as const
type Filter = (typeof filters)[number]['value']
type GroupBy = 'source' | 'type'

interface View {
  search: string
  filter: Filter
  filtersOpen: boolean
  groupBy: GroupBy
  expanded: ReadonlySet<string>
}

const defaultView: View = {
  search: '',
  filter: 'all',
  filtersOpen: false,
  groupBy: 'type',
  expanded: new Set(),
}
const typeOrder = new Map(
  [
    buildProficiencyChoiceTypes.languages,
    buildProficiencyChoiceTypes.tools,
    buildProficiencyChoiceTypes.skills,
    'Ability Scores',
    'Features',
    'Advancement',
    'Feats',
    'Spells',
  ].map((label, index) => [label, index]),
)
const choiceTypeIcons = new Map<string, Icon>([
  [buildProficiencyChoiceTypes.languages, Translate],
  [buildProficiencyChoiceTypes.tools, Wrench],
  [buildProficiencyChoiceTypes.skills, ListChecks],
  [buildProficiencyChoiceTypes.armor, Shield],
  [buildProficiencyChoiceTypes.weapons, Sword],
  [buildProficiencyChoiceTypes.expertise, Star],
  [buildProficiencyChoiceTypes.savingThrows, ShieldCheck],
  [buildProficiencyChoiceTypes['skill-or-language'], Chats],
  [buildProvenanceChoiceTypes.feats, Medal],
  [buildProvenanceChoiceTypes.featOptions, Medal],
  [buildProvenanceChoiceTypes.spells, MagicWand],
  [buildProvenanceChoiceTypes.features, Sparkle],
  ['Ability Scores', Barbell],
  ['Traits', PersonSimple],
  ['Features', Sparkle],
  ['Optional Features', Sparkle],
  ['Advancement', TrendUp],
  ['Feats', Medal],
  ['Spells', MagicWand],
])
const choiceSourceIcons: Record<BuildChoice['sourceType'], Icon> = {
  race: PersonSimple,
  subrace: PersonSimple,
  class: Sword,
  subclass: Sword,
  background: IdentificationCard,
  feat: Medal,
  optionalFeature: Sparkle,
  manual: ClipboardText,
  ASI: TrendUp,
}
const sessionViews = new Map<string, View>()
const noChoices: readonly BuildChoice[] = []

function choiceAction(choice: BuildChoice) {
  const kind = choice.editor?.kind
  if (kind === 'feat-setup') {
    return choice.status === 'complete' ? 'Edit feat options' : 'Complete setup'
  }
  if (kind === 'race-ability' || kind === 'background-ability') {
    return choice.selected.length > 0 ? 'Reassign' : 'Assign'
  }
  const hasChoice =
    choice.status === 'complete' || (choice.selected.length > 0 && choice.status !== 'incomplete')
  return hasChoice ? 'Change' : 'Choose'
}

function groupKey(choice: BuildChoice, groupBy: GroupBy) {
  return groupBy === 'source' ? `source:${choice.sourceKey}` : `type:${choice.type}`
}

function matches(choice: BuildChoice, view: View) {
  if (view.filter === 'attention' && !needsBuildAttention(choice)) return false
  if (view.filter === 'completed' && choice.status !== 'complete') return false
  const search = view.search.trim().toLowerCase()
  return (
    !search ||
    [
      choice.label,
      choice.sourceHeading,
      choice.source,
      choice.detail,
      choice.type,
      ...choice.selected,
    ].some((value) => value?.toLowerCase().includes(search))
  )
}

function groupChoices(choices: readonly BuildChoice[], view: View) {
  const groups = new Map<
    string,
    {
      key: string
      label: string
      icon: Icon
      rows: BuildChoice[]
      required: number
      complete: number
    }
  >()
  for (const choice of choices) {
    const key = groupKey(choice, view.groupBy)
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        label: view.groupBy === 'source' ? choice.sourceHeading : choice.type,
        icon:
          view.groupBy === 'source'
            ? choiceSourceIcons[choice.sourceType]
            : (choiceTypeIcons.get(choice.type) ?? ClipboardText),
        rows: [],
        required: 0,
        complete: 0,
      }
      groups.set(key, group)
    }
    if (choice.required) {
      group.required++
      if (!needsBuildAttention(choice)) group.complete++
    }
    if (matches(choice, view)) group.rows.push(choice)
  }
  const visible = [...groups.values()].filter(({ rows }) => rows.length > 0)
  if (view.groupBy === 'type')
    visible.sort(
      (a, b) =>
        (typeOrder.get(a.label) ?? typeOrder.size) - (typeOrder.get(b.label) ?? typeOrder.size),
    )
  return visible
}

function revealChoice(view: View, choice: BuildChoice): View {
  const expanded = new Set(view.expanded)
  expanded.add(groupKey(choice, view.groupBy))
  return {
    ...view,
    expanded,
    filter: matches(choice, { ...view, search: '' }) ? view.filter : 'all',
    search: matches(choice, { ...view, filter: 'all' }) ? view.search : '',
  }
}

export function LegacyProficienciesRoute() {
  const character = useCharacterStore((state) => state.activeCharacter)
  const readiness = useCharacterReadiness(character, true)
  const [search] = useSearchParams()
  const focus = getReadinessFocus(search)
  const choice = findBuildChoice(readiness?.buildChoices ?? noChoices, focus)
  const target = choice?.editor ? buildChoiceDestination(choice) : BUILD_CHOICES_PATH
  const [pathname, query] = target.split('?')
  const params = new URLSearchParams(query)
  search.forEach((value, key) => {
    if (!params.has(key)) params.set(key, value)
  })
  return <Navigate to={{ pathname, search: params.toString() }} replace />
}

export function BuildChoicesPage() {
  const character = useCharacterStore((state) => state.activeCharacter)
  if (!character)
    return <NoCharCard icon={<ClipboardText weight="duotone" />} noun="view your build" />
  return <CharacterBuild key={character.id} characterId={character.id} />
}

function CharacterBuild({ characterId }: { characterId: string }) {
  const character = useCharacterStore((state) => state.activeCharacter)
  const readiness = useCharacterReadiness(character, true)
  const choices = readiness?.buildChoices ?? noChoices
  const [view, setView] = useState(() => sessionViews.get(characterId) ?? defaultView)
  const [editing, setEditing] = useState<BuildChoice>()
  const [leftCollapsed, setLeftCollapsed] = useState(false)
  const [rightCollapsed, setRightCollapsed] = useState(false)
  const [compactPane, setCompactPane] = useState<CompactPane>('left')
  const [focusRow, setFocusRow] = useState<string>()
  const focusedNavigation = useRef<string>(undefined)
  const triggers = useRef(new Map<string, HTMLElement>())
  const searchInput = useRef<HTMLInputElement>(null)
  const groupingLabel = useId()
  const filtersId = useId()
  const appliedFilterId = useId()
  const rowDescriptionPrefix = useId()
  const { key, search } = useLocation()
  const focus = getReadinessFocus(new URLSearchParams(search))
  const groups = useMemo(() => groupChoices(choices, view), [choices, view])
  const appliedFilter = filters.find(({ value }) => value !== 'all' && value === view.filter)

  useEffect(() => {
    sessionViews.set(characterId, view)
  }, [characterId, view])

  useLayoutEffect(() => {
    if (!focus || focusedNavigation.current === key) return
    const choice = findBuildChoice(choices, focus)
    if (!choice) {
      searchInput.current?.focus({ preventScroll: true })
      return
    }
    focusedNavigation.current = key
    setView((previous) => revealChoice(previous, choice))
    setLeftCollapsed(false)
    setCompactPane('left')
    setFocusRow(choice.id)
  }, [choices, focus, key])

  useLayoutEffect(() => {
    if (!focusRow || focusedNavigation.current !== key) return
    const target = triggers.current.get(focusRow)
    if (!target) return
    target.focus({ preventScroll: true })
    target.scrollIntoView?.({ block: 'nearest' })
  }, [focusRow, key])

  const closeEditor = useCallback((id: string) => {
    setEditing(undefined)
    requestAnimationFrame(() => {
      const candidates = [
        triggers.current.get(id),
        triggers.current.values().next().value,
        searchInput.current,
      ]
      for (const target of candidates) {
        if (!target?.isConnected) continue
        target.focus({ preventScroll: true })
        if (document.activeElement === target) break
      }
    })
  }, [])

  const currentEdit = editing && choices.find((choice) => choice.id === editing.id)
  useEffect(() => {
    if (editing && !currentEdit) closeEditor(editing.id)
  }, [editing, currentEdit, closeEditor])

  function register(id: string, element: HTMLElement | null) {
    if (element) triggers.current.set(id, element)
    else triggers.current.delete(id)
  }

  return (
    <WorkspacePage className="p-3">
      <WorkspaceBody className="flex overflow-hidden">
        <SplitPane
          leftCollapsed={leftCollapsed}
          rightCollapsed={rightCollapsed}
          onLeftCollapsedChange={setLeftCollapsed}
          onRightCollapsedChange={setRightCollapsed}
          compactPane={compactPane}
          onCompactPaneChange={setCompactPane}
          compactLeftLabel="Selections"
          compactRightLabel="History"
          leftCollapseLabel="selections"
          rightCollapseLabel="history"
          left={
            <section aria-label="Build selections" className="flex min-h-0 flex-1 flex-col">
              <WorkspacePaneHeader
                ariaLabel="Selections"
                className={cn(
                  'h-auto min-h-[var(--workspace-pane-header-height)] flex-wrap gap-2 px-3 py-1.5',
                  rightCollapsed && '@min-[840px]:pr-20',
                )}
              >
                <WorkspacePaneSearch
                  ref={searchInput}
                  aria-label="Search choices"
                  placeholder="Search choices, selections or sources…"
                  value={view.search}
                  onChange={(event) => {
                    setFocusRow(undefined)
                    setView({ ...view, search: event.currentTarget.value })
                  }}
                  containerClassName="min-w-24 flex-1 translate-y-px border-0 bg-transparent p-0"
                />
                <div className="ml-auto flex min-w-0 items-center gap-2">
                  <span
                    id={groupingLabel}
                    className="shrink-0 text-xs font-medium text-muted-foreground"
                  >
                    Group by
                  </span>
                  <Select
                    value={view.groupBy}
                    onValueChange={(groupBy: GroupBy) => {
                      setFocusRow(undefined)
                      setView({ ...view, groupBy })
                    }}
                  >
                    <SelectTrigger
                      aria-labelledby={groupingLabel}
                      size="sm"
                      className="min-w-0 max-w-44 bg-workspace-pane"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent align="end" className="max-w-44">
                      <SelectItem value="source">Source</SelectItem>
                      <SelectItem value="type">Choice Type</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    title="Filter choices"
                    aria-label="Filter choices"
                    aria-expanded={view.filtersOpen}
                    aria-controls={filtersId}
                    aria-describedby={appliedFilter ? appliedFilterId : undefined}
                    className={cn(
                      'relative size-[var(--control-height-sm)]',
                      (view.filtersOpen || appliedFilter) &&
                        'border-primary/60 bg-primary/10 text-primary',
                    )}
                    onClick={() =>
                      setView((previous) => ({ ...previous, filtersOpen: !previous.filtersOpen }))
                    }
                  >
                    <FunnelSimple aria-hidden />
                    {appliedFilter && (
                      <span
                        aria-hidden
                        className="absolute -top-1 -right-1 flex size-3.5 items-center justify-center rounded-full border border-surface-raised bg-primary text-[9px] leading-none text-primary-foreground"
                      >
                        1
                      </span>
                    )}
                  </Button>
                  {appliedFilter && (
                    <span id={appliedFilterId} className="sr-only">
                      Status filter: {appliedFilter.label}
                    </span>
                  )}
                </div>
              </WorkspacePaneHeader>
              <div
                id={filtersId}
                hidden={!view.filtersOpen}
                className="shrink-0 border-b border-border bg-surface-raised px-3 py-2"
              >
                <fieldset
                  aria-label="Choice status"
                  className="flex min-w-0 flex-wrap items-center gap-2"
                >
                  {filters.map(({ value, label }) => (
                    <Button
                      key={value}
                      size="sm"
                      type="button"
                      variant="outline"
                      className={cn(
                        view.filter === value && 'border-primary/60 bg-primary/10 text-primary',
                      )}
                      aria-pressed={view.filter === value}
                      onClick={() => {
                        setFocusRow(undefined)
                        setView({ ...view, filter: value })
                      }}
                    >
                      {label}
                    </Button>
                  ))}
                </fieldset>
              </div>
              <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
                {groups.map((group) => {
                  const expanded = view.expanded.has(group.key)
                  const GroupIcon = group.icon
                  return (
                    <section key={group.key} className="min-w-0">
                      <h3>
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => {
                            const next = new Set(view.expanded)
                            if (expanded) next.delete(group.key)
                            else next.add(group.key)
                            setView({ ...view, expanded: next })
                          }}
                          className={cn(
                            'flex w-full min-w-0 items-center gap-2.5 rounded-md border border-border bg-muted/45 px-3 py-3 text-left hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-primary',
                            expanded && 'border-primary/35 bg-primary/10 hover:bg-primary/15',
                          )}
                        >
                          <GroupIcon
                            aria-hidden
                            weight="duotone"
                            className="size-4 shrink-0 text-primary"
                          />
                          <span className="min-w-0 flex-1 wrap-anywhere text-sm font-semibold">
                            {group.label}
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                            {group.required
                              ? `${group.complete} / ${group.required} required`
                              : 'Optional'}
                          </span>
                          <CaretRight
                            aria-hidden
                            className={cn(
                              'size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
                              expanded && 'rotate-90 text-primary',
                            )}
                          />
                        </button>
                      </h3>
                      {expanded && (
                        <ul className="@container divide-y divide-border/80">
                          {group.rows.map((choice) => {
                            const descriptionId = `${rowDescriptionPrefix}-${encodeURIComponent(choice.id)}`
                            const action = choiceAction(choice)
                            return (
                              <li
                                key={choice.id}
                                className={cn(
                                  'grid min-w-0 items-center gap-2 px-3 py-2.5 @min-[27rem]:grid-cols-[minmax(0,1fr)_auto]',
                                  focusRow === choice.id &&
                                    'rounded-sm outline-1 outline-inset outline-primary',
                                )}
                              >
                                <div className="min-w-0 wrap-anywhere">
                                  <span className="block text-sm font-medium">{choice.label}</span>
                                  <span
                                    id={descriptionId}
                                    className={cn(
                                      'mt-0.5 block text-xs text-muted-foreground',
                                      view.groupBy === 'source' && !choice.detail && 'sr-only',
                                    )}
                                  >
                                    <span
                                      className={view.groupBy === 'source' ? 'sr-only' : undefined}
                                    >
                                      {choice.source}
                                    </span>
                                    {choice.detail && (
                                      <span>
                                        {view.groupBy === 'type' ? ' · ' : ' '}
                                        {choice.detail}
                                      </span>
                                    )}
                                  </span>
                                  {choice.selected.length > 0 && (
                                    <span className="mt-1 block text-sm">
                                      {choice.selected.map(formatProficiencyLabel).join(', ')}
                                    </span>
                                  )}
                                  <span
                                    className={cn(
                                      'mt-0.5 flex flex-wrap items-center gap-x-2 text-xs',
                                      needsBuildAttention(choice)
                                        ? 'text-warning-foreground'
                                        : 'text-muted-foreground',
                                    )}
                                  >
                                    {needsBuildAttention(choice) && (
                                      <WarningCircle className="shrink-0" aria-hidden />
                                    )}
                                    <span>{choiceStatuses[choice.status]}</span>
                                    {!choice.required && <span>Optional</span>}
                                    {choice.progress && choice.progress.required > 1 && (
                                      <span>
                                        {choice.progress.selected} / {choice.progress.required}{' '}
                                        selected
                                      </span>
                                    )}
                                  </span>
                                </div>
                                {choice.editor ? (
                                  <Button
                                    ref={(element) => register(choice.id, element)}
                                    size="sm"
                                    type="button"
                                    variant="outline"
                                    aria-label={
                                      choice.editor.kind === 'feat-setup'
                                        ? `${action} for ${choice.label}`
                                        : `${action} ${choice.label}`
                                    }
                                    aria-describedby={descriptionId}
                                    onClick={() => {
                                      setLeftCollapsed(false)
                                      setCompactPane('left')
                                      setEditing(choice)
                                    }}
                                    className="justify-self-start"
                                  >
                                    {action}
                                  </Button>
                                ) : (
                                  <Button
                                    asChild
                                    size="sm"
                                    variant="outline"
                                    className="justify-self-start"
                                  >
                                    <Link
                                      ref={(element) => register(choice.id, element)}
                                      to={choice.destination}
                                      aria-label={`Review ${choice.label}`}
                                      aria-describedby={descriptionId}
                                    >
                                      Review
                                    </Link>
                                  </Button>
                                )}
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </section>
                  )
                })}
                {groups.length === 0 && (
                  <p className="py-9 text-center text-sm text-muted-foreground">
                    {!choices.length
                      ? 'This character has no active feature choices.'
                      : view.filter === 'attention' && !choices.some(needsBuildAttention)
                        ? 'All required build choices are complete.'
                        : 'No choices match your filters.'}
                  </p>
                )}
              </div>
            </section>
          }
          right={<BuildHistoryPane characterId={characterId} />}
        />
      </WorkspaceBody>
      {editing && currentEdit && character && (
        <Suspense fallback={null}>
          <BuildChoiceEditor
            key={editing.id}
            choice={currentEdit}
            character={character}
            onClose={() => closeEditor(editing.id)}
          />
        </Suspense>
      )}
    </WorkspacePage>
  )
}
