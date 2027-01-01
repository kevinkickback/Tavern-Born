import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ErrorBoundary } from 'react-error-boundary'
import {
  createHashRouter,
  Link,
  Navigate,
  Outlet,
  Route,
  RouterProvider,
  Routes,
} from 'react-router-dom'
import { preloadCharacterCreator } from '@/components/character/CharacterCreatorProvider'
import { reportCharacterSaveError } from '@/components/character/characterSaveFeedback'
import { RulesPreviewManager } from '@/components/editor/RulesPreviewManager'
import { AppLayout } from '@/components/layout/AppLayout'
import { AppLoadingOverlay } from '@/components/layout/AppLoadingOverlay'
import { AppToaster } from '@/components/layout/AppToaster'
import { RequireActiveCharacter } from '@/components/layout/RequireActiveCharacter'
import { DataSourceStartupModal } from '@/components/settings/DataSourceStartupModal'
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
import { TooltipProvider } from '@/components/ui/tooltip'
import { useDataInit } from '@/hooks/data/useDataInit'
import { isSavedDraftForExit, saveDraftForExit } from '@/hooks/saveDraftForExit'
import {
  onTauriClosePrompt,
  reportTauriCloseError,
  resolveTauriClose,
} from '@/hooks/tauriWindowClose'
import { useAsyncAction } from '@/hooks/ui/useAsyncAction'
import { useAppUpdatePreference } from '@/hooks/useAppUpdatePreference'
import { useInstallAppUpdate } from '@/hooks/useInstallAppUpdate'
import { BUILD_CHOICES_PATH } from '@/lib/character/buildChoices'
import { COMPANIONS_PATH } from '@/lib/navigation/companionNavigation'
import { hasPendingHomebrewWork } from '@/lib/storage/pendingHomebrewWork'
import { setAccentTheme, setAppearanceTheme } from '@/lib/themeManager'
import { OverviewRoute } from '@/pages/build/overview/OverviewRoute'
import { CompendiumRoute, preloadCompendium } from '@/pages/compendium/CompendiumRoute'
import { applyUiScale, useAppPreferencesStore } from '@/store/appPreferencesStore'
import { useGameDataStore } from '@/store/gameDataStore'
import { useNotificationStore } from '@/store/notificationStore'
import { toast } from '@/store/notificationToast'
import { ErrorFallback } from './ErrorFallback'

const ChangelogModal = lazy(() =>
  import('@/components/updates/ChangelogModal').then(({ ChangelogModal }) => ({
    default: ChangelogModal,
  })),
)
const UpdateProgressModal = lazy(() =>
  import('@/components/updates/UpdateProgressModal').then(({ UpdateProgressModal }) => ({
    default: UpdateProgressModal,
  })),
)

const BuildAbilityScoresPage = lazy(() =>
  import('@/pages/build/ability-scores/AbilityScoresPage').then((module) => ({
    default: module.BuildAbilityScoresPage,
  })),
)
const BuildBackgroundPage = lazy(() =>
  import('@/pages/build/background/BackgroundPage').then((module) => ({
    default: module.BuildBackgroundPage,
  })),
)
const BuildClassPage = lazy(() =>
  import('@/pages/build/class/ClassPage').then((module) => ({ default: module.BuildClassPage })),
)
const BuildChoicesPage = lazy(() =>
  import('@/pages/build/choices/BuildChoicesPage').then(({ BuildChoicesPage }) => ({
    default: BuildChoicesPage,
  })),
)
const LegacyProficienciesRoute = lazy(() =>
  import('@/pages/build/choices/BuildChoicesPage').then(({ LegacyProficienciesRoute }) => ({
    default: LegacyProficienciesRoute,
  })),
)
const BuildRacePage = lazy(() =>
  import('@/pages/build/race/RacePage').then((module) => ({ default: module.BuildRacePage })),
)
const AdjustmentsPage = lazy(() =>
  import('@/pages/adjustments/AdjustmentsPage').then((module) => ({
    default: module.AdjustmentsPage,
  })),
)
const CharacterSheetRoutes = lazy(() =>
  import('@/pages/CharacterSheetRoutes').then((module) => ({
    default: module.CharacterSheetRoutes,
  })),
)
const CharacteristicsPage = lazy(() =>
  import('@/pages/details/CharacteristicsPage').then((module) => ({
    default: module.CharacteristicsPage,
  })),
)
const ConditionsPage = lazy(() =>
  import('@/pages/details/ConditionsPage').then((module) => ({
    default: module.ConditionsPage,
  })),
)
const PortraitPage = lazy(() =>
  import('@/pages/details/PortraitPage').then((module) => ({ default: module.RoutedPortraitPage })),
)
const EquipmentPage = lazy(() =>
  import('@/pages/equipment/EquipmentPage').then((module) => ({ default: module.EquipmentPage })),
)
const CompanionsPage = lazy(() =>
  import('@/pages/companions/CompanionsPage').then((module) => ({
    default: module.CompanionsPage,
  })),
)
const FeatsPage = lazy(() =>
  import('@/pages/feats/FeatsPage').then((module) => ({ default: module.FeatsPage })),
)
const HomebrewEditorPage = lazy(() =>
  import('@/pages/homebrew/HomebrewEditorPage').then(({ HomebrewEditorPage }) => ({
    default: HomebrewEditorPage,
  })),
)
const HomePage = lazy(() =>
  import('@/pages/HomePage').then((module) => ({ default: module.RoutedHomePage })),
)
const SettingsPage = lazy(() =>
  import('@/pages/SettingsPage').then((module) => ({ default: module.SettingsPage })),
)
const RulesPage = lazy(() =>
  import('@/pages/rules/RulesPage').then((module) => ({ default: module.RulesPage })),
)
const SourcesPage = lazy(() =>
  import('@/pages/rules/SourcesPage').then((module) => ({ default: module.SourcesPage })),
)
const SpellsPage = lazy(() =>
  import('@/pages/spells/SpellsPage').then((module) => ({ default: module.SpellsPage })),
)

function RouteLoadingFallback() {
  return (
    <div
      className="flex min-h-48 items-center justify-center text-sm text-muted-foreground"
      role="status"
    >
      Loading page…
    </div>
  )
}

function WorkspaceRoute({ onReady }: { onReady: (ready: boolean) => void }) {
  useLayoutEffect(() => onReady(true), [onReady])
  return <Outlet />
}

function CloseConfirmDialog() {
  const [open, setOpen] = useState(false)
  const { isPending, run } = useAsyncAction()
  const protectCatalog = useGameDataStore((state) => state.protectCatalog)

  const handleConfirmClose = useCallback(() => {
    setOpen(true)
  }, [])

  useEffect(() => {
    if (import.meta.env.TAURI_DESKTOP) return onTauriClosePrompt(handleConfirmClose)
    return window.electronAPI?.onConfirmClose(handleConfirmClose)
  }, [handleConfirmClose])
  useLayoutEffect(() => {
    if (open) return protectCatalog()
  }, [open, protectCatalog])

  const saveAndClose = () => {
    void run(async () => {
      const session = await saveDraftForExit()
      if (import.meta.env.TAURI_DESKTOP) {
        try {
          if (await resolveTauriClose(true, session)) return
        } catch (error) {
          reportTauriCloseError(error)
          return
        }
      } else if (isSavedDraftForExit(session)) {
        window.electronAPI?.forceClose()
        return
      }
      toast.error('Your draft changed while saving. Select Save & close again.')
    }, reportCharacterSaveError)
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (isPending) return
        if (import.meta.env.TAURI_DESKTOP && !nextOpen) {
          void run(async () => {
            if (await resolveTauriClose(false)) setOpen(false)
          }, reportTauriCloseError)
        } else {
          setOpen(nextOpen)
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Save changes before closing?</AlertDialogTitle>
          <AlertDialogDescription>
            Save your changes to the current character, or discard them and close.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
          <Button
            variant="outline"
            disabled={isPending}
            onClick={() => {
              if (import.meta.env.TAURI_DESKTOP) {
                void run(async () => {
                  if (!(await resolveTauriClose(true))) {
                    toast.error('Your draft changed. Review it and try again.')
                  }
                }, reportTauriCloseError)
              } else {
                window.electronAPI?.forceClose()
                setOpen(false)
              }
            }}
          >
            Discard & close
          </Button>
          <Button disabled={isPending} onClick={saveAndClose}>
            {isPending ? 'Saving…' : 'Save & close'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function AppWorkspace() {
  useEffect(() => {
    const protectHomebrew = (event: BeforeUnloadEvent) => {
      if (hasPendingHomebrewWork()) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', protectHomebrew)
    return () => window.removeEventListener('beforeunload', protectHomebrew)
  }, [])
  useDataInit()
  useAppUpdatePreference()

  const themeAccent = useAppPreferencesStore((s) => s.themeAccent)
  const themeAppearance = useAppPreferencesStore((s) => s.themeAppearance)
  const uiScale = useAppPreferencesStore((s) => s.uiScale)
  const choosingRecoverySource = useGameDataStore((s) => s.remoteStartup === 'setup')
  const gameDataFallback = useGameDataStore(({ cacheStatus }) =>
    cacheStatus === 'session-srd' || cacheStatus === 'remote-cache' ? cacheStatus : null,
  )
  const isStartupRecovering = useGameDataStore((s) => s.isStartupRecovering)
  const reportedGameDataFallback = useRef<typeof gameDataFallback>(null)

  const [updateData, setUpdateData] = useState<{
    version: string
    changelog: string | null
    useReleaseDownloadPage: boolean
  } | null>(null)
  const [changelogOpen, setChangelogOpen] = useState(false)
  const [hasAppUpdate, setHasAppUpdate] = useState(false)
  const [progressVersion, setProgressVersion] = useState<string | null>(null)
  const [downloadedVersion, setDownloadedVersion] = useState<string | null>(null)
  const [deferredUpdateNotice, setDeferredUpdateNotice] = useState<string | null>(null)
  const installAppUpdate = useInstallAppUpdate()
  const progressOpen = progressVersion !== null || (changelogOpen && downloadedVersion !== null)
  const [progressOpened, setProgressOpened] = useState(false)
  const updateReturnFocus = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (progressOpen) setProgressOpened(true)
  }, [progressOpen])
  const [initialRouteReady, setInitialRouteReady] = useState(false)
  const [startupComplete, setStartupComplete] = useState(false)
  const [creatorPrepared, setCreatorPrepared] = useState(false)
  useEffect(() => {
    // Load the Creator alongside the initial route so New Character can open directly to Basics.
    const finish = () => setCreatorPrepared(true)
    void preloadCharacterCreator().then(finish, finish)
  }, [])
  const workspaceRoute = (
    <Suspense fallback={initialRouteReady ? <RouteLoadingFallback /> : null}>
      <WorkspaceRoute onReady={setInitialRouteReady} />
    </Suspense>
  )
  const canOpenStartupDialogs = initialRouteReady && startupComplete
  const finishStartup = useCallback(() => setStartupComplete(true), [])

  useEffect(() => {
    if (
      !canOpenStartupDialogs ||
      isStartupRecovering ||
      gameDataFallback === reportedGameDataFallback.current
    )
      return
    reportedGameDataFallback.current = gameDataFallback
    if (gameDataFallback) useNotificationStore.getState().recordGameDataFallback(gameDataFallback)
  }, [canOpenStartupDialogs, gameDataFallback, isStartupRecovering])

  useEffect(() => {
    if (startupComplete) return

    let cancelled = false
    const warm = (catalog: ReturnType<typeof useGameDataStore.getState>['gameData']) => {
      if (!catalog) return
      void preloadCompendium(() => {
        const current = useGameDataStore.getState().gameData
        return !cancelled && current === catalog ? catalog : null
      }).catch(() => {
        // A failed warmup must not interrupt startup. The Compendium route handles recovery.
      })
    }
    warm(useGameDataStore.getState().gameData)
    const unsubscribe = useGameDataStore.subscribe((state, previous) => {
      if (state.gameData !== previous.gameData) warm(state.gameData)
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [startupComplete])
  const openAppUpdate = useCallback(() => {
    const active = document.activeElement
    updateReturnFocus.current = active instanceof HTMLElement ? active : null
    setChangelogOpen(true)
  }, [])

  useLayoutEffect(() => {
    setAccentTheme(themeAccent)
  }, [themeAccent])

  useLayoutEffect(() => {
    setAppearanceTheme(themeAppearance)
  }, [themeAppearance])

  useLayoutEffect(() => {
    applyUiScale(uiScale)
  }, [uiScale])

  useEffect(() => {
    if (!canOpenStartupDialogs || !deferredUpdateNotice || downloadedVersion) return
    const id = 'deferred-app-update-failure'
    toast.error('Scheduled update failed', {
      id,
      history: false,
      description: deferredUpdateNotice,
      closeButton: true,
      duration: 10000,
      action: (
        <Link
          to="/settings"
          className="shrink-0 font-medium text-primary underline"
          onClick={() => toast.dismiss(id)}
        >
          App Updates
        </Link>
      ),
    })
    return () => {
      toast.dismiss(id)
    }
  }, [canOpenStartupDialogs, deferredUpdateNotice, downloadedVersion])

  useEffect(() => {
    if (import.meta.env.TAURI_DESKTOP) return
    const api = window.electronAPI
    if (!api?.onUpdateAvailable) return
    let subscribed = true
    let updateToast: ReturnType<typeof toast.info> | undefined
    let offeredVersion: string | undefined
    const unsubscribeChecking = api.onUpdateChecking?.(() => {
      offeredVersion = undefined
    })
    const unsubscribeAvailable = api.onUpdateAvailable((data) => {
      setUpdateData(data)
      setHasAppUpdate(true)
      if (offeredVersion === data.version) return
      offeredVersion = data.version
      if (updateToast !== undefined) toast.dismiss(updateToast)
      updateToast = toast.info(`Update v${data.version} available`, {
        history: { key: `app-update:${data.version}` },
        action: { label: 'View', onClick: openAppUpdate },
        duration: 8000,
      })
    })
    const unsubscribeUnavailable = api.onUpdateNotAvailable?.(() => {
      setHasAppUpdate(false)
      offeredVersion = undefined
      if (updateToast !== undefined) toast.dismiss(updateToast)
      updateToast = undefined
    })
    const unsubscribeDownloaded = api.onUpdateDownloaded?.(({ version }) => {
      setDownloadedVersion(version)
      setDeferredUpdateNotice(null)
    })
    void api
      .getUpdateStatus?.()
      .then((status) => {
        if (!subscribed) return
        const failure = status.deferredInstallFailure
        if (failure) {
          const message =
            failure.reason === 'package'
              ? `The downloaded installer for v${failure.version} is missing or could not be used.`
              : `Tavern Born could not finish the scheduled update to v${failure.version}.`
          setDeferredUpdateNotice(message)
          useNotificationStore
            .getState()
            .recordScheduledUpdateFailure(`${failure.version}:${failure.reason}`, message)
        }
        if (status.status !== 'downloaded' || !status.version) return
        if (status.error) {
          toast.error('Could not install the update', {
            description: `${status.error} Close and reopen Tavern Born to try again.`,
          })
          return
        }
        const { version } = status
        setDownloadedVersion((downloaded) => downloaded ?? version)
      })
      .catch(() => undefined)
    return () => {
      subscribed = false
      unsubscribeChecking?.()
      unsubscribeAvailable()
      unsubscribeUnavailable?.()
      unsubscribeDownloaded?.()
    }
  }, [openAppUpdate])

  return (
    <TooltipProvider delayDuration={300}>
      <RulesPreviewManager>
        <AppLayout onOpenAppUpdate={hasAppUpdate || downloadedVersion ? openAppUpdate : undefined}>
          <Routes>
            <Route element={<RequireActiveCharacter />}>
              <Route path="/build" element={<Navigate to="/build/overview" replace />} />
              <Route path="/build/review" element={<Navigate to="/build/overview" replace />} />
              <Route path="/details" element={<Navigate to="/details/portrait" replace />} />
              <Route element={workspaceRoute}>
                <Route path="/build/overview" element={<OverviewRoute />} />
                <Route path="/build/race" element={<BuildRacePage />} />
                <Route path="/build/class" element={<BuildClassPage />} />
                <Route path="/build/background" element={<BuildBackgroundPage />} />
                <Route path={BUILD_CHOICES_PATH} element={<BuildChoicesPage />} />
                <Route
                  path="/build/overview/proficiencies"
                  element={<LegacyProficienciesRoute />}
                />
                <Route path="/build/proficiencies" element={<LegacyProficienciesRoute />} />
                <Route path="/build/ability-scores" element={<BuildAbilityScoresPage />} />
                <Route path="/build/adjustments" element={<AdjustmentsPage />} />
                <Route path="/feats" element={<FeatsPage />} />
                <Route path="/spells" element={<SpellsPage />} />
                <Route path="/equipment" element={<EquipmentPage />} />
                <Route path={COMPANIONS_PATH} element={<CompanionsPage />} />
                <Route path="/rules" element={<RulesPage />} />
                <Route path="/details/portrait" element={<PortraitPage />} />
                <Route path="/details/characteristics" element={<CharacteristicsPage />} />
                <Route path="/details/conditions" element={<ConditionsPage />} />
                <Route path="/sources" element={<SourcesPage />} />
                <Route path="/character-sheet/*" element={<CharacterSheetRoutes />} />
              </Route>
            </Route>
            <Route
              path="/compendium"
              element={<CompendiumRoute onReady={setInitialRouteReady} />}
            />
            <Route element={workspaceRoute}>
              <Route path="/" element={<HomePage showCompatibilityDialog={startupComplete} />} />
              <Route path="/homebrew" element={<Navigate to="/homebrew/library" replace />} />
              <Route path="/homebrew/:family" element={<HomebrewEditorPage />} />
              <Route
                path="/settings"
                element={
                  <SettingsPage
                    deferredUpdateNotice={downloadedVersion ? null : deferredUpdateNotice}
                    pendingUpdate={
                      downloadedVersion
                        ? { ...installAppUpdate, version: downloadedVersion }
                        : undefined
                    }
                  />
                }
              />
            </Route>
            <Route path="/settings/*" element={<Navigate to="/settings" replace />} />
            <Route path="*" element={workspaceRoute} />
          </Routes>
        </AppLayout>
        {!import.meta.env.TAURI_DESKTOP && <AppToaster />}
        {(canOpenStartupDialogs || choosingRecoverySource) && <DataSourceStartupModal />}
        <AppLoadingOverlay
          initialRoutePending={!initialRouteReady || !creatorPrepared}
          onStartupComplete={startupComplete ? undefined : finishStartup}
        />
        {!import.meta.env.TAURI_DESKTOP && <CloseConfirmDialog />}
        {canOpenStartupDialogs && updateData && (
          <Suspense fallback={null}>
            <ChangelogModal
              open={changelogOpen && !downloadedVersion}
              onOpenChange={setChangelogOpen}
              version={updateData.version}
              changelog={updateData.changelog}
              updateAvailable
              onDownload={
                updateData.useReleaseDownloadPage
                  ? undefined
                  : () => {
                      setChangelogOpen(false)
                      setProgressVersion(updateData.version)
                    }
              }
              onOpenDownloadPage={
                updateData.useReleaseDownloadPage
                  ? async () => {
                      try {
                        const result = await window.electronAPI.openUpdateDownloadPage()
                        if (!result.success) {
                          toast.error('Could not open the download page', {
                            description: result.error ?? undefined,
                          })
                          return
                        }
                        setChangelogOpen(false)
                      } catch (error) {
                        toast.error('Could not open the download page', {
                          description: error instanceof Error ? error.message : 'Unknown error',
                        })
                      }
                    }
                  : undefined
              }
            />
          </Suspense>
        )}
        {(progressOpen || progressOpened) && (
          <Suspense fallback={null}>
            <UpdateProgressModal
              open={progressOpen && canOpenStartupDialogs}
              version={downloadedVersion ?? progressVersion ?? ''}
              downloaded={downloadedVersion !== null}
              install={installAppUpdate}
              onCloseAutoFocus={() => updateReturnFocus.current?.focus()}
              onOpenChange={(open) => {
                if (!open) {
                  setChangelogOpen(false)
                  setProgressVersion(null)
                }
              }}
            />
          </Suspense>
        )}
      </RulesPreviewManager>
    </TooltipProvider>
  )
}

export default function App() {
  const [router] = useState(() =>
    createHashRouter([
      {
        path: '*',
        element: (
          <ErrorBoundary FallbackComponent={ErrorFallback}>
            <AppWorkspace />
          </ErrorBoundary>
        ),
      },
    ]),
  )
  return (
    <>
      <ErrorBoundary FallbackComponent={ErrorFallback}>
        <RouterProvider router={router} />
      </ErrorBoundary>
      {import.meta.env.TAURI_DESKTOP && (
        <>
          <CloseConfirmDialog />
          <AppToaster />
        </>
      )}
    </>
  )
}
