import {
  type ComponentProps,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { DAMAGE_TYPE_LABELS } from '@/lib/5etools/constants'
import { ABILITY_NAMES } from '@/lib/calculations/abilityScores'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import type { getCompanionStats } from '@/lib/character/companionStats'
import { formatProficiencyLabel } from '@/lib/displayLabels'

type CompanionStats = ReturnType<typeof getCompanionStats>

const abilityLabels = ABILITY_NAMES.map(formatProficiencyLabel)
const skillLabels = ALL_SKILLS.map(formatProficiencyLabel)
const damageLabels = Object.values(DAMAGE_TYPE_LABELS).map(formatProficiencyLabel)
const fieldGrid = 'grid grid-cols-1 gap-3 @min-[310px]:grid-cols-2'
const scoreGrid = 'grid grid-cols-2 gap-3 @min-[310px]:grid-cols-3'

function Field({
  label,
  source,
  children,
}: {
  label: string
  source?: string | number | null
  children: (id: string, hintId?: string) => ReactNode
}) {
  const id = useId()
  const hasSource = source != null && source !== ''
  const hintId = hasSource ? `${id}-source` : undefined
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children(id, hintId)}
      {hasSource && (
        <p id={hintId} className="wrap-anywhere text-xs text-muted-foreground">
          Source value {source}
        </p>
      )}
    </div>
  )
}

function TextField({
  label,
  source,
  ...props
}: ComponentProps<typeof Input> & { label: string; source?: string | number | null }) {
  return (
    <Field label={label} source={source}>
      {(id, hintId) => <Input id={id} aria-describedby={hintId} {...props} />}
    </Field>
  )
}

function TextAreaField({ label, placeholder }: { label: string; placeholder?: string }) {
  return (
    <Field label={label}>
      {(id) => <Textarea id={id} className="min-h-24 resize-y" placeholder={placeholder} />}
    </Field>
  )
}

function SourceOverrideField({ label, source }: { label: string; source?: string }) {
  const [value, setValue] = useState('')
  const input = useRef<HTMLInputElement>(null)
  return (
    <Field label={label} source={source}>
      {(id, hintId) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Input
            ref={input}
            id={id}
            aria-describedby={hintId}
            className="min-w-0 flex-[1_1_6rem]"
            type="number"
            min={0}
            value={value}
            placeholder="Override"
            onChange={(event) => setValue(event.target.value)}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={`Use source ${label}`}
            disabled={!value}
            onClick={() => {
              setValue('')
              input.current?.focus()
            }}
          >
            Use source
          </Button>
        </div>
      )}
    </Field>
  )
}

function ChoiceField({
  label,
  options,
  ...props
}: Pick<ComponentProps<typeof Select>, 'value' | 'defaultValue' | 'onValueChange'> & {
  label: string
  options: readonly string[]
}) {
  return (
    <Field label={label}>
      {(id) => (
        <Select {...props}>
          <SelectTrigger id={id} className="w-full min-w-0">
            <SelectValue placeholder="Choose an option" />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  )
}

function PreviewSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 space-y-3 border-t border-border pt-3">
      <legend className="pr-3 font-display text-lg font-semibold">{title}</legend>
      {children}
    </fieldset>
  )
}

function CompanionPreviewActions({ title }: { title: string }) {
  return (
    <div className="border-t border-border pt-3">
      <Button type="button" disabled>
        {title}
      </Button>
    </div>
  )
}

export function CompanionStatsFields({ stats }: { stats: CompanionStats }) {
  const hoverId = useId()
  const abilityScores = stats.stat?.abilities
  return (
    <>
      <PreviewSection title="Combat stats">
        <p className="text-xs text-muted-foreground">
          Leave an override blank to keep the source value.
        </p>
        <div className="grid grid-cols-1 gap-3 @min-[420px]:grid-cols-2">
          <SourceOverrideField
            label="Armor Class"
            source={stats.armorClass || stats.summary?.armorClass}
          />
          <SourceOverrideField label="Max HP" source={stats.maxHp || stats.summary?.hitPoints} />
          <TextField label="Hit Dice" source={stats.hitDice} placeholder="e.g. 3d8" />
          <TextField label="Initiative modifier" type="number" placeholder="Use source" />
          <TextField
            label="Proficiency bonus"
            type="number"
            min={0}
            source={stats.proficiency}
            placeholder="Use source"
          />
        </div>
      </PreviewSection>
      <PreviewSection title="Movement">
        {stats.summary?.speed && (
          <p className="text-xs text-muted-foreground">Source movement {stats.summary.speed}</p>
        )}
        <div className={scoreGrid}>
          {['Walk', 'Climb', 'Fly', 'Swim', 'Burrow'].map((mode) => (
            <TextField
              key={mode}
              label={`${mode} (ft.)`}
              type="number"
              min={0}
              placeholder="Use source"
            />
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Checkbox id={hoverId} />
          <Label htmlFor={hoverId}>Can hover</Label>
        </div>
      </PreviewSection>
      <PreviewSection title="Ability scores">
        <div className={scoreGrid}>
          {abilityLabels.map((label, index) => (
            <TextField
              key={label}
              label={label}
              type="number"
              min={1}
              source={abilityScores?.[index]?.score}
              placeholder="Use source"
            />
          ))}
        </div>
      </PreviewSection>
      <PreviewSection title="Saving throws">
        <div className={scoreGrid}>
          {abilityLabels.map((label) => (
            <TextField key={label} label={`${label} save`} type="number" placeholder="Use source" />
          ))}
        </div>
      </PreviewSection>
      <PreviewSection title="Skills">
        <div className={fieldGrid}>
          <ChoiceField label="Skill" options={skillLabels} />
          <TextField label="Skill bonus" type="number" placeholder="Use source" />
        </div>
      </PreviewSection>
      <PreviewSection title="Senses and languages">
        <div className={fieldGrid}>
          <TextField label="Senses" placeholder="e.g. Darkvision 60 ft." />
          <TextField label="Passive Perception" type="number" min={0} placeholder="Use source" />
        </div>
        <TextField label="Languages" />
      </PreviewSection>
      <PreviewSection title="Defenses">
        <div className={fieldGrid}>
          <ChoiceField
            label="Damage defense"
            options={['Vulnerability', 'Resistance', 'Immunity']}
          />
          <ChoiceField label="Damage type" options={damageLabels} />
        </div>
        <TextField label="Defense condition" placeholder="e.g. Against nonmagical attacks" />
        <TextField label="Condition immunities" />
      </PreviewSection>
      <CompanionPreviewActions title="Apply stat overrides" />
    </>
  )
}

function EntrySource({
  label,
  entries,
  newLabel,
}: {
  label: string
  entries?: { name: string }[]
  newLabel: string
}) {
  return (
    <ChoiceField
      label={label}
      defaultValue={newLabel}
      options={[newLabel, ...new Set(entries?.map(({ name }) => `Override ${name}`) ?? [])]}
    />
  )
}

export function CompanionActionFields({ stats }: { stats: CompanionStats }) {
  const [resolution, setResolution] = useState('Attack roll')
  const [activation, setActivation] = useState('Action')
  const activations: Readonly<Record<string, string>> = {
    actions: 'Action',
    'bonus-actions': 'Bonus action',
    reactions: 'Reaction',
    'legendary-actions': 'Legendary action',
    'mythic-actions': 'Mythic action',
  }
  const entries = new Map<string, string>()
  for (const { id, entries: rules } of stats.stat?.sections ?? []) {
    const category = activations[id]
    if (!category) continue
    for (const rule of rules) {
      if (rule && typeof rule === 'object' && 'name' in rule && typeof rule.name === 'string') {
        entries.set(`Override ${rule.name} · ${category}`, category)
      }
    }
  }
  return (
    <>
      <ChoiceField
        label="Action entry"
        options={['New action', ...entries.keys()]}
        defaultValue="New action"
        onValueChange={(value) => setActivation(entries.get(value) ?? 'Action')}
      />
      <div className={fieldGrid}>
        <TextField label="Action name" />
        <ChoiceField
          label="Activation"
          options={[...Object.values(activations), 'Other']}
          value={activation}
          onValueChange={setActivation}
        />
      </div>
      <ChoiceField
        label="Resolution"
        options={['Attack roll', 'Saving throw', 'Rules text only']}
        value={resolution}
        onValueChange={setResolution}
      />
      {resolution === 'Attack roll' && (
        <PreviewSection title="Attack roll">
          <div className={fieldGrid}>
            <ChoiceField
              label="Attack type"
              options={['Melee weapon', 'Ranged weapon', 'Melee spell', 'Ranged spell']}
              defaultValue="Melee weapon"
            />
            <TextField label="Attack bonus" type="number" placeholder="e.g. +4" />
            <TextField label="Reach or range" placeholder="e.g. 5 ft." />
            <TextField label="Targets" placeholder="e.g. One creature" />
          </div>
        </PreviewSection>
      )}
      {resolution === 'Saving throw' && (
        <PreviewSection title="Saving throw">
          <div className={fieldGrid}>
            <ChoiceField label="Saving throw ability" options={abilityLabels} />
            <TextField label="Save DC" type="number" min={0} />
            <TextField label="Range or area" placeholder="e.g. 15-foot cone" />
            <TextField label="Targets" />
          </div>
        </PreviewSection>
      )}
      {resolution !== 'Rules text only' && (
        <div className={fieldGrid}>
          <TextField label="Damage" placeholder="e.g. 1d8 + 2" />
          <ChoiceField label="Damage type" options={damageLabels} />
        </div>
      )}
      <div className={fieldGrid}>
        <TextField label="Uses" type="number" min={1} placeholder="Optional" />
        <ChoiceField
          label="Recovery"
          options={['None', 'Short rest', 'Long rest', 'Recharge roll']}
          defaultValue="None"
        />
      </div>
      <TextAreaField
        label="Rules text"
        placeholder="Describe what happens on a hit, a failed save, or when used."
      />
      <CompanionPreviewActions title="Apply action" />
    </>
  )
}

export function CompanionTraitFields({ stats }: { stats: CompanionStats }) {
  return (
    <>
      <EntrySource label="Trait entry" entries={stats.summary?.traits} newLabel="New trait" />
      <TextField label="Trait name" />
      <TextAreaField label="Rules text" placeholder="Describe the trait and when it applies." />
      <CompanionPreviewActions title="Apply trait" />
    </>
  )
}

export function CompanionEquipmentFields() {
  const [source, setSource] = useState('Compendium item')
  return (
    <>
      <ChoiceField
        label="Item source"
        options={['Compendium item', 'Custom item']}
        value={source}
        onValueChange={setSource}
      />
      <div className={fieldGrid}>
        {source === 'Compendium item' ? (
          <ChoiceField
            label="Compendium item"
            options={['Bit and Bridle', 'Pack Saddle', 'Saddlebags']}
          />
        ) : (
          <TextField label="Item name" />
        )}
        <TextField label="Quantity" type="number" min={1} defaultValue={1} />
      </div>
      <TextAreaField label="Item notes" />
      <CompanionPreviewActions title="Add item" />
    </>
  )
}

const setupSources = ['Class feature', 'Spell companion', 'Compendium creature', 'Custom companion']

function SpellSetupFields() {
  const [spell, setSpell] = useState('Find Familiar')
  const familiar = spell === 'Find Familiar'
  return (
    <>
      <ChoiceField
        label="Spell"
        options={['Find Familiar', 'Find Steed']}
        value={spell}
        onValueChange={setSpell}
      />
      <ChoiceField
        label="Casting source"
        options={['Class spellcasting', 'Feat', 'Species', 'Magic item']}
      />
      <div className={fieldGrid} key={spell}>
        {familiar && <ChoiceField label="Familiar form" options={['Cat', 'Owl', 'Raven']} />}
        <ChoiceField label="Spirit type" options={['Celestial', 'Fey', 'Fiend']} />
        {!familiar && (
          <TextField label="Spell slot level" type="number" min={2} max={9} placeholder="2" />
        )}
      </div>
    </>
  )
}

export function CompanionSetupPreview({
  id,
  classSetupPath,
  onCancel,
}: {
  id: string
  classSetupPath: string
  onCancel: () => void
}) {
  const titleId = useId()
  const title = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => title.current?.focus({ preventScroll: true }), [])
  const [source, setSource] = useState(setupSources[0])
  const [feature, setFeature] = useState('Beast Master')
  const fromClass = source === 'Class feature'
  const canOpenClassSetup = fromClass && feature === 'Beast Master'
  return (
    <section
      id={id}
      aria-labelledby={titleId}
      className="@container min-h-0 flex-1 space-y-5 overflow-y-auto p-5"
    >
      <div className="space-y-1">
        <h3 id={titleId} ref={title} tabIndex={-1} className="font-display text-xl font-semibold">
          Add companion
        </h3>
        <p className="text-sm text-muted-foreground">
          Preview setup fields and choose a companion source.
        </p>
      </div>
      <ChoiceField
        label="Companion source"
        options={setupSources}
        value={source}
        onValueChange={setSource}
      />
      <div className="space-y-4" key={source}>
        {source === 'Class feature' && (
          <>
            <ChoiceField
              label="Class feature"
              options={['Beast Master', 'Steel Defender']}
              value={feature}
              onValueChange={setFeature}
            />
            <p className="text-sm text-muted-foreground">
              {canOpenClassSetup
                ? 'Choose your Beast Master companion in Class setup.'
                : 'The Steel Defender appears when the character gains its Artificer feature.'}
            </p>
          </>
        )}
        {source === 'Spell companion' && <SpellSetupFields />}
        {source === 'Compendium creature' && (
          <ChoiceField label="Creature" options={['Mastiff', 'Mule', 'Riding Horse', 'Wolf']} />
        )}
        {source === 'Custom companion' && (
          <div className={fieldGrid}>
            <ChoiceField
              label="Size"
              options={['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan']}
              defaultValue="Medium"
            />
            <TextField label="Creature type" placeholder="e.g. Beast" />
          </div>
        )}
        {!fromClass && (
          <>
            <TextField label="Companion name" />
            <TextAreaField label="Notes" />
          </>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        {canOpenClassSetup ? (
          <Button asChild>
            <Link to={classSetupPath}>Open Class setup</Link>
          </Button>
        ) : (
          !fromClass && (
            <Button type="button" disabled>
              Add to companions
            </Button>
          )
        )}
      </div>
    </section>
  )
}
