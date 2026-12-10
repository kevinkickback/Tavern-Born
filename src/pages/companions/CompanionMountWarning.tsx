import { Warning } from '@phosphor-icons/react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

export function CompanionMountWarning({
  message,
  className,
}: {
  message?: string
  className?: string
}) {
  return (
    <div
      role="status"
      data-slot="companion-mount-warning"
      className={message ? className : 'sr-only'}
    >
      {message && (
        <Alert role="presentation" className="border-amber-500/40 bg-amber-500/5">
          <Warning aria-hidden className="text-amber-700 dark:text-amber-300" />
          <AlertTitle>Mount size warning</AlertTitle>
          <AlertDescription>{message}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}
