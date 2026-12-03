import { useRef } from 'react'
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
import type { ManagedSpellConfirmation } from '@/hooks/character/useSpellProvenanceMutations'

export function ManagedSpellConfirmationDialog({
  confirmation,
}: {
  confirmation: ManagedSpellConfirmation
}) {
  const trigger = useRef(document.activeElement)
  return (
    <AlertDialog open onOpenChange={(open) => !open && confirmation.cancel()}>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          if (trigger.current instanceof HTMLElement && trigger.current.isConnected) {
            event.preventDefault()
            trigger.current.focus()
          }
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Confirm spell change</AlertDialogTitle>
          <AlertDialogDescription>{confirmation.consequences.join(' ')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={confirmation.confirm}>Confirm</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
