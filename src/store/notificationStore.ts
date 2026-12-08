import { create } from 'zustand'
import type { CharacterImportReport } from '@/lib/character/characterImportReport'

const MAX_NOTIFICATIONS = 30
const MAX_IMPORT_ROWS_PER_OUTCOME = 40
const MAX_DETAIL_LENGTH = 300

interface RetainedImportReport {
  report: CharacterImportReport
  importedCount: number
  failedCount: number
  shortened: boolean
}

export type NotificationEntry = { id: number; createdAt: number } & (
  | { kind: 'character-import'; result: RetainedImportReport }
  | { kind: 'scheduled-update-failure'; failureKey: string; message: string }
)

interface NotificationState {
  entries: NotificationEntry[]
  recordImport: (report: CharacterImportReport) => void
  recordScheduledUpdateFailure: (failureKey: string, message: string) => void
}

let nextId = 1

function retainImportReport({ imported, failures }: CharacterImportReport): RetainedImportReport {
  let shortened =
    imported.length > MAX_IMPORT_ROWS_PER_OUTCOME || failures.length > MAX_IMPORT_ROWS_PER_OUTCOME

  const limitText = (value: string) => {
    if (value.length <= MAX_DETAIL_LENGTH) return value
    shortened = true
    return `${value.slice(0, MAX_DETAIL_LENGTH - 1)}…`
  }

  const retainedReason = (entry: CharacterImportReport['failures'][number]) => {
    // Raw parser and validation diagnostics can contain fragments of the imported file.
    switch (entry.kind) {
      case 'parse':
        return 'Could not parse JSON.'
      case 'validation':
        return 'Invalid character structure.'
      case 'storage':
        return 'Could not read or save this entry.'
      default:
        return limitText(entry.reason)
    }
  }

  const report = {
    imported: imported.slice(0, MAX_IMPORT_ROWS_PER_OUTCOME).map((entry) => ({
      ...entry,
      name: limitText(entry.name),
    })),
    failures: failures.slice(0, MAX_IMPORT_ROWS_PER_OUTCOME).map((entry) => ({
      ...entry,
      label: limitText(entry.label),
      reason: retainedReason(entry),
    })),
  }

  return { report, importedCount: imported.length, failedCount: failures.length, shortened }
}

function prependEntry(entries: NotificationEntry[], entry: NotificationEntry) {
  return [entry, ...entries.slice(0, MAX_NOTIFICATIONS - 1)]
}

export const useNotificationStore = create<NotificationState>()((set) => ({
  entries: [],
  recordImport: (report) => {
    const result = retainImportReport(report)
    set(({ entries }) => ({
      entries: prependEntry(entries, {
        id: nextId++,
        createdAt: Date.now(),
        kind: 'character-import',
        result,
      }),
    }))
  },
  recordScheduledUpdateFailure: (failureKey, message) => {
    set((state) => {
      if (
        state.entries.some(
          (entry) => entry.kind === 'scheduled-update-failure' && entry.failureKey === failureKey,
        )
      ) {
        return state
      }

      return {
        entries: prependEntry(state.entries, {
          id: nextId++,
          createdAt: Date.now(),
          kind: 'scheduled-update-failure',
          failureKey,
          message,
        }),
      }
    })
  },
}))
