const KEY_PREFIX = 'tb:hint-dismissed:'
const HINTS_RESET_EVENT = 'tb:hints-reset'
// Confirmations historically used the same storage prefix as tips.
const CONFIRMATION_IDS = [
  'quick-actions-remove-level',
  'delete-character',
  'remove-feat',
  'change-class-improvement',
  'reset-companion-stats',
] as const
type ConfirmationId = (typeof CONFIRMATION_IDS)[number]

function storageKey(hintId: string): string {
  return `${KEY_PREFIX}${hintId}`
}

function isDismissed(id: string): boolean {
  try {
    return localStorage.getItem(storageKey(id)) === 'true'
  } catch {
    return false
  }
}

function setDismissed(id: string, dismissed: boolean): void {
  try {
    if (dismissed) {
      localStorage.setItem(storageKey(id), 'true')
      return
    }
    localStorage.removeItem(storageKey(id))
  } catch {}
}

export function isHintDismissed(hintId: string): boolean {
  return isDismissed(hintId)
}

export function setHintDismissed(hintId: string, dismissed: boolean): void {
  setDismissed(hintId, dismissed)
}

export function isConfirmationDismissed(id: ConfirmationId): boolean {
  return isDismissed(id)
}

export function dismissConfirmation(id: ConfirmationId): void {
  setDismissed(id, true)
}

export function restoreDismissedConfirmations(): void {
  for (const id of CONFIRMATION_IDS) setDismissed(id, false)
}

export function resetAllHints(): void {
  try {
    const keysToRemove: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith(KEY_PREFIX) && !CONFIRMATION_IDS.some((id) => key === storageKey(id))) {
        keysToRemove.push(key)
      }
    }
    for (const key of keysToRemove) localStorage.removeItem(key)
  } catch {}
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(HINTS_RESET_EVENT))
}

export function subscribeToHintReset(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(HINTS_RESET_EVENT, listener)
  return () => window.removeEventListener(HINTS_RESET_EVENT, listener)
}
