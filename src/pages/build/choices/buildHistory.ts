import {
  decodeClassFeatureReference,
  decodeSubclassFeatureReference,
} from '@/lib/5etools/classFeatureIdentity'
import { decodeRaceSpellIdentity } from '@/lib/5etools/raceSpellIdentity'
import { toAbilityName } from '@/lib/calculations/abilityNames'
import { RACE_SIZE_LABELS } from '@/lib/calculations/raceUtils'
import { parseSpellReference } from '@/lib/calculations/spellIdentity'
import { capitalizeLabel, formatProficiencyLabel } from '@/lib/displayLabels'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { CharacterClassEntry, RacialSpellContext } from '@/types/character'
import type {
  CharacterHistory,
  ClassChoiceHistoryValue,
  FeatSetupHistoryChange,
  PendingCharacterHistoryEntry,
  PendingPlayerHistoryEntry,
} from '@/types/characterHistory'

export const historyFilters = [
  ['progression', 'Progression'],
  ['choices', 'Choices'],
  ['spells', 'Spells'],
  ['equipment', 'Equipment'],
] as const

export type HistoryCategory = (typeof historyFilters)[number][0] | 'play' | 'catalog'
export const historyEditors = {
  class: { label: 'Class', path: '/build/class' },
  race: { label: 'Race', path: '/build/race' },
  background: { label: 'Background', path: '/build/background' },
  abilities: { label: 'Ability Scores', path: '/build/ability-scores' },
  feats: { label: 'Feats', path: '/feats' },
  spells: { label: 'Spells', path: '/spells' },
  equipment: { label: 'Equipment', path: '/equipment' },
  overview: { label: 'Overview', path: '/build/overview' },
  combat: { label: 'Combat State', path: '/details/conditions' },
  resources: { label: 'Class Resources', path: '/details/conditions?section=resources' },
} as const
type Editor = keyof typeof historyEditors
type Entry = PendingCharacterHistoryEntry
type CatalogAvailability = NonNullable<ReturnType<typeof catalogAvailability>>
type Change = {
  title: string
  category: HistoryCategory
  editor?: Editor
  before: string
  after: string
  members?: {
    id: string
    reference: CatalogAvailability
    before: string
    after: string
    ownerLabel: string
  }[]
}

const none = 'None'
const ability = (value: string) => capitalizeLabel(toAbilityName(value) ?? value)
const printed = ({ name, source }: { name: string; source?: string }) =>
  source ? `${name} (${source})` : name
const spellRef = (reference: string) => printed(parseSpellReference(reference))
const list = (values: ReadonlyArray<string | null | undefined>) =>
  values.filter(Boolean).join(', ') || none
const named = (values: ReadonlyArray<{ name: string; source?: string }>) =>
  list(values.map(printed))
const labels = (values: readonly string[]) => list(values.map(formatProficiencyLabel))
const visible = (available: boolean) => (available ? 'Available' : 'Unavailable')
const prepared = (value: boolean) => (value ? 'Prepared' : 'Unprepared')
const bonus = (value: number) => (value >= 0 ? `+${value}` : String(value))
const classLevel = (entry: CharacterClassEntry | null) =>
  entry
    ? `${printed(entry)} · Level ${entry.levels}${entry.subclass ? ` · ${printed({ name: entry.subclass, source: entry.subclassSource })}` : ''}`
    : none
const ancestry = (value: RacialSpellContext | null) =>
  value ? list([printed(value.parent), value.child && printed(value.child)]) : none
const adjustment = (value: { label: string; amount: number; mode: string } | null) =>
  value
    ? `${value.label} (${bonus(value.amount)}${value.mode === 'per-level' ? ' per level' : ''})`
    : none
const inventory = (value: { quantity: number; equipped: boolean; attuned: boolean } | null) =>
  value
    ? list([
        `Quantity ${value.quantity}`,
        value.equipped ? 'Equipped' : 'Unequipped',
        value.attuned ? 'Attuned' : undefined,
      ])
    : none
const abilityChoices = (choices: Array<string | null>) =>
  list(choices.map((choice) => (choice ? ability(choice) : 'Unassigned')))
const distribution = (option: number, choices: string) => `Option ${option + 1} · ${choices}`
const racialDistribution = ({
  distribution: option,
  choices,
}: {
  distribution: number
  choices: Array<Array<string | null>>
}) =>
  distribution(
    option,
    list(choices.map((group, index) => `Group ${index + 1}: ${abilityChoices(group)}`)),
  )

function racialSuite(value: string | null) {
  if (!value) return none
  const encoded = decodeRaceSpellIdentity(value, 'racial-suite')?.[1]
  if (typeof encoded === 'string') {
    try {
      const block: unknown = JSON.parse(encoded)
      if (Array.isArray(block)) {
        const [name, castingAbility, , grants] = block
        const spells = Array.isArray(grants)
          ? grants.flatMap((grant: unknown) => {
              if (typeof grant !== 'string') return []
              const payload: unknown = JSON.parse(grant)
              if (!Array.isArray(payload) || typeof payload[0] !== 'string') return []
              const spell = parseSpellReference(payload[0])
              return [
                printed({
                  name: formatProficiencyLabel(spell.name),
                  source: spell.source?.toUpperCase(),
                }),
              ]
            })
          : []
        const label = list([
          typeof name === 'string' && name ? formatProficiencyLabel(name) : undefined,
          typeof castingAbility === 'string' && castingAbility
            ? `Spellcasting: ${ability(castingAbility)}`
            : undefined,
          ...new Set(spells),
        ])
        if (label !== none) return label
      }
    } catch {
      // A saved suite can still be shown without displaying its internal fingerprint.
    }
  }
  return 'Spell suite selected'
}

function featSetup(value: FeatSetupHistoryChange['before']) {
  const selected = value.homebrewSpellSelections?.blocks.find(
    ({ id }) => id === value.homebrewSpellSelections?.activeBlock,
  )
  return list([
    selected && `Spell package: ${selected.label ?? 'Saved package'}`,
    selected?.spellcastingAbility && `Spellcasting: ${ability(selected.spellcastingAbility)}`,
    selected?.abilityScore && `${ability(selected.abilityScore)} +1`,
    selected?.choices.length
      ? `Spells: ${list(selected.choices.flatMap(({ spells }) => spells).map(spellRef))}`
      : undefined,
    value.featVariant,
    value.spellcastingClass && `Spell list: ${value.spellcastingClass}`,
    value.spellcastingAbility && `Spellcasting: ${ability(value.spellcastingAbility)}`,
    value.spells?.length ? `Spells: ${list(value.spells.map(spellRef))}` : undefined,
    value.ritualBookSpells?.length
      ? `Copied rituals: ${list(value.ritualBookSpells.map(spellRef))}`
      : undefined,
    value.skills?.length ? `Skills: ${labels(value.skills)}` : undefined,
    value.languages?.length ? `Languages: ${labels(value.languages)}` : undefined,
    value.tools?.length ? `Tools: ${labels(value.tools)}` : undefined,
    value.weapons?.length ? `Weapons: ${list(value.weapons.map(spellRef))}` : undefined,
    value.weaponMastery && `Mastered weapon: ${spellRef(value.weaponMastery)}`,
    value.abilityScore && `${ability(value.abilityScore)} +1`,
    value.savingThrow && `Saving throw proficiency: ${ability(value.savingThrow)}`,
    value.optionalFeature,
    value.optionalFeatures?.length
      ? `${value.maneuverAbility ? 'Maneuvers' : 'Optional features'}: ${list(value.optionalFeatures.map(spellRef))}`
      : undefined,
    ...(value.optionalFeatureFollowUps ?? []).map(
      ({ parent, choices, copiedRituals, ability: modifier }) =>
        list([
          spellRef(parent),
          ...choices.map(spellRef),
          copiedRituals?.length
            ? `Copied rituals: ${list(copiedRituals.map(spellRef))}`
            : undefined,
          modifier && `Maneuver DC: ${ability(modifier)}`,
        ]),
    ),
    value.maneuverAbility &&
      `Maneuver DC: ${ability(value.maneuverAbility === 'str' ? 'strength' : 'dexterity')}`,
    value.expertiseSkill === null
      ? 'Expertise unassigned'
      : value.expertiseSkill && `Expertise: ${formatProficiencyLabel(value.expertiseSkill)}`,
  ])
}

function classChoice(value: ClassChoiceHistoryValue | null) {
  if (!value) return none
  const enemy = value.favoredEnemy
  return list([
    ...value.selected.map((option) =>
      list([
        printed(option),
        option.invocationCantrip && printed(option.invocationCantrip),
        ...(option.optionalFeatureFollowUp?.choices ?? []).map(spellRef),
        option.optionalFeatureFollowUp?.ability &&
          `Maneuver DC: ${ability(option.optionalFeatureFollowUp.ability)}`,
      ]),
    ),
    enemy?.humanoidsConfirmed ? 'Humanoid choices confirmed' : undefined,
    enemy?.language &&
      (enemy.language.kind === 'spoken' ? enemy.language.name : 'No associated language'),
    value.proficiencyAtGain === undefined
      ? undefined
      : `${formatProficiencyLabel(value.proficiencyAtGain.name)}: ${value.proficiencyAtGain.alreadyProficient ? 'Already proficient' : 'Gained proficiency'}`,
  ])
}

function present(entry: Entry): Change {
  const change = (
    category: HistoryCategory,
    title: string,
    previous: string,
    next: string,
    editor?: Editor,
  ): Change => ({ category, title, before: previous, after: next, editor })

  switch (entry.kind) {
    case 'class-progression': {
      const { before, after } = entry
      const name = (after ?? before)?.name ?? entry.ownerLabel
      const title = !before
        ? `Added ${name} at level ${after?.levels}`
        : !after
          ? `Removed ${name}`
          : before.levels !== after.levels
            ? `${name} ${after.levels < before.levels ? 'dropped to' : 'reached'} level ${after.levels}`
            : `Changed ${name} progression`
      return change('progression', title, classLevel(before), classLevel(after), 'class')
    }
    case 'managed-spell': {
      const { before, after, slot } = entry
      const hasPreparationRequest = slot[1] === 'class-spellbook'
      const title =
        !before && after
          ? `Added ${after.name}`
          : before && !after
            ? `Removed ${before.name}`
            : hasPreparationRequest &&
                after &&
                before &&
                after.name === before.name &&
                after.source === before.source &&
                after.prepared !== before.prepared
              ? `${after.prepared ? 'Requested preparation' : 'Cleared preparation request'} for ${after.name}`
              : 'Changed spell selection'
      const describe = (value: typeof before) =>
        value
          ? list([
              printed(value),
              hasPreparationRequest
                ? value.prepared
                  ? 'Preparation requested'
                  : 'No preparation requested'
                : undefined,
              value.policy === 'ignore-class-list' ? 'Class list restriction ignored' : undefined,
            ])
          : none
      return change('spells', title, describe(before), describe(after), 'spells')
    }
    case 'daily-spell-preparation':
      return change(
        'spells',
        `${prepared(entry.after)} ${printed(entry.spell)}`,
        prepared(entry.before),
        prepared(entry.after),
        'spells',
      )
    case 'bonus-spell':
      return change(
        'spells',
        `${entry.after ? 'Added' : 'Removed'} ${printed(entry.spell)}`,
        entry.before ? 'Known' : none,
        entry.after ? 'Known' : none,
        'spells',
      )
    case 'racial-spell-suite':
      return change(
        'spells',
        'Changed racial spell suite',
        racialSuite(entry.before),
        racialSuite(entry.after),
        'race',
      )
    case 'racial-spell-choice':
      return change(
        'spells',
        'Changed racial spell selection',
        list(entry.before.map(spellRef)),
        list(entry.after.map(spellRef)),
        'race',
      )
    case 'racial-spell-ability':
      return change(
        'spells',
        'Changed racial spellcasting ability',
        entry.before ? ability(entry.before) : none,
        entry.after ? ability(entry.after) : none,
        'race',
      )
    case 'skilled-skills':
      return change(
        'choices',
        `Changed ${printed(entry.feat)} skills`,
        labels(entry.before),
        labels(entry.after),
        'feats',
      )
    case 'language-choice': {
      const owner = entry.owner.type
      return change(
        'choices',
        'Changed languages',
        labels(entry.before),
        labels(entry.after),
        owner === 'race' || owner === 'subrace' ? 'race' : 'background',
      )
    }
    case 'proficiency-choice': {
      const owner = entry.owner.type
      const domains = { skills: 'skill', tools: 'tool', armor: 'armor', weapons: 'weapon' }
      return change(
        'choices',
        `Changed ${domains[entry.domain]} proficiencies`,
        labels(entry.before),
        labels(entry.after),
        owner === 'subrace' ? 'race' : owner,
      )
    }
    case 'origin-race':
      return change(
        'choices',
        'Changed race',
        ancestry(entry.before),
        ancestry(entry.after),
        'race',
      )
    case 'origin-background':
      return change(
        'choices',
        'Changed background',
        entry.before ? printed(entry.before) : none,
        entry.after ? printed(entry.after) : none,
        'background',
      )
    case 'origin-size':
      return change(
        'choices',
        'Changed size',
        entry.before ? RACE_SIZE_LABELS[entry.before] : none,
        entry.after ? RACE_SIZE_LABELS[entry.after] : none,
        'race',
      )
    case 'origin-racial-abilities':
      return change(
        'choices',
        'Changed racial ability bonuses',
        racialDistribution(entry.before),
        racialDistribution(entry.after),
        'race',
      )
    case 'origin-background-abilities':
      return change(
        'choices',
        'Changed background ability bonuses',
        distribution(entry.before.distribution, abilityChoices(entry.before.choices)),
        distribution(entry.after.distribution, abilityChoices(entry.after.choices)),
        'background',
      )
    case 'base-ability-assignment': {
      const describe = (value: typeof entry.before) =>
        value
          ? list([
              value.method && formatProficiencyLabel(value.method.replace(/-/g, ' ')),
              ...Object.entries(value.scores).map(([name, score]) => `${ability(name)} ${score}`),
            ])
          : none
      return change(
        'choices',
        'Changed base ability scores',
        describe(entry.before),
        describe(entry.after),
        'abilities',
      )
    }
    case 'ability-improvement': {
      const describe = (value: typeof entry.before) =>
        list(
          Object.entries(value ?? {}).map(([name, amount]) => `${ability(name)} ${bonus(amount)}`),
        )
      return change(
        'choices',
        `Changed level ${entry.slot.level} ability score improvement`,
        describe(entry.before),
        describe(entry.after),
        'abilities',
      )
    }
    case 'feat-selection':
      return change(
        'choices',
        !entry.before.length && entry.after.length === 1
          ? `Selected ${printed(entry.after[0])}`
          : !entry.after.length && entry.before.length === 1
            ? `Removed ${printed(entry.before[0])}`
            : 'Changed feats',
        named(entry.before),
        named(entry.after),
        'feats',
      )
    case 'feat-setup':
      return change(
        'choices',
        `Configured ${printed(entry.feat)}`,
        featSetup(entry.before),
        featSetup(entry.after),
        'feats',
      )
    case 'class-choice':
      return change(
        'choices',
        `Changed ${entry.choiceLabel} at level ${entry.level}`,
        classChoice(entry.before),
        classChoice(entry.after),
        'class',
      )
    case 'class-feature-adoption': {
      const [kind, ...parts] = entry.target.split('|')
      const target =
        kind === 'subclass-feature'
          ? decodeSubclassFeatureReference(parts.join('|'))
          : decodeClassFeatureReference(parts.join('|'))
      const name = target.name
        ? printed({
            name: formatProficiencyLabel(target.name),
            source: target.source?.toUpperCase(),
          })
        : 'optional class feature'
      return change(
        'choices',
        `${entry.after ? 'Adopted' : 'Removed'} ${name}`,
        entry.before ? 'Adopted' : none,
        entry.after ? 'Adopted' : none,
        'class',
      )
    }
    case 'mystic-discipline-replacement': {
      const describe = (value: typeof entry.before) =>
        value ? `${printed(value.from)} with ${printed(value.to)}` : none
      return change(
        'choices',
        'Changed discipline replacement',
        describe(entry.before),
        describe(entry.after),
        'class',
      )
    }
    case 'starting-package':
      return change(
        'equipment',
        'Changed starting equipment',
        entry.before ? `Option ${entry.before}` : none,
        entry.after ? `Option ${entry.after}` : none,
        entry.owner.role,
      )
    case 'starting-items':
      return change(
        'equipment',
        'Changed starting items',
        named(entry.before),
        named(entry.after),
        entry.owner.role,
      )
    case 'equipment-item':
      return change(
        'equipment',
        `${!entry.before ? 'Added' : !entry.after ? 'Removed' : 'Updated'} ${printed(entry.item)}`,
        inventory(entry.before),
        inventory(entry.after),
        'equipment',
      )
    case 'equipment-currency':
      return change(
        'equipment',
        'Changed wallet',
        `${entry.before} ${entry.denomination}`,
        `${entry.after} ${entry.denomination}`,
        'equipment',
      )
    case 'hit-points': {
      const describe = (value: typeof entry.before) =>
        value.initialized
          ? `${value.current} HP · ${value.temporary} temporary HP`
          : 'Uninitialized'
      return change(
        'play',
        'Changed hit points',
        describe(entry.before),
        describe(entry.after),
        'overview',
      )
    }
    case 'hit-point-limit':
      return change(
        'play',
        'Changed maximum hit points',
        String(entry.before ?? 'Calculated'),
        String(entry.after ?? 'Calculated'),
        'overview',
      )
    case 'hit-point-adjustment':
      return change(
        'play',
        'Changed hit point adjustment',
        adjustment(entry.before),
        adjustment(entry.after),
        'overview',
      )
    case 'hit-point-die': {
      const describe = (value: typeof entry.before) =>
        value ? `d${value.hitDie}: ${value.dieResult} (${value.method})` : none
      return change(
        'play',
        `Changed hit point gain at level ${entry.level}`,
        describe(entry.before),
        describe(entry.after),
        'overview',
      )
    }
    case 'hit-dice-used':
      return change(
        'play',
        'Changed Hit Dice used',
        `${entry.before} used`,
        `${entry.after} used`,
        'combat',
      )
    case 'class-resource':
      return change(
        'play',
        `Changed ${entry.ownerLabel} uses`,
        `${entry.before} remaining`,
        `${entry.after} remaining`,
        'resources',
      )
    case 'quick-ritual':
      return change(
        'play',
        entry.after ? 'Used Quick Ritual' : 'Restored Quick Ritual',
        entry.before ? 'Used' : 'Available',
        entry.spell ? `Used on ${spellRef(entry.spell)}` : 'Available',
        'spells',
      )
    case 'catalog-spell-status': {
      const showsPreparation =
        entry.slot[1] === 'class-spellbook' || entry.before.prepared || entry.after.prepared
      const describe = (value: typeof entry.before) => {
        const availability = visible(value.available)
        return value.available && showsPreparation
          ? `${availability} · ${prepared(value.prepared)}`
          : availability
      }
      const title =
        entry.before.available === entry.after.available
          ? `Changed preparation for ${printed(entry.after)}`
          : `${printed(entry.after)} became ${visible(entry.after.available).toLowerCase()}`
      return change('catalog', title, describe(entry.before), describe(entry.after), 'spells')
    }
    case 'catalog-daily-preparation-status':
      return change(
        'catalog',
        `Changed preparation availability for ${printed(entry.spell)}`,
        entry.before ? 'Active preparation' : 'Inactive preparation',
        entry.after ? 'Active preparation' : 'Inactive preparation',
        'spells',
      )
    case 'catalog-reference-status':
      return change(
        'catalog',
        `${printed(entry.reference)}${entry.reference.parent ? ` · ${printed(entry.reference.parent)}` : ''} became ${visible(entry.after).toLowerCase()}`,
        visible(entry.before),
        visible(entry.after),
      )
    case 'catalog-proficiency': {
      const domains = {
        armor: 'armor proficiency',
        weapons: 'weapon proficiency',
        tools: 'tool proficiency',
        skills: 'skill proficiency',
        expertise: 'expertise',
        languages: 'language grant',
        savingThrows: 'saving throw proficiency',
      }
      return change(
        'catalog',
        `Changed ${domains[entry.domain]} for ${formatProficiencyLabel(entry.name)}`,
        entry.before ? 'Granted' : none,
        entry.after ? 'Granted' : none,
      )
    }
    case 'catalog-ability':
      return change(
        'catalog',
        `Changed ${ability(entry.ability)}`,
        String(entry.before),
        String(entry.after),
        'abilities',
      )
    case 'catalog-initiative':
      return change(
        'catalog',
        'Changed initiative',
        bonus(entry.before),
        bonus(entry.after),
        'overview',
      )
    case 'catalog-movement':
      return change(
        'catalog',
        `Changed ${entry.mode} speed`,
        entry.before === null ? none : `${entry.before} ft.`,
        entry.after === null ? none : `${entry.after} ft.`,
        'overview',
      )
    case 'catalog-sense': {
      const describe = (value: typeof entry.before) =>
        value === true ? 'Granted' : value === null ? none : `${value} ft.`
      return change(
        'catalog',
        `Changed ${entry.sense}`,
        describe(entry.before),
        describe(entry.after),
      )
    }
  }
}

function historyRow(entry: Entry, unsaved: boolean) {
  const { id, ownerLabel, at } = entry
  return { id: id.toLowerCase(), ownerLabel, at, unsaved, ...present(entry) }
}

const catalogTypeLabels = {
  background: 'backgrounds',
  class: 'classes',
  feat: 'feats',
  race: 'races',
  spell: 'spells',
  subclass: 'subclasses',
  subrace: 'subraces',
}

function catalogAvailability(entry: Entry) {
  if (entry.kind === 'catalog-reference-status') {
    if (entry.before === entry.after) return undefined
    const { kind, name, source, parent } = entry.reference
    return { kind, name, source, parent, available: entry.after }
  }
  if (entry.kind === 'catalog-spell-status' && entry.before.available !== entry.after.available) {
    const { name, source, available } = entry.after
    return { kind: 'spell' as const, name, source, parent: undefined, available }
  }
}

function savedHistoryRows(saved: readonly CharacterHistory['entries'][number][]) {
  const groups = new Map<string, { row: ReturnType<typeof historyRow>; identities: Set<string> }>()
  return [...saved]
    .sort((left, right) => right.order - left.order)
    .flatMap((entry) => {
      const row = historyRow(entry, false)
      const subject = catalogAvailability(entry)
      if (!subject || entry.actor !== 'catalog') return [row]
      const { kind, name, source, parent, available } = subject
      const key = JSON.stringify([
        entry.operationId.toLowerCase(),
        entry.catalogBefore,
        entry.catalogAfter,
        kind,
        normalizeOwnerIdentity(source),
        available,
      ])
      const identity = JSON.stringify(
        [name, parent?.name, parent?.source].map(normalizeOwnerIdentity),
      )
      const group = groups.get(key)
      const member = {
        id: row.id,
        reference: subject,
        before: row.before,
        after: row.after,
        ownerLabel: row.ownerLabel,
      }
      if (!group) {
        row.members = [member]
        groups.set(key, { row, identities: new Set([identity]) })
        return [row]
      }
      group.identities.add(identity)
      group.row.members?.push(member)
      if (group.identities.size > 1) {
        group.row.title = `${group.identities.size} ${catalogTypeLabels[kind]} (${source.trim()}) became ${visible(available).toLowerCase()}`
      }
      return []
    })
}

export function buildHistoryRows(
  saved: readonly CharacterHistory['entries'][number][],
  draft: readonly PendingPlayerHistoryEntry[] = [],
) {
  const seen = new Set(saved.map(({ id }) => id.toLowerCase()))
  const pending = draft.filter(({ id }) => {
    const key = id.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return [...pending.reverse().map((entry) => historyRow(entry, true)), ...savedHistoryRows(saved)]
}
