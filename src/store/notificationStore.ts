import { create } from 'zustand'
import type { CharacterImportReport } from '@/lib/character/characterImportReport'

const MAX_NOTIFICATIONS = 30
const MAX_IMPORT_ROWS_PER_OUTCOME = 40
const MAX_REMOVED_SPELL_ROWS = 200
const MAX_DETAIL_LENGTH = 300

export type ToastSeverity = 'error' | 'info' | 'success' | 'warning'
export type ToastGroup = { key: string; title: string }

interface ToastOutcome {
  severity: ToastSeverity
  title: string
  description?: string
  key?: string | number
  group?: ToastGroup
}

type GameDataFallback = 'session-srd' | 'remote-cache'

interface RemovedSpell {
  name: string
  source?: string
  profile: string
}

interface RetainedImportReport {
  report: CharacterImportReport
  importedCount: number
  failedCount: number
  shortened: boolean
}

type StructuredNotification =
  | { kind: 'character-import'; result: RetainedImportReport }
  | { kind: 'scheduled-update-failure'; failureKey: string; message: string }
  | { kind: 'game-data-fallback'; fallback: GameDataFallback }
  | {
      kind: 'spell-removal'
      title: string
      spells: Array<RemovedSpell & { id: number }>
      count: number
    }

export type NotificationEntry = { id: number; createdAt: number } & (
  | StructuredNotification
  | ({ kind: 'toast'; groupId: number } & ToastOutcome)
)

interface NotificationState {
  entries: NotificationEntry[]
  activeGroupId: number | null
  hasNewActivity: boolean
  markSeen: () => void
  recordImport: (report: CharacterImportReport) => void
  recordScheduledUpdateFailure: (failureKey: string, message: string) => void
  recordGameDataFallback: (fallback: GameDataFallback) => void
  recordSpellRemoval: (title: string, spells: RemovedSpell[]) => void
  recordToast: (outcome: ToastOutcome) => void
  remove: (ids: readonly number[]) => void
  clear: () => void
}

let nextId = 1

function boundedText(value: string) {
  return value.length <= MAX_DETAIL_LENGTH ? value : `${value.slice(0, MAX_DETAIL_LENGTH - 1)}…`
}

function retainImportReport({ imported, failures }: CharacterImportReport): RetainedImportReport {
  let shortened =
    imported.length > MAX_IMPORT_ROWS_PER_OUTCOME || failures.length > MAX_IMPORT_ROWS_PER_OUTCOME

  const limitText = (value: string) => {
    if (value.length <= MAX_DETAIL_LENGTH) return value
    shortened = true
    return boundedText(value)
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
      ...(entry.homebrew && { homebrew: limitText(entry.homebrew) }),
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

function prependStructured(entries: NotificationEntry[], entry: StructuredNotification) {
  return {
    activeGroupId: null,
    hasNewActivity: true,
    entries: prependEntry(entries, { id: nextId++, createdAt: Date.now(), ...entry }),
  }
}

export const useNotificationStore = create<NotificationState>()((set) => ({
  entries: [],
  activeGroupId: null,
  hasNewActivity: false,
  markSeen: () => set({ hasNewActivity: false }),
  recordImport: (report) => {
    const result = retainImportReport(report)
    set(({ entries }) => prependStructured(entries, { kind: 'character-import', result }))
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

      return prependStructured(state.entries, {
        kind: 'scheduled-update-failure',
        failureKey,
        message,
      })
    })
  },
  recordGameDataFallback: (fallback) =>
    set(({ entries }) => prependStructured(entries, { kind: 'game-data-fallback', fallback })),
  recordSpellRemoval: (title, spells) => {
    const retained = spells
      .slice(0, MAX_REMOVED_SPELL_ROWS)
      .map(({ name, source, profile }, id) => ({
        id,
        name: boundedText(name),
        source: source && boundedText(source),
        profile: boundedText(profile),
      }))
    set(({ entries }) =>
      prependStructured(entries, {
        kind: 'spell-removal',
        title,
        spells: retained,
        count: spells.length,
      }),
    )
  },
  recordToast: ({ key, severity, title, description, group }) => {
    const safeTitle = boundedText(title)
    const safeDescription = description ? boundedText(description) : undefined
    set((state) => {
      const previous =
        key === undefined
          ? undefined
          : state.entries.find((entry) => entry.kind === 'toast' && entry.key === key)
      if (
        previous?.kind === 'toast' &&
        previous.severity === severity &&
        previous.title === safeTitle &&
        previous.description === safeDescription
      ) {
        return state
      }

      const id = previous?.id ?? nextId++
      // Deleting an intervening notice must not reopen an earlier group.
      const latest = state.entries[0]
      const continuesGroup =
        group &&
        latest?.kind === 'toast' &&
        latest.groupId === state.activeGroupId &&
        latest.group?.key === group.key &&
        latest.severity === severity
      const activeGroupId =
        group && key === undefined ? (continuesGroup ? latest.groupId : id) : null
      const entry: NotificationEntry = {
        id,
        createdAt: Date.now(),
        kind: 'toast',
        key,
        severity,
        title: safeTitle,
        description: safeDescription,
        group: group && { key: group.key, title: boundedText(group.title) },
        groupId: activeGroupId ?? id,
      }
      return {
        activeGroupId,
        hasNewActivity: true,
        entries: prependEntry(
          previous ? state.entries.filter(({ id }) => id !== previous.id) : state.entries,
          entry,
        ),
      }
    })
  },
  remove: (ids) =>
    set(({ entries }) => ({ entries: entries.filter(({ id }) => !ids.includes(id)) })),
  clear: () => set({ entries: [], activeGroupId: null, hasNewActivity: false }),
}))
