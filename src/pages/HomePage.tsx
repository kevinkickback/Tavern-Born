import {
  CheckCircle,
  CopySimple,
  DotsThreeVertical,
  DownloadSimple,
  MagnifyingGlass,
  Plus,
  Trash,
  Upload,
  UserCircle,
  Users,
  WarningCircle,
} from '@phosphor-icons/react'
import {
  type MouseEvent,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { AdditionalContentBadge } from '@/components/character/AdditionalContentBadge'
import { CharacterCard } from '@/components/character/CharacterCard'
import { CharacterActionButtons } from '@/components/character/CharacterCardActions'
import { CharacterContentOpeningDialog } from '@/components/character/CharacterContentOpeningDialog'
import { CharacterFavoriteButton } from '@/components/character/CharacterFavoriteButton'
import {
  CharacterLibraryControls,
  type LibraryFilter,
  type LibraryGroup,
  type LibrarySort,
} from '@/components/character/CharacterLibraryControls'
import { reportCharacterSaveError } from '@/components/character/characterSaveFeedback'
import { UnsupportedCharactersDialog } from '@/components/character/UnsupportedCharactersDialog'
import { CharacterCreationWizard } from '@/components/character/wizard/CharacterCreationWizard'
import { CharacterLibrarySidebarContext } from '@/components/layout/characterLibrarySidebar'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import { WorkspaceBody, WorkspacePage, WorkspaceToolbar } from '@/components/workspace'
import { useCharacterContentOpening } from '@/hooks/character/useCharacterContentOpening'
import { useLibraryAttention } from '@/hooks/character/useLibraryAttention'
import { useAsyncAction } from '@/hooks/ui/useAsyncAction'
import { desktopShortcutAriaKey, useDesktopShortcut } from '@/hooks/ui/useDesktopShortcut'
import { useRouteFocusTarget } from '@/hooks/ui/useRouteFocusTarget'
import { MAX_CHARACTER_SIZE } from '@/lib/calculations/gameRules'
import { getOriginEditionLabel } from '@/lib/calculations/originSystem'
import { getRaceDisplayName } from '@/lib/calculations/raceDisplay'
import {
  characterUsesContentOutsideCatalog,
  createGameDataAvailabilityIndex,
} from '@/lib/character/additionalContentAvailability'
import {
  decodeCharacterImport,
  LIBRARY_BACKUP_EXTENSION,
  MAX_LIBRARY_BACKUP_SIZE,
  type PreparedCharacterDownload,
  type PreparedLibraryRecoveryDownload,
  prepareCharacterDownload,
  prepareLibraryDownload,
  prepareUnsupportedCharacterDownload,
} from '@/lib/character/characterTransfer'
import { getTotalCharacterLevel } from '@/lib/characterUtils'
import { getReadinessFocus } from '@/lib/navigation/readinessFocus'
import { resolvePortraitSrc } from '@/lib/portraitConstants'
import { isPreV1CharacterSave } from '@/lib/schema/characterSchemaVersion'
import { dismissConfirmation, isConfirmationDismissed } from '@/lib/storage/hints'
import { cn } from '@/lib/utils'
import { useAppPreferencesStore } from '@/store/appPreferencesStore'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import type { Character } from '@/types/character'

const DELETE_CHARACTER_CONFIRMATION = 'delete-character'
const FAVORITES_GROUP = Symbol('favorites')

function downloadPreparedFile(file: PreparedCharacterDownload | PreparedLibraryRecoveryDownload) {
  const dataBlob = 'blob' in file ? file.blob : new Blob([file.text], { type: 'application/json' })
  const url = URL.createObjectURL(dataBlob)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = file.filename
    link.click()
  } finally {
    URL.revokeObjectURL(url)
  }
}

function savePreparedCharacterFile(file: PreparedCharacterDownload): Promise<boolean> {
  if (window.electronAPI?.saveCharacterFile) {
    return window.electronAPI.saveCharacterFile(file.filename, file.text)
  }
  downloadPreparedFile(file)
  return Promise.resolve(false)
}

interface CharacterImportReport {
  imported: Array<{
    label: string
    name: string
    originalName: string
    idChanged: boolean
  }>
  failures: Array<{
    label: string
    reason: string
    kind: 'parse' | 'validation' | 'format' | 'size' | 'storage'
  }>
}

interface CharacterListRowProps {
  character: Character
  isActive: boolean
  selectionMode: boolean
  isSelected: boolean
  onLoad: (id: string, opener: HTMLButtonElement | null) => void
  onToggleSelect: (id: string) => void
  onExport: (character: Character) => void
  onDuplicate: (character: Character) => void
  onDelete: (id: string, opener?: HTMLElement | null) => void
  highlighted?: boolean
  usesAdditionalContent?: boolean
  isLibraryPending?: boolean
}

function CharacterListRow({
  character,
  isActive,
  selectionMode,
  isSelected,
  onLoad,
  onToggleSelect,
  onExport,
  onDuplicate,
  onDelete,
  highlighted = false,
  usesAdditionalContent = false,
  isLibraryPending = false,
}: CharacterListRowProps) {
  const { ref: routeFocusRef, highlighted: routeFocusHighlighted } =
    useRouteFocusTarget<HTMLDivElement>(highlighted)
  const name = character.name || 'Unnamed Character'
  const actionsTrigger = useRef<HTMLButtonElement>(null)
  const actions = {
    duplicate: () => onDuplicate(character),
    export: () => onExport(character),
    delete: () => onDelete(character.id),
  }
  const summary =
    [getRaceDisplayName(character.race, character.subrace), character.classProgression[0]?.name]
      .filter(Boolean)
      .join(' · ') || 'Unspecified'

  return (
    <div
      ref={routeFocusRef}
      className={cn(
        '@container relative flex min-h-14 items-center border-b border-border/70 px-3 transition-colors hover:bg-secondary/40',
        isActive && 'bg-secondary/60',
        isSelected && 'bg-primary/10',
        routeFocusHighlighted && 'animate-route-focus',
      )}
    >
      {isActive && <span className="absolute inset-y-2 left-0 w-0.5 bg-primary" />}
      {selectionMode && (
        <Checkbox
          disabled={isLibraryPending}
          checked={isSelected}
          onCheckedChange={() => onToggleSelect(character.id)}
          aria-label={`Select ${name}`}
          className="mr-3"
        />
      )}
      <button
        type="button"
        disabled={selectionMode && isLibraryPending}
        onClick={(event) =>
          selectionMode ? onToggleSelect(character.id) : onLoad(character.id, event.currentTarget)
        }
        className="grid min-w-0 flex-1 grid-cols-[auto_auto_minmax(0,1fr)] items-center gap-x-2 py-2 text-left sm:flex sm:gap-3"
      >
        <div className="row-span-2 flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
          {character.portrait ? (
            <img
              src={resolvePortraitSrc(character.portrait)}
              alt=""
              className="size-full object-cover"
            />
          ) : (
            <Users className="size-4 text-muted-foreground" />
          )}
        </div>
        <div className="col-span-2 min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold">{name}</span>
            {isActive && (
              <span className="rounded-sm bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                Active
              </span>
            )}
            {usesAdditionalContent && <AdditionalContentBadge />}
          </div>
          <p className="truncate text-xs text-muted-foreground">{summary}</p>
        </div>
        <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted-foreground sm:w-16">
          Level {getTotalCharacterLevel(character)}
        </span>
        <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted-foreground sm:w-[4.5rem]">
          {getOriginEditionLabel(character.originSystem)}
        </span>
        <span className="hidden w-24 shrink-0 text-xs tabular-nums text-muted-foreground lg:block">
          {new Date(character.lastModified).toLocaleDateString()}
        </span>
      </button>
      {!selectionMode && (
        <div className="ml-1 flex shrink-0 items-center">
          <CharacterFavoriteButton id={character.id} name={name} />
          <div className="hidden items-center @min-[28rem]:flex">
            <CharacterActionButtons name={name} actions={actions} pending={isLibraryPending} />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-8 @min-[28rem]:hidden"
                ref={actionsTrigger}
                aria-label={`Actions for ${name}`}
              >
                <DotsThreeVertical />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={isLibraryPending} onSelect={actions.duplicate}>
                <CopySimple /> Duplicate
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={actions.export}>
                <DownloadSimple /> Export
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={isLibraryPending}
                variant="destructive"
                onSelect={() => onDelete(character.id, actionsTrigger.current)}
              >
                <Trash /> Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  )
}

interface HomePageProps {
  showCompatibilityDialog?: boolean
  readinessFocus?: string | null
}

interface PendingCharacterChange {
  id?: string
  editSession: symbol
}

export function HomePage({ readinessFocus, showCompatibilityDialog = true }: HomePageProps = {}) {
  const librarySidebar = useContext(CharacterLibrarySidebarContext)
  const characters = useCharacterStore((state) => state.characters)
  const activeCharacterId = useCharacterStore((state) => state.activeCharacterId)
  const hasUnsavedChanges = useCharacterStore((state) => state.hasUnsavedChanges())
  const characterSearch = useRef<HTMLInputElement>(null)
  const importButton = useRef<HTMLButtonElement>(null)
  const importReportTitle = useRef<HTMLHeadingElement>(null)
  const opening = useCharacterContentOpening({ fallbackFocusRef: characterSearch })
  const { requestOpen, rememberTrigger, restoreFocus } = opening
  const deleteCharacters = useCharacterStore((state) => state.deleteCharacters)
  const duplicateCharacter = useCharacterStore((state) => state.duplicateCharacter)
  const { isPending: isLibraryPending, run: runLibraryAction } = useAsyncAction()
  const { isPending: isDiscardPending, run: runDiscardAction } = useAsyncAction()
  const { run: runCharacterExport } = useAsyncAction()
  const unsupportedCharacters = useCharacterStore((state) => state.unsupportedCharacters)
  const dismissUnsupportedCharacters = useCharacterStore(
    (state) => state.dismissUnsupportedCharacters,
  )
  const gameData = useGameDataStore((state) => state.gameData)
  const protectCatalog = useGameDataStore((state) => state.protectCatalog)
  const viewMode = useAppPreferencesStore((state) => state.characterViewMode)
  const favoriteCharacterIds = useAppPreferencesStore((state) => state.favoriteCharacterIds)
  const favorites = useMemo(() => new Set(favoriteCharacterIds), [favoriteCharacterIds])
  const [showCreateWizard, setShowCreateWizard] = useState(false)
  const createWizardTrigger = useRef<HTMLElement>(null)
  const [pendingChange, setPendingChange] = useState<PendingCharacterChange | null>(null)
  const changeOpen = pendingChange !== null
  const isChangePending = isLibraryPending || isDiscardPending
  const switching = !!pendingChange?.id
  useLayoutEffect(() => {
    if (changeOpen) return protectCatalog()
  }, [changeOpen, protectCatalog])
  const [pendingDeleteCharacterId, setPendingDeleteCharacterId] = useState<string | null>(null)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [skipDeleteConfirmation, setSkipDeleteConfirmation] = useState(false)
  const skipDeleteConfirmationId = useId()
  const [confirmBulkDeleteOpen, setConfirmBulkDeleteOpen] = useState(false)
  const [importReport, setImportReport] = useState<CharacterImportReport | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('all')
  const [sortBy, setSortBy] = useState<LibrarySort>('recent')
  const [groupBy, setGroupBy] = useState<LibraryGroup>('none')
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedCharacterIds, setSelectedCharacterIds] = useState<string[]>([])
  const focusCharacterName = readinessFocus === 'identity:name'
  const additionalContentCharacterIds = useMemo(() => {
    if (!gameData) return new Set<string>()
    const availability = createGameDataAvailabilityIndex(gameData)
    return new Set(
      characters
        .filter((character) => characterUsesContentOutsideCatalog(character, availability))
        .map((character) => character.id),
    )
  }, [characters, gameData])

  const needsAttention = useLibraryAttention(characters, gameData, additionalContentCharacterIds)
  const checkingAttention = libraryFilter === 'attention' && !needsAttention
  const viewCounts = useMemo(() => {
    const classicCount = characters.filter((character) => character.originSystem === '2014').length
    return {
      all: characters.length,
      '2014': classicCount,
      '2024': characters.length - classicCount,
      attention: needsAttention?.size ?? null,
    }
  }, [characters, needsAttention])

  const sortedCharacters = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    const sorted = characters.filter((character) => {
      if (libraryFilter === 'attention' && !needsAttention?.has(character.id)) return false
      if (
        (libraryFilter === '2014' || libraryFilter === '2024') &&
        character.originSystem !== libraryFilter
      )
        return false
      if (!query) return true
      return [
        character.name,
        character.race,
        character.classProgression[0]?.name,
        character.details?.alignment,
        character.details?.playerName,
      ].some((value) => value?.toLowerCase().includes(query))
    })
    sorted.sort((a, b) => {
      const favoriteOrder = Number(favorites.has(b.id)) - Number(favorites.has(a.id))
      if (favoriteOrder) return favoriteOrder
      if (sortBy === 'recent') {
        return new Date(b.lastModified).getTime() - new Date(a.lastModified).getTime()
      }
      if (sortBy === 'name-asc') return (a.name || '').localeCompare(b.name || '')
      if (sortBy === 'name-desc') return (b.name || '').localeCompare(a.name || '')
      if (sortBy === 'level-desc') return getTotalCharacterLevel(b) - getTotalCharacterLevel(a)
      return getTotalCharacterLevel(a) - getTotalCharacterLevel(b)
    })
    return sorted
  }, [characters, favorites, libraryFilter, needsAttention, searchQuery, sortBy])

  const groupedCharacters = useMemo(() => {
    if (groupBy === 'none') return null
    const groups = new Map<string | typeof FAVORITES_GROUP, Character[]>()
    for (const character of sortedCharacters) {
      let key: string | typeof FAVORITES_GROUP
      if (favorites.has(character.id)) key = FAVORITES_GROUP
      else if (groupBy === 'class') {
        key =
          character.classProgression.length > 1
            ? 'Multiclass'
            : character.classProgression[0]?.name || 'Unknown'
      } else if (groupBy === 'alignment') key = character.details?.alignment || 'Unknown'
      else key = character.details?.playerName || 'Unknown'
      groups.set(key, [...(groups.get(key) ?? []), character])
    }
    return groups
  }, [favorites, groupBy, sortedCharacters])

  const allSelected =
    sortedCharacters.length > 0 &&
    sortedCharacters.every((character) => selectedCharacterIds.includes(character.id))
  const hiddenSelectionCount =
    selectedCharacterIds.length -
    sortedCharacters.filter((character) => selectedCharacterIds.includes(character.id)).length

  const handleLoadCharacter = useCallback(
    (id: string, opener: HTMLButtonElement | null) => {
      if (id === activeCharacterId) return
      rememberTrigger(opener)
      if (hasUnsavedChanges) {
        setPendingChange({ id, editSession: useCharacterStore.getState().editSession })
        return
      }
      requestOpen(id)
    },
    [activeCharacterId, hasUnsavedChanges, rememberTrigger, requestOpen],
  )

  const getCreateWizardReturnFocus = () => {
    const trigger = createWizardTrigger.current
    return trigger?.isConnected && !trigger.matches('body, :disabled')
      ? trigger
      : characterSearch.current
  }

  const requestCreate = (trigger: Element | null) => {
    createWizardTrigger.current = trigger instanceof HTMLElement ? trigger : null
    const state = useCharacterStore.getState()
    if (state.hasUnsavedChanges()) {
      rememberTrigger(trigger)
      setPendingChange({ editSession: state.editSession })
    } else setShowCreateWizard(true)
  }

  const canCreateWithShortcut =
    !isChangePending && !changeOpen && !showCreateWizard && !opening.pending
  const createShortcut = canCreateWithShortcut ? desktopShortcutAriaKey('n') : undefined
  useDesktopShortcut('n', canCreateWithShortcut, () => requestCreate(document.activeElement))

  const handleCreateClick = (event: MouseEvent<HTMLButtonElement>) => {
    requestCreate(event.currentTarget)
  }

  const restoreLibraryDialogFocus = (event: Event) => {
    event.preventDefault()
    restoreFocus()
  }

  const finishCharacterChange = ({ id, editSession }: PendingCharacterChange) => {
    setPendingChange(null)
    if (useCharacterStore.getState().editSession !== editSession) return
    if (id) requestOpen(id)
    else setShowCreateWizard(true)
  }

  const saveAndContinue = (request: PendingCharacterChange) => {
    void runLibraryAction(async () => {
      const state = useCharacterStore.getState()
      if (state.editSession !== request.editSession) {
        setPendingChange(null)
        return
      }
      await state.saveActiveCharacter()
      const current = useCharacterStore.getState()
      if (current.editSession === request.editSession && current.hasUnsavedChanges()) {
        toast.error('The character has newer unsaved changes. Save again to continue.')
        return
      }
      finishCharacterChange(request)
    }, reportCharacterSaveError)
  }

  const reportLibraryError = useCallback((error: unknown) => {
    toast.error(
      error instanceof Error ? error.message : 'Could not save library changes. Please try again.',
    )
  }, [])

  const discardAndContinue = (request: PendingCharacterChange) => {
    if (request.id) {
      finishCharacterChange(request)
      return
    }
    void runDiscardAction(async () => {
      const discarded = await useCharacterStore
        .getState()
        .discardActiveCharacterDraft(request.editSession)
      setPendingChange(null)
      if (discarded) setShowCreateWizard(true)
    }, reportLibraryError)
  }

  const removeCharacter = useCallback(
    (id: string, skipWarning = false) =>
      runLibraryAction(async () => {
        await deleteCharacters([id])
        useAppPreferencesStore.getState().removeCharacterFavorites([id])
        if (skipWarning) dismissConfirmation(DELETE_CHARACTER_CONFIRMATION)
        toast.success('Character deleted')
        setSelectedCharacterIds((previous) => previous.filter((selectedId) => selectedId !== id))
        setPendingDeleteCharacterId(null)
        setConfirmDeleteOpen(false)
      }, reportLibraryError),
    [deleteCharacters, reportLibraryError, runLibraryAction],
  )

  const handleDeleteCharacter = useCallback(
    (id: string, opener?: HTMLElement | null) => {
      if (isLibraryPending) return
      if (isConfirmationDismissed(DELETE_CHARACTER_CONFIRMATION)) {
        void removeCharacter(id)
        return
      }
      rememberTrigger(opener ?? undefined)
      setSkipDeleteConfirmation(false)
      setPendingDeleteCharacterId(id)
      setConfirmDeleteOpen(true)
    },
    [isLibraryPending, rememberTrigger, removeCharacter],
  )

  const handleToggleCharacterSelection = (id: string) => {
    if (isLibraryPending) return
    setSelectedCharacterIds((previous) =>
      previous.includes(id)
        ? previous.filter((selectedId) => selectedId !== id)
        : [...previous, id],
    )
  }

  const handleToggleAllSelection = () => {
    if (isLibraryPending) return
    const visibleIds = sortedCharacters.map((character) => character.id)
    setSelectedCharacterIds((previous) =>
      allSelected
        ? previous.filter((id) => !visibleIds.includes(id))
        : Array.from(new Set([...previous, ...visibleIds])),
    )
  }

  const confirmDeleteSelected = () =>
    runLibraryAction(async () => {
      await deleteCharacters(selectedCharacterIds)
      useAppPreferencesStore.getState().removeCharacterFavorites(selectedCharacterIds)
      setSelectedCharacterIds([])
      setSelectionMode(false)
      setConfirmBulkDeleteOpen(false)
      toast.success('Selected characters deleted')
    }, reportLibraryError)

  const handleToggleSelectionMode = () => {
    if (isLibraryPending) return
    setSelectionMode((enabled) => {
      if (enabled) setSelectedCharacterIds([])
      return !enabled
    })
  }

  const handleExportCharacter = useCallback(
    (character: Character) =>
      runCharacterExport(
        async () => {
          if (await savePreparedCharacterFile(prepareCharacterDownload(character))) {
            toast.success('Character exported successfully')
          }
        },
        (error) => {
          toast.error(
            'Could not export the character.',
            error instanceof Error ? { description: error.message } : undefined,
          )
        },
      ),
    [runCharacterExport],
  )

  const handleExportUnsupportedCharacters = useCallback(() => {
    try {
      const backup = prepareUnsupportedCharacterDownload(unsupportedCharacters)
      downloadPreparedFile(backup)
      if ('blob' in backup && backup.blob.size > MAX_LIBRARY_BACKUP_SIZE) {
        toast.warning('Character backup exported', {
          description:
            'This backup exceeds the 250 MB import limit. For individual recovery, save each record in the characters array as its own .tbc file.',
          duration: 10000,
        })
      } else {
        toast.success('Character backup exported')
      }
    } catch (error) {
      toast.error(
        'Could not export the character backup.',
        error instanceof Error ? { description: error.message } : undefined,
      )
    }
  }, [unsupportedCharacters])

  const exportLibrary = (selected: readonly Character[]) =>
    runCharacterExport(
      async () => {
        if (await savePreparedCharacterFile(prepareLibraryDownload(selected))) {
          toast.success(`${selected.length} character${selected.length === 1 ? '' : 's'} exported`)
        }
      },
      (error) => {
        toast.error(error instanceof Error ? error.message : 'Could not export the library backup.')
      },
    )

  const handleExportSelected = () => {
    const selected = characters.filter((character) => selectedCharacterIds.includes(character.id))
    exportLibrary(selected)
  }

  const handleDuplicateCharacter = (source: Character) =>
    runLibraryAction(async () => {
      await duplicateCharacter(source.id)
      toast.success('Character duplicated')
    }, reportLibraryError)

  const handleImportCharacter = () => {
    if (isLibraryPending) return
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = `.tbc,.json,${LIBRARY_BACKUP_EXTENSION}`
    input.multiple = true
    input.onchange = async (event) => {
      const files = Array.from((event.target as HTMLInputElement).files ?? [])
      if (files.length === 0) return
      await runLibraryAction(async () => {
        const report: CharacterImportReport = {
          imported: [],
          failures: [],
        }
        let isBulkImport = files.length > 1
        type ImportEntry = ReturnType<typeof decodeCharacterImport>['characters'][number]
        const pendingImports: Omit<ImportEntry, 'character'>[] = []
        async function* readImportCandidates() {
          for (const file of files) {
            const filename = file.name || 'character.tbc'
            const isBackupFile = filename.toLowerCase().endsWith(LIBRARY_BACKUP_EXTENSION)
            const limit = isBackupFile ? MAX_LIBRARY_BACKUP_SIZE : MAX_CHARACTER_SIZE
            if (file.size > limit) {
              const maxMB = (limit / (1024 * 1024)).toFixed(0)
              report.failures.push({
                label: filename,
                reason: `${isBackupFile ? 'Library backup' : 'Character file'} exceeds the ${maxMB}MB safety limit.`,
                kind: 'size',
              })
              continue
            }
            let decoded: ReturnType<typeof decodeCharacterImport>
            try {
              decoded = decodeCharacterImport(await file.text(), filename)
            } catch (error) {
              report.failures.push({
                label: filename,
                reason: error instanceof Error ? error.message : 'Unknown error',
                kind: 'storage',
              })
              continue
            }
            isBulkImport ||= decoded.isLibraryBackup
            report.failures.push(...decoded.failures)
            for (const { character, ...entry } of decoded.characters) {
              pendingImports.push(entry)
              yield character
            }
          }
        }
        const rejected = new Set<number>()
        try {
          const added = await useCharacterStore
            .getState()
            .importCharacters(readImportCandidates(), (index, reason) => {
              rejected.add(index)
              report.failures.push({
                label: pendingImports[index].label,
                reason: `Invalid character structure: ${reason}`,
                kind: 'validation',
              })
            })
          const accepted = pendingImports.filter((_, index) => !rejected.has(index))
          added.forEach((character, index) => {
            const entry = accepted[index]
            if (!entry) return
            report.imported.push({
              label: entry.label,
              name: character.name,
              originalName: entry.originalName,
              idChanged: character.id !== entry.originalId,
            })
          })
        } catch (error) {
          const reason =
            error &&
            typeof error === 'object' &&
            'message' in error &&
            typeof error.message === 'string'
              ? error.message
              : 'Unknown storage error'
          for (const [index, { label }] of pendingImports.entries()) {
            if (!rejected.has(index)) report.failures.push({ label, reason, kind: 'storage' })
          }
        }
        if (isBulkImport) {
          setImportReport(report)
          return
        }
        if (report.imported.length === 1 && report.failures.length === 0) {
          if (
            report.imported[0]?.name !== report.imported[0]?.originalName ||
            report.imported[0]?.idChanged
          ) {
            setImportReport(report)
          } else {
            toast.success('Character imported successfully')
          }
          return
        }
        const failure = report.failures[0]
        if (!failure) return
        if (failure.kind === 'size') toast.error(failure.reason)
        else if (failure.kind === 'validation') toast.error(`Invalid character: ${failure.reason}`)
        else toast.error(`Failed to import character: ${failure.reason}`)
      }, reportLibraryError)
    }
    input.click()
  }

  const renderCharacter = (character: Character) =>
    viewMode === 'gallery' ? (
      <CharacterCard
        key={character.id}
        character={character}
        onLoad={handleLoadCharacter}
        onDelete={handleDeleteCharacter}
        onExport={handleExportCharacter}
        onDuplicate={handleDuplicateCharacter}
        isActive={character.id === activeCharacterId}
        selectionMode={selectionMode}
        isSelected={selectedCharacterIds.includes(character.id)}
        onToggleSelect={handleToggleCharacterSelection}
        highlighted={focusCharacterName && character.id === activeCharacterId}
        usesAdditionalContent={additionalContentCharacterIds.has(character.id)}
        isLibraryPending={isLibraryPending}
      />
    ) : (
      <CharacterListRow
        key={character.id}
        character={character}
        onLoad={handleLoadCharacter}
        onDelete={handleDeleteCharacter}
        onExport={handleExportCharacter}
        onDuplicate={handleDuplicateCharacter}
        isActive={character.id === activeCharacterId}
        selectionMode={selectionMode}
        isSelected={selectedCharacterIds.includes(character.id)}
        onToggleSelect={handleToggleCharacterSelection}
        highlighted={focusCharacterName && character.id === activeCharacterId}
        usesAdditionalContent={additionalContentCharacterIds.has(character.id)}
        isLibraryPending={isLibraryPending}
      />
    )

  return (
    <WorkspacePage>
      {librarySidebar &&
        createPortal(
          <CharacterLibraryControls
            counts={viewCounts}
            filter={libraryFilter}
            onFilterChange={setLibraryFilter}
            sort={sortBy}
            onSortChange={setSortBy}
            group={groupBy}
            onGroupChange={setGroupBy}
            selectionMode={selectionMode}
            selectionDisabled={isLibraryPending}
            onToggleSelection={handleToggleSelectionMode}
          />,
          librarySidebar,
        )}
      <div className="shrink-0 bg-surface-raised">
        <WorkspaceToolbar className="h-auto min-h-11 flex-wrap gap-x-3 gap-y-1 border-b border-border-subtle bg-transparent px-4 py-1">
          {isLibraryPending && (
            <span role="status" className="text-xs text-muted-foreground">
              Saving changes…
            </span>
          )}
          <div className="relative min-w-44 flex-1">
            <MagnifyingGlass className="pointer-events-none absolute left-3 top-1/2 size-[18px] -translate-y-1/2 text-foreground/65" />
            <Input
              ref={characterSearch}
              type="search"
              aria-label="Search characters"
              placeholder="Search characters"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              className="h-9 border-border-strong bg-workspace-pane pl-9 pr-20 shadow-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/25"
            />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] tabular-nums text-muted-foreground">
              {checkingAttention ? '…' : sortedCharacters.length} / {characters.length}
            </span>
          </div>
          <div className="flex max-w-full flex-wrap items-center gap-1">
            <Button
              ref={importButton}
              variant="ghost"
              size="sm"
              className="h-9 gap-1.5 px-2 aria-disabled:pointer-events-none aria-disabled:opacity-50"
              aria-disabled={isLibraryPending || undefined}
              aria-busy={isLibraryPending || undefined}
              tabIndex={isLibraryPending ? -1 : undefined}
              onClick={handleImportCharacter}
            >
              <Upload /> Import
            </Button>
            {characters.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="h-9 gap-1.5 px-3"
                onClick={() => exportLibrary(characters)}
              >
                <DownloadSimple /> Export library
              </Button>
            )}
          </div>
        </WorkspaceToolbar>
      </div>

      {selectionMode && (
        <div className="flex h-10 shrink-0 items-center gap-3 border-b border-primary/30 bg-primary/10 px-3">
          <Checkbox
            disabled={isLibraryPending || checkingAttention}
            checked={allSelected}
            onCheckedChange={handleToggleAllSelection}
            aria-label={allSelected ? 'Deselect visible characters' : 'Select visible characters'}
          />
          <button
            type="button"
            disabled={isLibraryPending || checkingAttention}
            className="text-xs font-medium"
            onClick={handleToggleAllSelection}
          >
            {allSelected ? 'Deselect visible' : 'Select visible'}
          </button>
          <span className="text-xs text-muted-foreground">
            {selectedCharacterIds.length} selected
            {!checkingAttention && hiddenSelectionCount > 0 && ` (${hiddenSelectionCount} hidden)`}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="ml-auto h-7 gap-1.5"
            disabled={isLibraryPending || selectedCharacterIds.length === 0}
            onClick={handleExportSelected}
          >
            <DownloadSimple /> Export selected
          </Button>
          <Button
            variant="destructive"
            size="sm"
            className="h-7 gap-1.5"
            disabled={isLibraryPending || selectedCharacterIds.length === 0}
            onClick={(event) => {
              rememberTrigger(event.currentTarget)
              setConfirmBulkDeleteOpen(true)
            }}
          >
            <Trash /> Delete
          </Button>
        </div>
      )}

      <WorkspaceBody>
        {sortedCharacters.length === 0 ? (
          <div className="flex h-full min-h-72 flex-col items-center justify-center px-6 text-center">
            <Users className="size-10 text-muted-foreground" weight="duotone" />
            <h2 className="mt-4 text-base font-semibold">
              {characters.length === 0
                ? 'No Characters Yet'
                : checkingAttention
                  ? 'Checking which characters need attention…'
                  : searchQuery.trim()
                    ? `No characters match “${searchQuery}”`
                    : 'No characters match this filter.'}
            </h2>
            {characters.length === 0 && (
              <p className="mt-1 text-sm text-muted-foreground">
                Create your first character or import an existing Tavern-Born file.
              </p>
            )}
            <div className="mt-4 flex gap-2">
              <Button
                size="sm"
                className="gap-1.5"
                disabled={isLibraryPending}
                aria-keyshortcuts={createShortcut}
                onClick={handleCreateClick}
              >
                <Plus /> Create character
              </Button>
            </div>
          </div>
        ) : (
          <div className={cn(viewMode === 'gallery' && 'p-4')}>
            {groupedCharacters ? (
              <div className="space-y-5">
                <div className="flex h-12 items-center gap-3 border-b border-dashed border-border px-3 text-sm">
                  <Plus className="size-4 text-muted-foreground" />
                  <button
                    type="button"
                    className="cursor-pointer font-medium hover:text-primary"
                    disabled={isLibraryPending}
                    aria-keyshortcuts={createShortcut}
                    onClick={handleCreateClick}
                  >
                    Create character
                  </button>
                </div>
                {[...groupedCharacters.entries()].map(([group, groupCharacters]) => (
                  <section key={group === FAVORITES_GROUP ? 'favorites' : `group-${group}`}>
                    <div className="flex h-8 items-center gap-2 border-b border-border px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {group === FAVORITES_GROUP ? 'Favorites' : group}{' '}
                      <span className="font-normal tabular-nums">{groupCharacters.length}</span>
                    </div>
                    <div
                      className={cn(
                        viewMode === 'gallery' &&
                          'grid grid-cols-[repeat(auto-fill,minmax(min(100%,22.5rem),22.5rem))] justify-start gap-4 pt-4',
                      )}
                    >
                      {groupCharacters.map(renderCharacter)}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div
                className={cn(
                  viewMode === 'gallery' &&
                    'grid grid-cols-[repeat(auto-fill,minmax(min(100%,22.5rem),22.5rem))] justify-start gap-4',
                )}
              >
                {viewMode === 'gallery' ? (
                  <div className="grid aspect-[3/2] min-h-44 overflow-hidden rounded-xl border border-dashed border-border bg-muted/10 text-center">
                    <button
                      type="button"
                      aria-label="Create character"
                      data-character-action="new"
                      className="group relative flex min-h-0 cursor-pointer flex-col items-center justify-center gap-1.5 px-4 transition-colors hover:bg-primary/10 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                      disabled={isLibraryPending}
                      aria-keyshortcuts={createShortcut}
                      onClick={handleCreateClick}
                    >
                      <Plus className="size-5 text-muted-foreground transition-colors group-hover:text-primary" />
                      <span className="text-sm font-semibold">Create character</span>
                      <span className="text-[11px] text-muted-foreground">Start from scratch</span>
                    </button>
                  </div>
                ) : (
                  <div className="flex h-12 items-center gap-3 border-b border-dashed border-border px-3 text-sm">
                    <Plus className="size-4 text-muted-foreground" />
                    <button
                      type="button"
                      className="cursor-pointer font-medium hover:text-primary"
                      disabled={isLibraryPending}
                      aria-keyshortcuts={createShortcut}
                      onClick={handleCreateClick}
                    >
                      Create character
                    </button>
                  </div>
                )}
                {sortedCharacters.map(renderCharacter)}
              </div>
            )}
          </div>
        )}
      </WorkspaceBody>

      <CharacterCreationWizard
        open={showCreateWizard}
        onOpenChange={setShowCreateWizard}
        getReturnFocusTarget={getCreateWizardReturnFocus}
      />
      {showCompatibilityDialog && (
        <UnsupportedCharactersDialog
          count={unsupportedCharacters.length}
          hasPreV1Saves={unsupportedCharacters.some(isPreV1CharacterSave)}
          onExport={handleExportUnsupportedCharacters}
          isPending={isLibraryPending}
          onAcknowledge={() => runLibraryAction(dismissUnsupportedCharacters, reportLibraryError)}
        />
      )}
      <Dialog open={importReport !== null} onOpenChange={(open) => !open && setImportReport(null)}>
        <DialogContent
          className="sm:max-w-xl"
          initialFocusRef={importReportTitle}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (importButton.current?.isConnected) importButton.current.focus()
            else characterSearch.current?.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle
              ref={importReportTitle}
              tabIndex={-1}
              className="flex items-center gap-2 outline-none"
            >
              <Users className="size-5 text-primary" weight="duotone" aria-hidden="true" />
              Character import results
            </DialogTitle>
            <DialogDescription>
              {importReport?.imported.length ?? 0} imported · {importReport?.failures.length ?? 0}{' '}
              failed.
            </DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-80">
            <div className="space-y-4 pr-4 text-sm">
              {(importReport?.imported.length ?? 0) > 0 && (
                <section>
                  <h3 className="mb-1 flex items-center gap-1.5 font-semibold">
                    <CheckCircle className="size-4 text-success" weight="fill" aria-hidden="true" />
                    Imported
                  </h3>
                  <ul className="space-y-1">
                    {importReport?.imported.map((entry) => (
                      <li key={`${entry.label}:${entry.name}`} className="flex items-start gap-2">
                        <UserCircle
                          className="mt-0.5 size-4 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                        <span>
                          {entry.name}
                          {entry.name !== entry.originalName &&
                            ' (renamed to avoid a name collision)'}
                          {entry.idChanged && ' · assigned a new ID'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {(importReport?.failures.length ?? 0) > 0 && (
                <section>
                  <h3 className="mb-1 flex items-center gap-1.5 font-semibold">
                    <WarningCircle
                      className="size-4 text-warning"
                      weight="fill"
                      aria-hidden="true"
                    />
                    Could not import
                  </h3>
                  <ul className="space-y-1">
                    {importReport?.failures.map((entry) => (
                      <li key={`${entry.label}:${entry.reason}`}>
                        {entry.label}: {entry.reason}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          </ScrollArea>
          <DialogFooter>
            <Button onClick={() => setImportReport(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <CharacterContentOpeningDialog opening={opening} />
      <AlertDialog
        open={changeOpen}
        onOpenChange={(open) => {
          if (!open && !isChangePending) setPendingChange(null)
        }}
      >
        <AlertDialogContent
          aria-busy={isChangePending}
          onCloseAutoFocus={
            showCreateWizard || opening.pending ? undefined : restoreLibraryDialogFocus
          }
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {switching
                ? 'Save changes before switching?'
                : 'Save changes before creating a character?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {switching
                ? 'Save your changes to the current character, or discard them and switch.'
                : 'Save or discard your changes to the current character to continue to the creator.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isChangePending}>Cancel</AlertDialogCancel>
            <Button
              variant="outline"
              disabled={isChangePending}
              onClick={() => pendingChange && discardAndContinue(pendingChange)}
            >
              {isDiscardPending
                ? 'Discarding…'
                : switching
                  ? 'Discard & switch'
                  : 'Discard & continue'}
            </Button>
            <Button
              disabled={isChangePending}
              onClick={() => pendingChange && saveAndContinue(pendingChange)}
            >
              {isLibraryPending ? 'Saving…' : switching ? 'Save & switch' : 'Save & continue'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={confirmDeleteOpen}
        onOpenChange={(open) => {
          if (isLibraryPending) return
          setConfirmDeleteOpen(open)
          if (!open) setPendingDeleteCharacterId(null)
        }}
      >
        <AlertDialogContent onCloseAutoFocus={restoreLibraryDialogFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete character?</AlertDialogTitle>
            <AlertDialogDescription>This action cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex items-center gap-2">
            <Checkbox
              id={skipDeleteConfirmationId}
              disabled={isLibraryPending}
              checked={skipDeleteConfirmation}
              onCheckedChange={(checked) => setSkipDeleteConfirmation(checked === true)}
            />
            <Label htmlFor={skipDeleteConfirmationId}>Don’t warn me again</Label>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isLibraryPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={isLibraryPending}
              aria-busy={isLibraryPending}
              onClick={(event) => {
                event.preventDefault()
                if (pendingDeleteCharacterId)
                  void removeCharacter(pendingDeleteCharacterId, skipDeleteConfirmation)
              }}
            >
              {isLibraryPending ? 'Deleting…' : 'Delete character'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={confirmBulkDeleteOpen}
        onOpenChange={(open) => {
          if (!isLibraryPending) setConfirmBulkDeleteOpen(open)
        }}
      >
        <AlertDialogContent onCloseAutoFocus={restoreLibraryDialogFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete selected characters?</AlertDialogTitle>
            <AlertDialogDescription>
              Delete {selectedCharacterIds.length} selected character(s)? This action cannot be
              undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isLibraryPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={isLibraryPending}
              aria-busy={isLibraryPending}
              onClick={(event) => {
                event.preventDefault()
                void confirmDeleteSelected()
              }}
            >
              {isLibraryPending ? 'Deleting…' : 'Delete selected'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </WorkspacePage>
  )
}

export function RoutedHomePage({
  showCompatibilityDialog,
}: Pick<HomePageProps, 'showCompatibilityDialog'>) {
  const [searchParams] = useSearchParams()
  return (
    <HomePage
      readinessFocus={getReadinessFocus(searchParams)}
      showCompatibilityDialog={showCompatibilityDialog}
    />
  )
}
