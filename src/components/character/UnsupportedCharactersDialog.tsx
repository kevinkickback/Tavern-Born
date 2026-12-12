import { DownloadSimple } from '@phosphor-icons/react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { TauriMigrationLink } from '@/components/updates/TauriMigrationAction'

interface UnsupportedCharactersDialogProps {
  count: number
  hasPreV1Saves: boolean
  onExport: () => void
  onAcknowledge: () => void
  isPending?: boolean
}

export function UnsupportedCharactersDialog({
  count,
  hasPreV1Saves,
  onExport,
  onAcknowledge,
  isPending = false,
}: UnsupportedCharactersDialogProps) {
  const plural = count === 1 ? '' : 's'

  return (
    <AlertDialog open={count > 0}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Character compatibility issue</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3">
              <p>
                Tavern Born removed {count} character{plural} from your list because the save data
                is incompatible or invalid.
              </p>
              {hasPreV1Saves && (
                <p>
                  Support for characters created before v1.0.0 has ended.{' '}
                  <strong className="text-primary">
                    Character saves created in v1.0.0 or later will work with future versions of
                    Tavern Born.
                  </strong>
                </p>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <p className="text-sm text-muted-foreground">
          Download a backup before continuing to keep the original data for recovery or use with a
          compatible version of Tavern Born.
        </p>
        <AlertDialogFooter>
          {import.meta.env.TAVERN_BORN_WINDOWS_BRIDGE && <TauriMigrationLink />}
          <Button variant="outline" onClick={onExport}>
            <DownloadSimple /> Download backup
          </Button>
          <AlertDialogAction
            disabled={isPending}
            onClick={(event) => {
              event.preventDefault()
              onAcknowledge()
            }}
          >
            {isPending ? 'Continuing…' : 'Continue'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
