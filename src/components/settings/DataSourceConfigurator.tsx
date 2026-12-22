import {
  ArrowClockwise,
  ArrowLeft,
  ArrowsLeftRight,
  BookOpen,
  CheckCircle,
  CloudArrowDown,
  Database,
  FolderOpen,
  Warning,
  XCircle,
} from '@phosphor-icons/react'
import { del, get } from 'idb-keyval'
import { useEffect, useId, useRef, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Section } from '@/components/workspace'
import type { BundledSrdManifestSummary } from '@/lib/5etools/bundledManifest'
import { getBundledManifestReader, resolveDefaultBundledSource } from '@/lib/5etools/bundledSource'
import { CatalogCheckError, catalogWarningsForDisplay } from '@/lib/5etools/catalogCheckError'
import { prepareCatalogCandidate, releaseCatalogCandidate } from '@/lib/5etools/catalogClient'
import type { CatalogCandidate } from '@/lib/5etools/catalogProtocol'
import {
  discardLocalCatalogGrant,
  type LocalFolderSelection,
  pickLocalCatalogFolder,
} from '@/lib/5etools/localCatalogAccess'
import { parseRemoteDataSourceUrl } from '@/lib/5etools/urlUtils'
import { settleOnAbort } from '@/lib/abortable'
import { LEGACY_LOCAL_CATALOG_PATH_KEY } from '@/lib/storage/catalogStorageKeys'
import { cn } from '@/lib/utils'
import { useAppPreferencesStore } from '@/store/appPreferencesStore'
import { useCharacterStore } from '@/store/characterStore'
import { INTERACTIVE_CATALOG_TIMEOUT_MS, useGameDataStore } from '@/store/gameDataStore'
import { toast } from '@/store/notificationToast'
import { CatalogCharacterImpact } from './CatalogCharacterImpact'

type ValidationStatus = 'idle' | 'validating' | 'valid' | 'invalid'

type DataSourceConfiguratorProps = {
  selectorOnly?: boolean
  showAdditionalContentGuidance?: boolean
  onSourceLoaded?: () => void
  onCancel?: () => void
}

function CheckDetails({
  lines,
  title = 'Show details',
}: {
  lines?: readonly string[]
  title?: string
}) {
  return lines?.length ? (
    <details className="text-sm">
      <summary className="cursor-pointer">{title}</summary>
      <ul className="mt-1 max-h-48 list-disc overflow-auto break-words pl-5">
        {[...new Set(lines)].map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </details>
  ) : null
}
export function DataSourceConfigurator({
  selectorOnly = false,
  showAdditionalContentGuidance = false,
  onSourceLoaded,
  onCancel,
}: DataSourceConfiguratorProps) {
  const dataSourceConfig = useGameDataStore((state) => state.dataSourceConfig)
  const gameData = useGameDataStore((state) => state.gameData)
  const isLoading = useGameDataStore((state) => state.isLoading)
  const isBackgroundRefreshing = useGameDataStore((state) => state.isBackgroundRefreshing)
  const error = useGameDataStore((state) => state.error)
  const errorDetails = useGameDataStore((state) => state.errorDetails)
  const lastDataChangedAt = useGameDataStore((state) => state.lastDataChangedAt)
  const lastUpdateCheckAt = useGameDataStore((state) => state.lastUpdateCheckAt)
  const usingSessionSrd = useGameDataStore((state) => state.sessionBundledSource !== null)
  const loadCatalog = useGameDataStore((state) => state.loadCatalog)
  const pending = useGameDataStore((state) => state.pendingCatalog)
  const isCatalogActivating = useGameDataStore((state) => state.isCatalogActivating)
  const catalogWarnings = useGameDataStore((state) => state.catalogWarnings)
  const hasUnsavedChanges = useCharacterStore((state) => state.hasUnsavedChanges())
  const restoreBundledData = useGameDataStore((state) => state.restoreBundledData)
  const hasActiveDataSource = dataSourceConfig?.isValid && gameData !== null
  const autoRefreshGameData = useAppPreferencesStore((state) => state.autoRefreshGameData)
  const setAutoRefreshGameData = useAppPreferencesStore((state) => state.setAutoRefreshGameData)
  const [sourceType, setSourceType] = useState<'local' | 'remote'>(
    dataSourceConfig?.type === 'local' ? 'local' : 'remote',
  )
  const [sourcePath, setSourcePath] = useState('')
  const [previousFolder, setPreviousFolder] = useState<string | null>(null)
  const [isSelectingDataSource, setIsSelectingDataSource] = useState(!hasActiveDataSource)
  const [isValidating, setIsValidating] = useState(false)
  const [confirmRevertOpen, setConfirmRevertOpen] = useState(false)
  const [validationStatus, setValidationStatus] = useState<ValidationStatus>('idle')
  const [bundledManifest, setBundledManifest] = useState<BundledSrdManifestSummary | null>(null)
  const remotePathId = useId()
  const localPathId = useId()
  const updateTitleId = useId()
  const [validationResult, setValidationResult] = useState<{
    error?: string
    details?: string[]
    candidate?: CatalogCandidate
    basis?: typeof dataSourceConfig
  } | null>(null)
  const validationController = useRef<AbortController | null>(null)
  const validationCandidate = useRef<CatalogCandidate | undefined>(undefined)
  const autoOpenedSelectorRef = useRef(!hasActiveDataSource)

  const validationTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const validationRequestRef = useRef(0)
  const previewFolder = useRef<LocalFolderSelection | null>(null)

  useEffect(() => {
    if (!import.meta.env.TAURI_DESKTOP || sourceType !== 'local') return
    let active = true
    get<unknown>(LEGACY_LOCAL_CATALOG_PATH_KEY)
      .then((saved) => {
        if (active) setPreviousFolder(typeof saved === 'string' ? saved : null)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [sourceType])

  const handleSourceTypeChange = (newType: 'local' | 'remote') => {
    releaseCatalogCandidate(validationCandidate.current)
    validationCandidate.current = undefined
    discardLocalCatalogGrant(previewFolder.current?.grant)
    previewFolder.current = null
    setSourceType(newType)
    setSourcePath(
      hasActiveDataSource && dataSourceConfig.type === newType ? dataSourceConfig.path : '',
    )
    setValidationStatus('idle')
    setIsValidating(false)
    setValidationResult(null)
    validationRequestRef.current += 1
    validationController.current?.abort()
    if (validationTimeoutRef.current) {
      clearTimeout(validationTimeoutRef.current)
    }
  }

  useEffect(() => {
    return () => {
      validationRequestRef.current += 1
      validationController.current?.abort()
      releaseCatalogCandidate(validationCandidate.current)
      discardLocalCatalogGrant(previewFolder.current?.grant)
      if (validationTimeoutRef.current) {
        clearTimeout(validationTimeoutRef.current)
      }
    }
  }, [])

  useEffect(() => {
    const getBundledManifest = getBundledManifestReader()
    if (dataSourceConfig?.type !== 'bundled' || !getBundledManifest) {
      setBundledManifest(null)
      return
    }

    let active = true
    getBundledManifest()
      .then((manifest) => {
        if (
          active &&
          manifest.packId === dataSourceConfig.packId &&
          manifest.packVersion === dataSourceConfig.packVersion
        ) {
          setBundledManifest(manifest)
        }
      })
      .catch(() => {
        if (active) setBundledManifest(null)
      })
    return () => {
      active = false
    }
  }, [dataSourceConfig])

  useEffect(() => {
    if (!hasActiveDataSource) {
      autoOpenedSelectorRef.current = true
      setIsSelectingDataSource(true)
      return
    }

    if (autoOpenedSelectorRef.current && !selectorOnly) {
      setIsSelectingDataSource(false)
      autoOpenedSelectorRef.current = false
    }
  }, [hasActiveDataSource, selectorOnly])

  const performValidation = async (
    path: string,
    type: 'local' | 'remote',
    selection?: LocalFolderSelection,
  ) => {
    const requestId = ++validationRequestRef.current
    releaseCatalogCandidate(validationCandidate.current)
    validationCandidate.current = undefined
    setValidationResult(null)

    if (!path) {
      setValidationStatus('idle')
      setIsValidating(false)
      return
    }

    setValidationStatus('validating')
    setIsValidating(true)

    validationController.current?.abort()
    const controller = new AbortController()
    validationController.current = controller
    const basis = useGameDataStore.getState().dataSourceConfig
    try {
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(INTERACTIVE_CATALOG_TIMEOUT_MS),
      ])
      const base = useGameDataStore.getState().bundledUnavailable
        ? null
        : await settleOnAbort(resolveDefaultBundledSource(), signal)
      const candidate = await prepareCatalogCandidate(
        {
          ...(basis?.type === type &&
          basis.path === path &&
          (!selection?.rootId || basis.localRootId === selection.rootId)
            ? basis
            : null),
          ...(selection?.rootId ? { localRootId: selection.rootId } : {}),
          type,
          path,
          isValid: false,
        },
        base ?? undefined,
        signal,
        undefined,
        undefined,
        !basis || basis.type === 'bundled',
        selection?.grant,
      )
      if (requestId !== validationRequestRef.current || controller.signal.aborted) {
        releaseCatalogCandidate(candidate)
        return
      }
      validationCandidate.current = candidate
      setValidationResult({ candidate, basis })
      setValidationStatus('valid')
    } catch (error) {
      if (requestId !== validationRequestRef.current || controller.signal.aborted) return

      setValidationResult({
        error:
          error instanceof DOMException || error instanceof Error ? error.message : 'Unknown error',
        details: error instanceof CatalogCheckError ? error.details : undefined,
      })
      setValidationStatus('invalid')
    } finally {
      if (requestId === validationRequestRef.current) {
        setIsValidating(false)
      }
    }
  }

  const handleUrlChange = (value: string) => {
    releaseCatalogCandidate(validationCandidate.current)
    validationCandidate.current = undefined
    validationRequestRef.current += 1
    validationController.current?.abort()
    setSourcePath(value)
    setValidationStatus('idle')
    setIsValidating(false)
    setValidationResult(null)

    if (validationTimeoutRef.current) {
      clearTimeout(validationTimeoutRef.current)
    }

    if (value && sourceType === 'remote') {
      if (parseRemoteDataSourceUrl(value).kind !== 'invalid') {
        setValidationStatus('validating')
        setIsValidating(true)
        validationTimeoutRef.current = setTimeout(() => {
          performValidation(value, 'remote')
        }, 400)
      } else {
        setValidationStatus('idle')
        setIsValidating(false)
      }
    }
  }

  const handleSelectFolder = async () => {
    const requestId = validationRequestRef.current
    try {
      const selection = await pickLocalCatalogFolder()
      if (!selection) return
      if (requestId !== validationRequestRef.current) {
        discardLocalCatalogGrant(selection.grant)
        return
      }
      useGameDataStore.getState().invalidatePendingFolderSelection()
      if (previewFolder.current?.grant !== selection.grant)
        discardLocalCatalogGrant(previewFolder.current?.grant)
      previewFolder.current = selection
      setSourcePath(selection.path)
      void performValidation(selection.path, 'local', selection)
    } catch (error) {
      if (requestId !== validationRequestRef.current) return
      toast.error('Failed to select folder', {
        description: error instanceof Error ? error.message : 'Unknown error',
      })
    }
  }

  const applyCandidate = async (candidate: CatalogCandidate, confirmed = false) => {
    if (useCharacterStore.getState().hasUnsavedChanges()) {
      toast.info('Save or discard your character changes before switching game data.')
      return
    }
    const folderGrant =
      candidate.config.type === 'local' && previewFolder.current?.path === candidate.config.path
        ? previewFolder.current.grant
        : undefined
    if (validationCandidate.current === candidate) {
      validationCandidate.current = undefined
      setValidationStatus('idle')
      setValidationResult(null)
    }
    if (folderGrant) {
      previewFolder.current = null
      setValidationStatus('idle')
      setValidationResult(null)
    }
    const result = await loadCatalog(candidate.config, false, {
      prepared: candidate,
      confirmed,
      ...(candidate.partialImport ? { importWorkingContent: true } : {}),
      ...(folderGrant ? { folderGrant } : {}),
    })
    if (result.kind === 'applied' || result.kind === 'staged') {
      setIsSelectingDataSource(false)
      setSourcePath('')
      setValidationStatus('idle')
      setValidationResult(null)
    }
    if (result.kind === 'rejected') {
      toast.error('Could not apply game data', { description: result.message })
    } else if (result.kind === 'applied') {
      if (import.meta.env.TAURI_DESKTOP && candidate.config.type === 'local') {
        setPreviousFolder(null)
        void del(LEGACY_LOCAL_CATALOG_PATH_KEY).catch(() => undefined)
      }
      toast.success('Additional content loaded')
      onSourceLoaded?.()
    }
  }

  const handleSaveConfig = async () => {
    const candidate = validationResult?.candidate
    if (!candidate) return
    if (validationResult.basis !== useGameDataStore.getState().dataSourceConfig) {
      await performValidation(sourcePath, sourceType, previewFolder.current ?? undefined)
      return
    }
    await applyCandidate(candidate)
  }

  const handleRefresh = async () => {
    const {
      dataSourceConfig,
      isLoading,
      isBackgroundRefreshing,
      isCatalogActivating,
      sessionBundledSource,
    } = useGameDataStore.getState()
    if (!dataSourceConfig || isLoading || isBackgroundRefreshing || isCatalogActivating) return
    const result = await loadCatalog(dataSourceConfig, true)
    if (result.kind === 'staged') {
      const reason = useGameDataStore.getState().pendingCatalog?.reason
      toast.info(
        reason === 'reload'
          ? 'Additional content ready to restore'
          : reason === 'update'
            ? 'Game data update available'
            : 'Game data ready for review',
      )
    } else if (result.kind === 'applied') {
      toast.info(sessionBundledSource ? 'Additional content restored' : 'Game data is up to date')
    }
  }
  const handleRestoreBundled = async () => {
    const { isCatalogActivating, isLoading } = useGameDataStore.getState()
    if (isCatalogActivating || isLoading) return
    if (useCharacterStore.getState().hasUnsavedChanges()) {
      toast.info('Save or discard your character changes before switching game data.')
      return
    }
    try {
      const restored = await restoreBundledData()
      if (restored === undefined) return
      if (!restored) {
        toast.error('Unable to load the included SRD', {
          description:
            useGameDataStore.getState().error ?? 'The included SRD rules are unavailable.',
        })
        return
      }

      handleSourceTypeChange(sourceType)
      setIsSelectingDataSource(false)
      setSourcePath('')
      setValidationStatus('idle')
      setValidationResult(null)
      toast.success('Additional content removed', {
        history: { includeDescription: true },
        description: 'The included 2014 and 2024 SRD rules remain ready to use.',
      })
      onSourceLoaded?.()
    } catch (restoreError) {
      toast.error('Unable to load the included SRD', {
        description: restoreError instanceof Error ? restoreError.message : 'Unknown error',
      })
    }
  }

  const previewReady = validationStatus === 'valid'
  const isValidSource = previewReady && validationResult?.basis === dataSourceConfig
  const checkedCandidate = isValidSource ? validationResult?.candidate : undefined
  const partial = checkedCandidate?.partialImport
  const checkWarnings = catalogWarningsForDisplay(checkedCandidate)
  const dependencyWarning = checkedCandidate?.dependencyWarnings?.[0]
  const checking = validationStatus === 'validating'
  const checkIndicatorPosition = 'pointer-events-none absolute right-3 top-1/2 -translate-y-1/2'
  const spinner = checking && (
    <span
      className={cn(
        checkIndicatorPosition,
        'size-4 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent',
      )}
      aria-hidden
    />
  )

  const formatDateTime = (iso: string | null) => {
    if (!iso) return 'Not yet'
    return new Date(iso).toLocaleString()
  }

  const getValidationBorderClass = () => {
    if (checking) return 'border-muted-foreground/50'
    if (isValidSource) return 'border-success'
    if (validationStatus === 'invalid') return 'border-destructive'
    return ''
  }

  const bundledSrdVersions =
    bundledManifest?.documents.map((document) => `SRD ${document.version}`).join(' and ') ??
    '2014 and 2024 SRD rules'

  const remoteField = (
    <div className="space-y-2">
      <Label htmlFor={remotePathId}>Web Address</Label>
      <div className="relative">
        <Input
          id={remotePathId}
          value={sourcePath}
          onChange={(e) => handleUrlChange(e.target.value)}
          placeholder="https://example.com/game-data"
          onBlur={() => {
            const result = parseRemoteDataSourceUrl(sourcePath)
            if (sourcePath.trim() && result.kind === 'invalid') {
              setValidationStatus('invalid')
              setValidationResult({ error: result.error })
            }
          }}
          disabled={isLoading}
          className={`pr-10 ${getValidationBorderClass()}`}
        />
        {spinner}
        {(isValidSource || validationStatus === 'invalid') && (
          <span className={checkIndicatorPosition} aria-hidden>
            {isValidSource ? (
              <CheckCircle className="size-[1.125rem] text-success" />
            ) : (
              <XCircle className="size-[1.125rem] text-destructive" />
            )}
          </span>
        )}
      </div>
    </div>
  )

  return (
    <div className="min-w-0">
      <Section
        title={
          showAdditionalContentGuidance
            ? 'Choose a Source'
            : selectorOnly
              ? 'Choose Game Data'
              : 'Game Data'
        }
        description={
          showAdditionalContentGuidance
            ? 'Select 5etools compatible JSON data from the web or your computer.'
            : selectorOnly
              ? 'Enter a web address or select a folder containing 5etools-compatible JSON files.'
              : 'The Included SRD is always available. Add compatible content to expand your options.'
        }
        className="pt-0"
      >
        <div className="space-y-4">
          {!selectorOnly && hasActiveDataSource && !isSelectingDataSource ? (
            <div className="relative space-y-3 rounded-md border border-border bg-workspace-pane p-4">
              <Badge variant="default" className="absolute right-3 top-3 gap-1">
                <CheckCircle className="size-3.5" />
                {usingSessionSrd ? 'Configured' : 'Active'}
              </Badge>
              <div className="flex items-center gap-2">
                {dataSourceConfig.type === 'bundled' ? (
                  <Database className="size-[1.125rem] text-muted-foreground" />
                ) : dataSourceConfig.type === 'remote' ? (
                  <CloudArrowDown className="size-[1.125rem] text-muted-foreground" />
                ) : (
                  <FolderOpen className="size-[1.125rem] text-muted-foreground" />
                )}
                <span className="text-sm font-medium capitalize">
                  {dataSourceConfig.type === 'bundled'
                    ? 'Included SRD Rules'
                    : dataSourceConfig.type === 'remote'
                      ? 'Online Additional Content'
                      : 'Additional Content on This Computer'}
                </span>
              </div>

              <dl>
                {(dataSourceConfig.type === 'bundled'
                  ? [
                      ['SRD versions', bundledSrdVersions],
                      ['Character rules', '2014 and 2024'],
                      ['Internet', 'Not required'],
                    ]
                  : [
                      ['Location', dataSourceConfig.path],
                      ['Last Updated', formatDateTime(lastDataChangedAt)],
                      ['Last Checked', formatDateTime(lastUpdateCheckAt)],
                    ]
                ).map(
                  ([label, value]) =>
                    value && (
                      <div key={label} className="flex gap-2 break-all text-xs">
                        <dt className="min-w-24 text-muted-foreground">{label}</dt>
                        <dd>{value}</dd>
                      </div>
                    ),
                )}
              </dl>
            </div>
          ) : (
            <>
              <Tabs
                value={sourceType}
                onValueChange={(v) => handleSourceTypeChange(v as 'local' | 'remote')}
              >
                <div className="mx-auto w-full max-w-xl">
                  <TabsList className="grid w-full grid-cols-2">
                    <TabsTrigger value="remote" className="gap-2">
                      <CloudArrowDown className="size-[1.125rem]" />
                      Online
                    </TabsTrigger>
                    <TabsTrigger value="local" className="gap-2">
                      <FolderOpen className="size-[1.125rem]" />
                      This Computer
                    </TabsTrigger>
                  </TabsList>
                </div>
                <TabsContent value="remote" className="space-y-4 mt-4">
                  {remoteField}
                </TabsContent>
                <TabsContent value="local" className="space-y-4 mt-4">
                  <div className="space-y-2">
                    <Label htmlFor={localPathId}>Folder</Label>
                    {import.meta.env.TAURI_DESKTOP &&
                      previousFolder &&
                      !sourcePath &&
                      dataSourceConfig?.type !== 'local' && (
                        <div className="space-y-1 text-sm text-muted-foreground">
                          <p>Select your previous folder again to restore access.</p>
                          <p className="break-all">{previousFolder}</p>
                        </div>
                      )}
                    <div className="flex gap-2">
                      <div className="relative min-w-0 flex-1">
                        <Input
                          id={localPathId}
                          value={sourcePath}
                          placeholder="Browse for a folder"
                          readOnly
                          disabled={isLoading}
                          className={cn(getValidationBorderClass(), checking && 'pr-10')}
                        />
                        {spinner}
                      </div>
                      <Button
                        onClick={handleSelectFolder}
                        disabled={isValidating || isLoading}
                        variant="outline"
                        className="gap-2 shrink-0"
                      >
                        <FolderOpen className="size-4" />
                        {isValidating ? 'Checking folder…' : 'Browse folders'}
                      </Button>
                    </div>
                  </div>
                </TabsContent>
              </Tabs>
              <div aria-live="polite">
                {checking && <p>Checking compatibility...</p>}
                {isValidSource && (
                  <p className="flex items-start gap-2 text-success">
                    <CheckCircle className="mt-1 size-4 shrink-0" aria-hidden />
                    {checkedCandidate?.contents
                      ? `Found ${checkedCandidate.contents}.`
                      : 'Compatible game data found'}
                  </p>
                )}
                {!!checkWarnings.length && (
                  <p className="flex items-start gap-2 text-sm text-warning">
                    <Warning className="mt-0.5 size-4 shrink-0" aria-hidden />
                    {dependencyWarning ??
                      'Some optional content is unavailable. You can still add this source.'}
                  </p>
                )}
                {(validationResult?.error || partial) && (
                  <p
                    className={cn('flex items-start gap-2 text-destructive', partial && 'text-sm')}
                  >
                    <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
                    {validationResult?.error ?? 'Some content has been skipped.'}
                  </p>
                )}
              </div>
              <CheckDetails
                lines={
                  validationResult?.details ?? [
                    ...(checkedCandidate?.contentsDetails ?? []),
                    ...checkWarnings.slice(dependencyWarning ? 1 : 0),
                  ]
                }
              />
              <CheckDetails lines={partial?.skipped} title="Skipped content" />
              {showAdditionalContentGuidance && (
                <div className="flex items-start gap-3 rounded-md border border-primary/20 bg-primary/5 px-3 py-2.5">
                  <BookOpen className="mt-0.5 size-4 shrink-0 text-primary" weight="duotone" />
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    Not sure where to begin? The{' '}
                    <a
                      href="https://wiki.tercept.net/en/5eTools/InstallGuide#step-1-downloading-the-site"
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-primary underline underline-offset-2"
                    >
                      5etools community wiki
                    </a>{' '}
                    might know a thing or two about finding compatible files.
                  </p>
                </div>
              )}
            </>
          )}

          <div className="flex gap-2">
            {selectorOnly && onCancel && (
              <Button onClick={onCancel} disabled={isLoading} variant="outline" className="gap-2">
                <ArrowLeft className="size-4" />
                Back
              </Button>
            )}
            {hasActiveDataSource &&
              dataSourceConfig.type !== 'bundled' &&
              isSelectingDataSource && (
                <Button
                  onClick={() => setConfirmRevertOpen(true)}
                  className="border-warning/50"
                  disabled={isLoading || isCatalogActivating || hasUnsavedChanges}
                  variant="outline"
                >
                  Remove additional content
                </Button>
              )}
            <div className="flex gap-2 ml-auto">
              {!selectorOnly && hasActiveDataSource && !isSelectingDataSource && (
                <Button
                  onClick={() => {
                    if (dataSourceConfig.type !== 'bundled')
                      handleSourceTypeChange(dataSourceConfig.type)
                    autoOpenedSelectorRef.current = false
                    setIsSelectingDataSource(true)
                  }}
                  disabled={isLoading}
                  variant="outline"
                  className="gap-2"
                >
                  <ArrowsLeftRight className="size-4" />
                  {dataSourceConfig.type === 'bundled'
                    ? 'Add additional content'
                    : 'Change additional content'}
                </Button>
              )}
              {!selectorOnly && hasActiveDataSource && isSelectingDataSource && (
                <Button
                  onClick={() => {
                    handleSourceTypeChange(sourceType)
                    setIsSelectingDataSource(false)
                  }}
                  disabled={isLoading}
                  variant="outline"
                >
                  Cancel
                </Button>
              )}
              {!selectorOnly && !isSelectingDataSource && dataSourceConfig?.type !== 'bundled' && (
                <Button
                  onClick={handleRefresh}
                  disabled={
                    isLoading ||
                    isBackgroundRefreshing ||
                    isCatalogActivating ||
                    !hasActiveDataSource
                  }
                  variant="outline"
                  className="gap-2"
                >
                  <ArrowClockwise
                    className={cn('size-4', isBackgroundRefreshing && 'motion-safe:animate-spin')}
                    aria-hidden
                  />
                  {isBackgroundRefreshing ? 'Checking for updates…' : 'Check for updates'}
                </Button>
              )}
              {(!hasActiveDataSource || isSelectingDataSource || selectorOnly) && (
                <Button
                  onClick={handleSaveConfig}
                  disabled={isLoading || !sourcePath || !previewReady}
                  variant="outline"
                  className={`gap-2 ${!isLoading && sourcePath && isValidSource ? '!bg-success !text-success-foreground !border-success hover:!bg-success/90 hover:!border-success/90' : 'text-muted-foreground'}`}
                >
                  <Database className="size-4" />
                  {isLoading
                    ? 'Loading...'
                    : previewReady && !isValidSource
                      ? 'Check again'
                      : partial
                        ? 'Import working content'
                        : hasActiveDataSource && dataSourceConfig.type !== 'bundled'
                          ? 'Apply source change'
                          : 'Add additional content'}
                </Button>
              )}
            </div>
          </div>
        </div>
      </Section>

      {(pending || (!selectorOnly && usingSessionSrd)) && (
        <Section
          id={selectorOnly ? undefined : 'game-data-update'}
          tabIndex={-1}
          aria-labelledby={updateTitleId}
          title={
            <span id={updateTitleId}>
              {pending?.reason === 'reload'
                ? 'Restore additional content'
                : pending?.reason === 'update'
                  ? 'Game data update'
                  : pending
                    ? 'Review game data'
                    : 'Using built-in rules'}
            </span>
          }
          description={
            usingSessionSrd
              ? 'Tavern Born couldn’t use its saved copy of your additional content. Built-in rules are active.'
              : undefined
          }
        >
          {pending ? (
            <div className="space-y-3 rounded-md border border-border bg-workspace-pane p-4">
              {pending.reason === 'reload' && (
                <p className="text-sm">The rebuilt rules match what you last used.</p>
              )}
              {pending.reason === 'recovery' && (
                <p className="text-sm">We couldn’t confirm a match with the rules you last used.</p>
              )}
              {pending.incompleteRemovalPreview && (
                <p className="text-sm text-muted-foreground">
                  This preview may miss some removals.
                </p>
              )}
              {!!pending.additions?.length && (
                <details className="text-sm">
                  <summary className="cursor-pointer font-medium">Added content</summary>
                  <ul className="mt-2 max-h-48 list-disc overflow-y-auto pl-5">
                    {pending.additions.map((entry) => (
                      <li key={entry}>{entry}</li>
                    ))}
                  </ul>
                </details>
              )}
              {!!pending.removals.length && (
                <details className="text-sm">
                  <summary className="cursor-pointer font-medium">Removed content</summary>
                  <ul className="mt-2 max-h-48 list-disc overflow-y-auto pl-5">
                    {pending.removals.map((entry) => (
                      <li key={entry}>{entry}</li>
                    ))}
                  </ul>
                </details>
              )}
              <CheckDetails
                lines={catalogWarningsForDisplay(pending.candidate)}
                title="Content warnings"
              />
              {!!pending.homebrewWithdrawals?.length && (
                <p className="text-sm">
                  Homebrew content that will become unavailable:{' '}
                  {pending.homebrewWithdrawals.join(', ')}. Their files will stay installed.
                </p>
              )}
              {pending.playtestWithdrawal && (
                <p className="text-sm">
                  Playtest Data will become unavailable. {pending.playtestWithdrawal}
                </p>
              )}
              <div className="flex flex-wrap items-start gap-2">
                {pending.restoreWhenIdle ? (
                  <p role="status" className="text-sm text-muted-foreground">
                    Restores automatically when you finish character editing.
                  </p>
                ) : (
                  <Button
                    disabled={hasUnsavedChanges || isLoading || isCatalogActivating}
                    onClick={() => void applyCandidate(pending.candidate, true)}
                  >
                    {pending.reason === 'reload'
                      ? 'Restore additional content'
                      : pending.reason === 'recovery'
                        ? 'Use additional content'
                        : 'Apply game data update'}
                  </Button>
                )}
                {pending.reason !== 'reload' && (
                  <CatalogCharacterImpact candidate={pending.candidate} />
                )}
              </div>
              {hasUnsavedChanges && !pending.restoreWhenIdle && (
                <p className="text-sm text-muted-foreground">
                  Save or discard character edits first.
                </p>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Some character options may be unavailable until your additional content is restored.
            </p>
          )}
        </Section>
      )}

      {!selectorOnly && !isSelectingDataSource && dataSourceConfig?.type !== 'bundled' && (
        <Section
          title="Automatic update checks"
          description="Tavern Born checks about once a day when you open or return to the app. If a check fails, it waits before trying again."
        >
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm font-medium">Check automatically</p>
            <Switch checked={autoRefreshGameData} onCheckedChange={setAutoRefreshGameData} />
          </div>
        </Section>
      )}

      {!pending && (
        <CheckDetails lines={catalogWarnings} title="Some extra content couldn’t be loaded" />
      )}
      {error && (
        <Alert variant="destructive">
          <Warning className="size-[1.125rem]" />
          <AlertTitle>
            {hasActiveDataSource ? 'Source check failed' : 'Game data unavailable'}
          </AlertTitle>
          <AlertDescription>
            <p>{error}</p>
            <CheckDetails lines={errorDetails} />
          </AlertDescription>
        </Alert>
      )}

      <AlertDialog open={confirmRevertOpen} onOpenChange={setConfirmRevertOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove additional content?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the saved connection to your additional content. The Included SRD and
              your characters will remain, but choices that depend on the removed content may be
              unavailable until you add it again. Homebrew packs that depend on it will stay
              installed and become unavailable until their requirements are restored.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isLoading}>Keep additional content</AlertDialogCancel>
            <AlertDialogAction
              disabled={isLoading || isCatalogActivating}
              onClick={() => void handleRestoreBundled()}
            >
              Remove additional content
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
