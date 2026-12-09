import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { battleFamiliarForms } from '@/lib/character/battleFamiliar'
import type { CompanionSpellSetup } from '@/lib/schema/customCompanionSchema'

const castModeLabels = {
  feature: 'Feature (no spell slot)',
  shared: 'Spellcasting slot',
  pact: 'Pact Magic slot',
}

export function SpellSetupSelect({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string
  label: string
  value?: string
  options: readonly { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="capitalize">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} className="capitalize">
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

const familiarFields = [
  ['elemental', 'Elemental Familiar resistance'],
  ['otherworldly', 'Otherworldly Familiar resistance'],
  ['chainMovement', 'Investment movement'],
] as const

export function FamiliarBenefitFields({
  id,
  values,
  available,
  onChange,
}: {
  id: string
  values?: CompanionSpellSetup['familiarOptions']
  available: Partial<Record<(typeof familiarFields)[number][0], readonly string[]>>
  onChange: (values: CompanionSpellSetup['familiarOptions']) => void
}) {
  return familiarFields.map(([key, label]) => {
    const choices = available[key]
    return (
      choices && (
        <SpellSetupSelect
          key={key}
          id={`${id}-${key}`}
          label={label}
          value={values?.[key] ?? 'none'}
          options={[
            { value: 'none', label: 'Choose at the table' },
            ...choices.map((value) => ({ value, label: value })),
          ]}
          onChange={(value) => {
            const next = { ...values, [key]: value === 'none' ? undefined : value }
            onChange(Object.values(next).some(Boolean) ? next : undefined)
          }}
        />
      )
    )
  })
}

export function BattleFamiliarFields({
  id,
  setup,
  modes,
  onChange,
}: {
  id: string
  setup: CompanionSpellSetup
  modes: readonly { mode: NonNullable<CompanionSpellSetup['castMode']>; levels: number[] }[]
  onChange: (setup: CompanionSpellSetup) => void
}) {
  const levels = modes.find(({ mode }) => mode === setup.castMode)?.levels ?? []
  return (
    <div className="grid grid-cols-2 gap-3">
      <SpellSetupSelect
        id={`${id}-cast-mode`}
        label="Casting mode"
        value={setup.castMode}
        options={modes.map(({ mode }) => ({ value: mode, label: castModeLabels[mode] }))}
        onChange={(mode) => {
          const selected = modes.find((candidate) => candidate.mode === mode)
          if (selected) onChange({ ...setup, castMode: selected.mode, level: selected.levels[0] })
        }}
      />
      <SpellSetupSelect
        id={`${id}-cast-level`}
        label="Spell level for sheet"
        value={String(setup.level)}
        options={levels.map((level) => ({ value: String(level), label: String(level) }))}
        onChange={(level) => onChange({ ...setup, level: Number(level) })}
      />
      <SpellSetupSelect
        id={`${id}-form`}
        label="Battle Familiar form"
        value={setup.battleForm}
        options={battleFamiliarForms.map((form) => ({ value: form, label: form }))}
        onChange={(name) => {
          const battleForm = battleFamiliarForms.find((form) => form === name)
          if (battleForm) onChange({ ...setup, battleForm })
        }}
      />
    </div>
  )
}
