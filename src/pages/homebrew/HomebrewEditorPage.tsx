import { DotsThree, Plus } from '@phosphor-icons/react'
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom'
import { HomebrewJsonEditor } from '@/components/homebrew/HomebrewJsonEditor'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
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
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { type CompactPane, SplitPane } from '@/components/ui/SplitPane'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  WorkspaceBody,
  WorkspacePage,
  WorkspaceToolbar,
} from '@/components/workspace/WorkspacePage'
import { useHomebrewPreparationWarmup } from '@/hooks/data/useHomebrewPreparationWarmup'
import { useHomebrewWork } from '@/hooks/useHomebrewWork'
import { getDeclaredSubclassSelectionLevel } from '@/lib/5etools/classFeatureIdentity'
import { getHomebrewSubclassEditorCatalog, type PackIssue } from '@/lib/5etools/homebrewPack'
import { asObject } from '@/lib/5etools/parsers/shared'
import { homebrewEntryAvailability } from '@/lib/homebrew/bundleActivation'
import { homebrewCollection } from '@/lib/homebrew/collectionModel'
import {
  type EditorDraft,
  type EditorFamily,
  editorRows,
  readEditorDrafts,
  replaceEditorDraftWork,
  validateEditorDraft,
  writeClassDraft,
  writeEditorRow,
  writeSubclassDraftFeature,
} from '@/lib/homebrew/editorDraft'
import {
  applyHomebrewEntryJson,
  entryPendingChanges,
  homebrewCollectionId,
  homebrewDraftEntryId,
  legacyDraftBundle,
  materializeHomebrewEntry,
  personalDocument,
  relocateUnaddedEntry,
  remainingHomebrewWork,
  resumeHomebrewEntry,
  scopeEditorDraft,
  serializeHomebrewEntry,
  startHomebrewEntry,
} from '@/lib/homebrew/entryWorkflow'
import type { HomebrewEntry } from '@/lib/homebrew/libraryEntries'
import {
  getHomebrewEntrySource,
  getHomebrewSourceCredits,
  homebrewSourceCreditsChanged,
  withHomebrewSourceCredits,
} from '@/lib/homebrew/sourceCredits'
import { resolveSubclassDraftParent } from '@/lib/homebrew/subclassDraftModel'
import { readStoredHomebrewLibrary } from '@/lib/storage/dataCache'
import { flushHomebrewWork } from '@/lib/storage/pendingHomebrewWork'
import { useCharacterStore } from '@/store/characterStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { toast } from '@/store/notificationToast'
import { ClassEditorFields, DraftClassPreview } from './ClassEditorFields'
import { DraftBackgroundPreview } from './DraftBackgroundPreview'
import { DraftFeatPreview } from './DraftFeatPreview'
import { DraftItemPreview } from './DraftItemPreview'
import { DraftSpeciesPreview } from './DraftSpeciesPreview'
import { DraftSpellPreview } from './DraftSpellPreview'
import {
  ChoiceField,
  canEditRow,
  EditorFields,
  FieldGroup,
  itemDefaults,
  spellDefaults,
  str,
  TextField,
} from './EditorFields'
import { HomebrewCreditsFields } from './HomebrewCreditsFields'
import { HomebrewEmptyPane } from './HomebrewEmptyPane'
import { focusHomebrewIssue, HomebrewFormIssues } from './HomebrewForm'
import { HomebrewLibraryPage } from './HomebrewLibraryPage'
import { DraftMagicVariantPreview, MagicVariantFields } from './MagicVariantFields'
import { DraftOptionalFeaturePreview, OptionalFeatureEditor } from './OptionalFeatureEditor'
import { SpeciesSpellEditor } from './SpeciesSpellEditor'
import { DraftSubclassPreview, SubclassEditorFields } from './SubclassEditorFields'

type ReviewedPack = Extract<ReturnType<typeof validateEditorDraft>, { document: string }> & {
  entryIndex: number
}
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
const emptyPack = {
  title: '',
  description: '',
}

const headings = {
  spell: 'Spells',
  item: 'Items',
  feat: 'Feats',
  background: 'Backgrounds',
  race: 'Species',
  subrace: 'Subspecies',
  class: 'Classes',
  subclass: 'Subclasses',
  optionalfeature: 'Class Options',
  magicvariant: 'Magic Variants',
} as const
const labels = {
  spell: 'Spell',
  item: 'Item',
  feat: 'Feat',
  background: 'Background',
  race: 'Species',
  subrace: 'Subspecies',
  class: 'Class',
  subclass: 'Subclass',
  optionalfeature: 'Class option',
  magicvariant: 'Magic variant',
} as const
const entryDefaults = { name: '', entries: [] }
const defaults = {
  spell: spellDefaults,
  item: itemDefaults,
  feat: entryDefaults,
  background: entryDefaults,
  race: { ...entryDefaults, size: ['M'], speed: 30 },
  subrace: { ...entryDefaults, raceName: '', raceSource: '' },
  class: { name: '', hd: { number: 1, faces: 8 }, proficiency: [], classFeatures: [] },
  subclass: { name: '', shortName: '', subclassFeatures: [] },
  optionalfeature: { ...entryDefaults, featureType: ['MV:B'] },
  magicvariant: { name: '', requires: [], inherits: { rarity: 'uncommon', entries: [] } },
}
const routeFamilies = new Map<string, EditorFamily>([
  ['spells', 'spell'],
  ['items', 'item'],
  ['feats', 'feat'],
  ['backgrounds', 'background'],
  ['species', 'race'],
  ['subspecies', 'subrace'],
  ['classes', 'class'],
  ['subclasses', 'subclass'],
  ['class-options', 'optionalfeature'],
  ['magic-variants', 'magicvariant'],
])

const fieldGuidance: Readonly<Record<string, string>> = {
  name: 'Enter a name for this entry.',
  level: 'Choose a spell level from cantrip through 9th level.',
  school: 'Choose a spell school.',
  time: 'Enter a casting time amount of at least 1 and choose its unit.',
  range: 'Choose a range and supply a distance if required.',
  duration: 'Choose a duration and supply an amount and unit if required.',
  components: 'Check the spell components and their material details.',
}

const itemFieldGuidance: Readonly<Record<string, string>> = {
  name: fieldGuidance.name,
  rarity: 'Choose the item’s rarity.',
  ac: 'Enter a whole number for the item’s AC.',
  dmg1: 'Enter damage dice, such as 1d8.',
  dmg2: 'Enter two-handed damage dice, such as 1d10.',
  dmgType: 'Choose a damage type.',
  weaponCategory: 'Choose Simple or Martial.',
  range:
    'Enter the normal and long ranges in feet, such as 20/60. The long range must be at least the normal range.',
}

const featFieldGuidance: Readonly<Record<string, string>> = {
  name: fieldGuidance.name,
  prerequisite: 'Check the feat’s level and ability score prerequisites.',
  ability:
    'Enter a positive score increase or select the abilities the player can choose from. The maximum score must be between 20 and 30.',
}

const backgroundFieldGuidance: Readonly<Record<string, string>> = {
  name: fieldGuidance.name,
  ability: 'Choose at least three abilities for the background’s ability score increases.',
  feats: 'Choose an Origin feat printing or let the player choose an Origin feat.',
  startingEquipment: 'Enter a whole copper amount and use Name|Source for each item.',
  toolProficiencies: 'Enter one tool proficiency per line.',
  languageProficiencies: 'Enter one language per line.',
}

const speciesFieldGuidance: Readonly<Record<string, string>> = {
  name: fieldGuidance.name,
  size: 'Choose at least one size for this species.',
  speed: 'Enter whole movement speeds from 0 to 200 feet.',
  darkvision: 'Enter a whole darkvision range from 1 to 200 feet.',
  ability: 'Enter whole ability adjustments from −4 to +4.',
  entries: 'Give each trait a name and fill in its rules text.',
}

const guidanceByFamily: Record<EditorFamily, Readonly<Record<string, string>>> = {
  item: itemFieldGuidance,
  spell: fieldGuidance,
  feat: featFieldGuidance,
  background: backgroundFieldGuidance,
  race: speciesFieldGuidance,
  subrace: { ...speciesFieldGuidance, raceName: 'Choose a parent species from this pack.' },
  optionalfeature: { name: fieldGuidance.name, prerequisite: fieldGuidance.level },
  magicvariant: { name: fieldGuidance.name },
  class: {
    name: fieldGuidance.name,
    proficiency: 'Choose two different saving throw proficiencies.',
    classFeatures: 'Add a level 1 feature with rules text.',
  },
  subclass: {
    name: fieldGuidance.name,
    shortName: 'Enter a short name for this subclass.',
    className: 'Choose an exact parent class printing.',
    classSource: 'Choose an exact parent class printing.',
    subclassFeatures: 'Add a feature at the parent class’s subclass selection level.',
    features: 'Enter the rules text for each subclass feature.',
  },
}

function editorIssueMessage(
  message: string,
  fieldPath: string | undefined,
  row: Record<string, unknown>,
  family: EditorFamily,
  edition: '2014' | '2024',
) {
  const field = fieldPath?.split('.')[0]
  const entries = row.entries
  if (
    field === 'entries' &&
    (entries === undefined || (Array.isArray(entries) && !entries.length))
  ) {
    return family === 'race'
      ? 'Add a species trait and its rules text.'
      : 'Add a description in Rules text.'
  }
  if (
    family === 'subclass' &&
    message === 'This entry did not pass playable import. Check its source and pack dependencies.'
  ) {
    return 'Check that the subclass has rules text at the parent class’s selection level and that its spell schedule can be used by that class.'
  }
  if (
    family === 'background' &&
    message === 'This entry did not pass playable import. Check its source and pack dependencies.'
  ) {
    if (edition === '2024' && (!row.ability || !row.feats)) {
      return 'Choose the eligible ability scores and an Origin feat grant for this 2024 background.'
    }
    return 'Check that the required sources, Origin feat, and starting item printings are available.'
  }
  const guidance = field && guidanceByFamily[family][field]
  if (
    typeof guidance === 'string' &&
    /^(Invalid (input|option|string)(:|$)|Too (small|big):)/.test(message)
  ) {
    if (family === 'subclass' && field === 'features') {
      const [, position, part] = fieldPath?.split('.') ?? []
      if (part === 'entries') return `Add rules text for subclass feature ${Number(position) + 1}.`
    }
    if (family === 'feat' && field === 'prerequisite') {
      const requirement = fieldPath?.split('.')[2]
      if (requirement === 'ability')
        return 'Enter each minimum ability score as a whole number from 1 to 30.'
      if (requirement === 'level') return 'Enter a minimum character level from 1 to 20.'
    }
    return guidance
  }
  return message
}

export function HomebrewEditorPage() {
  useHomebrewPreparationWarmup()
  const bundleDescriptionId = useId()
  const { family: pathFamily } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [search, setSearch] = useSearchParams()
  const routeFamily = pathFamily ? routeFamilies.get(pathFamily) : undefined
  const family = routeFamily ?? 'spell'
  const library = useGameDataStore((state) => state.homebrewLibrary)
  const catalog = useGameDataStore((state) => state.gameData)
  const base = useGameDataStore((state) => state.homebrewBase)
  const activating = useGameDataStore(
    (state) =>
      state.isCatalogActivating ||
      state.isLoading ||
      state.isBackgroundRefreshing ||
      !!state.pendingCatalog ||
      state.catalogDraftDirty ||
      !state.cacheExpectation ||
      !!state.sessionBundledSource,
  )
  const character = useCharacterStore((state) => state.activeCharacter)
  const [draft, setDraft] = useState<EditorDraft>()
  const [savedDrafts, setSavedDrafts] = useState<EditorDraft[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [indices, setIndices] = useState<Partial<Record<EditorFamily, number>>>({})
  const [createOpen, setCreateOpen] = useState(false)
  const [createPack, setCreatePack] = useState(emptyPack)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [review, setReview] = useState<ReviewedPack>()
  const [issues, setIssues] = useState<PackIssue[]>([])
  const [success, setSuccess] = useState('')
  const [activeTab, setActiveTab] = useState('preview')
  const [compactPane, setCompactPane] = useState<CompactPane>('left')
  const [leftCollapsed, setLeftCollapsed] = useState(false)
  const [rightCollapsed, setRightCollapsed] = useState(false)
  const editorHeading = useRef<HTMLHeadingElement>(null)
  const newPackButton = useRef<HTMLButtonElement>(null)
  const createTitle = useRef<HTMLHeadingElement>(null)
  const createOpener = useRef<HTMLButtonElement | null>(null)
  const reviewButton = useRef<HTMLButtonElement>(null)
  const handledLocation = useRef<string | undefined>(undefined)
  const work = useHomebrewWork(draft, setSavedDrafts)
  const requestedPack = search.get('pack')
  const selection = indices[family] ?? 0
  const rows = draft ? editorRows(draft.document, family) : []
  const row = selection < rows.length ? asObject(rows[selection]) : undefined
  const target = library?.packs.find((pack) => pack.id === draft?.target?.id)
  const edition = asObject(draft?.document._meta).edition === 'classic' ? '2014' : '2024'
  const original = !!draft && editorRows(draft.baseDocument ?? {}, family)[selection] !== undefined
  const creditsChanged =
    !!draft && !!row && homebrewSourceCreditsChanged(draft.baseDocument ?? {}, draft.document, row)
  const hasEdits = !!draft && entryPendingChanges(draft, family, selection)
  const canEdit =
    !!row &&
    canEditRow(family, row) &&
    (!draft?.target || !!target) &&
    target?.installed !== false &&
    (!original || !target?.selection || !!target.selection[family]?.includes(selection))
  const canSaveEntry = !!row && (!draft?.target || !!target) && target?.installed !== false
  const subclassCatalog =
    family === 'subclass' && draft && catalog
      ? getHomebrewSubclassEditorCatalog(draft.document, catalog)
      : catalog
  const packJson = useMemo(
    () => (activeTab === 'json' && draft ? serializeHomebrewEntry(draft, family, selection) : ''),
    [activeTab, draft, family, selection],
  )
  const heading = headings[family]

  useEffect(() => {
    void loadAttempt
    let active = true
    setLoadError('')
    void readEditorDrafts()
      .then((saved) => {
        if (active) {
          setSavedDrafts(saved)
          setLoaded(true)
        }
      })
      .catch((error) => {
        if (active) setLoadError(errorText(error))
      })
    return () => {
      active = false
    }
  }, [loadAttempt])

  const migratingLegacyBundles = useRef(false)
  useEffect(() => {
    if (!loaded || !library || !catalog || migratingLegacyBundles.current) return
    const existing = homebrewCollection(library).bundles
    const missing = [
      ...new Map(
        savedDrafts.flatMap((item) => {
          const bundle = legacyDraftBundle(item, library)
          return bundle && !existing.some(({ id }) => id === bundle.id)
            ? [[bundle.id, bundle] as const]
            : []
        }),
      ).values(),
    ]
    if (!missing.length) return
    migratingLegacyBundles.current = true
    void (async () => {
      try {
        for (const bundle of missing) {
          const state = useGameDataStore.getState()
          if (!state.gameData || !state.homebrewLibrary) return
          await state.changeHomebrew(state.gameData, {
            kind: 'collection',
            expectedLibraryRevision: state.homebrewLibrary.revision,
            change: { kind: 'create-bundle', bundle },
          })
        }
      } catch (error) {
        toast.error('Could not migrate older bundle organization.', {
          description: errorText(error),
        })
      } finally {
        migratingLegacyBundles.current = false
      }
    })()
  }, [loaded, library, catalog, savedDrafts])

  useEffect(() => {
    if (!loaded || !library || handledLocation.current === location.key) return
    handledLocation.current = location.key
    setIssues([])
    setReview(undefined)
    if (!location.state?.savedEntry) setSuccess('')
    if (pathFamily === 'packs') {
      navigate(
        `/homebrew/library?${new URLSearchParams(requestedPack ? { bundle: requestedPack } : { view: 'bundles' })}`,
        { replace: true },
      )
      return
    }
    if (!routeFamily || (!requestedPack && search.get('new') !== '1')) {
      setDraft(undefined)
      setIndices({})
      return
    }
    if (search.get('new') === '1') {
      try {
        const next = startHomebrewEntry(
          family,
          defaults[family],
          search.get('rules') === '2014'
            ? 'classic'
            : character?.originSystem === '2014' && !search.get('rules')
              ? 'classic'
              : 'one',
          library,
          savedDrafts,
          search.get('bundle') ?? undefined,
        )
        setDraft(next)
        setIndices({ [family]: next.entry?.index ?? 0 })
        setSearch(
          {
            pack: `draft:${next.id}`,
            entry: String(next.entry?.index ?? 0),
            ...(!personalDocument(next.document)
              ? {
                  bundle:
                    search.get('bundle') ??
                    `draft:${homebrewCollectionId(next.document) ?? next.id}`,
                }
              : {}),
          },
          { replace: true },
        )
      } catch (error) {
        toast.error(errorText(error))
        navigate('/homebrew/library', { replace: true })
      }
      return
    }
    if (
      draft &&
      draft.entry?.family === family &&
      (requestedPack === `draft:${draft.id}` || requestedPack === draft.target?.id) &&
      Number(search.get('entry') ?? 0) === selection
    )
      return
    const index = Number(search.get('entry') ?? 0)
    if (!Number.isSafeInteger(index) || index < 0) {
      navigate('/homebrew/library', { replace: true })
      return
    }
    const pending = savedDrafts.find(({ id }) => `draft:${id}` === requestedPack)
    const installed = library.packs.find(({ id }) => id === requestedPack)
    const next = pending
      ? {
          ...scopeEditorDraft(pending, family, index),
          entryId: homebrewDraftEntryId(pending, family, index, library),
          bundleIds:
            pending.bundleIds ??
            (legacyDraftBundle(pending, library)
              ? [legacyDraftBundle(pending, library)?.id ?? '']
              : undefined),
        }
      : installed
        ? resumeHomebrewEntry(installed, family, index, savedDrafts, library)
        : undefined
    if (!next || !editorRows(next.document, family)[index]) {
      toast.info('This entry is no longer available.')
      navigate('/homebrew/library', { replace: true })
      return
    }
    setDraft(next)
    setIndices({ [family]: index })
    setCompactPane('left')
    setLeftCollapsed(false)
  }, [
    loaded,
    library,
    location.key,
    location.state?.savedEntry,
    pathFamily,
    requestedPack,
    routeFamily,
    family,
    savedDrafts,
    search,
    character?.originSystem,
    draft,
    selection,
    navigate,
    setSearch,
  ])

  function resetReview() {
    setIssues([])
    setReview(undefined)
    setSuccess('')
  }
  async function startNew(kind: EditorFamily, bundle?: string) {
    setBusy(true)
    try {
      await flushHomebrewWork()
      setDraft(undefined)
      setIndices({})
      navigate(
        `/homebrew/${[...routeFamilies].find(([, family]) => family === kind)?.[0]}?${new URLSearchParams({ new: '1', ...(bundle ? { bundle } : {}) })}`,
      )
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      setBusy(false)
    }
  }
  async function openEntry(entry: HomebrewEntry) {
    try {
      await flushHomebrewWork()
      navigate(
        `/homebrew/${[...routeFamilies].find(([, family]) => family === entry.family)?.[0]}?${new URLSearchParams({ pack: entry.draft ? `draft:${entry.draft.id}` : (entry.pack?.id ?? ''), entry: String(entry.index), bundle: entry.bundleId })}`,
      )
    } catch (error) {
      toast.error(errorText(error))
    }
  }
  function returnToPackToolbar(event: Event) {
    event.preventDefault()
    ;(reviewButton.current ?? newPackButton.current ?? editorHeading.current)?.focus()
  }
  async function makePack(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!createPack.title.trim()) return
    setBusy(true)
    try {
      if (!library || !catalog) throw new Error('Open your saved game data first.')
      const id = crypto.randomUUID()
      await useGameDataStore.getState().changeHomebrew(catalog, {
        kind: 'collection',
        expectedLibraryRevision: library.revision,
        change: {
          kind: 'create-bundle',
          bundle: {
            id,
            name: createPack.title.trim(),
            description: createPack.description.trim(),
            entryIds: [],
            referenceOriginIds: [],
          },
        },
      })
      setCreateOpen(false)
      setCreatePack(emptyPack)
      navigate(`/homebrew/library?${new URLSearchParams({ view: 'bundles', selected: id })}`)
    } catch (error) {
      toast.error('Could not create content pack', { description: errorText(error) })
    } finally {
      setBusy(false)
    }
  }
  async function changeOrganization(bundle: string, rules = edition) {
    if (!draft || original || !library) return
    setBusy(true)
    try {
      await flushHomebrewWork()
      const destination = startHomebrewEntry(
        family,
        defaults[family],
        rules === '2014' ? 'classic' : 'one',
        library,
        savedDrafts,
        bundle === 'personal' ? undefined : bundle,
      )
      const next = {
        ...relocateUnaddedEntry(draft, family, selection, destination),
        bundleIds: draft.bundleIds,
      }
      setSavedDrafts(await replaceEditorDraftWork(draft.id, [next]))
      setDraft(next)
      setIndices({ [family]: next.entry?.index ?? 0 })
      setSearch(
        { pack: `draft:${next.id}`, entry: String(next.entry?.index ?? 0) },
        { replace: true },
      )
      resetReview()
    } catch (error) {
      toast.error('Could not change organization', { description: errorText(error) })
    } finally {
      setBusy(false)
    }
  }
  async function reviewPack() {
    if (!draft || !catalog || !base || !library || !canSaveEntry) return
    resetReview()
    setBusy(true)
    try {
      await flushHomebrewWork()
      const stored = await readStoredHomebrewLibrary()
      if (stored?.revision !== library.revision)
        throw new Error(
          'The library changed elsewhere. Reopen My homebrew before saving; your work is still saved locally.',
        )
      const isolated = materializeHomebrewEntry(draft, family, selection, library)
      const result = validateEditorDraft(isolated.draft, catalog, base, library)
      if (!('document' in result) || result.document === undefined) {
        setIssues(
          result.issues.map((issue) => ({
            ...issue,
            path:
              issue.path === `${family}.${isolated.index}` ||
              issue.path.startsWith(`${family}.${isolated.index}.`)
                ? `${family}.${selection}${issue.path.slice(`${family}.${isolated.index}`.length)}`
                : issue.path,
          })),
        )
        setCompactPane('left')
        setLeftCollapsed(false)
        return
      }
      const next = { ...result, entryIndex: isolated.index }
      const savedCharacters = useCharacterStore.getState().characters
      const sourceInUse =
        isolated.existing &&
        [...savedCharacters, ...(character ? [character] : [])].some(
          (entry) =>
            homebrewEntryAvailability(
              catalog,
              entry.allowedSources ?? [],
              entry.originSystem,
            )(family, asObject(editorRows(draft.baseDocument ?? {}, family)[selection])) === true,
        )
      if (sourceInUse || creditsChanged || family === 'class' || family === 'subclass')
        setReview(next)
      else await applyPack(next)
    } catch (error) {
      toast.error('Could not save this entry', { description: errorText(error) })
    } finally {
      setBusy(false)
    }
  }
  async function applyPack(candidate = review) {
    if (!candidate || !draft) return
    setBusy(true)
    const working = draft
    try {
      if (!library) throw new Error('The homebrew library is unavailable.')
      const installed = await useGameDataStore.getState().changeHomebrew(
        candidate.basis,
        candidate.sourceCreditsOnly
          ? {
              kind: 'collection',
              expectedLibraryRevision: candidate.revision,
              change: {
                kind: 'source-credits',
                id: homebrewDraftEntryId(working, family, selection, library),
                credits: candidate.sourceCreditsOnly,
              },
            }
          : {
              ...(candidate.targetId
                ? { kind: 'replace' as const, id: candidate.targetId }
                : { kind: 'install' as const }),
              document: candidate.document,
              filename: candidate.filename,
              expectedLibraryRevision: candidate.revision,
              allowMixed: true,
              entry: {
                family,
                index: candidate.entryIndex,
                id: library
                  ? homebrewDraftEntryId(working, family, selection, library)
                  : (working.entryId ?? crypto.randomUUID()),
                bundleIds: original ? undefined : working.bundleIds,
              },
            },
      )
      if (!installed) throw new Error('The saved entry could not be reopened.')
      const next = resumeHomebrewEntry(
        installed,
        family,
        candidate.entryIndex,
        [],
        useGameDataStore.getState().homebrewLibrary ?? undefined,
      )
      setDraft(next)
      setIndices({ [family]: candidate.entryIndex })
      setReview(undefined)
      setIssues([])
      setSearch(
        {
          pack: installed.id,
          entry: String(candidate.entryIndex),
          ...(next.bundleIds?.[0] ? { bundle: next.bundleIds[0] } : {}),
        },
        { replace: true, state: { savedEntry: true } },
      )
      const message = original
        ? `${labels[family]} updated in your library.`
        : `${labels[family]} added to your library.`
      setSuccess(message)
      toast.success(message)
      // The library is already committed. Cleanup failure must never turn Add into a second install.
      try {
        const currentLibrary = useGameDataStore.getState().homebrewLibrary
        if (!currentLibrary) throw new Error('The homebrew library is unavailable.')
        const remaining = remainingHomebrewWork(working, family, selection, currentLibrary)
        setSavedDrafts(await replaceEditorDraftWork(working.id, remaining))
      } catch (error) {
        toast.error('The entry is in your library, but saved-work cleanup needs retrying.', {
          description: errorText(error),
        })
        setSavedDrafts(await readEditorDrafts())
      }
    } catch (error) {
      toast.error('Could not save this entry', { description: errorText(error) })
      setReview(undefined)
    } finally {
      setBusy(false)
    }
  }
  async function persistDraft() {
    if (!draft) return
    setBusy(true)
    try {
      const remaining = library ? remainingHomebrewWork(draft, family, selection, library) : []
      setSavedDrafts(await replaceEditorDraftWork(draft.id, remaining))
      setConfirmDiscard(false)
      if (target) {
        const next = resumeHomebrewEntry(target, family, selection, [], library ?? undefined)
        setDraft(next)
        setSearch(
          { pack: target.id, entry: String(selection), bundle: target.id },
          { replace: true },
        )
      } else {
        setDraft(undefined)
        navigate('/homebrew/library')
      }
    } catch (error) {
      toast.error('Could not discard changes', { description: errorText(error) })
    } finally {
      setBusy(false)
    }
  }
  if (loadError)
    return (
      <WorkspacePage>
        <WorkspaceBody className="p-5">
          <p role="alert">Could not reopen your homebrew work: {loadError}</p>
          <Button onClick={() => setLoadAttempt((value) => value + 1)}>Retry</Button>
        </WorkspaceBody>
      </WorkspacePage>
    )
  const showLibrary = pathFamily === 'library' || pathFamily === 'packs'
  if (showLibrary)
    return (
      <>
        <HomebrewLibraryPage
          drafts={savedDrafts}
          loaded={loaded && !!library}
          type={routeFamily}
          onNew={(kind, bundle) => void startNew(kind, bundle)}
          onNewBundle={(trigger) => {
            createOpener.current = trigger
            setCreatePack(emptyPack)
            setCreateOpen(true)
          }}
          onOpen={(entry) => void openEntry(entry)}
          onMembership={async (entry, bundle, remove) => {
            if (!entry.draft || !library) return
            const current = (await readEditorDrafts()).find(({ id }) => id === entry.draft?.id)
            if (!current) throw new Error('This unfinished entry was removed. Reopen the library.')
            const other = remainingHomebrewWork(current, entry.family, entry.index, library)
            const ids = current.bundleIds ?? entry.memberships.map(({ id }) => id)
            const next = {
              ...scopeEditorDraft(current, entry.family, entry.index),
              entryId: homebrewDraftEntryId(entry.draft, entry.family, entry.index, library),
              bundleIds: remove
                ? ids.filter((id) => id !== bundle)
                : [...new Set([...ids, bundle])],
            }
            setSavedDrafts(await replaceEditorDraftWork(entry.draft.id, [...other, next]))
          }}
          onDiscard={async (entry) => {
            if (!entry.draft || !library) return
            const current = (await readEditorDrafts()).find(({ id }) => id === entry.draft?.id)
            if (!current) return
            const remaining = remainingHomebrewWork(current, entry.family, entry.index, library)
            setSavedDrafts(await replaceEditorDraftWork(current.id, remaining))
          }}
        />
        {bundleDialog()}
      </>
    )
  if (!routeFamily) return <Navigate to="/homebrew/library" replace />
  const collection = library && homebrewCollection(library)
  return (
    <WorkspacePage aria-label="Homebrew editor">
      <WorkspaceToolbar
        aria-label="Homebrew entry controls"
        className="h-auto min-h-14 flex-wrap gap-y-2 py-2 @container"
      >
        <div className="min-w-0 flex-1">
          <h1 className="font-semibold">
            {original ? 'Edit' : 'New'} {labels[family].toLowerCase()}
          </h1>
        </div>
        {draft && (
          <>
            <div role="status" className="min-w-0 text-right text-xs text-muted-foreground">
              <strong className="block text-foreground">
                {hasEdits ? (original ? 'Changes pending' : 'In progress') : 'In library'}
              </strong>
              {hasEdits && (
                <span className="block">
                  {work.status === 'saving'
                    ? 'Saving on this device…'
                    : work.status === 'error'
                      ? 'Could not save work on this device'
                      : 'Saved on this device'}
                </span>
              )}
              {hasEdits && (
                <span className="block">
                  {original
                    ? 'Library version stays unchanged until you save.'
                    : 'Not in your library yet.'}
                </span>
              )}
              {work.status === 'error' && (
                <Button size="sm" variant="outline" onClick={work.retry}>
                  Retry local save
                </Button>
              )}
            </div>
            <Button
              ref={reviewButton}
              disabled={
                !hasEdits || !canSaveEntry || busy || !catalog || !base || !library || activating
              }
              onClick={() => void reviewPack()}
            >
              {busy ? 'Saving…' : original ? 'Save changes' : `Add ${labels[family].toLowerCase()}`}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon" variant="outline" aria-label="Entry actions" disabled={busy}>
                  <DotsThree aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={!hasEdits} onSelect={() => setConfirmDiscard(true)}>
                  {original ? 'Discard changes' : 'Discard unfinished entry'}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </WorkspaceToolbar>
      {success && (
        <div role="status" className="border-b border-border bg-success/10 px-4 py-2 text-sm">
          {success}
          {character && (
            <>
              {' '}
              <Link
                className="text-primary underline-offset-2 hover:underline"
                to="/sources?view=homebrew"
              >
                Enable content packs for {character.name}
              </Link>
            </>
          )}
        </div>
      )}
      <WorkspaceBody className="flex min-h-0 flex-col overflow-hidden p-3">
        <SplitPane
          leftWidth="58%"
          compactPane={compactPane}
          onCompactPaneChange={setCompactPane}
          compactLeftLabel="Editor"
          compactRightLabel="Preview"
          leftCollapseLabel="editor"
          rightCollapseLabel="preview"
          leftCollapsed={leftCollapsed}
          onLeftCollapsedChange={setLeftCollapsed}
          rightCollapsed={rightCollapsed}
          onRightCollapsedChange={setRightCollapsed}
          left={
            <>
              <header className="flex min-h-11 items-center justify-between gap-3 border-b border-border px-4 py-2">
                <h2 ref={editorHeading} tabIndex={-1} className="font-semibold">
                  {row ? str(row.name) || `Untitled ${labels[family].toLowerCase()}` : heading}
                </h2>
                <Button
                  variant="outline"
                  size="sm"
                  ref={newPackButton}
                  disabled={busy || !loaded}
                  onClick={() =>
                    void startNew(
                      family,
                      draft?.bundleIds?.[0] ?? search.get('bundle') ?? undefined,
                    )
                  }
                >
                  <Plus aria-hidden />
                  New {labels[family].toLowerCase()}
                </Button>
              </header>
              <div className="homebrew-form @container min-h-0 flex-1 overflow-auto p-4">
                {!!issues.length && (
                  <div
                    role="alert"
                    className="mb-4 space-y-2 rounded-md border border-destructive/50 p-3"
                  >
                    <p className="font-semibold">Check these fields before saving</p>
                    <ul className="space-y-1">
                      {issues.map((issue) => (
                        <li key={`${issue.path}:${issue.message}`}>
                          <button
                            type="button"
                            className="text-left text-destructive underline"
                            onClick={() => focusHomebrewIssue(issue.path)}
                          >
                            {editorIssueMessage(
                              issue.message,
                              issue.path.split('.').slice(2).join('.'),
                              row ?? {},
                              family,
                              edition,
                            )}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {row && draft ? (
                  <>
                    <HomebrewFormIssues issues={issues}>
                      <fieldset disabled={busy} className="mt-4">
                        {row &&
                          (canEdit && family === 'magicvariant' ? (
                            <MagicVariantFields
                              key={`${draft.id}-variant-${selection}`}
                              row={row}
                              edition={edition}
                              locked={original}
                              catalog={catalog ?? undefined}
                              draftItems={editorRows(draft.document, 'item')}
                              patch={(patch) => {
                                setDraft(
                                  writeEditorRow(draft, family, selection, { ...row, ...patch }),
                                )
                                resetReview()
                              }}
                            />
                          ) : canEdit && family === 'optionalfeature' ? (
                            <OptionalFeatureEditor
                              key={`${draft.id}-class-option-${selection}`}
                              row={row}
                              edition={edition}
                              locked={original}
                              catalog={catalog ?? undefined}
                              patch={(patch) => {
                                setDraft(
                                  writeEditorRow(draft, family, selection, { ...row, ...patch }),
                                )
                                resetReview()
                              }}
                            />
                          ) : canEdit && family === 'class' ? (
                            <ClassEditorFields
                              key={`${draft.id}-class-${selection}`}
                              document={draft.document}
                              row={row}
                              edition={edition}
                              catalog={catalog ?? undefined}
                              locked={original}
                              patch={(next, features) => {
                                const updated = writeClassDraft(draft, selection, next, features)
                                if (!updated) {
                                  toast.error(
                                    'A class with that name already exists in this content pack.',
                                  )
                                  return
                                }
                                setDraft(updated)
                                resetReview()
                              }}
                            />
                          ) : canEdit && family === 'subclass' ? (
                            <SubclassEditorFields
                              key={`${draft.id}-subclass-${selection}`}
                              row={row}
                              document={draft.document}
                              base={subclassCatalog ?? undefined}
                              edition={edition}
                              locked={original}
                              patch={(patch) => {
                                setDraft(
                                  writeEditorRow(draft, family, selection, { ...row, ...patch }),
                                )
                                resetReview()
                              }}
                              writeFeature={(index, patch) => {
                                const updated = writeSubclassDraftFeature(
                                  draft,
                                  selection,
                                  index,
                                  patch,
                                )
                                if (!updated) return false
                                setDraft(updated)
                                resetReview()
                                return true
                              }}
                            />
                          ) : canEdit ? (
                            <>
                              <EditorFields
                                key={`${draft.id}-${family}-${selection}`}
                                family={family}
                                row={row}
                                lockedName={original}
                                catalog={catalog ?? undefined}
                                edition={edition}
                                draftFeats={editorRows(draft.document, 'feat')}
                                draftSpecies={editorRows(draft.document, 'race')}
                                patch={(patch) => {
                                  setDraft(
                                    writeEditorRow(draft, family, selection, { ...row, ...patch }),
                                  )
                                  resetReview()
                                }}
                              />
                              {(family === 'race' || family === 'subrace') && !original && (
                                <div className="mt-4">
                                  <SpeciesSpellEditor
                                    key={`${draft.id}-innate-${family}-${selection}`}
                                    value={row.additionalSpells}
                                    edition={edition}
                                    source={str(row.source)}
                                    catalog={catalog ?? undefined}
                                    onChange={(additionalSpells) => {
                                      setDraft(
                                        writeEditorRow(draft, family, selection, {
                                          ...row,
                                          additionalSpells,
                                        }),
                                      )
                                      resetReview()
                                    }}
                                  />
                                </div>
                              )}
                            </>
                          ) : (
                            <p className="text-muted-foreground">
                              This entry is preserved as read-only in the form. Inspect it in
                              Preview or edit its JSON.
                            </p>
                          ))}
                      </fieldset>
                    </HomebrewFormIssues>
                    {draft && row && (
                      <HomebrewCreditsFields
                        key={`${draft.id}:${selection}`}
                        source={getHomebrewEntrySource(draft.document, row)}
                        credits={getHomebrewSourceCredits(draft.document, row)}
                        disabled={busy}
                        onChange={(credits) => {
                          const updated = writeEditorRow(draft, family, selection, row)
                          setDraft({
                            ...updated,
                            document: withHomebrewSourceCredits(updated.document, row, credits),
                          })
                          resetReview()
                        }}
                      />
                    )}
                    <FieldGroup label="Organization">
                      <p className="text-sm text-muted-foreground">
                        Content packs are optional while editing. Add this entry to a pack to enable
                        it for a character.
                      </p>
                      <fieldset className="flex flex-wrap gap-3" aria-label="Entry content packs">
                        {(collection?.bundles ?? []).map((bundle) => {
                          const checked =
                            original && draft?.entryId
                              ? bundle.entryIds.includes(draft.entryId)
                              : (draft?.bundleIds?.includes(bundle.id) ?? false)
                          return (
                            <label key={bundle.id} className="flex items-center gap-2 text-sm">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={busy}
                                onChange={() => {
                                  if (!draft) return
                                  const ids = checked
                                    ? (draft.bundleIds ?? []).filter((id) => id !== bundle.id)
                                    : [...(draft.bundleIds ?? []), bundle.id]
                                  if (original && catalog && library) {
                                    setBusy(true)
                                    void useGameDataStore
                                      .getState()
                                      .changeHomebrew(catalog, {
                                        kind: 'collection',
                                        expectedLibraryRevision: library.revision,
                                        change: {
                                          kind: 'members',
                                          id: bundle.id,
                                          entryIds: [
                                            homebrewDraftEntryId(draft, family, selection, library),
                                          ],
                                          remove: checked,
                                        },
                                      })
                                      .then(() => setDraft({ ...draft, bundleIds: ids }))
                                      .catch((error) => toast.error(errorText(error)))
                                      .finally(() => setBusy(false))
                                  } else setDraft({ ...draft, bundleIds: ids })
                                }}
                              />
                              {bundle.name}
                            </label>
                          )
                        })}
                        {!collection?.bundles.length && (
                          <p className="text-sm text-muted-foreground">
                            Create content packs in My homebrew to organize this entry.
                          </p>
                        )}
                      </fieldset>
                      <ChoiceField
                        label="Rules edition"
                        value={edition}
                        disabled={original || busy}
                        options={['2014', '2024']}
                        onChange={(rules) => void changeOrganization('personal', rules)}
                      />
                      {original && (
                        <p className="text-xs text-muted-foreground">
                          The source and edition stay fixed to preserve existing character
                          references.
                        </p>
                      )}
                    </FieldGroup>
                  </>
                ) : (
                  <HomebrewEmptyPane
                    title={
                      loaded && !requestedPack && search.get('new') !== '1'
                        ? `Create a ${labels[family].toLowerCase()}`
                        : 'Opening your entry…'
                    }
                  >
                    <p>
                      {loaded && !requestedPack && search.get('new') !== '1'
                        ? `Choose New ${labels[family].toLowerCase()} to start, or open an existing entry from My homebrew.`
                        : 'Your work will appear here.'}
                    </p>
                  </HomebrewEmptyPane>
                )}
              </div>
            </>
          }
          right={
            <Tabs value={activeTab} onValueChange={setActiveTab} className="min-h-0 flex-1 gap-0">
              <div className="flex min-h-11 shrink-0 items-center border-b border-border px-3 pr-20">
                <TabsList aria-label="Homebrew preview" variant="workspace">
                  <TabsTrigger value="preview">Preview</TabsTrigger>
                  <TabsTrigger value="json">JSON</TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="preview" className="min-h-0 overflow-auto p-4">
                {!!issues.length && (
                  <div role="alert" className="mb-4 rounded-md border border-destructive/50 p-3">
                    <p className="font-semibold">Review these issues before applying</p>
                    <ul className="mt-2 list-disc space-y-1 pl-5">
                      {issues.map(({ path, message }) => {
                        const match =
                          /^(spell|item|feat|background|race|subrace|class|subclass|optionalfeature|magicvariant)\.(\d+)(?:\.(.+))?$/.exec(
                            path,
                          )
                        const issueFamily = (match?.[1] as EditorFamily | undefined) ?? family
                        const index = Number(match?.[2])
                        const entry = asObject(
                          draft && editorRows(draft.document, issueFamily)[index],
                        )
                        const entryName = str(entry.name)
                        const description = editorIssueMessage(
                          message,
                          match?.[3],
                          entry,
                          issueFamily,
                          edition,
                        )
                        return (
                          <li key={`${path}-${message}`}>
                            {match ? (
                              <button
                                type="button"
                                className="font-medium underline"
                                onClick={() => {
                                  setIndices({ ...indices, [issueFamily]: index })
                                  setLeftCollapsed(false)
                                  setCompactPane('left')
                                  if (issueFamily !== family) {
                                    navigate(
                                      {
                                        pathname: `/homebrew/${headings[issueFamily].toLowerCase().replace(/ /g, '-')}`,
                                        search: location.search,
                                      },
                                      { state: { homebrewToolbar: true } },
                                    )
                                  }
                                  requestAnimationFrame(() =>
                                    editorHeading.current?.focus({ preventScroll: true }),
                                  )
                                }}
                              >
                                {entryName || `${labels[issueFamily]} ${index + 1}`}
                              </button>
                            ) : (
                              path && <span className="font-medium">{path}</span>
                            )}
                            {(match || path) && ' · '}
                            {description}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}
                {row ? (
                  family === 'magicvariant' ? (
                    <DraftMagicVariantPreview row={row} />
                  ) : family === 'spell' ? (
                    <DraftSpellPreview row={row} />
                  ) : family === 'feat' ? (
                    <DraftFeatPreview row={row} />
                  ) : family === 'background' ? (
                    <DraftBackgroundPreview row={row} edition={edition} />
                  ) : family === 'optionalfeature' ? (
                    <DraftOptionalFeaturePreview row={row} />
                  ) : family === 'class' && draft ? (
                    <DraftClassPreview row={row} document={draft.document} />
                  ) : family === 'subclass' && draft ? (
                    <DraftSubclassPreview
                      row={row}
                      document={draft.document}
                      parentSelectionLevel={getDeclaredSubclassSelectionLevel(
                        resolveSubclassDraftParent(subclassCatalog?.classes, row)?.classFeatureRefs,
                      )}
                    />
                  ) : family === 'race' || family === 'subrace' ? (
                    <DraftSpeciesPreview row={row} edition={edition} />
                  ) : (
                    <DraftItemPreview row={row} catalog={catalog} />
                  )
                ) : (
                  <HomebrewEmptyPane title="No entry to preview">
                    <p>
                      Select or add {family === 'item' ? 'an' : 'a'} {labels[family].toLowerCase()}{' '}
                      to see it here.
                    </p>
                  </HomebrewEmptyPane>
                )}
              </TabsContent>
              <TabsContent value="json" className="flex min-h-0 flex-1 flex-col overflow-auto p-4">
                {draft ? (
                  <HomebrewJsonEditor
                    key={`${draft.id}:${family}:${selection}`}
                    json={packJson}
                    disabled={busy}
                    apply={(text) => {
                      setDraft(applyHomebrewEntryJson(draft, family, selection, text))
                      resetReview()
                    }}
                    validate={(text) => {
                      const next = applyHomebrewEntryJson(draft, family, selection, text)
                      if (!catalog || !base || !library)
                        return [
                          'JSON syntax is valid. Open your saved game data to check homebrew compatibility.',
                        ]
                      const isolated = materializeHomebrewEntry(next, family, selection, library)
                      const result = validateEditorDraft(isolated.draft, catalog, base, library)
                      return (result.issues ?? []).map((issue) => `${issue.path}: ${issue.message}`)
                    }}
                  />
                ) : (
                  <HomebrewEmptyPane title="No entry JSON">
                    <p>Choose an entry to view its entry JSON.</p>
                  </HomebrewEmptyPane>
                )}
              </TabsContent>
            </Tabs>
          }
        />
      </WorkspaceBody>
      {bundleDialog()}
      <AlertDialog
        open={confirmDiscard}
        onOpenChange={(open) => {
          if (!busy) setConfirmDiscard(open)
        }}
      >
        <AlertDialogContent onCloseAutoFocus={returnToPackToolbar}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {original ? 'Discard these changes?' : 'Discard this unfinished entry?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {original
                ? 'The current library version stays unchanged. Only this entry’s unfinished edits will be removed.'
                : 'This removes the unfinished entry from this device. Other entries stay unchanged.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep editing</AlertDialogCancel>
            <Button variant="destructive" disabled={busy} onClick={() => void persistDraft()}>
              Discard {original ? 'changes' : 'entry'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={!!review}
        onOpenChange={(open) => {
          if (!open && !busy) setReview(undefined)
        }}
      >
        <AlertDialogContent onCloseAutoFocus={returnToPackToolbar}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {original
                ? 'Save changes to this entry?'
                : `Add this ${labels[family].toLowerCase()}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {original
                ? 'This source may be used by existing characters. Review this entry’s changes before updating its library version.'
                : 'This entry includes related feature records. They will be added together.'}{' '}
              Other unfinished entries stay unchanged.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <p className="font-semibold">{str(row?.name)}</p>
          {creditsChanged && (
            <p className="text-sm text-muted-foreground">
              Authors and credits will update for all entries sharing this source. Their rules and
              content-pack memberships stay unchanged.
            </p>
          )}
          {original && row && draft && (
            <dl className="max-h-64 space-y-3 overflow-auto text-sm">
              {Object.keys(row)
                .filter(
                  (key) =>
                    JSON.stringify(row[key]) !==
                    JSON.stringify(
                      asObject(editorRows(draft.baseDocument ?? {}, family)[selection])[key],
                    ),
                )
                .map((key) => (
                  <div key={key}>
                    <dt className="font-medium capitalize">
                      {key === 'entries' ? 'Rules text' : key.replace(/([A-Z])/g, ' $1')}
                    </dt>
                    <dd className="wrap-anywhere text-muted-foreground">
                      <span>
                        {JSON.stringify(
                          asObject(editorRows(draft.baseDocument ?? {}, family)[selection])[key] ??
                            'None',
                        )?.slice(0, 240)}
                      </span>
                      {' → '}
                      <span className="text-foreground">
                        {JSON.stringify(row[key])?.slice(0, 240)}
                      </span>
                    </dd>
                  </div>
                ))}
            </dl>
          )}
          <p className="text-sm text-muted-foreground">
            {family === 'class' || family === 'subclass'
              ? 'The entry and its own feature text will be saved together.'
              : 'The current form and Preview show the changes that will be saved.'}
          </p>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep editing</AlertDialogCancel>
            <Button disabled={busy} onClick={() => void applyPack()}>
              {original ? 'Save changes' : `Add ${labels[family].toLowerCase()}`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </WorkspacePage>
  )

  function bundleDialog() {
    return (
      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!busy) setCreateOpen(open)
        }}
      >
        <DialogContent
          closeDisabled={busy}
          initialFocusRef={createTitle}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            createOpener.current?.focus({ preventScroll: true })
          }}
        >
          <DialogHeader>
            <DialogTitle ref={createTitle} tabIndex={-1} className="outline-none">
              Create content pack
            </DialogTitle>
            <DialogDescription>
              Group homebrew into a content pack to enable it in Additional Content or share it. Add
              entries after creating the pack.
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={(event) => void makePack(event)}>
            <TextField
              label="Content pack name"
              value={createPack.title}
              onChange={(title) => setCreatePack({ ...createPack, title })}
              maxLength={128}
              required
            />
            <div className="grid gap-1">
              <label htmlFor={bundleDescriptionId} className="text-sm font-medium">
                Description (optional)
              </label>
              <Textarea
                id={bundleDescriptionId}
                value={createPack.description}
                maxLength={1000}
                placeholder="What is this content pack about?"
                onChange={(event) =>
                  setCreatePack({ ...createPack, description: event.currentTarget.value })
                }
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={busy || !createPack.title.trim()}>
                Create content pack
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    )
  }
}
