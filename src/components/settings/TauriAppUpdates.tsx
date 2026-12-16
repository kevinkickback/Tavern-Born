import { ArrowsClockwise, CheckCircle } from '@phosphor-icons/react'
import { type PropsWithChildren, useState } from 'react'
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
import { Switch } from '@/components/ui/switch'
import { Section } from '@/components/workspace'
import {
  cancelTauriAppUpdateDownload,
  checkTauriAppUpdate,
  downloadTauriAppUpdate,
  installTauriAppUpdate,
  openTauriReleaseDownloads,
  useTauriAppUpdates,
} from '@/hooks/useTauriAppUpdates'
import { useAppPreferencesHydrated, useAppPreferencesStore } from '@/store/appPreferencesStore'

export default function TauriAppUpdates({ children }: PropsWithChildren) {
  const autoUpdate = useAppPreferencesStore((state) => state.autoUpdate)
  const setAutoUpdate = useAppPreferencesStore((state) => state.setAutoUpdate)
  const preferencesReady = useAppPreferencesHydrated()
  const { result, busy, error, progress } = useTauriAppUpdates()
  const [confirm, setConfirm] = useState(false)
  const current = result?.status === 'current'
  const ready = result?.status === 'ready'
  const checking = busy === 'checking'
  const downloading = busy === 'downloading' || busy === 'cancelling'
  const installing = busy === 'installing'

  let label = current ? 'Up to Date' : 'Check Now'
  let onAction: () => void = () => void checkTauriAppUpdate()
  if (checking) {
    label = 'Checking…'
  } else if (downloading) {
    label = busy === 'cancelling' ? 'Cancelling…' : 'Cancel download'
    onAction = cancelTauriAppUpdateDownload
  } else if (ready) {
    label = installing ? 'Preparing to restart…' : 'Install update'
    onAction = () => setConfirm(true)
  } else if (result?.status === 'available') {
    label = 'Download update'
    onAction = downloadTauriAppUpdate
  } else if (result?.status === 'manual') {
    label = 'Open releases'
    onAction = openTauriReleaseDownloads
  }

  return (
    <Section title="App Updates" className="pt-0">
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium">Automatically check for updates</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Check for new releases when Tavern Born starts.
            </p>
          </div>
          <Switch
            aria-label="Automatically check for updates"
            checked={autoUpdate}
            disabled={!preferencesReady}
            onCheckedChange={setAutoUpdate}
          />
        </div>
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium">{ready ? 'Update Ready' : 'Manual Update'}</p>
            <p role="status" className="mt-0.5 text-xs text-muted-foreground">
              {current
                ? 'No newer release is available.'
                : result
                  ? `v${result.version} is ${ready ? 'ready to install' : 'available'}.`
                  : 'Check for a new release right now.'}
            </p>
            {downloading && (
              <progress
                aria-label="Update download progress"
                max={progress?.total ?? undefined}
                value={progress?.total ? progress.transferred : undefined}
              />
            )}
            {error && !confirm && (
              <p role="alert" className="mt-0.5 text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <Button
            variant="outline"
            size="sm"
            className={`shrink-0 ${
              current ? 'border-success text-success hover:text-success hover:bg-success/10' : ''
            }`}
            disabled={!!busy && (busy !== 'downloading' || !progress)}
            onClick={onAction}
          >
            {current ? (
              <CheckCircle weight="bold" />
            ) : (
              <ArrowsClockwise weight="bold" className={checking ? 'animate-spin' : undefined} />
            )}
            {label}
          </Button>
        </div>
        {children}
      </div>

      <AlertDialog
        open={confirm}
        onOpenChange={(open) => {
          if (!installing) setConfirm(open)
        }}
      >
        <AlertDialogContent
          onEscapeKeyDown={(event) => {
            if (installing) event.preventDefault()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Restart to install the update?</AlertDialogTitle>
            <AlertDialogDescription>
              Tavern Born will save your active character before restarting.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={installing}>Later</AlertDialogCancel>
            <Button disabled={installing} onClick={() => void installTauriAppUpdate()}>
              {installing ? 'Installing…' : 'Install and restart'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  )
}
