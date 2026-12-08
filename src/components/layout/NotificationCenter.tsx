import {
  ArrowLeft,
  Bell,
  CheckCircle,
  Info,
  Tray,
  WarningCircle,
  X,
  XCircle,
} from '@phosphor-icons/react'
import * as Popover from '@radix-ui/react-popover'
import { useId, useLayoutEffect, useRef, useState } from 'react'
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

function getNotificationTitle(entry: NotificationEntry) {
  if (entry.kind === 'toast') return entry.title
  return entry.kind === 'character-import'
    ? 'Character import results'
    : 'Scheduled update could not be installed'
}

function getNotificationSummary(entry: NotificationEntry) {
  if (entry.kind === 'toast') return entry.description
  if (entry.kind === 'scheduled-update-failure') return entry.message
  return `${entry.result.importedCount} imported · ${entry.result.failedCount} failed`
}

export function NotificationCenter() {
  const entries = useNotificationStore((state) => state.entries)
  const [selected, setSelected] = useState<NotificationEntry | null>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const rowButtons = useRef(new Map<number, HTMLButtonElement>())
  const selectedRowId = useRef<number | null>(null)
  const titleId = useId()

  useLayoutEffect(() => {
    if (selected) {
      title.current?.focus()
    } else if (selectedRowId.current !== null) {
      const returnTarget = rowButtons.current.get(selectedRowId.current) ?? title.current
      returnTarget?.focus()
      selectedRowId.current = null
    }
  }, [selected])

  return (
    <Popover.Root
      onOpenChange={(open) => {
        if (open) return
        selectedRowId.current = null
        setSelected(null)
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <Popover.Trigger asChild>
            <button
              type="button"
              aria-label="Notifications"
              className="flex size-7 shrink-0 items-center justify-center rounded-md text-base outline-none transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-expanded:bg-secondary aria-expanded:text-primary"
            >
              <Bell aria-hidden="true" />
            </button>
          </Popover.Trigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={8}>
          Notifications
        </TooltipContent>
      </Tooltip>

      <Popover.Portal>
        <Popover.Content
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={12}
          aria-labelledby={titleId}
          data-notification-center=""
          className="z-40 flex max-h-[min(32rem,var(--radix-popover-content-available-height))] w-96 max-w-[var(--radix-popover-content-available-width)] flex-col rounded-lg border border-border-strong bg-popover text-popover-foreground shadow-lg"
          onOpenAutoFocus={(event) => {
            if (!title.current) return
            event.preventDefault()
            title.current.focus()
          }}
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
            {selected && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Back to notifications"
                onClick={() => setSelected(null)}
              >
                <ArrowLeft aria-hidden="true" />
              </Button>
            )}
            <h2
              id={titleId}
              ref={title}
              tabIndex={-1}
              className="min-w-0 flex-1 font-semibold outline-none [overflow-wrap:anywhere]"
            >
              {selected ? <bdi>{getNotificationTitle(selected)}</bdi> : 'Notifications'}
            </h2>
            <Popover.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close notifications">
                <X aria-hidden="true" />
              </Button>
            </Popover.Close>
          </div>

          {selected ? (
            <section
              key={selected.id}
              aria-label="Notification details"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: Long notification details need keyboard scrolling.
              tabIndex={0}
              className="min-h-0 space-y-3 overflow-y-auto p-4"
            >
              {getNotificationSummary(selected) && (
                <p className="text-sm break-words text-muted-foreground">
                  <bdi>{getNotificationSummary(selected)}</bdi>
                </p>
              )}
              {selected.kind === 'character-import' ? (
                <>
                  <CharacterImportReportDetails report={selected.result.report} />
                  {selected.result.shortened && (
                    <p className="text-xs text-muted-foreground">
                      Some report details were shortened or omitted.
                    </p>
                  )}
                </>
              ) : selected.kind === 'scheduled-update-failure' ? (
                <Popover.Close asChild>
                  <Button variant="outline" size="sm" asChild>
                    <Link to="/settings">App Updates</Link>
                  </Button>
                </Popover.Close>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {toastPresentation[selected.severity].label} ·{' '}
                  <time dateTime={new Date(selected.createdAt).toISOString()}>
                    {notificationTime.format(selected.createdAt)}
                  </time>
                </p>
              )}
            </section>
          ) : entries.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">No notifications yet.</p>
          ) : (
            <section
              key="list"
              aria-label="Recent notifications"
              className="min-h-0 overflow-y-auto p-2"
            >
              <ul className="space-y-1">
                {entries.map((entry) => {
                  const presentation =
                    entry.kind === 'toast' ? toastPresentation[entry.severity] : null
                  const Icon =
                    presentation?.icon ?? (entry.kind === 'character-import' ? Tray : WarningCircle)
                  const summary = getNotificationSummary(entry)
                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        className="flex w-full items-start gap-2 rounded-md px-2 py-2 text-left hover:bg-accent/10 focus-visible:outline-2 focus-visible:outline-ring"
                        ref={(button) => {
                          if (button) rowButtons.current.set(entry.id, button)
                          else rowButtons.current.delete(entry.id)
                        }}
                        onClick={() => {
                          selectedRowId.current = entry.id
                          setSelected(entry)
                        }}
                      >
                        <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                        <span className="min-w-0 space-y-1">
                          <span className="block text-sm font-medium break-words">
                            {presentation && (
                              <span className="sr-only">{presentation.label}: </span>
                            )}
                            <bdi>{getNotificationTitle(entry)}</bdi>
                          </span>
                          {summary && (
                            <span className="block text-sm break-words text-muted-foreground">
                              <bdi>{summary}</bdi>
                            </span>
                          )}
                          <time
                            dateTime={new Date(entry.createdAt).toISOString()}
                            className="block text-xs text-muted-foreground"
                          >
                            {notificationTime.format(entry.createdAt)}
                          </time>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
