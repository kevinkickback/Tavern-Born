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
  'Class introduction': ['entries'],
  Name: ['name'],
  'Creature type': ['type'],
  'Challenge rating': ['cr'],
  'Size and alignment': ['size', 'alignment'],
  'Armor and hit points': ['ac', 'hp'],
  'Armor class': ['ac'],
  'Hit point average': ['hp'],
  'Hit point formula': ['hp'],
  'Ability scores': ['str', 'dex', 'con', 'int', 'wis', 'cha'],
  Movement: ['speed'],
  'Saving throws': ['save'],
  Skills: ['skill'],
  'Senses, languages and defenses': [
    'senses',
    'languages',
    'vulnerable',
    'resist',
    'immune',
    'conditionImmune',
    'passive',
  ],
  Trait: ['trait'],
  Action: ['action'],
  'Bonus action': ['bonus'],
  Reaction: ['reaction'],
  'Source citation': ['page'],
  'Page or section': ['page'],
  'Spell level': ['level'],
  School: ['school'],
  'Rules text': ['entries'],
  'Talent rules': ['entries'],
  'Casting time': ['time'],
  'Range and duration': ['range', 'duration'],
  Components: ['components'],
  Availability: ['classes'],
  Prerequisites: ['prerequisite'],
  'Class option grant': ['optionalfeatureProgression'],
  'Class option progression': ['optionalfeatureProgression'],
  'Feat progression': ['featProgression'],
  'Add armor training': ['armorProficiencies'],
  'Add weapon category': ['weaponProficiencies'],
  'Proficiency grants': [
    'armorProficiencies',
    'weaponProficiencies',
    'skillProficiencies',
    'toolProficiencies',
    'languageProficiencies',
    'expertise',
  ],
  'Ability score increase': ['ability'],
  'Movement and senses': ['speed', 'darkvision'],
  Defenses: ['resist', 'immune', 'conditionImmune'],
  'Starting equipment': ['startingEquipment'],
  'Equipment block rules': ['startingEquipment'],
  'Equipment setup': ['startingEquipment'],
  'Starting equipment rules': ['startingEquipment'],
  'Additional equipment rules': ['startingEquipment'],
  'Starting gold alternative': ['startingEquipment'],
  'Starting proficiencies': ['startingProficiencies'],
  'Fixed weapon proficiencies': ['weapons', 'weaponProficiencies'],
  'Multiclass rules': ['multiclassing'],
  Features: ['classFeatures', 'subclassFeatures'],
  'Subclass features': ['subclassFeatures', 'features'],
  'Parent class': ['className', 'classSource'],
  'Parent species': ['raceName', 'raceSource'],
}
export function useHomebrewFieldIssues(label: string, fieldPath?: string) {
  const issues = useContext(FormIssues)
  const keys = fields[label] ?? []
  return [
    ...new Set(
      issues
        .filter(({ path }) => {
          const field = path.split('.').slice(2).join('.')
          return fieldPath
            ? field === fieldPath || field.startsWith(`${fieldPath}.`)
            : keys.includes(path.split('.')[2] ?? '')
        })
        .map(({ message }) => message),
    ),
  ]
}

export const HOME_BREW_FEATURE_ISSUE = 'homebrew-feature-issue'
export type HomebrewFeatureIssue = CustomEvent<{
  index: number
  field: string
  fallback?: () => void
}>

export function focusHomebrewIssue(
  path: string,
  options: { form?: HTMLElement; family?: string; index?: number; fallback?: () => void } = {},
) {
  const parts = path.split('.')
  if (
    (options.family !== undefined && parts[0] !== options.family) ||
    (options.index !== undefined && parts[1] !== String(options.index))
  )
    return
  const field = path.split('.')[2]
  const labels = Object.entries(fields)
    .filter(([, keys]) => keys.includes(field))
    .map(([label]) => label)
  const form = options.form ?? document.querySelector('.homebrew-form')
  const feature = /^subclass\.\d+\.features\.(0|[1-9]\d*)\.([^.]+)(?:\.|$)/.exec(path)
  if (feature && Number.isSafeInteger(Number(feature[1]))) {
    const request: HomebrewFeatureIssue = new CustomEvent(HOME_BREW_FEATURE_ISSUE, {
      detail: { index: Number(feature[1]), field: feature[2], fallback: options.fallback },
      cancelable: true,
    })
    form?.querySelector('[data-homebrew-subclass-features]')?.dispatchEvent(request)
    if (request.defaultPrevented) return
  }
  if (
    ['features', 'classFeatures', 'subclassFeatures'].includes(field) ||
    !labels.length ||
    (parts.length > 3 && field !== 'entries')
  ) {
    options.fallback?.()
    return
  }
  const controls = Array.from(
    form?.querySelectorAll<HTMLElement>('input, textarea, button[role="combobox"], summary') ?? [],
  )
  const match = controls.find((element) =>
    labels.some((label) => {
      const id = element.id
      const text = id
        ? form?.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent
        : element.textContent
      return text?.trim().startsWith(label)
    }),
  )
  const control =
    match?.tagName === 'SUMMARY'
      ? (match
          .closest('details')
          ?.querySelector<HTMLElement>('input, textarea, button[role="combobox"]') ?? match)
      : match
  if (control && !control.matches(':disabled')) focusHomebrewControl(control)
  else options.fallback?.()
}

export function focusHomebrewControl(control: HTMLElement) {
  let details = control.closest('details')
  while (details) {
    details.open = true
    details = details.parentElement?.closest('details') ?? null
  }
  control.focus()
  control.scrollIntoView({ block: 'nearest' })
}
