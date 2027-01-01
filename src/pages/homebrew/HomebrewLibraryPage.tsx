import {
  ArrowCounterClockwise,
  CaretDown,
  Copy,
  Export,
  Eye,
  FolderPlus,
  PencilSimple,
  Plus,
  Trash,
  X,
} from '@phosphor-icons/react'
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual'
import { useId, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { GameContent } from '@/components/editor/GameContent'
import { HomebrewContentLink } from '@/components/homebrew/HomebrewContentLink'
import { HomebrewPackImporter } from '@/components/homebrew/HomebrewPackImporter'
import { HomebrewRowActions } from '@/components/homebrew/HomebrewRowActions'
import { HomebrewTypeIcon } from '@/components/homebrew/HomebrewTypeIcon'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { type CompactPane, SplitPane } from '@/components/ui/SplitPane'
import { handleTabListKeyDown } from '@/components/ui/tabKeyboardNavigation'
import { Textarea } from '@/components/ui/textarea'
import { WorkspaceBody, WorkspacePage, WorkspacePaneHeader } from '@/components/workspace'
import {
  WorkspaceFilterBar,
  WorkspaceFilterSelect,
} from '@/components/workspace/WorkspaceFilterBar'
import { useHomebrewPreparationWarmup } from '@/hooks/data/useHomebrewPreparationWarmup'
import { asObject } from '@/lib/5etools/parsers/shared'
import { homebrewEntryAvailability } from '@/lib/homebrew/bundleActivation'
import { createHomebrewExport } from '@/lib/homebrew/collectionExport'
import {
  createHomebrewDependencyResolver,
  entryFeatures,
  type HomebrewCollectionChange,
  homebrewCollection,
} from '@/lib/homebrew/collectionModel'
import { type EditorDraft, type EditorFamily, editorRows } from '@/lib/homebrew/editorDraft'
import {
  getHomebrewEntries,
  type HomebrewEntry,
  homebrewPackDocument,
} from '@/lib/homebrew/libraryEntries'
import { getPackContentFamilies, homebrewPackFamilies } from '@/lib/homebrewPackPresentation'
import { exportHomebrewPack } from '@/lib/storage/homebrewPackExport'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { toast } from '@/store/notificationToast'
import type { HomebrewBundle } from '@/types/homebrew'
import { HomebrewEmptyPane } from './HomebrewEmptyPane'
import { HomebrewEntryPreview } from './HomebrewEntryPreview'

export function HomebrewLibraryPage({
  drafts,
  loaded,
  type,
  onNew,
  onNewBundle,
  onOpen,
  onDiscard,
  onMembership,
}: {
  drafts: readonly EditorDraft[]
  loaded: boolean
  type?: EditorFamily
  onNew: (family: EditorFamily, bundle?: string) => void
  onNewBundle: (trigger: HTMLButtonElement | null) => void
  onOpen: (entry: HomebrewEntry) => void
  onDiscard: (entry: HomebrewEntry) => Promise<void>
  onMembership: (entry: HomebrewEntry, bundle: string, remove: boolean) => Promise<void>
}) {
  useHomebrewPreparationWarmup()
  const library = useGameDataStore((state) => state.homebrewLibrary)
  const catalog = useGameDataStore((state) => state.gameData)
  const characters = useCharacterStore((state) => state.characters)
  const activeCharacter = useCharacterStore((state) => state.activeCharacter)
  const collection = useMemo(
    () => homebrewCollection(library ?? { revision: null, packs: [] }),
    [library],
  )
  const entries = useMemo(
    () => getHomebrewEntries(collection.packs, drafts, collection),
    [collection, drafts],
  )
  const listScroll = useRef<HTMLDivElement>(null)
  const listHost = useRef<HTMLUListElement>(null)
  const [search, setSearch] = useSearchParams()
  const bundles = !type && search.get('view') === 'bundles'
  const bundleFilter = search.get('bundle') ?? 'all'
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [contentType, setContentType] = useState('all')
  const [sort, setSort] = useState('name')
  const references = catalog?.homebrewReferences ?? []
  const [reference, setReference] = useState<(typeof references)[number]>()
  const [selection, setSelection] = useState<{
    kind: 'entry' | 'bundle'
    id: string
    entryId?: string
  }>()
  const [compactPane, setCompactPane] = useState<CompactPane>('left')
  const [leftCollapsed, setLeftCollapsed] = useState(false)
  const [rightCollapsed, setRightCollapsed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const bundleNameId = useId()
  const descriptionId = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const detailsPane = useRef<HTMLElement>(null)
  const newButton = useRef<HTMLButtonElement>(null)
  const dialogTitle = useRef<HTMLHeadingElement>(null)
  const dialogOpener = useRef<HTMLElement | null>(null)
  const actionTrigger = useRef<HTMLButtonElement | null>(null)
  const viewId = useId()
  const visiblePane = () =>
    heading.current?.getClientRects().length ? heading.current : detailsPane.current
  const rememberDialogFocus = () => {
    dialogOpener.current =
      actionTrigger.current ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    actionTrigger.current = null
  }
  const restoreDialogFocus = (event: Event) => {
    event.preventDefault()
    const opener = dialogOpener.current
    const target =
      opener?.isConnected && !opener.matches(':disabled') && opener.getClientRects().length
        ? opener
        : visiblePane()
    target?.focus({ preventScroll: true })
  }
  const dialogFocus = {
    initialFocusRef: dialogTitle,
    onOpenAutoFocus: rememberDialogFocus,
    onCloseAutoFocus: restoreDialogFocus,
  }
  const confirmationBasis = useRef<
    | { library: typeof library; characters: typeof characters; active: typeof activeCharacter }
    | undefined
  >(undefined)
  const [deleteBundleEntries, setDeleteBundleEntries] = useState(false)
  const [confirm, setConfirmation] = useState<{
    entry?: HomebrewEntry
    bundle?: HomebrewBundle
    discard?: boolean
  }>()
  const setConfirm = (
    value: { entry?: HomebrewEntry; bundle?: HomebrewBundle; discard?: boolean } | undefined,
  ) => {
    confirmationBasis.current = value ? { library, characters, active: activeCharacter } : undefined
    setActionError('')
    setDeleteBundleEntries(false)
    setConfirmation(value)
  }
  const [editing, setEditing] = useState<{
    id: string
    name: string
    description: string
    entryIds: string[]
    revision: string | null
  }>()
  const [assigning, setAssigning] = useState<HomebrewEntry>()
  const [memberType, setMemberType] = useState('all')
  const [memberQuery, setMemberQuery] = useState('')
  const [exporting, setExporting] = useState<{
    name: string
    ids: string[]
    bundle?: HomebrewBundle
    unfinished: string[]
  }>()
  const members = (id: string) =>
    entries.filter((entry) => entry.memberships.some((bundle) => bundle.id === id))
  const bundleReferences = (bundle: HomebrewBundle) =>
    references.filter(
      (reference) =>
        bundle.referenceOriginIds.some((id) =>
          collection.origins
            .find((origin) => origin.id === id)
            ?.sources.some((source) => source.id === reference.source),
        ) &&
        !entries.some((entry) => {
          const family = homebrewPackFamilies.find(([family]) => family === entry.family)
          const category = reference.category.toLowerCase().replace(/[^a-z]/g, '')
          return (
            entry.name.trim().toLowerCase() === reference.name.trim().toLowerCase() &&
            entry.source.trim().toLowerCase() === reference.source.trim().toLowerCase() &&
            [entry.family, family?.[1], family?.[2]].some(
              (value) => value?.toLowerCase().replace(/[^a-z]/g, '') === category,
            )
          )
        }),
    )
  const term = query.trim().toLocaleLowerCase()
  const filtered = entries
    .filter(
      (entry) =>
        (!type || entry.family === type) &&
        (contentType === 'all' || entry.family === contentType) &&
        (status === 'all' || entry.status === status) &&
        (bundleFilter === 'all' || entry.memberships.some(({ id }) => id === bundleFilter)) &&
        (!term ||
          [entry.name, entry.source, ...entry.memberships.map(({ name }) => name)].some((value) =>
            value.toLocaleLowerCase().includes(term),
          )),
    )
    .sort(
      (a, b) =>
        (sort === 'status' ? a.status.localeCompare(b.status) : 0) ||
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) *
          (sort === 'name-desc' ? -1 : 1),
    )
  const [focusedEntryId, setFocusedEntryId] = useState<string>()
  const focusedIndex = filtered.findIndex(({ id }) => id === focusedEntryId)
  const virtualized = !bundles && filtered.length > 80
  const rowVirtualizer = useVirtualizer({
    count: virtualized ? filtered.length : 0,
    getScrollElement: () => listScroll.current,
    estimateSize: () => 88,
    getItemKey: (index) => filtered[index].id,
    overscan: 6,
    rangeExtractor: (range) => {
      const visible = defaultRangeExtractor(range)
      if (focusedIndex < 0) return visible
      return [...new Set([...visible, focusedIndex - 1, focusedIndex, focusedIndex + 1])]
        .filter((index) => index >= 0 && index < range.count)
        .sort((a, b) => a - b)
    },
    gap: 8,
    scrollMargin: listHost.current?.offsetTop ?? 0,
  })
  const visibleEntries = virtualized
    ? rowVirtualizer
        .getVirtualItems()
        .map((virtual) => ({ entry: filtered[virtual.index], virtual }))
    : filtered.map((entry) => ({ entry, virtual: undefined }))
  const bundleRows = collection.bundles
    .map((bundle) => {
      const document: Record<string, unknown[]> = {}
      for (const entry of members(bundle.id)) {
        document[entry.family] ??= []
        document[entry.family].push({ name: entry.name })
      }
      return {
        ...bundle,
        content: getPackContentFamilies(document),
        referenceCount: bundleReferences(bundle).length,
      }
    })
    .filter(
      (bundle) =>
        (contentType === 'all' || bundle.content.some(({ family }) => family === contentType)) &&
        (!term ||
          [
            bundle.name,
            bundle.description,
            ...members(bundle.id).map(({ name }) => name),
            ...bundleReferences(bundle).map(({ name }) => name),
          ].some((value) => value.toLocaleLowerCase().includes(term))),
    )
    .sort((a, b) => a.name.localeCompare(b.name) * (sort === 'name-desc' ? -1 : 1))
  const selectedEntry =
    selection?.kind === 'entry' ? entries.find(({ id }) => id === selection.id) : undefined
  const detailBundle = collection.bundles.find(
    ({ id }) => id === (selection?.kind === 'bundle' ? selection.id : search.get('selected')),
  )
  const bundleMember =
    detailBundle &&
    entries.find(
      ({ id }) =>
        id === selection?.entryId && members(detailBundle.id).some((entry) => entry.id === id),
    )
  const count =
    Number(contentType !== 'all') +
    Number(status !== 'all') +
    Number(!bundles && bundleFilter !== 'all')
  const setBundle = (id: string) => {
    setSearch(id === 'all' ? {} : { bundle: id })
    setCompactPane('left')
  }
  const select = (kind: 'entry' | 'bundle', id: string, entryId?: string) => {
    setReference(undefined)
    setSelection({ kind, id, entryId })
    setRightCollapsed(false)
    setCompactPane('right')
    requestAnimationFrame(() => {
      if (!heading.current?.getClientRects().length)
        detailsPane.current?.focus({ preventScroll: true })
    })
  }
  const change = async (operation: HomebrewCollectionChange, expectedRevision?: string | null) => {
    const state = useGameDataStore.getState()
    if (!state.gameData || !state.homebrewLibrary) throw new Error('Open your saved library first.')
    await state.changeHomebrew(state.gameData, {
      kind: 'collection',
      change: operation,
      expectedLibraryRevision:
        expectedRevision === undefined ? state.homebrewLibrary.revision : expectedRevision,
    })
  }
  const run = async (action: () => Promise<void>) => {
    setActionError('')
    setBusy(true)
    try {
      await action()
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not save this change.'
      setActionError(message)
      toast.error(message)
    } finally {
      setBusy(false)
    }
  }
  const editBundle = (bundle: HomebrewBundle) => {
    setActionError('')
    setMemberQuery('')
    setMemberType('all')
    setEditing({
      id: bundle.id,
      name: bundle.name,
      description: bundle.description,
      entryIds: members(bundle.id).map(({ id }) => id),
      revision: library?.revision ?? null,
    })
  }
  const saveBundle = async () => {
    if (!editing) return
    const selected = new Set(editing.entryIds)
    const previous = members(editing.id)
    const removed = previous.filter(({ id }) => !selected.has(id))
    const savedIds = editing.entryIds.filter((id) =>
      entries.some((entry) => entry.id === id && entry.status !== 'In progress'),
    )
    await change(
      {
        kind: 'edit-bundle',
        id: editing.id,
        name: editing.name,
        description: editing.description,
        entryIds: savedIds,
      },
      editing.revision,
    )
    for (const entry of entries.filter(({ status }) => status === 'In progress')) {
      const wasIncluded = entry.memberships.some(({ id }) => id === editing.id)
      if (selected.has(entry.id) !== wasIncluded)
        await onMembership(entry, editing.id, !selected.has(entry.id))
    }
    const bundleId = editing.id
    setEditing(undefined)
    toast.success(
      'Bundle updated.',
      removed.length
        ? {
            description: 'Removed entries stay in your library.',
            action: {
              label: 'Undo',
              onClick: () =>
                void run(async () => {
                  const readyIds = removed
                    .filter(({ status }) => status !== 'In progress')
                    .map(({ id }) => id)
                  if (readyIds.length)
                    await change({ kind: 'members', id: bundleId, entryIds: readyIds })
                  for (const entry of removed.filter(({ status }) => status === 'In progress'))
                    await onMembership(entry, bundleId, false)
                }),
            },
          }
        : undefined,
    )
  }
  const exportOrigins = new Set([
    ...(exporting?.bundle?.referenceOriginIds ?? []),
    ...collection.entries
      .filter(({ id }) => exporting?.ids.includes(id))
      .map(({ originId }) => originId),
  ])
  const originalExport =
    exportOrigins.size === 1
      ? collection.origins.find(({ id }) => exportOrigins.has(id))
      : undefined
  const requestExport = (ids: string[], name: string, bundle?: HomebrewBundle) => {
    const work = bundle
      ? members(bundle.id).filter(({ draft }) => !!draft)
      : entries.filter((entry) => ids.includes(entry.id) && entry.draft)
    setExporting({
      ids,
      name,
      bundle,
      unfinished: work.map(({ name, status }) => `${name} (${status.toLowerCase()})`),
    })
  }
  const entryActions = (entry: HomebrewEntry) => [
    ...(entry.status === 'Archived'
      ? [
          {
            id: 'restore',
            label: 'Restore',
            icon: ArrowCounterClockwise,
            run: () => void run(() => change({ kind: 'restore-archived-entry', id: entry.id })),
          },
        ]
      : []),
    {
      id: 'membership',
      label: 'Add to content pack',
      icon: FolderPlus,
      run: () => setAssigning(entry),
    },
    {
      id: 'edit',
      label:
        entry.status === 'In progress'
          ? 'Continue'
          : entry.status === 'Reference only' || entry.status === 'Archived'
            ? 'View'
            : 'Edit',
      icon: entry.status === 'Reference only' || entry.status === 'Archived' ? Eye : PencilSimple,
      run: () => onOpen(entry),
    },
    ...(entry.pack && entry.status !== 'In progress'
      ? [
          {
            id: 'export',
            label: 'Export entry',
            icon: Export,
            run: () => requestExport([entry.id], entry.name),
          },
        ]
      : []),
    ...(entry.draft && entry.status === 'Changes pending'
      ? [
          {
            id: 'changes',
            label: 'Discard changes to',
            icon: X,
            run: () => setConfirm({ entry, discard: true }),
          },
        ]
      : []),
    { id: 'discard', label: 'Delete', icon: Trash, run: () => setConfirm({ entry }) },
  ]
  const dependenciesOf = useMemo(() => createHomebrewDependencyResolver(collection), [collection])
  const canonicalEntries = useMemo(
    () => new Map(collection.entries.map((entry) => [entry.id, entry])),
    [collection],
  )
  const contentLink = (entry: HomebrewEntry, onSelect: () => void) => {
    const saved = canonicalEntries.get(entry.id)
    const document = entry.draft?.document ?? (entry.pack ? homebrewPackDocument(entry.pack) : {})
    const row = asObject(
      entry.draft
        ? editorRows(document, entry.family)[entry.index]
        : (saved?.row ?? editorRows(document, entry.family)[entry.index]),
    )
    const features = entryFeatures(
      document,
      saved && !entry.draft
        ? saved
        : {
            id: entry.id,
            originId: entry.pack?.id ?? '',
            family: entry.family,
            row,
            approved: entry.status === 'In library',
          },
    )?.map(({ row }) => row)
    return (
      <HomebrewContentLink
        entry={{
          id: entry.id,
          family: entry.family,
          name: entry.name,
          source: entry.source,
          status: entry.status,
        }}
        row={row}
        features={features}
        itemTypes={entry.family === 'item' ? catalog?.itemTypes : undefined}
        itemEntries={entry.family === 'item' ? catalog?.itemEntries : undefined}
        onSelect={onSelect}
      />
    )
  }
  const deletionEntries =
    confirm?.bundle && deleteBundleEntries
      ? members(confirm.bundle.id)
      : confirm?.entry && !confirm.discard
        ? [confirm.entry]
        : []
  const deletionIds = new Set(
    deletionEntries.filter(({ status }) => status !== 'In progress').map(({ id }) => id),
  )
  const dependants = deletionIds.size
    ? collection.entries.filter(
        (entry) =>
          !deletionIds.has(entry.id) && dependenciesOf(entry).some((id) => deletionIds.has(id)),
      )
    : []
  const affectedCharacters = [
    ...new Map(
      [...characters, ...(activeCharacter ? [activeCharacter] : [])]
        .filter((character) => {
          if (!catalog || !deletionEntries.length) return false
          const permits = homebrewEntryAvailability(
            catalog,
            character.allowedSources ?? [],
            character.originSystem,
          )
          return deletionEntries.some((entry) => {
            const row = entry.draft
              ? editorRows(entry.draft.document, entry.family)[entry.index]
              : canonicalEntries.get(entry.id)?.row
            return permits(entry.family, row) === true
          })
        })
        .map((character) => [character.id, character]),
    ).values(),
  ]
  const creatingEntry = useRef(false)
  const newMenu = (bundle?: string) => (
    <div className="flex shrink-0">
      <Button
        ref={newButton}
        aria-label={bundles ? 'New content pack' : 'New spell'}
        title={bundles ? 'New content pack' : 'New spell'}
        disabled={!loaded || busy}
        size="sm"
        className="rounded-r-none"
        onClick={() => (bundles ? onNewBundle(newButton.current) : onNew('spell', bundle))}
      >
        <Plus aria-hidden />
        New
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label="Choose homebrew type"
            title="Choose homebrew type"
            disabled={!loaded || busy}
            size="sm"
            className="rounded-l-none border-l border-current/25 px-2"
          >
            <CaretDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="max-h-[min(60vh,25rem)] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            if (creatingEntry.current) {
              creatingEntry.current = false
              event.preventDefault()
            }
          }}
        >
          {homebrewPackFamilies.map(([family, label]) => (
            <DropdownMenuItem
              key={family}
              onSelect={() => {
                creatingEntry.current = true
                onNew(family, bundle)
              }}
            >
              <HomebrewTypeIcon family={family} />
              {label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              creatingEntry.current = true
              onNewBundle(newButton.current)
            }}
          >
            <FolderPlus aria-hidden />
            Content pack
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
  const preview = (entry: HomebrewEntry) => {
    const document = entry.draft?.document ?? (entry.pack ? homebrewPackDocument(entry.pack) : {})
    return (
      <HomebrewEntryPreview
        family={entry.family}
        row={asObject(editorRows(document, entry.family)[entry.index])}
        document={document}
        edition={entry.edition}
        catalog={catalog}
      />
    )
  }
  const membershipLinks = (entry: HomebrewEntry) =>
    entry.memberships.length === 0 ? (
      <span className="text-xs text-muted-foreground"> · Not in a content pack</span>
    ) : (
      <span>
        {' '}
        · Part of{' '}
        {entry.memberships.map((bundle, index) => (
          <span key={bundle.id}>
            {index > 0 && ', '}
            <button
              type="button"
              className="relative z-10 text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-primary"
              aria-label={`Filter entries by ${bundle.name} content pack`}
              onClick={() => setBundle(bundle.id)}
            >
              {bundle.name}
            </button>
          </span>
        ))}{' '}
        {entry.memberships.length === 1 ? 'content pack' : 'content packs'}
      </span>
    )
  return (
    <HomebrewPackImporter
      onImported={(_pack, bundleId) => {
        const current = homebrewCollection(
          useGameDataStore.getState().homebrewLibrary ?? { revision: null, packs: [] },
        )
        const bundle = current.bundles.find(({ id }) => id === bundleId)
        setQuery('')
        setStatus('all')
        setContentType('all')
        if (bundle) {
          setSearch({ view: 'bundles' })
          select('bundle', bundle.id)
        }
      }}
      getInstalledFocus={visiblePane}
    >
      {({ ready, pick, feedback }) => (
        <WorkspacePage aria-label="My homebrew">
          <WorkspaceBody className="flex min-h-0 flex-col overflow-hidden p-3">
            <SplitPane
              leftWidth="55%"
              compactPane={compactPane}
              onCompactPaneChange={setCompactPane}
              compactLeftLabel="My homebrew"
              compactRightLabel="Details"
              leftCollapsed={leftCollapsed}
              rightCollapsed={rightCollapsed}
              onLeftCollapsedChange={setLeftCollapsed}
              onRightCollapsedChange={setRightCollapsed}
              left={
                <div className="flex min-h-0 flex-1 flex-col">
                  <WorkspacePaneHeader
                    ariaLabel="My homebrew view"
                    className="h-auto min-h-[var(--workspace-pane-header-height)] flex-wrap justify-between gap-y-2 py-1"
                  >
                    <h1 ref={heading} tabIndex={-1} className="sr-only">
                      My homebrew
                    </h1>
                    <div
                      role="tablist"
                      aria-label="Homebrew view"
                      onKeyDown={handleTabListKeyDown}
                      className="flex h-11 items-stretch gap-4"
                    >
                      {['Individual Entries', 'Content Packs'].map((label) => (
                        <button
                          key={label}
                          type="button"
                          role="tab"
                          id={`${viewId}-${label === 'Content Packs' ? 'packs' : 'entries'}`}
                          aria-controls={`${viewId}-panel`}
                          aria-selected={bundles === (label === 'Content Packs')}
                          tabIndex={bundles === (label === 'Content Packs') ? 0 : -1}
                          className="workspace-pane-tab"
                          onClick={() => {
                            setStatus('all')
                            setContentType('all')
                            setSearch(label === 'Content Packs' ? { view: 'bundles' } : {})
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!ready || busy}
                        onClick={(event) => pick(event.currentTarget)}
                      >
                        Import
                      </Button>
                      {newMenu(bundleFilter === 'all' ? undefined : bundleFilter)}
                    </div>
                  </WorkspacePaneHeader>
                  <div
                    ref={listScroll}
                    id={`${viewId}-panel`}
                    role="tabpanel"
                    aria-labelledby={`${viewId}-${bundles ? 'packs' : 'entries'}`}
                    className="relative min-h-0 flex-1 space-y-4 overflow-auto p-4"
                  >
                    <WorkspaceFilterBar
                      searchProps={{
                        'aria-label': bundles ? 'Search content packs' : 'Search homebrew',
                        placeholder: bundles
                          ? 'Search content packs or their contents…'
                          : 'Search your homebrew…',
                        value: query,
                        onChange: (event) => setQuery(event.currentTarget.value),
                      }}
                      filterLabel="Filter homebrew"
                      groupLabel="Homebrew filters"
                      count={count}
                    >
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setStatus('all')
                          setContentType('all')
                          if (!bundles) setBundle('all')
                        }}
                      >
                        All
                      </Button>
                      <WorkspaceFilterSelect
                        label="Content type"
                        value={contentType}
                        onChange={setContentType}
                        options={[
                          ['all', 'All types'],
                          ...homebrewPackFamilies.map(
                            ([family, , label]) => [family, label] as const,
                          ),
                        ]}
                      />
                      {!bundles && (
                        <>
                          <WorkspaceFilterSelect
                            label="Homebrew status"
                            value={status}
                            onChange={setStatus}
                            options={[
                              'all',
                              'In library',
                              'Changes pending',
                              'In progress',
                              'Reference only',
                              'Archived',
                            ].map((value) => [value, value === 'all' ? 'All statuses' : value])}
                          />
                          <WorkspaceFilterSelect
                            label="Content pack"
                            value={bundleFilter}
                            onChange={setBundle}
                            options={[
                              ['all', 'All content packs'],
                              ...collection.bundles.map(({ id, name }) => [id, name] as const),
                            ]}
                          />
                        </>
                      )}
                      <WorkspaceFilterSelect
                        label="Sort homebrew"
                        value={sort}
                        onChange={setSort}
                        active={false}
                        options={[
                          ['name', 'Name A–Z'],
                          ['name-desc', 'Name Z–A'],
                          ['status', 'Status'],
                        ]}
                      />
                    </WorkspaceFilterBar>
                    {feedback}
                    {!loaded ? (
                      <p role="status">Loading your homebrew…</p>
                    ) : (
                      <>
                        <p role="status" className="text-xs text-muted-foreground">
                          {bundles ? bundleRows.length : filtered.length}{' '}
                          {bundles ? 'content packs' : 'entries'}
                        </p>
                        <ul
                          ref={listHost}
                          aria-label={bundles ? 'Homebrew content packs' : 'Homebrew entries'}
                          className={virtualized ? 'relative' : 'space-y-2'}
                          style={
                            virtualized ? { height: rowVirtualizer.getTotalSize() } : undefined
                          }
                        >
                          {bundles
                            ? bundleRows.map((bundle) => (
                                <li
                                  key={bundle.id}
                                  className="flex items-stretch overflow-hidden rounded-lg border border-border hover:bg-surface-hover"
                                >
                                  <button
                                    type="button"
                                    data-entry-selection
                                    onClick={() => select('bundle', bundle.id)}
                                    aria-pressed={detailBundle?.id === bundle.id}
                                    className="flex min-w-0 flex-1 items-center gap-3 p-2 text-left"
                                  >
                                    <FolderPlus
                                      aria-hidden
                                      className="size-7 shrink-0 text-primary"
                                    />
                                    <span className="min-w-0 flex-1">
                                      <span data-entry-name className="wrap-anywhere font-semibold">
                                        {bundle.name}
                                        {bundle.archived && (
                                          <Badge variant="outline" className="ml-2">
                                            Archived
                                          </Badge>
                                        )}
                                      </span>
                                      <span
                                        data-entry-summary
                                        className="mt-1 block text-sm text-muted-foreground"
                                      >
                                        {bundle.content
                                          .map(
                                            ({ count, label }) => `${count} ${label.toLowerCase()}`,
                                          )
                                          .join(' · ') ||
                                          (bundle.referenceCount
                                            ? `${bundle.referenceCount} references`
                                            : 'No entries yet')}
                                        {bundle.content.length > 0 &&
                                          bundle.referenceCount > 0 &&
                                          ` · ${bundle.referenceCount} references`}
                                      </span>
                                      {bundle.description && (
                                        <span className="mt-1 block text-sm text-muted-foreground wrap-anywhere">
                                          {bundle.description}
                                        </span>
                                      )}
                                    </span>
                                  </button>
                                  <HomebrewRowActions
                                    onAction={(trigger) => {
                                      actionTrigger.current = trigger
                                    }}
                                    name={bundle.name}
                                    actions={[
                                      ...(bundle.archived ||
                                      members(bundle.id).some(
                                        (entry) => entry.status === 'Archived',
                                      )
                                        ? [
                                            {
                                              id: 'restore',
                                              label: 'Restore content pack',
                                              icon: ArrowCounterClockwise,
                                              run: () =>
                                                void run(() =>
                                                  change({ kind: 'restore-bundle', id: bundle.id }),
                                                ),
                                            },
                                          ]
                                        : []),
                                      {
                                        id: 'copy',
                                        label: 'Duplicate',
                                        icon: Copy,
                                        run: () =>
                                          void run(() =>
                                            change({ kind: 'duplicate-bundle', id: bundle.id }),
                                          ),
                                      },
                                      {
                                        id: 'export',
                                        label: 'Export content pack',
                                        icon: Export,
                                        run: () =>
                                          requestExport(bundle.entryIds, bundle.name, bundle),
                                      },
                                      {
                                        id: 'edit',
                                        label: 'Edit content pack',
                                        icon: PencilSimple,
                                        run: () => editBundle(bundle),
                                      },
                                      {
                                        id: 'discard',
                                        label: 'Delete content pack',
                                        icon: Trash,
                                        run: () => setConfirm({ bundle }),
                                      },
                                    ]}
                                  />
                                </li>
                              ))
                            : visibleEntries.map(({ entry, virtual }) => (
                                <li
                                  key={entry.id}
                                  ref={virtualized ? rowVirtualizer.measureElement : undefined}
                                  data-index={virtual?.index}
                                  onFocusCapture={() => setFocusedEntryId(entry.id)}
                                  aria-posinset={virtual ? virtual.index + 1 : undefined}
                                  aria-setsize={virtual ? filtered.length : undefined}
                                  style={
                                    virtual
                                      ? {
                                          position: 'absolute',
                                          top: 0,
                                          left: 0,
                                          width: '100%',
                                          transform: `translateY(${virtual.start - rowVirtualizer.options.scrollMargin}px)`,
                                        }
                                      : undefined
                                  }
                                  className="flex items-stretch overflow-hidden rounded-lg border border-border hover:bg-surface-hover"
                                >
                                  <div
                                    data-entry-selection
                                    className="relative flex min-w-0 flex-1 items-center gap-3 p-2"
                                  >
                                    <HomebrewTypeIcon
                                      family={entry.family}
                                      className="size-6 shrink-0 text-primary"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <button
                                        type="button"
                                        onClick={() => select('entry', entry.id)}
                                        aria-pressed={selectedEntry?.id === entry.id}
                                        className="w-full text-left font-semibold wrap-anywhere after:absolute after:inset-0 after:content-['']"
                                      >
                                        <span data-entry-name>{entry.name}</span>{' '}
                                        <Badge
                                          variant="outline"
                                          className="ml-1 align-middle text-xs"
                                        >
                                          {entry.status}
                                        </Badge>
                                      </button>
                                      <div
                                        data-entry-summary
                                        className="mt-1 text-sm text-muted-foreground"
                                      >
                                        {
                                          homebrewPackFamilies.find(
                                            ([family]) => family === entry.family,
                                          )?.[1]
                                        }{' '}
                                        · {entry.edition}
                                        {membershipLinks(entry)}
                                      </div>
                                    </div>
                                  </div>
                                  <HomebrewRowActions
                                    onAction={(trigger) => {
                                      actionTrigger.current = trigger
                                    }}
                                    name={entry.name}
                                    actions={entryActions(entry)}
                                  />
                                </li>
                              ))}
                        </ul>
                        {!(bundles ? bundleRows.length : filtered.length) && (
                          <div className="py-10 text-center text-muted-foreground">
                            {term || count
                              ? 'No homebrew matches your search or filters.'
                              : bundles
                                ? 'Create a content pack to enable or share homebrew.'
                                : 'Create your first entry. You can organize it later.'}
                          </div>
                        )}
                      </>
                    )}
                    {bundles && (
                      <p className="border-t border-border pt-3 text-xs text-muted-foreground">
                        Enable content packs in Additional Content or the character creator.
                        Individual entries stay in your library and can belong to several packs.
                        Removing a content pack keeps its entries.
                      </p>
                    )}
                  </div>
                </div>
              }
              right={
                <section
                  ref={detailsPane}
                  tabIndex={-1}
                  aria-label="Homebrew details"
                  className="flex min-h-0 flex-1 flex-col outline-none"
                >
                  <WorkspacePaneHeader title="Details" />
                  <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4">
                    {reference ? (
                      <>
                        <p className="text-sm text-muted-foreground">
                          {reference.category} · Reference only
                        </p>
                        <GameContent entry={reference.entries} />
                        <Button variant="outline" onClick={() => setReference(undefined)}>
                          Back to content pack
                        </Button>
                      </>
                    ) : selectedEntry ? (
                      <>
                        <p className="text-sm text-muted-foreground">
                          {selectedEntry.status} · {selectedEntry.edition}
                          {membershipLinks(selectedEntry)}
                        </p>
                        {preview(selectedEntry)}
                        {selectedEntry.status === 'Reference only' && (
                          <p className="text-sm text-muted-foreground">
                            This imported entry is preserved for reference. Its unsupported
                            requirements or mechanics are not available for characters.
                          </p>
                        )}
                      </>
                    ) : detailBundle ? (
                      <>
                        <p className="text-sm text-muted-foreground wrap-anywhere">
                          {detailBundle.description}
                        </p>
                        <h3 className="font-semibold">Contents</h3>
                        {homebrewPackFamilies.map(([family, , label]) => {
                          const group = members(detailBundle.id).filter(
                            (entry) => entry.family === family,
                          )
                          return (
                            group.length > 0 && (
                              <section key={family} className="space-y-2">
                                <h4 className="text-sm font-medium">
                                  {label} ({group.length})
                                </h4>
                                <ul className="space-y-1">
                                  {group.map((entry) => (
                                    <li
                                      key={entry.id}
                                      className="flex items-center justify-between gap-3"
                                    >
                                      {contentLink(entry, () =>
                                        select('bundle', detailBundle.id, entry.id),
                                      )}
                                      <span className="flex items-center gap-2 text-xs text-muted-foreground">
                                        {(entry.draft || entry.status === 'Reference only') &&
                                          entry.status}
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              </section>
                            )
                          )
                        })}
                        {bundleReferences(detailBundle).length > 0 && (
                          <section aria-label="Other references" className="space-y-2">
                            <h3 className="font-semibold">
                              Other references ({bundleReferences(detailBundle).length})
                            </h3>
                            {bundleReferences(detailBundle).map((entry) => (
                              <div key={entry.id}>
                                <HomebrewContentLink
                                  reference={entry}
                                  onSelect={() => setReference(entry)}
                                />
                                <span className="ml-2 text-xs text-muted-foreground">
                                  {entry.category} · Reference only
                                </span>
                              </div>
                            ))}
                          </section>
                        )}
                        {!members(detailBundle.id).length && (
                          <p className="text-sm text-muted-foreground">
                            Use Edit on the content pack row to choose its entries.
                          </p>
                        )}
                        {bundleMember && (
                          <section
                            aria-label="Selected content pack entry"
                            className="border-t border-border pt-4"
                          >
                            {preview(bundleMember)}
                          </section>
                        )}
                      </>
                    ) : (
                      <HomebrewEmptyPane title="Select an individual entry or content pack">
                        <p>Browse its details here, or use its edit action to open the form.</p>
                      </HomebrewEmptyPane>
                    )}
                  </div>
                </section>
              }
            />
          </WorkspaceBody>
          <Dialog
            open={!!assigning}
            onOpenChange={(open) => {
              if (!busy && !open) setAssigning(undefined)
            }}
          >
            <DialogContent {...dialogFocus} closeDisabled={busy}>
              <DialogHeader>
                <DialogTitle ref={dialogTitle} tabIndex={-1} className="outline-none">
                  Add to content pack
                </DialogTitle>
                <DialogDescription>
                  Choose a pack for {assigning?.name}. Enable the pack in Additional Content to use
                  it on a character.
                </DialogDescription>
              </DialogHeader>
              <div className="max-h-72 space-y-2 overflow-y-auto">
                {collection.bundles
                  .filter((bundle) => !bundle.archived)
                  .map((bundle) => (
                    <Button
                      key={bundle.id}
                      variant="outline"
                      className="w-full justify-between"
                      disabled={busy || assigning?.memberships.some(({ id }) => id === bundle.id)}
                      onClick={() =>
                        void run(async () => {
                          if (!assigning) return
                          if (assigning.draft) await onMembership(assigning, bundle.id, false)
                          else
                            await change({
                              kind: 'members',
                              id: bundle.id,
                              entryIds: [assigning.id],
                            })
                          setAssigning(undefined)
                        })
                      }
                    >
                      {bundle.name}
                      {assigning?.memberships.some(({ id }) => id === bundle.id) && (
                        <span>Included</span>
                      )}
                    </Button>
                  ))}
                {!collection.bundles.length && (
                  <p className="text-sm text-muted-foreground">
                    Create a content pack, then add this entry.
                  </p>
                )}
              </div>
              <DialogFooter>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setAssigning(undefined)
                    onNewBundle(newButton.current)
                  }}
                >
                  New content pack
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Dialog
            open={!!editing}
            onOpenChange={(open) => {
              if (!busy && !open) setEditing(undefined)
            }}
          >
            <DialogContent {...dialogFocus} closeDisabled={busy} className="sm:max-w-2xl">
              <DialogHeader>
                <DialogTitle ref={dialogTitle} tabIndex={-1} className="outline-none">
                  Edit content pack
                </DialogTitle>
                <DialogDescription>
                  Update the name, description and included entries. Removing an entry keeps it in
                  your library and other content packs.
                </DialogDescription>
              </DialogHeader>
              {editing && (
                <form
                  className="space-y-4"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void run(saveBundle)
                  }}
                >
                  <label htmlFor={bundleNameId} className="grid gap-2 text-sm">
                    Content pack name
                    <Input
                      id={bundleNameId}
                      required
                      maxLength={128}
                      value={editing.name}
                      onChange={(event) =>
                        setEditing({ ...editing, name: event.currentTarget.value })
                      }
                    />
                  </label>
                  <label htmlFor={descriptionId} className="grid gap-2 text-sm">
                    Description (optional)
                    <Textarea
                      id={descriptionId}
                      maxLength={1000}
                      value={editing.description}
                      onChange={(event) =>
                        setEditing({ ...editing, description: event.currentTarget.value })
                      }
                    />
                  </label>
                  <section aria-label="Content pack membership" className="space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-sm font-semibold">Entries</h3>
                      <span className="text-xs text-muted-foreground">
                        {editing.entryIds.length} selected
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Input
                        aria-label="Search existing entries"
                        placeholder="Search your entries…"
                        value={memberQuery}
                        onChange={(event) => setMemberQuery(event.currentTarget.value)}
                        className="min-w-40 flex-1"
                      />
                      <WorkspaceFilterSelect
                        label="Entry type"
                        value={memberType}
                        onChange={setMemberType}
                        options={[
                          ['all', 'All types'],
                          ...homebrewPackFamilies.map(
                            ([family, , label]) => [family, label] as const,
                          ),
                        ]}
                      />
                    </div>
                    <ul
                      className="max-h-64 space-y-2 overflow-auto"
                      aria-label="Entries to include"
                    >
                      {entries
                        .filter(
                          (entry) =>
                            (memberType === 'all' || entry.family === memberType) &&
                            entry.name
                              .toLocaleLowerCase()
                              .includes(memberQuery.toLocaleLowerCase()),
                        )
                        .map((entry) => (
                          <li key={entry.id}>
                            <label className="flex items-center gap-3 rounded-md border p-3">
                              <input
                                type="checkbox"
                                checked={editing.entryIds.includes(entry.id)}
                                disabled={busy}
                                onChange={() =>
                                  setEditing({
                                    ...editing,
                                    entryIds: editing.entryIds.includes(entry.id)
                                      ? editing.entryIds.filter((id) => id !== entry.id)
                                      : [...editing.entryIds, entry.id],
                                  })
                                }
                              />
                              <HomebrewTypeIcon family={entry.family} />
                              <span className="min-w-0 flex-1">
                                <span className="wrap-anywhere">{entry.name}</span>
                                <span className="mt-1 block text-xs text-muted-foreground">
                                  {entry.edition} · {entry.status}
                                </span>
                              </span>
                            </label>
                          </li>
                        ))}
                    </ul>
                    {!entries.length && (
                      <p className="text-sm text-muted-foreground">
                        Create entries from the Individual Entries tab, then include them here.
                      </p>
                    )}
                  </section>
                  {actionError && (
                    <p role="alert" className="text-sm text-destructive">
                      {actionError}
                    </p>
                  )}
                  <DialogFooter>
                    <Button
                      variant="outline"
                      type="button"
                      disabled={busy}
                      onClick={() => setEditing(undefined)}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" disabled={busy || !editing.name.trim()}>
                      Save content pack
                    </Button>
                  </DialogFooter>
                </form>
              )}
            </DialogContent>
          </Dialog>
          <AlertDialog
            open={!!confirm}
            onOpenChange={(open) => {
              if (!busy && !open) setConfirm(undefined)
            }}
          >
            <AlertDialogContent
              onOpenAutoFocus={rememberDialogFocus}
              onCloseAutoFocus={restoreDialogFocus}
            >
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {confirm?.bundle
                    ? 'Delete this content pack?'
                    : confirm?.discard
                      ? 'Discard changes to this entry?'
                      : 'Delete this entry?'}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {confirm?.bundle
                    ? `${confirm.bundle.name}. Entries stay in your library and other content packs unless you also choose to delete them below.`
                    : confirm?.discard
                      ? 'The saved library version stays unchanged.'
                      : `${confirm?.entry?.name}. This removes the entry from your library and all its content packs. Saved character selections are kept for recovery when matching content is available again.`}
                </AlertDialogDescription>
              </AlertDialogHeader>
              {confirm?.bundle && members(confirm.bundle.id).length > 0 && (
                <label className="flex items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    checked={deleteBundleEntries}
                    disabled={busy}
                    onChange={(event) => setDeleteBundleEntries(event.currentTarget.checked)}
                  />
                  <span>
                    Also delete all {members(confirm.bundle.id).length} entries in this content pack
                    from My homebrew
                    <span className="mt-1 block text-muted-foreground">
                      This removes these entries from every content pack. Saved character selections
                      are kept for recovery.
                    </span>
                  </span>
                </label>
              )}
              {!!deletionEntries.length && (
                <div className="space-y-2 text-sm">
                  <p>
                    Content packs:{' '}
                    {[
                      ...new Set(
                        deletionEntries.flatMap(({ memberships }) =>
                          memberships.map(({ name }) => name),
                        ),
                      ),
                    ].join(', ') || 'None'}
                  </p>
                  <p>
                    Characters using this content:{' '}
                    {affectedCharacters.map(({ name }) => name).join(', ') || 'None'}
                  </p>
                  {dependants.length > 0 && (
                    <p role="alert">
                      Edit or remove dependent entries first:{' '}
                      {dependants.map(({ row }) => String(asObject(row).name)).join(', ')}.
                    </p>
                  )}
                </div>
              )}
              {actionError && (
                <p role="alert" className="text-sm text-destructive">
                  {actionError}
                </p>
              )}
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>
                  Keep {confirm?.bundle ? 'content pack' : 'entry'}
                </AlertDialogCancel>
                <Button
                  variant="destructive"
                  disabled={busy || dependants.length > 0}
                  onClick={() =>
                    void run(async () => {
                      const state = useGameDataStore.getState()
                      const people = useCharacterStore.getState()
                      const reviewed = confirmationBasis.current
                      if (
                        !reviewed ||
                        reviewed.library !== state.homebrewLibrary ||
                        reviewed.characters !== people.characters ||
                        reviewed.active !== people.activeCharacter
                      ) {
                        setConfirm(undefined)
                        throw new Error(
                          'Your library or characters changed. Review the deletion again.',
                        )
                      }
                      if (confirm?.bundle)
                        await change({
                          kind: 'delete-bundle',
                          id: confirm.bundle.id,
                          deleteEntries: deleteBundleEntries,
                        })
                      else if (confirm?.entry) {
                        if (confirm.discard || confirm.entry.status === 'In progress')
                          await onDiscard(confirm.entry)
                        else {
                          await change({ kind: 'delete-entry', id: confirm.entry.id })
                          if (confirm.entry.draft) {
                            try {
                              await onDiscard(confirm.entry)
                            } catch {
                              toast.warning(
                                'The entry was deleted; saved-work cleanup needs retrying.',
                              )
                            }
                          }
                        }
                      }
                      if (confirm?.bundle && !deleteBundleEntries) {
                        try {
                          for (const entry of members(confirm.bundle.id))
                            if (entry.status === 'In progress')
                              await onMembership(entry, confirm.bundle.id, true)
                        } catch {
                          toast.warning(
                            'Your unfinished entries are kept. Their deleted content pack will be ignored when you save them.',
                          )
                        }
                      }
                      if (confirm?.bundle && deleteBundleEntries) {
                        try {
                          for (const entry of deletionEntries)
                            if (entry.draft) await onDiscard(entry)
                        } catch {
                          toast.warning(
                            'The content pack was deleted; some saved work could not be cleaned up. Deleted entries cannot be added back by stale work.',
                          )
                        }
                      }
                      setConfirm(undefined)
                      setSelection(undefined)
                      heading.current?.focus()
                    })
                  }
                >
                  {confirm?.discard
                    ? 'Discard changes'
                    : confirm?.bundle
                      ? deleteBundleEntries
                        ? 'Delete content pack and entries'
                        : 'Delete content pack'
                      : 'Delete entry'}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          <Dialog
            open={!!exporting}
            onOpenChange={(open) => {
              if (!busy && !open) setExporting(undefined)
            }}
          >
            <DialogContent {...dialogFocus} closeDisabled={busy}>
              <DialogHeader>
                <DialogTitle ref={dialogTitle} tabIndex={-1} className="outline-none">
                  Export {exporting?.name}
                </DialogTitle>
                <DialogDescription>
                  Export saved library versions with the homebrew entries they depend on.
                </DialogDescription>
              </DialogHeader>
              {!!exporting?.unfinished.length && (
                <div className="space-y-2 text-sm">
                  <p>
                    Unfinished entries are excluded. Pending changes are excluded; their saved
                    library versions are included.
                  </p>
                  <ul>
                    {exporting.unfinished.map((name) => (
                      <li key={name}>{name}</li>
                    ))}
                  </ul>
                </div>
              )}
              {originalExport?.originalDocument && (
                <p className="text-sm text-muted-foreground">
                  The original import includes its other entries and earlier content. Use it to
                  preserve unsupported fields or exact numeric values.
                </p>
              )}
              <DialogFooter>
                {originalExport?.originalDocument && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const saved = await exportHomebrewPack({
                          ...originalExport,
                          filename: originalExport.originalFilename ?? originalExport.filename,
                          document: originalExport.originalDocument ?? originalExport.document,
                        })
                        if (saved) setExporting(undefined)
                      })
                    }
                  >
                    Export original import
                  </Button>
                )}
                <Button
                  disabled={
                    busy ||
                    (!exporting?.ids.length && !exporting?.bundle?.referenceOriginIds.length)
                  }
                  onClick={() =>
                    void run(async () => {
                      if (!exporting || !library) return
                      const output = createHomebrewExport(library, exporting.ids, exporting.bundle)
                      const saved = await exportHomebrewPack({
                        id: 'export',
                        filename: `${exporting.name}.json`,
                        document: JSON.stringify(output),
                        sources: [],
                      })
                      if (saved) setExporting(undefined)
                    })
                  }
                >
                  Export saved versions
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </WorkspacePage>
      )}
    </HomebrewPackImporter>
  )
}
