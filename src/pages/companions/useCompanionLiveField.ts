import { type FormEvent, useState } from 'react'
import { useCharacterStore } from '@/store/characterStore'

export function useCompanionLiveField(value: string, commit: (value: string) => boolean) {
  const session = useCharacterStore((state) => state.editSession)
  const [input, setInput] = useState<{ session: symbol; value: string; valid: boolean }>()
  const editing = input?.session === session ? input : undefined

  return {
    value: editing?.value ?? value,
    'aria-invalid': editing?.valid === false || undefined,
    onInput(event: FormEvent<HTMLInputElement | HTMLTextAreaElement>) {
      const { value: text, validity } = event.currentTarget
      const valid = !validity.badInput && commit(text)
      setInput({ session, value: text, valid })
    },
    onBlur() {
      setInput(undefined)
    },
  }
}
