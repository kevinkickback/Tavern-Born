import { type ReactNode, useRef } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { toast } from '@/store/notificationToast'
import { RaceChoiceRow } from './RaceChoiceRow'

export type WorkbenchChoiceOption = { value: string; label: string; disabled?: boolean }
const CLEAR_CHOICE = '\u0000clear'

export function ChoiceDropdown({
  label,
  placeholder,
  options,
  selected,
  onChange,
  clearable,
  focusFallback,
}: {
  label: string
  placeholder: string
  options: readonly WorkbenchChoiceOption[]
  selected?: WorkbenchChoiceOption
  onChange: (value: string) => void
  clearable?: boolean
  focusFallback?: () => void
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const opening = useRef<typeof onChange | null>(null)
  return (
    <Select
      value={selected?.value ?? ''}
      disabled={!options.some((option) => !option.disabled) && !(clearable && selected)}
      onOpenChange={(open) => {
        opening.current = open ? onChange : null
      }}
      onValueChange={(value) => {
        try {
          if (value === CLEAR_CHOICE && !opening.current) return
          const confirm = opening.current ?? onChange
          confirm(value === CLEAR_CHOICE ? '' : value)
        } catch (error) {
          toast.error(error instanceof Error ? error.message : 'The choice could not be applied.', {
            history: { title: 'The choice could not be applied.' },
          })
        }
      }}
    >
      <SelectTrigger ref={trigger} size="sm" aria-label={label} className="min-w-36 max-w-full">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent
        className="max-w-sm"
        onCloseAutoFocus={(event) => {
          if (trigger.current) return
          event.preventDefault()
          focusFallback?.()
        }}
      >
        {clearable && selected && (
          <SelectItem value={CLEAR_CHOICE} textValue={CLEAR_CHOICE}>
            Clear selection
          </SelectItem>
        )}
        {selected && !options.some(({ value }) => value === selected.value) && (
          <SelectItem value={selected.value}>{selected.label}</SelectItem>
        )}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function WorkbenchChoiceSelect({
  title,
  status,
  ...dropdown
}: Parameters<typeof ChoiceDropdown>[0] & { title: ReactNode; status?: string }) {
  return (
    <RaceChoiceRow
      title={title}
      label={dropdown.label}
      complete={!!dropdown.selected && !status}
      status={status}
    >
      <ChoiceDropdown {...dropdown} />
    </RaceChoiceRow>
  )
}
