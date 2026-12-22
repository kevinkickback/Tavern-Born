import { CreatureStatBlock } from '@/components/creature/CreatureStatBlock'
import { GameContent } from '@/components/editor/GameContent'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { useRawRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { getItemRulesEntries } from '@/lib/5etools/itemTypeEntries'
import {
  formatCastingTime,
  formatDuration,
  formatRange,
  formatSpellSchool,
} from '@/lib/calculations/spellUtils'
import type { CompendiumEntry } from '@/lib/compendiumEntries'
import type { Class5e, Item5e } from '@/types/5etools'

interface CompendiumEntryDetailsProps {
  selectedEntry: CompendiumEntry
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const asStringArray = (value: unknown): string[] =>
  asArray(value).filter((item): item is string => typeof item === 'string')

const formatAbbrList = (items: string[]) => items.map((item) => item.toUpperCase()).join(', ')

function getSkillsChooseText(value: unknown): string {
  const choose = isRecord(value) && isRecord(value.choose) ? value.choose : null
  const from = choose ? asStringArray(choose.from) : []
  const count = choose && typeof choose.count === 'number' ? choose.count : null

  if (!from.length) return ''

  return count != null
    ? `Choose ${count} from ${from.map((s) => s.toUpperCase()).join(', ')}`
    : from.map((s) => s.toUpperCase()).join(', ')
}

function getMulticlassRequirementsText(value: unknown): string {
  if (!isRecord(value)) return ''

  const formatRequirement = (req: Record<string, unknown>): string =>
    Object.entries(req)
      .map(([ability, score]) => `${ability.toUpperCase()} ${String(score)}`)
      .join(', ')

  if (Array.isArray(value.or)) {
    const options = value.or
      .filter(isRecord)
      .map((option) => formatRequirement(option))
      .filter(Boolean)

    return options.join(' or ')
  }

  return formatRequirement(value)
}

function getClassRenderableEntries(data: Class5e): unknown[] {
  const traits: string[] = []
  const hd = isRecord(data.hd) ? data.hd : null

  if (hd && typeof hd.faces === 'number') {
    const count = typeof hd.number === 'number' ? hd.number : 1
    traits.push(`{@b Hit Dice:} ${count}d${hd.faces}`)
  }

  const savingThrows = asStringArray(data.proficiency)
  if (savingThrows.length) {
    traits.push(`{@b Saving Throw Proficiencies:} ${formatAbbrList(savingThrows)}`)
  }

  if (typeof data.spellcastingAbility === 'string') {
    traits.push(`{@b Spellcasting Ability:} ${data.spellcastingAbility.toUpperCase()}`)
  }

  const startingProficiencies = isRecord(data.startingProficiencies)
    ? data.startingProficiencies
    : null
  if (startingProficiencies) {
    const armor = asStringArray(startingProficiencies.armor)
    const weapons = asStringArray(startingProficiencies.weapons)
    const tools = asStringArray(startingProficiencies.tools)
    const skills = getSkillsChooseText(startingProficiencies.skills)

    if (armor.length) traits.push(`{@b Armor Training:} ${armor.join(', ')}`)
    if (weapons.length) traits.push(`{@b Weapon Proficiencies:} ${weapons.join(', ')}`)
    if (tools.length) traits.push(`{@b Tool Proficiencies:} ${tools.join(', ')}`)
    if (skills) traits.push(`{@b Skill Proficiencies:} ${skills}`)
  }

  const multiclassing = isRecord(data.multiclassing) ? data.multiclassing : null
  if (multiclassing) {
    const requirements = getMulticlassRequirementsText(multiclassing.requirements)
    if (requirements) {
      traits.push(`{@b Multiclassing Prerequisites:} ${requirements}`)
    }

    const profsGained = isRecord(multiclassing.proficienciesGained)
      ? multiclassing.proficienciesGained
      : null

    if (profsGained) {
      const armor = asStringArray(profsGained.armor)
      const weapons = asStringArray(profsGained.weapons)
      const tools = asStringArray(profsGained.tools)
      const skills = getSkillsChooseText(profsGained.skills)

      if (armor.length) traits.push(`{@b Multiclass Armor Training:} ${armor.join(', ')}`)
      if (weapons.length) traits.push(`{@b Multiclass Weapon Proficiencies:} ${weapons.join(', ')}`)
      if (tools.length) traits.push(`{@b Multiclass Tool Proficiencies:} ${tools.join(', ')}`)
      if (skills) traits.push(`{@b Multiclass Skill Proficiencies:} ${skills}`)
    }
  }

  const classFluffSections = asArray(data.classFluffSections)
    .filter(isRecord)
    .map((section) => ({
      type: 'entries',
      name: String(section.name ?? ''),
      entries: asArray(section.entries),
    }))

  const fluffEntries = asArray(data.fluffEntries)

  const startingEquipment = isRecord(data.startingEquipment) ? data.startingEquipment : null
  const startingEquipmentEntries =
    startingEquipment && Array.isArray(startingEquipment.entries)
      ? startingEquipment.entries
      : startingEquipment && Array.isArray(startingEquipment.default)
        ? startingEquipment.default
        : []

  const entryList = asArray(data.entries)

  return [
    ...classFluffSections,
    ...(fluffEntries.length
      ? [
          {
            type: 'entries',
            name: 'Overview',
            entries: fluffEntries,
          },
        ]
      : []),
    ...(traits.length
      ? [
          {
            type: 'entries',
            name: 'Core Traits',
            entries: traits,
          },
        ]
      : []),
    ...(startingEquipmentEntries.length
      ? [
          {
            type: 'entries',
            name: 'Starting Equipment',
            entries: startingEquipmentEntries,
          },
        ]
      : []),
    ...entryList,
  ]
}

function getRenderableEntries(selectedEntry: CompendiumEntry): unknown[] {
  if (
    selectedEntry.type === 'Homebrew Reference' ||
    selectedEntry.type === 'Unearthed Arcana Reference'
  )
    return selectedEntry.data.entries
  if (selectedEntry.type === 'Item')
    return getItemRulesEntries(selectedEntry.data as unknown as Item5e)
  const entryList = asArray(selectedEntry.data.entries as unknown)
  if (selectedEntry.type === 'Spell') {
    const flavor = asArray(selectedEntry.data.fluff?.entries)
    const spellEntries = [
      ...entryList,
      ...asArray(selectedEntry.data.entriesHigherLevel),
      ...(flavor.length ? [{ type: 'entries', name: 'Flavor text', entries: flavor }] : []),
    ]
    if (spellEntries.length) return spellEntries
  }
  if (entryList.length) return entryList

  const additionalEntries = asArray(selectedEntry.data.additionalEntries as unknown)
  if (additionalEntries.length) return additionalEntries

  if (selectedEntry.type === 'Class') {
    return getClassRenderableEntries(selectedEntry.data)
  }

  const fluffEntries = asArray(selectedEntry.data.fluffEntries as unknown)
  if (fluffEntries.length) return fluffEntries

  const classFluffSections = asArray(selectedEntry.data.classFluffSections as unknown)
    .filter(isRecord)
    .map((section) => ({
      type: 'entries',
      name: String(section.name ?? ''),
      entries: asArray(section.entries),
    }))

  if (classFluffSections.length) return classFluffSections

  const organizationDescription =
    selectedEntry.type === 'Organization' && typeof selectedEntry.data.description === 'string'
      ? selectedEntry.data.description.trim()
      : ''
  return organizationDescription ? [organizationDescription] : []
}

export function CompendiumEntryDetails({ selectedEntry }: CompendiumEntryDetailsProps) {
  const recursiveLookup = useRawRecursiveLookup()
  const entryList = getRenderableEntries(selectedEntry)
  const spell = selectedEntry.type === 'Spell' ? selectedEntry.data : null

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl font-display font-bold mb-2">{selectedEntry.name}</h2>
        <div className="flex gap-2 mb-4">
          <Badge>{selectedEntry.type}</Badge>
          <Badge variant="outline">{selectedEntry.source}</Badge>
        </div>
        {selectedEntry.context && (
          <p className="text-sm text-muted-foreground">{selectedEntry.context}</p>
        )}
        {(selectedEntry.type === 'Homebrew Reference' ||
          selectedEntry.type === 'Unearthed Arcana Reference') && (
          <p className="mt-2 text-sm text-muted-foreground">
            Rules text for reference. Some details may be omitted. This entry is unavailable for
            character selection.
          </p>
        )}
      </div>

      <Separator />

      <div className="space-y-3">
        {spell && (
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm p-4 bg-muted/50 rounded-lg">
            <div>
              <span className="text-muted-foreground">Level: </span>
              <span className="font-medium">
                {spell.level === 0 ? 'Cantrip' : `Level ${spell.level ?? '?'}`}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground">School: </span>
              <span className="font-medium">{formatSpellSchool(spell)}</span>
            </div>
            {!!spell.time?.length && (
              <div>
                <span className="text-muted-foreground">Casting Time: </span>
                <span className="font-medium">
                  {formatCastingTime(spell.time, { showCondition: true })}
                </span>
              </div>
            )}
            {spell.range && (
              <div>
                <span className="text-muted-foreground">Range: </span>
                <span className="font-medium">
                  {formatRange(spell.range, { showAreaDistance: true })}
                </span>
              </div>
            )}
            {!!spell.duration?.length && (
              <div>
                <span className="text-muted-foreground">Duration: </span>
                <span className="font-medium">{formatDuration(spell.duration)}</span>
              </div>
            )}
          </div>
        )}

        {selectedEntry.type === 'Creature' ? (
          <CreatureStatBlock
            creature={selectedEntry.data}
            renderRule={(entry, className) => (
              <GameContent entry={entry} className={className} recursiveLookup={recursiveLookup} />
            )}
          />
        ) : entryList.length > 0 ? (
          entryList.map((entry, idx) => {
            const entryKey = typeof entry === 'string' ? `${idx}:${entry}` : `${idx}`

            return (
              <GameContent
                key={`${selectedEntry.name}|${selectedEntry.source}|${entryKey}`}
                entry={entry}
                recursiveLookup={
                  selectedEntry.type === 'Homebrew Reference' ||
                  selectedEntry.type === 'Unearthed Arcana Reference'
                    ? undefined
                    : recursiveLookup
                }
                className="text-sm leading-relaxed [&_ul]:list-disc [&_ul]:ml-4 [&_li]:my-1 [&_p]:my-2 [&_strong]:font-semibold [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-border [&_th]:p-2 [&_th]:bg-muted [&_td]:border [&_td]:border-border [&_td]:p-2"
              />
            )
          })
        ) : (
          <p className="text-sm text-muted-foreground italic">
            No description available for this entry.
          </p>
        )}
      </div>
    </div>
  )
}
