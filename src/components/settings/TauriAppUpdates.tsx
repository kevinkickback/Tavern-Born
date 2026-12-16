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
  const available = result?.status === 'available'
  const ready = result?.status === 'ready'
  const downloading = busy === 'downloading' || busy === 'cancelling'
  const installing = busy === 'installing'

  return (
    <Section title="App Updates" className="pt-0">
      <div className="space-y-4">
        {result?.status !== 'manual' && (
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
        )}
        <div className="flex flex-wrap items-center gap-2">
          {result?.status !== 'manual' && (
            <Button
              variant="outline"
              size="sm"
              disabled={!!busy}
              onClick={() => void checkTauriAppUpdate()}
            >
              {busy === 'checking' ? 'Checking…' : 'Check Now'}
            </Button>
          )}
          {available && !downloading && (
            <Button size="sm" disabled={!!busy} onClick={() => void downloadTauriAppUpdate()}>
              Download v{result.version}
            </Button>
          )}
          {ready && (
            <Button size="sm" disabled={!!busy} onClick={() => setConfirm(true)}>
              Install v{result.version}
            </Button>
          )}
          {downloading && (
            <Button
              variant="outline"
              size="sm"
              disabled={!progress || busy === 'cancelling'}
              onClick={() => void cancelTauriAppUpdateDownload()}
            >
              {busy === 'cancelling' ? 'Cancelling…' : 'Cancel download'}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            disabled={installing}
            onClick={() => void openTauriReleaseDownloads()}
          >
            Open releases
          </Button>
        </div>
        {downloading && (
          <progress
            aria-label="Update download progress"
            max={progress?.total ?? undefined}
            value={progress?.total ? progress.transferred : undefined}
          />
        )}
        {result?.status === 'current' && !error && (
          <p role="status" className="text-sm text-muted-foreground">
            You are on the latest version.
          </p>
        )}
        {result?.status === 'manual' && (
          <p className="text-sm text-muted-foreground">
            Download updates for this package from the releases page.
          </p>
        )}
        {error && !confirm && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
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
