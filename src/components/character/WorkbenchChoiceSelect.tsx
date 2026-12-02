import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { CreatorChoicePill, RaceChoiceRow } from './RaceChoiceRow'

export type WorkbenchChoiceOption = { value: string; label: string; disabled?: boolean }

export function WorkbenchChoiceSelect({
  title,
  changeLabel,
  label,
  placeholder,
  options,
  selected,
  status,
  pending,
  onChange,
  focusFallback,
}: {
  title: ReactNode
  changeLabel?: string
  label: string
  placeholder: string
  options: WorkbenchChoiceOption[]
  selected?: WorkbenchChoiceOption
  status?: string
  pending?: boolean
  onChange: (value: string) => void
  focusFallback?: () => void
}) {
  const [editing, setEditing] = useState(false)
  const chooser = useRef<HTMLButtonElement>(null)
  const tag = useRef<HTMLButtonElement>(null)
  const confirmation = useRef<((value: string) => void) | null>(null)
  const returnToTag = useRef(false)
  useLayoutEffect(() => {
    if (editing) chooser.current?.focus()
    else if (returnToTag.current) {
      returnToTag.current = false
      tag.current?.focus()
    }
  }, [editing])
  const isChosen = !!selected && !editing
  return (
    <RaceChoiceRow
      title={title}
      label={label}
      complete={isChosen && !status}
      status={status}
      pending={pending}
    >
      {isChosen ? (
        <CreatorChoicePill
          description={selected.label}
          remove={{
            label: changeLabel ?? `Change ${selected.label} for ${label.toLowerCase()}`,
            onClick: () => setEditing(true),
            ref: tag,
          }}
        >
          {selected.label}
        </CreatorChoicePill>
      ) : (
        <Select
          onOpenChange={(open) => {
            confirmation.current = open ? onChange : null
            if (!open) setEditing(false)
          }}
          value=""
          onValueChange={(key) => {
            try {
              const confirm = confirmation.current ?? onChange
              confirm(key)
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : 'The choice could not be applied.',
              )
            }
          }}
        >
          <SelectTrigger
            ref={chooser}
            aria-label={label}
            data-choice-editing={editing || undefined}
            onKeyDown={(event) => {
              if (!editing || event.key !== 'Escape') return
              event.preventDefault()
              returnToTag.current = true
              setEditing(false)
            }}
          >
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent
            className="max-w-sm"
            onCloseAutoFocus={(event) => {
              if (tag.current) {
                event.preventDefault()
                tag.current.focus()
              } else if (!chooser.current) {
                event.preventDefault()
                focusFallback?.()
              }
            }}
          >
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
                <span>{option.label}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </RaceChoiceRow>
  )
}
