import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { getCompanionSpellSheetRoutes } from '@/lib/character/companionSpellSheets'
import { BATTLE_FAMILIAR_FORMS, type CompanionSpellSetup } from '@/lib/schema/customCompanionSchema'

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

type SpellRoute = ReturnType<typeof getCompanionSpellSheetRoutes>[number]

function CastingFields({
  id,
  setup,
  modes,
  onChange,
}: {
  id: string
  setup: CompanionSpellSetup
  modes: NonNullable<SpellRoute['castModes']>
  onChange: (setup: CompanionSpellSetup) => void
}) {
  const levels = modes.find(({ mode }) => mode === setup.castMode)?.levels ?? []
  return (
    <>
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
    </>
  )
}

type CastingProps = Parameters<typeof CastingFields>[0]

export function BattleFamiliarFields(props: CastingProps) {
  const { id, setup, onChange } = props
  return (
    <div className="grid grid-cols-2 gap-3">
      <CastingFields {...props} />
      <SpellSetupSelect
        id={`${id}-form`}
        label="Battle Familiar form"
        value={setup.battleForm}
        options={BATTLE_FAMILIAR_FORMS.map((form) => ({ value: form, label: form }))}
        onChange={(name) => {
          const battleForm = BATTLE_FAMILIAR_FORMS.find((form) => form === name)
          if (battleForm) onChange({ ...setup, battleForm })
        }}
      />
    </div>
  )
}

export function SummonFields({ route, ...props }: CastingProps & { route: SpellRoute }) {
  const { id, setup, onChange } = props
  const benefit = route.summonBenefit
  const form = route.templateForms?.find(({ label }) => label === setup.summonForm)
  const dragon = route.spell.name === 'Summon Dragon'
  const spectral = benefit?.spectral && setup.castMode === 'feature'
  return (
    <div className="grid grid-cols-2 gap-3">
      <CastingFields {...props} />
      <SpellSetupSelect
        id={`${id}-form`}
        label={dragon ? 'Breath damage' : 'Summon form'}
        value={setup.summonForm}
        options={(route.templateForms ?? []).map(({ label }) => ({ value: label, label }))}
        onChange={(summonForm) => onChange({ ...setup, summonForm, summonResistance: undefined })}
      />
      {!!form?.damageTypes?.length && (
        <SpellSetupSelect
          id={`${id}-resistance`}
          label="Shared resistance"
          value={setup.summonResistance ?? (dragon ? form.label.toLowerCase() : 'none')}
          options={[
            ...(!dragon ? [{ value: 'none', label: 'Choose when cast' }] : []),
            ...form.damageTypes.map((value) => ({ value, label: value })),
          ]}
          onChange={(value) =>
            onChange({ ...setup, summonResistance: value === 'none' ? undefined : value })
          }
        />
      )}
      {(benefit?.spectral || benefit?.withoutConcentration) && (
        <div className="col-span-2 flex items-center gap-2">
          <Checkbox
            id={`${id}-variant`}
            checked={spectral || !!setup.summonVariant}
            disabled={spectral}
            onCheckedChange={(checked) =>
              onChange({ ...setup, summonVariant: checked === true ? true : undefined })
            }
          />
          <Label htmlFor={`${id}-variant`}>
            {benefit.spectral
              ? spectral
                ? 'Spectral Illusion · half HP'
                : 'Cast as a spectral Illusion'
              : 'Cast without concentration · 1 minute'}
          </Label>
        </div>
      )}
    </div>
  )
}
