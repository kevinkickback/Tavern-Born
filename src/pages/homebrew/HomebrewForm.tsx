import { createContext, type ReactNode, useContext } from 'react'
import type { PackIssue } from '@/lib/5etools/homebrewPack'

const FormIssues = createContext<readonly PackIssue[]>([])
export function HomebrewFormIssues({
  issues,
  children,
}: {
  issues: readonly PackIssue[]
  children: ReactNode
}) {
  return <FormIssues.Provider value={issues}>{children}</FormIssues.Provider>
}
const fields: Record<string, string[]> = {
  Name: ['name'],
  'Spell level': ['level'],
  School: ['school'],
  'Rules text': ['entries'],
  'Casting time': ['time'],
  'Range and duration': ['range', 'duration'],
  Components: ['components'],
  Availability: ['classes'],
  Prerequisites: ['prerequisite'],
  'Ability score increase': ['ability'],
  'Movement and senses': ['speed', 'darkvision'],
  Defenses: ['resist', 'immune', 'conditionImmune'],
  'Starting equipment': ['startingEquipment'],
  Features: ['classFeatures', 'subclassFeatures'],
  'Parent class': ['className', 'classSource'],
  'Parent species': ['raceName', 'raceSource'],
}
export function useHomebrewFieldIssues(label: string) {
  const issues = useContext(FormIssues)
  const keys = fields[label] ?? []
  return [
    ...new Set(
      issues
        .filter(({ path }) => keys.includes(path.split('.')[2] ?? ''))
        .map(({ message }) => message),
    ),
  ]
}

export function focusHomebrewIssue(path: string) {
  const field = path.split('.')[2]
  const labels = Object.entries(fields)
    .filter(([, keys]) => keys.includes(field))
    .map(([label]) => label)
  const form = document.querySelector('.homebrew-form')
  const controls = Array.from(
    form?.querySelectorAll<HTMLElement>('input, textarea, button[role="combobox"], summary') ?? [],
  )
  const match =
    controls.find((element) =>
      labels.some((label) => {
        const id = element.id
        const text = id
          ? form?.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent
          : element.textContent
        return text?.trim().startsWith(label)
      }),
    ) ?? controls[0]
  const control =
    match?.tagName === 'SUMMARY'
      ? (match
          .closest('details')
          ?.querySelector<HTMLElement>('input, textarea, button[role="combobox"]') ?? match)
      : match
  if (!control) return
  let details = control.closest('details')
  while (details) {
    details.open = true
    details = details.parentElement?.closest('details') ?? null
  }
  control.focus()
  control.scrollIntoView({ block: 'nearest' })
}
