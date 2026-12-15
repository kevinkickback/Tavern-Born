import { ArrowRight, CheckCircle, Database, PlusCircle } from '@phosphor-icons/react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { BUNDLED_INTRO_KEY } from '@/lib/storage/profileStorageKeys'
import { useGameDataStore } from '@/store/gameDataStore'

const DataSourceConfigurator = lazy(() =>
  import('./DataSourceConfigurator').then((module) => ({ default: module.DataSourceConfigurator })),
)

/**
 * Introduces the bundled SRD once, or gates the app when no game data is available.
 *
 * Shows when:
 *  - Store has fully hydrated from IDB, and
 *  - an active bundled source has not been introduced yet, or
 *  - gameData is null after loading finishes.
 */
export function DataSourceStartupModal() {
  const title = useRef<HTMLHeadingElement>(null)
  const getStartedButton = useRef<HTMLButtonElement>(null)
  const hasHydrated = useGameDataStore((s) => s.hasHydrated)
  const gameData = useGameDataStore((s) => s.gameData)
  const isLoading = useGameDataStore((s) => s.isLoading)
  const cacheStatus = useGameDataStore((s) => s.cacheStatus)
  const error = useGameDataStore((s) => s.error)
  const dataSourceConfig = useGameDataStore((s) => s.dataSourceConfig)
  const remoteStartup = useGameDataStore((s) => s.remoteStartup)
  const overlayHasRecovery =
    remoteStartup === 'checking' ||
    remoteStartup === 'unavailable' ||
    remoteStartup === 'loading-srd'

  const [hasAcknowledgedBundledIntro, setHasAcknowledgedBundledIntro] = useState(() =>
    Boolean(localStorage.getItem(BUNDLED_INTRO_KEY)),
  )
  const [showExternalSetup, setShowExternalSetup] = useState(false)
  const [open, setOpen] = useState(false)
  const isBundledReady = Boolean(gameData && dataSourceConfig?.type === 'bundled')
  const showBundledIntro = isBundledReady && !hasAcknowledgedBundledIntro && !showExternalSetup
  const needsSetup = !gameData && (!isLoading || remoteStartup === 'setup')

  // Wait for both IDB hydration AND useDataInit to finish resolving the cache
  // status.  While cacheStatus is still 'unknown', the init hook is reading
  // the IDB cache — opening here would cause a brief flash before gameData
  // arrives.  If there's a load error, allow the modal through so the user
  // can reconfigure.
  useEffect(() => {
    if (!hasHydrated || overlayHasRecovery) return
    if (cacheStatus === 'unknown' && !error) return
    setOpen(needsSetup || showBundledIntro || showExternalSetup)
  }, [
    hasHydrated,
    cacheStatus,
    error,
    needsSetup,
    overlayHasRecovery,
    showBundledIntro,
    showExternalSetup,
  ])

  const acknowledgeBundledIntro = () => {
    localStorage.setItem(BUNDLED_INTRO_KEY, '1')
    setHasAcknowledgedBundledIntro(true)
  }

  const handleContinueWithBundled = () => {
    acknowledgeBundledIntro()
    setOpen(false)
  }

  const handleAddMoreContent = () => {
    setShowExternalSetup(true)
  }

  const handleReturnToBundledIntro = () => {
    setShowExternalSetup(false)
  }

  const handleSourceLoaded = () => {
    acknowledgeBundledIntro()
    setShowExternalSetup(false)
    setOpen(false)
  }

  const handleOpenChange = (next: boolean) => {
    if (!next && (needsSetup || showBundledIntro || showExternalSetup)) {
      return
    }
    setOpen(next)
  }

  if (!open || overlayHasRecovery) return null

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        initialFocusRef={showBundledIntro ? title : undefined}
        className="flex max-h-[90vh] max-w-3xl flex-col gap-0 overflow-hidden border-border bg-workspace-detail p-0 [&>button:last-child]:hidden"
        onPointerDownOutside={(e) => {
          if (!gameData && !isLoading) e.preventDefault()
        }}
        onEscapeKeyDown={(e) => {
          if (!gameData && !isLoading) e.preventDefault()
        }}
      >
        <DialogHeader className="shrink-0 gap-2 border-b border-border bg-surface-raised px-6 py-5">
          <div className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-md border border-primary/40 bg-primary/10 text-primary">
              <Database className="size-5" weight="duotone" />
            </span>
            <div className="min-w-0">
              <DialogTitle
                ref={title}
                tabIndex={-1}
                className="text-lg outline-none"
                onKeyDown={(event) => {
                  if (
                    event.key !== 'Tab' ||
                    !event.shiftKey ||
                    event.altKey ||
                    event.ctrlKey ||
                    event.metaKey ||
                    !getStartedButton.current
                  )
                    return

                  // The startup dialog hides its close button, so wrap to the last action.
                  event.preventDefault()
                  getStartedButton.current.focus()
                }}
              >
                {showBundledIntro
                  ? 'Welcome to Tavern Born'
                  : showExternalSetup
                    ? 'Add additional content'
                    : 'Choose Game Data'}
              </DialogTitle>
              <p className="mt-1 text-xs text-muted-foreground">
                {showBundledIntro
                  ? 'Your adventure starts here.'
                  : showExternalSetup
                    ? 'Expand your character choices.'
                    : 'Expand the ruleset and character options.'}
              </p>
            </div>
          </div>
          <DialogDescription
            className={showBundledIntro || showExternalSetup ? 'sr-only' : 'pt-1 leading-relaxed'}
          >
            {showBundledIntro
              ? 'Tavern Born is ready to use with the included rules.'
              : showExternalSetup
                ? 'Add compatible 5etools data to expand the Included SRD.'
                : 'Choose a compatible source to use while the Included SRD is unavailable.'}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {showBundledIntro ? (
            <div className="space-y-5">
              <div className="rounded-md border border-primary/30 bg-primary/5 p-4">
                <div className="flex items-start gap-3">
                  <CheckCircle className="mt-0.5 size-5 shrink-0 text-primary" weight="fill" />
                  <div>
                    <p className="text-sm font-medium">Ready to Create</p>
                    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                      Tavern Born includes the 2014 and 2024 5e SRDs, offering a limited selection
                      of character options. You can expand your options with additional content now
                      or anytime later from Settings.
                    </p>
                  </div>
                </div>
              </div>
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button variant="outline" className="gap-2" onClick={handleAddMoreContent}>
                  <PlusCircle className="size-4" />
                  Add additional content
                </Button>
                <Button
                  ref={getStartedButton}
                  className="gap-2"
                  onClick={handleContinueWithBundled}
                >
                  <ArrowRight className="size-4" />
                  Get started
                </Button>
              </div>
            </div>
          ) : (
            <Suspense
              fallback={
                <p role="status" className="text-sm text-muted-foreground">
                  Loading data settings…
                </p>
              }
            >
              <DataSourceConfigurator
                selectorOnly={needsSetup || showExternalSetup}
                showAdditionalContentGuidance={showExternalSetup}
                onSourceLoaded={handleSourceLoaded}
                onCancel={showExternalSetup ? handleReturnToBundledIntro : undefined}
              />
            </Suspense>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
