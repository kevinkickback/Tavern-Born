import { toast } from 'sonner'
import { CharacterSaveConflictError, CharacterSaveValidationError } from '@/store/characterStore'

export function reportCharacterSaveError(error: unknown): void {
  if (error instanceof CharacterSaveConflictError) {
    toast.error('The saved character changed', {
      description:
        'Your draft is still open. Note your edits, then reload the app and reopen the saved character to reapply them.',
    })
    return
  }
  if (error instanceof CharacterSaveValidationError) {
    toast.error('Could not save character', {
      description: `Your draft is still open. ${error.message}`,
    })
    return
  }
  console.error('Failed to save character:', error)
  toast.error('Could not save character', {
    description: 'Your changes are still available. Check storage space and try again.',
  })
}
