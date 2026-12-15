import {
  ArrowCounterClockwise,
  ArrowsClockwise,
  CheckCircle,
  Newspaper,
} from '@phosphor-icons/react'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { ChangelogModal } from '@/components/updates/ChangelogModal'
import { TauriMigrationAction } from '@/components/updates/TauriMigrationAction'
import { Section } from '@/components/workspace'
import type { AppUpdateInstall } from '@/hooks/useInstallAppUpdate'
import { type ChangelogEntry, getReleaseHistory } from '@/lib/changelog'
import { resetAllHints, restoreDismissedConfirmations } from '@/lib/storage/hints'
import { useAppPreferencesHydrated, useAppPreferencesStore } from '@/store/appPreferencesStore'
import { toast } from '@/store/notificationToast'

const TauriAppUpdates = import.meta.env.TAURI_DESKTOP
  ? lazy(() => import('./TauriAppUpdates'))
  : undefined

interface UpdateCheckStatus {
  status: 'available' | 'downloaded' | 'not-available' | 'error'
  error?: string
}

function isUpdateCheckStatus(value: unknown): value is UpdateCheckStatus {
  if (!value || typeof value !== 'object' || !('status' in value)) return false
  return ['available', 'downloaded', 'not-available', 'error'].includes(String(value.status))
}

export interface GeneralPanelProps {
  pendingUpdate?: AppUpdateInstall & { version: string }
  deferredUpdateNotice?: string | null
}

export function GeneralPanel({ pendingUpdate, deferredUpdateNotice }: GeneralPanelProps) {
  const preferencesReady = useAppPreferencesHydrated()
  const autoUpdate = useAppPreferencesStore((s) => s.autoUpdate)
  const setAutoUpdate = useAppPreferencesStore((s) => s.setAutoUpdate)

  const [appVersion, setAppVersion] = useState('')
  const [checking, setChecking] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')
  const [currentChangelogOpen, setCurrentChangelogOpen] = useState(false)
  const [releaseHistory, setReleaseHistory] = useState<ChangelogEntry[]>()

  useEffect(() => {
    const version = import.meta.env.TAURI_DESKTOP
      ? import('@tauri-apps/api/app').then(({ getVersion }) => getVersion())
      : window.electronAPI?.getAppVersion()
    void version?.then(setAppVersion).catch(() => {})
  }, [])

  async function openReleaseHistory() {
    setCurrentChangelogOpen(true)
    try {
      if (import.meta.env.TAURI_DESKTOP) {
        const { default: markdown } = await import('../../../docs/changelog.md?raw')
        setReleaseHistory(getReleaseHistory(markdown, appVersion))
      } else {
        setReleaseHistory(await window.electronAPI.getReleaseHistory())
      }
    } catch {
      setReleaseHistory([])
    }
  }

  function handleResetHints() {
    resetAllHints()
    toast.success('Dismissed tips will be shown again.')
  }

  function handleRestoreConfirmations() {
    restoreDismissedConfirmations()
    toast.success('Dismissed warnings and confirmations have been restored.')
  }

  const handleCheckNow = useCallback(async () => {
    if (!window.electronAPI) return
    setChecking(true)
    setStatusMessage('')

    const unsubs: (() => void)[] = []
    const cleanup = () =>
      unsubs.forEach((u) => {
        u()
      })

    unsubs.push(
      window.electronAPI.onUpdateAvailable(() => {
        setStatusMessage('Update available!')
        setChecking(false)
        cleanup()
      }),
    )
    unsubs.push(
      window.electronAPI.onUpdateNotAvailable(() => {
        setStatusMessage('You are on the latest version.')
        setChecking(false)
        cleanup()
      }),
    )
    unsubs.push(
      window.electronAPI.onUpdateError((data) => {
        setStatusMessage(`Error: ${data.message}`)
        setChecking(false)
        cleanup()
      }),
    )

    try {
      const result = await window.electronAPI.checkForUpdate()
      if (!result.success) {
        setStatusMessage(`Error: ${result.error ?? 'The update check could not be completed.'}`)
        return
      }
      if (!isUpdateCheckStatus(result.data)) {
        setStatusMessage('Error: The update check returned an unexpected response.')
        return
      }
      if (result.data.status === 'available') {
        setStatusMessage('Update available!')
      } else if (result.data.status === 'downloaded') {
        setStatusMessage(
          result.data.error
            ? 'Close and reopen Tavern Born before trying the update again.'
            : 'Update ready to install.',
        )
      } else if (result.data.status === 'not-available') {
        setStatusMessage('You are on the latest version.')
      } else {
        setStatusMessage(
          `Error: ${result.data.error ?? 'The update check could not be completed.'}`,
        )
      }
    } catch (error) {
      setStatusMessage(
        `Error: ${error instanceof Error ? error.message : 'The update check could not be completed.'}`,
      )
    } finally {
      setChecking(false)
      cleanup()
    }
  }, [])

  const upToDate = !pendingUpdate && statusMessage === 'You are on the latest version.'
  const busy = pendingUpdate ? pendingUpdate.installing : checking
  const updateAction = pendingUpdate
    ? pendingUpdate.installing
      ? 'Preparing to restart…'
      : 'Install update'
    : upToDate
      ? 'Up to Date'
      : 'Check Now'

  const releaseHistoryAction = appVersion && (
    <div className="flex items-start justify-between gap-4">
      <div>
        <p className="text-sm font-medium">What's New?</p>
        <p className="text-xs text-muted-foreground mt-0.5">
          Browse release notes for this version and earlier versions.
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={openReleaseHistory} className="shrink-0">
        <Newspaper weight="duotone" />
        {`Changelog (v${appVersion})`}
      </Button>
    </div>
  )

  return (
    <div>
      {TauriAppUpdates ? (
        <Suspense fallback={null}>
          <TauriAppUpdates>{releaseHistoryAction}</TauriAppUpdates>
        </Suspense>
      ) : (
        <Section
          title="App Updates"
          description="Check for new releases and install downloaded updates."
          className="pt-0"
        >
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium">Automatically check for updates</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Check for new releases when Tavern Born starts and notify you when one is
                  available.
                </p>
              </div>
              <Switch
                checked={autoUpdate}
                disabled={!preferencesReady}
                onCheckedChange={(v) => {
                  setAutoUpdate(v)
                  toast.success(
                    v ? 'Automatic update checks enabled' : 'Automatic update checks disabled',
                  )
                }}
              />
            </div>

            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium">
                  {pendingUpdate ? 'Update Ready' : 'Manual Update'}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {pendingUpdate
                    ? `v${pendingUpdate.version} is ready. Tavern Born will restart to install it.`
                    : 'Check for a new release right now.'}
                </p>
                {deferredUpdateNotice && (
                  <p className="text-xs text-destructive mt-0.5">
                    {deferredUpdateNotice} Check for updates to download it again.
                  </p>
                )}
                {pendingUpdate?.error && (
                  <p role="alert" className="text-xs text-destructive mt-0.5">
                    {pendingUpdate.error}
                  </p>
                )}
                {!pendingUpdate && statusMessage && !upToDate && (
                  <p className="text-xs text-muted-foreground mt-0.5">{statusMessage}</p>
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={pendingUpdate?.start ?? handleCheckNow}
                disabled={busy}
                className={`shrink-0 ${
                  upToDate
                    ? 'border-success text-success hover:text-success hover:bg-success/10'
                    : ''
                }`}
              >
                {upToDate ? (
                  <CheckCircle weight="bold" />
                ) : (
                  <ArrowsClockwise weight="bold" className={busy ? 'animate-spin' : ''} />
                )}
                {updateAction}
              </Button>
            </div>

            {import.meta.env.TAVERN_BORN_WINDOWS_BRIDGE && <TauriMigrationAction />}

            {releaseHistoryAction}
          </div>
        </Section>
      )}

      <Section title="Hints and Confirmations">
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium">One-time tips</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                See dismissed tips again when you use their features.
              </p>
            </div>
            <Button variant="outline" size="sm" onClick={handleResetHints} className="shrink-0">
              <ArrowCounterClockwise weight="bold" />
              Show tips again
            </Button>
          </div>
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium">Dismissed warnings and confirmations</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Show dialogs you chose to skip, such as the prompt before removing a level.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={handleRestoreConfirmations}
              className="shrink-0"
            >
              <ArrowCounterClockwise weight="bold" />
              Restore warnings
            </Button>
          </div>
        </div>
      </Section>

      <ChangelogModal
        open={currentChangelogOpen}
        onOpenChange={setCurrentChangelogOpen}
        version={appVersion}
        releases={releaseHistory}
      />
    </div>
  )
}
