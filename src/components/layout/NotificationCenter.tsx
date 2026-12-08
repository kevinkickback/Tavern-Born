import {
  ArrowLeft,
  Bell,
  CheckCircle,
  Info,
  Trash,
  Tray,
  WarningCircle,
  X,
  XCircle,
} from '@phosphor-icons/react'
import * as Dialog from '@radix-ui/react-dialog'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { CharacterImportReportDetails } from '@/components/character/CharacterImportReportDetails'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { type NotificationEntry, useNotificationStore } from '@/store/notificationStore'

const notificationTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'short',
  timeStyle: 'short',
})

const toastPresentation = {
  error: { icon: XCircle, label: 'Error' },
  info: { icon: Info, label: 'Info' },
  success: { icon: CheckCircle, label: 'Success' },
  warning: { icon: WarningCircle, label: 'Warning' },
}

const gameDataFallbackCopy = {
  'session-srd': {
    title: 'Using built-in rules',
    summary: 'Additional content is unavailable. Some character options may be missing.',
  },
  'remote-cache': {
    title: 'Using saved game data',
    summary: 'The game data check failed. Your last loaded catalog is still available.',
  },
}

interface NotificationRow {
  id: number
  latest: NotificationEntry
  entries: NotificationEntry[]
}

function getNotificationRows(entries: NotificationEntry[]) {
  const rows = new Map<number, NotificationRow>()
  for (const entry of entries) {
    const id = entry.kind === 'toast' ? entry.groupId : entry.id
    const row = rows.get(id)
    if (row) row.entries.push(entry)
    else rows.set(id, { id, latest: entry, entries: [entry] })
  }
  return [...rows.values()]
}

function hasNotificationDetails({ entries, latest }: NotificationRow) {
  return entries.length > 1 || latest.kind !== 'toast'
}

function getNotificationTitle(entry: NotificationEntry, group = false) {
  switch (entry.kind) {
    case 'toast':
      return (group && entry.group?.title) || entry.title
    case 'character-import':
      return 'Character import results'
    case 'scheduled-update-failure':
      return 'Scheduled update could not be installed'
    case 'game-data-fallback':
      return gameDataFallbackCopy[entry.fallback].title
    case 'spell-removal':
      return entry.title
  }
}

function getNotificationSummary(entry: NotificationEntry) {
  if (entry.kind === 'toast') return entry.description
  if (entry.kind === 'scheduled-update-failure') return entry.message
  if (entry.kind === 'game-data-fallback') return gameDataFallbackCopy[entry.fallback].summary
  if (entry.kind === 'spell-removal') return
  return `${entry.result.importedCount} imported · ${entry.result.failedCount} failed`
}

function NotificationTime({ value }: { value: number }) {
  return <time dateTime={new Date(value).toISOString()}>{notificationTime.format(value)}</time>
}

function DeleteNotificationButton({
  label,
  focusKey,
  onDelete,
}: {
  label: string
  focusKey: string
  onDelete: () => void
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
      aria-label={label}
      data-notification-focus={focusKey}
      onClick={onDelete}
    >
      <Trash aria-hidden="true" />
    </Button>
  )
}

function NotificationDetails({
  entry,
  onOpenGameData,
}: {
  entry: NotificationEntry
  onOpenGameData?: () => void
}) {
  const summary = getNotificationSummary(entry)
  return (
    <>
      {summary && (
        <p className="text-sm break-words text-muted-foreground">
          <bdi>{summary}</bdi>
        </p>
      )}
      {entry.kind === 'character-import' && (
        <>
          <CharacterImportReportDetails report={entry.result.report} />
          {entry.result.shortened && (
            <p className="text-xs text-muted-foreground">
              Some report details were shortened or omitted.
            </p>
          )}
        </>
      )}
      {(entry.kind === 'scheduled-update-failure' || entry.kind === 'game-data-fallback') && (
        <Dialog.Close asChild>
          <Button variant="outline" size="sm" asChild>
            {entry.kind === 'game-data-fallback' ? (
              <Link
                to="/settings?section=data#game-data-update"
                onClick={(event) => {
                  if (
                    event.button === 0 &&
                    !event.metaKey &&
                    !event.ctrlKey &&
                    !event.altKey &&
                    !event.shiftKey
                  ) {
                    onOpenGameData?.()
                  }
                }}
              >
                Open Game Data
              </Link>
            ) : (
              <Link to="/settings">App Updates</Link>
            )}
          </Button>
        </Dialog.Close>
      )}
      {entry.kind === 'spell-removal' && (
        <>
          <ul aria-label="Removed spell selections" className="divide-y divide-border">
            {entry.spells.map(({ id, name, source, profile }) => (
              <li key={id} className="space-y-1 py-2 first:pt-0">
                <p className="text-sm font-medium break-words">
                  <bdi>{name}</bdi>
                </p>
                <p className="text-xs break-words text-muted-foreground">
                  {source && (
                    <>
                      <bdi>{source}</bdi> ·{' '}
                    </>
                  )}
                  <bdi>{profile}</bdi>
                </p>
              </li>
            ))}
          </ul>
          {entry.spells.length < entry.count && (
            <p className="text-xs text-muted-foreground">
              Showing {entry.spells.length} of {entry.count} removed selections.
            </p>
          )}
        </>
      )}
      {entry.kind === 'toast' && (
        <p className="text-xs text-muted-foreground">
          {toastPresentation[entry.severity].label} · <NotificationTime value={entry.createdAt} />
        </p>
      )}
    </>
  )
}

export function NotificationCenter() {
  const entries = useNotificationStore((state) => state.entries)
  const remove = useNotificationStore((state) => state.remove)
  const clear = useNotificationStore((state) => state.clear)
  const hasNewActivity = useNotificationStore((state) => state.hasNewActivity)
  const markSeen = useNotificationStore((state) => state.markSeen)
  const rows = useMemo(() => getNotificationRows(entries), [entries])
  const [open, setOpen] = useState(false)
  const showNewActivity = !open && hasNewActivity
  const [selection, setSelection] = useState<{ id: number; grouped: boolean } | null>(null)
  const selected = selection && rows.find(({ id }) => id === selection.id)
  const title = useRef<HTMLHeadingElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const nextFocus = useRef<string | null>(null)
  const lastFocused = useRef<HTMLElement | null>(null)
  const openingGameData = useRef(false)

  useLayoutEffect(() => {
    const selectionRemoved = selection !== null && !selected
    const focused = lastFocused.current
    const ownerDocument = panel.current?.ownerDocument
    const focusRemoved =
      focused?.isConnected === false && ownerDocument?.activeElement === ownerDocument?.body
    const remainingAction = focusRemoved
      ? focused.dataset.notificationFocus?.replace(/^details-/, 'row-delete-')
      : undefined
    const request =
      nextFocus.current ?? (selectionRemoved || focusRemoved ? (remainingAction ?? 'title') : null)
    if (selectionRemoved) setSelection(null)
    if (!request) return

    nextFocus.current = null
    const target =
      rows.length && request !== 'title'
        ? panel.current?.querySelector<HTMLButtonElement>(`[data-notification-focus="${request}"]`)
        : undefined
    const focusTarget = target ?? title.current
    focusTarget?.focus()
  }, [rows, selected, selection])

  const deleteRow = (row: NotificationRow, index: number) => {
    const neighbor = rows[index + 1] ?? rows[index - 1]
    nextFocus.current = neighbor ? `row-delete-${neighbor.id}` : 'title'
    remove(row.entries.map(({ id }) => id))
  }

  const deleteGroupMember = (row: NotificationRow, index: number) => {
    const neighbor = row.entries[index + 1] ?? row.entries[index - 1]
    nextFocus.current = neighbor ? `member-delete-${neighbor.id}` : 'title'
    remove([row.entries[index].id])
  }

  const backToList = (row: NotificationRow) => {
    nextFocus.current = `${hasNotificationDetails(row) ? 'details' : 'row-delete'}-${row.id}`
    setSelection(null)
  }

  const selectedGroup = selected && (selection?.grouped || selected.entries.length > 1)

  return (
    <Dialog.Root
      modal={false}
      open={open}
      onOpenChange={(open) => {
        setOpen(open)
        markSeen()
        if (open) return
        nextFocus.current = null
        lastFocused.current = null
        setSelection(null)
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <Dialog.Trigger asChild>
            <button
              type="button"
              aria-label={showNewActivity ? 'Notifications, new activity' : 'Notifications'}
              className="relative flex size-7 shrink-0 items-center justify-center rounded-md text-base outline-none transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-expanded:bg-secondary aria-expanded:text-primary"
            >
              <Bell aria-hidden="true" />
              {showNewActivity && (
                <span
                  aria-hidden="true"
                  data-notification-dot=""
                  className="pointer-events-none absolute top-0.5 right-0.5 size-1.5 rounded-full bg-primary ring-1 ring-app-shell"
                />
              )}
            </button>
          </Dialog.Trigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={8}>
          Notifications
        </TooltipContent>
      </Tooltip>

      <Dialog.Portal>
        <Dialog.Content
          ref={panel}
          aria-describedby={undefined}
          data-notification-center=""
          className="fixed right-[var(--app-toast-right)] bottom-[var(--app-toast-bottom)] z-40 flex h-[min(28rem,calc(100dvh_-_var(--app-toast-bottom)_-_0.75rem))] w-96 max-w-[calc(100vw_-_var(--app-toast-right)_-_0.75rem)] flex-col overflow-hidden rounded-lg border border-border-strong bg-popover text-popover-foreground shadow-lg"
          onFocusCapture={(event) => {
            if (event.target instanceof HTMLElement) lastFocused.current = event.target
          }}
          onOpenAutoFocus={(event) => {
            if (!title.current) return
            event.preventDefault()
            title.current.focus()
          }}
          onCloseAutoFocus={(event) => {
            if (!openingGameData.current) return
            openingGameData.current = false
            event.preventDefault()
          }}
        >
          <div className="flex shrink-0 items-center gap-1 border-b border-border px-3 py-2">
            <Dialog.Title
              ref={title}
              tabIndex={-1}
              className="line-clamp-2 min-w-0 flex-1 font-semibold outline-none [overflow-wrap:anywhere]"
            >
              {selected ? (
                <bdi>{getNotificationTitle(selected.latest, Boolean(selectedGroup))}</bdi>
              ) : (
                'Notifications'
              )}
            </Dialog.Title>
            {selected && (
              <Button
                variant="ghost"
                size="icon"
                className="order-first size-8"
                aria-label="Back to notifications"
                onClick={() => backToList(selected)}
              >
                <ArrowLeft aria-hidden="true" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="shrink-0 text-muted-foreground hover:text-destructive"
              disabled={rows.length === 0}
              onClick={() => {
                nextFocus.current = 'title'
                clear()
                setSelection(null)
              }}
            >
              Clear all
            </Button>
            <Dialog.Close asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label="Close notifications"
              >
                <X aria-hidden="true" />
              </Button>
            </Dialog.Close>
          </div>

          {selected ? (
            <section
              key={selected.id}
              aria-label="Notification details"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: Long notification details need keyboard scrolling.
              tabIndex={0}
              className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            >
              {selectedGroup ? (
                <ul className="divide-y divide-border">
                  {selected.entries.map((entry, index) => (
                    <li key={entry.id} className="flex items-start gap-2 py-2 first:pt-0">
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-sm font-medium break-words">
                          <bdi>{getNotificationTitle(entry)}</bdi>
                        </p>
                        <NotificationDetails entry={entry} />
                      </div>
                      <DeleteNotificationButton
                        label={`Delete notification: ${getNotificationTitle(entry)}`}
                        focusKey={`member-delete-${entry.id}`}
                        onDelete={() => deleteGroupMember(selected, index)}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <NotificationDetails
                  entry={selected.latest}
                  onOpenGameData={() => {
                    openingGameData.current = true
                  }}
                />
              )}
            </section>
          ) : rows.length === 0 ? (
            <p role="status" className="p-4 text-sm text-muted-foreground">
              No notifications yet.
            </p>
          ) : (
            <section
              key="list"
              aria-label="Recent notifications"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: Long notification history needs keyboard scrolling.
              tabIndex={0}
              className="min-h-0 flex-1 overflow-y-auto p-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            >
              <ul className="divide-y divide-border">
                {rows.map((row, index) => {
                  const entry = row.latest
                  const grouped = row.entries.length > 1
                  const label = getNotificationTitle(entry, grouped)
                  const presentation =
                    entry.kind === 'toast' ? toastPresentation[entry.severity] : null
                  const Icon =
                    presentation?.icon ?? (entry.kind === 'character-import' ? Tray : WarningCircle)
                  const summary = grouped
                    ? `${row.entries.length} notifications`
                    : getNotificationSummary(entry)
                  return (
                    <li key={row.id} className="flex items-start gap-2 px-1 py-2">
                      <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-sm font-medium break-words">
                          {presentation && <span className="sr-only">{presentation.label}: </span>}
                          <bdi>{label}</bdi>
                        </p>
                        {summary && (
                          <p className="text-sm break-words text-muted-foreground">
                            <bdi>{summary}</bdi>
                          </p>
                        )}
                        <p className="text-xs text-muted-foreground">
                          <NotificationTime value={entry.createdAt} />
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        {hasNotificationDetails(row) && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-8 text-muted-foreground hover:text-foreground"
                            title={grouped ? 'View grouped notifications' : 'View details'}
                            aria-label={`${grouped ? 'View grouped notifications' : 'Details'}: ${label}`}
                            data-notification-focus={`details-${row.id}`}
                            onClick={() => {
                              nextFocus.current = 'title'
                              setSelection({ id: row.id, grouped })
                            }}
                          >
                            <Info aria-hidden="true" />
                          </Button>
                        )}
                        <DeleteNotificationButton
                          label={
                            grouped ? `Delete group: ${label}` : `Delete notification: ${label}`
                          }
                          focusKey={`row-delete-${row.id}`}
                          onDelete={() => deleteRow(row, index)}
                        />
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
