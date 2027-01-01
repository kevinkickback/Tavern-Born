import { CheckCircle } from '@phosphor-icons/react'
import { useEffect, useId, useLayoutEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useGameDataStore } from '@/store/gameDataStore'
import { APP_INTERACTIVE_CONTENT_ID } from './AppLayout'

export function AppLoadingOverlay({
  initialRoutePending = false,
  onStartupComplete,
}: {
  initialRoutePending?: boolean
  onStartupComplete?: () => void
}) {
  const hasHydrated = useGameDataStore((s) => s.hasHydrated)
  const isLoading = useGameDataStore((s) => s.isLoading)
  const isCatalogActivating = useGameDataStore((s) => s.isCatalogActivating)
  const isStartupRecovering = useGameDataStore((s) => s.isStartupRecovering)
  const cacheStatus = useGameDataStore((s) => s.cacheStatus)
  const gameData = useGameDataStore((s) => s.gameData)
  const loadProgress = useGameDataStore((s) => s.loadProgress)
  const error = useGameDataStore((s) => s.error)
  const remoteStartup = useGameDataStore((s) => s.remoteStartup)
  const retryRemote = useGameDataStore((s) => s.loadFromCache)
  const reconfigure = useGameDataStore((s) => s.reconfigureRemoteStartup)

  const shouldStayVisible =
    remoteStartup !== 'setup' &&
    (!hasHydrated ||
      (!gameData &&
        (isLoading || remoteStartup === 'unavailable' || (cacheStatus === 'unknown' && !error))))
  const overlayRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const statusId = useId()

  const isLiveUpdate = Boolean(
    gameData &&
      (isLoading || isCatalogActivating) &&
      !onStartupComplete &&
      !isStartupRecovering &&
      !initialRoutePending,
  )
  const isLoadingOverlay =
    (initialRoutePending && remoteStartup !== 'setup') ||
    shouldStayVisible ||
    isStartupRecovering ||
    Boolean(gameData && (isLoading || isCatalogActivating))
  const isStartupReady = Boolean(
    onStartupComplete && !isLoadingOverlay && gameData && remoteStartup !== 'setup',
  )
  const isBlocking = isLoadingOverlay || isStartupReady

  useEffect(() => {
    if (!onStartupComplete || isLoadingOverlay) return
    if (!isStartupReady) {
      onStartupComplete()
      return
    }

    let readyFrame: number | undefined
    const finish = () => {
      if (readyFrame !== undefined) window.cancelAnimationFrame(readyFrame)
      onStartupComplete()
    }
    // Keep a deadline both while waiting for a frame and after arming the CSS animation.
    let timeout = window.setTimeout(finish, 800)
    const overlay = overlayRef.current
    const beginExit = () => {
      readyFrame = undefined
      overlay?.classList.add('startup-ready-exit')
      window.clearTimeout(timeout)
      timeout = window.setTimeout(finish, 800)
    }
    if (document.hidden) {
      beginExit()
    } else {
      // Give the Ready icon a painted frame before starting its zoom.
      readyFrame = window.requestAnimationFrame(() => {
        readyFrame = window.requestAnimationFrame(beginExit)
      })
    }

    return () => {
      if (readyFrame !== undefined) window.cancelAnimationFrame(readyFrame)
      window.clearTimeout(timeout)
      overlay?.classList.remove('startup-ready-exit')
    }
  }, [isLoadingOverlay, isStartupReady, onStartupComplete])

  useLayoutEffect(() => {
    const appContent = document.getElementById(APP_INTERACTIVE_CONTENT_ID)
    if (!appContent) return

    if (isBlocking) {
      appContent.setAttribute('inert', '')
      appContent.setAttribute('aria-hidden', 'true')
      overlayRef.current?.focus()
    } else {
      appContent.removeAttribute('inert')
      appContent.removeAttribute('aria-hidden')
    }

    return () => {
      appContent.removeAttribute('inert')
      appContent.removeAttribute('aria-hidden')
    }
  }, [isBlocking])

  if (!isBlocking) return null

  const hasProgress =
    !isStartupReady &&
    !isStartupRecovering &&
    !isCatalogActivating &&
    loadProgress !== null &&
    loadProgress.total > 0
  const recoveryCount =
    isStartupRecovering &&
    loadProgress &&
    loadProgress.current >= 0 &&
    loadProgress.current <= loadProgress.total &&
    loadProgress.total > 0
      ? loadProgress
      : null
  const isProgressComplete =
    hasProgress &&
    (loadProgress.resource === 'Complete' || loadProgress.resource.endsWith(': Complete'))
  const pct = hasProgress ? Math.round((loadProgress.current / loadProgress.total) * 100) : 0

  let statusLine: string
  if (isLiveUpdate && isCatalogActivating) {
    statusLine = 'Applying content changes…'
  } else if (isStartupReady) {
    statusLine = 'Ready'
  } else if (isStartupRecovering) {
    if (loadProgress?.resource === 'Verifying rebuilt game data') {
      statusLine = 'Verifying game data…'
    } else if (recoveryCount) {
      const layer = recoveryCount.resource.startsWith('Included SRD:')
        ? 'built-in rules'
        : 'additional content'
      const phase = recoveryCount.current === recoveryCount.total ? 'Processing' : 'Reading'
      statusLine = `${phase} ${layer} · ${recoveryCount.current}/${recoveryCount.total} files`
    } else {
      statusLine = 'Restoring additional content…'
    }
  } else if (remoteStartup === 'unavailable') {
    statusLine = 'Game data is unavailable.'
  } else if (remoteStartup === 'loading-srd') {
    statusLine = 'Loading the Included SRD…'
  } else if (!hasHydrated) {
    statusLine = 'Warming up the dice...'
  } else if (gameData && isLoading) {
    statusLine = 'Applying game data…'
  } else if (isLoading) {
    statusLine = isProgressComplete
      ? 'Finalizing game data…'
      : hasProgress
        ? `Loading ${loadProgress.resource}…`
        : 'Connecting to game data source…'
  } else if (shouldStayVisible && cacheStatus === 'unknown') {
    statusLine = 'Checking saved game data…'
  } else if (initialRoutePending) {
    statusLine = 'Opening your workspace…'
  } else {
    statusLine = 'Connecting to game data source…'
  }

  if (isLiveUpdate)
    return (
      <Dialog open>
        <DialogContent
          ref={overlayRef}
          data-testid="app-loading-overlay"
          data-content-update
          closeDisabled
          onEscapeKeyDown={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          className="max-w-sm"
          aria-busy
        >
          <DialogTitle>Updating content</DialogTitle>
          <DialogDescription>
            Keep this window open while your content is updated.
          </DialogDescription>
          <div
            className="startup-track"
            role="progressbar"
            aria-label="Content update"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={hasProgress ? pct : undefined}
          >
            {hasProgress ? (
              <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
            ) : (
              <div className="startup-indeterminate" />
            )}
          </div>
          <p role="status" className="text-sm text-muted-foreground">
            {statusLine}
          </p>
        </DialogContent>
      </Dialog>
    )

  return (
    <div
      ref={overlayRef}
      data-testid="app-loading-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={statusId}
      aria-busy={!isStartupReady && remoteStartup !== 'unavailable'}
      tabIndex={-1}
      onAnimationEnd={(event) => {
        if (isStartupReady && event.target === event.currentTarget) onStartupComplete?.()
      }}
      className="startup-overlay"
    >
      <div className="startup-brand">
        <h1 id={titleId} className="startup-title">
          Tavern Born
        </h1>
        <p className="startup-subtitle">5e Character Builder</p>
      </div>
      <div className="startup-progress">
        <div className="startup-progress-slot">
          {isStartupReady ? (
            <CheckCircle
              aria-hidden="true"
              data-testid="startup-ready-check"
              className="startup-ready-check size-6 text-success"
            />
          ) : (
            <div className="startup-track">
              {hasProgress ? (
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
                  style={{ width: `${pct}%` }}
                />
              ) : (
                <div className="startup-indeterminate" />
              )}
            </div>
          )}
        </div>
        <div
          id={statusId}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="startup-status"
        >
          <span className="min-w-0 truncate">{statusLine}</span>
          {hasProgress && (
            <span className="ml-3 shrink-0 tabular-nums">
              {loadProgress.current}&thinsp;/&thinsp;{loadProgress.total}
            </span>
          )}
        </div>
      </div>
      {error && !isStartupReady && (
        <p className="mt-8 max-w-xs text-center text-xs text-destructive">{error}</p>
      )}
      {remoteStartup === 'unavailable' && (
        <div className="mt-5 flex max-w-[calc(100vw-2rem)] flex-wrap justify-center gap-2">
          <Button
            variant="outline"
            onClick={() => void retryRemote({ checkForUpdates: true, retry: true })}
          >
            Retry
          </Button>
          <Button variant="ghost" onClick={reconfigure}>
            Change source
          </Button>
        </div>
      )}
    </div>
  )
}
