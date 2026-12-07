import { ABILITY_NAMES } from '@/lib/calculations/abilityScores'
import { getHitDiceUsedTotal } from '@/lib/calculations/hitDice'
import { ALL_SKILLS, getSkillAbility } from '@/lib/calculations/skillNames'
import { BEYOND_SPELL_ROW_COUNT } from './beyondSpellFields'
import { formatActionEntry } from './characterSheetMapping2014'
import { getOfficial2014SpellPages } from './characterSheetMapping2014Official'
import {
  type CharacterSheetSpellRow,
  type CharacterSheetViewModel,
  formatViewModelModifier,
} from './characterSheetViewModel'
import { formatSheetResource } from './classResourceSheetRules'
import type { CharacterSheetFieldMap } from './types'

const header = (label: string) => `=== ${label.toUpperCase()} ===`
const section = (label: string, value: string) => (value.trim() ? `${header(label)}\n${value}` : '')
const abilityLabel = (ability: string) => ability[0].toUpperCase() + ability.slice(1)
const skillFields: Record<string, string> = {
  'animal handling': 'Animal',
  'sleight of hand': 'SleightofHand',
}
const labels = [
  'CharacterName',
  'CLASS  LEVEL',
  'PLAYER NAME',
  'RACE',
  'BACKGROUND',
  'EXPERIENCE POINTS',
]
const weaponNames = [
  'Wpn Name',
  'Wpn Name 2',
  'Wpn Name 3',
  'Wpn Name 4',
  'Wpn Name 5',
  'Wpn Name 6',
]
const castingTimeUnits: Record<string, string> = {
  action: 'A',
  'bonus action': 'BA',
  reaction: 'R',
  round: 'rnd',
  minute: 'm',
  hour: 'h',
  day: 'd',
}

function compactCastingTime(value: string) {
  if (/^ritual(?: only)?$/iu.test(value)) return 'Rit.'
  const time = /^(?:(\d+) )?(action|bonus action|reaction|round|minute|hour|day)s?$/iu.exec(value)
  return time ? `${time[1] ?? '1'}${castingTimeUnits[time[2].toLowerCase()]}` : value
}

function identity(vm: CharacterSheetViewModel, suffix = '') {
  const { character } = vm
  const values = [
    character.name,
    vm.classLevelSummary,
    character.details.playerName ?? '',
    vm.raceSummary,
    character.background ?? '',
    String(character.experiencePoints),
  ]
  return Object.fromEntries(labels.map((name, index) => [name + suffix, values[index]]))
}

function mapBeyondCombat(vm: CharacterSheetViewModel): CharacterSheetFieldMap {
  const { character } = vm
  const byTiming = (kind: 'action' | 'bonus-action' | 'reaction' | 'special') =>
    vm.actions
      .filter((action) => action.kind === kind && action.active)
      .map((action) => formatActionEntry(action, true))
      .join('\n\n')
  const textFields: Record<string, string> = {
    ...identity(vm),
    Init: formatViewModelModifier(vm.initiativeModifier),
    AC: String(vm.effectiveArmorClass),
    ProfBonus: formatViewModelModifier(vm.proficiencyBonus),
    Speed: vm.movementSummary,
    MaxHP: String(vm.maxHP),
    CurrentHP: String(character.hitPoints.current),
    TempHP: String(character.hitPoints.temporary),
    Total: vm.hitDiceRows
      .filter(({ die }) => die)
      .map(({ level, die }) => `${level}${die}`)
      .join(' + '),
    HD: `${getHitDiceUsedTotal(character.hitDiceUsed)} used`,
    AdditionalSenses: vm.visionSummary,
    Defenses: vm.defensiveTraits.join('\n'),
    ProficienciesLang: [
      section('Armor', character.proficiencies.armor.join(', ')),
      section('Weapons', character.proficiencies.weapons.join(', ')),
      section('Tools', vm.toolProficiencies.join(', ')),
      section('Languages', vm.languagesSummary),
    ]
      .filter(Boolean)
      .join('\n\n'),
    Actions1: [
      section('Actions', byTiming('action')),
      section('Bonus Actions', byTiming('bonus-action')),
    ]
      .filter(Boolean)
      .join('\n\n'),
    Actions2: [section('Reactions', byTiming('reaction')), section('Special', byTiming('special'))]
      .filter(Boolean)
      .join('\n\n'),
  }
  const checkboxFields: Record<string, boolean> = { Inspiration: !!character.inspiration }
  for (const [index, skill] of ['perception', 'insight', 'investigation'].entries()) {
    const ability = getSkillAbility(skill)
    textFields[`Passive${index + 1}`] = String(
      10 + (vm.skillByName.get(skill)?.modifier ?? (ability ? vm.abilityModifiers[ability] : 0)),
    )
  }
  for (const ability of ABILITY_NAMES) {
    const short = ability.slice(0, 3)
    const save = vm.savingThrowByAbility.get(ability)
    textFields[short.toUpperCase()] = String(vm.effectiveAbilityScores[ability])
    textFields[ability === 'charisma' ? 'CHamod' : short.toUpperCase() + 'mod'] =
      formatViewModelModifier(vm.abilityModifiers[ability])
    textFields[`ST ${abilityLabel(ability)}`] = formatViewModelModifier(save?.modifier ?? 0)
    textFields[`${abilityLabel(short)}Prof`] = save?.proficient ? 'X' : ''
  }
  for (const skill of ALL_SKILLS) {
    const row = vm.skillByName.get(skill)
    const field = skillFields[skill] ?? abilityLabel(skill)
    textFields[field] = formatViewModelModifier(row?.modifier ?? 0)
    const proficiency =
      skill === 'animal handling'
        ? 'AnimalHandling'
        : skill === 'sleight of hand'
          ? 'SleightOfHand'
          : field
    const expertise = character.proficiencies.expertise.some(
      (name) => name.trim().toLowerCase() === skill,
    )
    textFields[proficiency + 'Prof'] = expertise ? 'E' : row?.proficient ? 'X' : ''
  }
  for (let index = 0; index < 3; index++) {
    checkboxFields[`Check Box ${12 + index}`] = (character.deathSaves?.successes ?? 0) > index
    checkboxFields[`Check Box ${15 + index}`] = (character.deathSaves?.failures ?? 0) > index
  }
  for (const [index, row] of vm.weaponRows.slice(0, weaponNames.length).entries()) {
    textFields[weaponNames[index]] = row.name
    textFields[`Wpn${index + 1} AtkBonus`] = row.attackBonus
    textFields[`Wpn${index + 1} Damage`] = [row.damage, row.damageType].filter(Boolean).join(' ')
    textFields[`Wpn Notes ${index + 1}`] = row.notes
  }
  return { textFields, checkboxFields }
}

function mapBeyondFeatures(vm: CharacterSheetViewModel): CharacterSheetFieldMap {
  const resources = vm.classResourceRows
    .map((row) => formatSheetResource(row, vm.classResourceRows, true))
    .join('\n')
  const paragraphs = [
    section(
      'Class features',
      [resources, vm.classFeaturesSummary2014].filter(Boolean).join('\n\n'),
    ),
    section(
      vm.character.originSystem === '2014' ? 'Racial traits' : 'Species traits',
      vm.racialTraitsSummary,
    ),
    section(
      'Background',
      [vm.backgroundFeature.name, vm.backgroundFeature.description].filter(Boolean).join('\n'),
    ),
    section('Feats', vm.featsSummary),
  ]
    .filter(Boolean)
    .join('\n\n')
    .split(/\n\n+/)
  const columns: string[][] = [[], [], []]
  let column = 0
  let remaining = paragraphs.reduce((size, paragraph) => size + paragraph.length, 0)
  let target = remaining / columns.length
  let size = 0
  for (const paragraph of paragraphs) {
    if (column < columns.length - 1 && size > 0 && size + paragraph.length / 2 > target) {
      column++
      target = remaining / (columns.length - column)
      size = 0
    }
    columns[column].push(paragraph)
    remaining -= paragraph.length
    size += paragraph.length
  }
  const textFields = {
    ...identity(vm, '2'),
    ...Object.fromEntries(
      columns.map((value, index) => [`FeaturesTraits${index + 1}`, value.join('\n\n')]),
    ),
    ...Object.fromEntries(
      (['cp', 'sp', 'ep', 'gp', 'pp'] as const).map((coin) => [
        coin.toUpperCase(),
        String(vm.character.currency?.[coin] ?? 0),
      ]),
    ),
    'Weight Carried': `${vm.carriedWeight} lb.`,
    Encumbered: `${vm.carryingCapacity} lb.`,
    PushDragLift: `${vm.carryingCapacity * 2} lb.`,
  } as Record<string, string>
  const equipment = vm.equipmentForSheet ?? vm.character.equipment
  for (const [index, item] of equipment.slice(0, 26).entries()) {
    textFields[`Eq Name${index}`] = item.name
    textFields[`Eq Qty${index}`] = String(item.quantity)
    textFields[`Eq Weight${index}`] =
      item.weight == null ? '' : `${item.weight * item.quantity} lb.`
  }
  for (const [index, item] of vm.magicItems
    .filter(({ attuned }) => attuned)
    .slice(0, 3)
    .entries()) {
    const number = index + 1
    textFields[`Attuned Name${number}`] = item.name
    textFields[`Attuned Qty${number}`] = String(item.quantity)
    textFields[number === 3 ? 'AttunedWeight3' : `Attuned Weight${number}`] =
      item.weight == null ? '' : `${item.weight * item.quantity} lb.`
  }
  return { textFields, checkboxFields: {} }
}

function mapBeyondProfile(vm: CharacterSheetViewModel): CharacterSheetFieldMap {
  const { character, sizeSummary } = vm
  const { details } = character
  return {
    textFields: {
      CharacterName4: character.name,
      GENDER: details.gender ?? '',
      AGE: String(details.age ?? ''),
      SIZE: sizeSummary,
      HEIGHT: details.height ?? '',
      WEIGHT: details.weight ?? '',
      ALIGNMENT: details.alignment ?? '',
      FAITH: details.faith ?? '',
      SKIN: details.skin ?? '',
      EYES: details.eyes ?? '',
      HAIR: details.hair ?? '',
      Appearance: vm.appearanceSummary,
      AlliesOrganizations: [
        vm.customOrganizationName,
        vm.organizationDetailsSummary,
        vm.alliesAndOrganizationsSummary,
      ]
        .filter(Boolean)
        .join('\n\n'),
      PersonalityTraits: details.personalityTraits ?? details.personality ?? '',
      Ideals: details.ideals ?? '',
      Bonds: details.bonds ?? '',
      Flaws: details.flaws ?? '',
      Backstory: vm.backstorySummary.replace(/^Backstory: /u, ''),
    },
    checkboxFields: {},
  }
}

export function mapBeyondMain(vm: CharacterSheetViewModel): CharacterSheetFieldMap {
  const combat = mapBeyondCombat(vm)
  return {
    checkboxFields: combat.checkboxFields,
    textFields: {
      ...combat.textFields,
      ...mapBeyondFeatures(vm).textFields,
      ...mapBeyondProfile(vm).textFields,
    },
  }
}

function spellResolution(
  spell: CharacterSheetSpellRow,
  owners: NonNullable<CharacterSheetSpellRow['castingOwners']>,
  casters: ReadonlyMap<string, CharacterSheetViewModel['spellcastingSources'][number]>,
) {
  const savingThrows = spell.savingThrows?.join('/') ?? ''
  if (!savingThrows && !spell.requiresAttackRoll) return { value: '', notes: '' }
  const rolls = owners.map(({ name, profileId }) => {
    const caster = profileId ? casters.get(profileId) : undefined
    const value = savingThrows
      ? caster?.spellSaveDC == null
        ? ''
        : `${savingThrows} ${caster.spellSaveDC}`
      : caster?.spellAttackBonus == null
        ? ''
        : formatViewModelModifier(caster.spellAttackBonus)
    return { name, value }
  })
  const possible = [...new Set(rolls.map(({ value }) => value))]
  if (possible.length === 1 && possible[0]) return { value: possible[0], notes: '' }
  return {
    value: savingThrows || 'Attack',
    notes: [
      ...new Set(rolls.flatMap(({ name, value }) => (value ? [`${name}: ${value}`] : []))),
    ].join(', '),
  }
}

export function mapBeyondSpellPages(vm: CharacterSheetViewModel): CharacterSheetFieldMap[] {
  const casters = new Map(vm.spellcastingSources.map((caster) => [caster.profileId, caster]))
  return getOfficial2014SpellPages(vm).flatMap(({ detail, slotDetail, spellRows }) => {
    const pact = slotDetail?.classDetail?.casterProgression === 'pact'
    const slots = pact ? vm.spellSlots.mergedPactWithUsage : vm.spellSlots.mergedSharedWithUsage
    const hasSlots = vm.combinedSpellLayout || slotDetail?.sourceType === 'class'
    const summary = {
      spellCastingClass0: detail ? detail.sourceName + (pact ? ' (Pact Magic)' : '') : '',
      spellCastingAbility0: detail?.spellcastingAbility?.slice(0, 3).toUpperCase() ?? '',
      spellSaveDC0: detail?.spellSaveDC == null ? '' : String(detail.spellSaveDC),
      spellAtkBonus0:
        detail?.spellAttackBonus == null ? '' : formatViewModelModifier(detail.spellAttackBonus),
    }
    const pages: CharacterSheetFieldMap[] = []
    let row = 0
    let textFields = { ...summary } as Record<string, string>
    const flush = () => {
      pages.push({ textFields, checkboxFields: {} })
      textFields = { ...summary }
      row = 0
    }
    for (let level = 0; level <= 9; level++) {
      const rows = spellRows.filter((spell) => spell.level === (level === 0 ? 'C' : String(level)))
      const slot = level > 0 && hasSlots ? slots[level] : undefined
      if (!rows.length && !slot?.max) continue
      const title = level === 0 ? 'Cantrips' : `Level ${level}`
      const heading = (continued = false) => {
        textFields[`spellName${row}`] = header(continued ? `${title} (continued)` : title)
        textFields[`spellSource${row}`] = slot?.max ? `${slot.used}/${slot.max} slots expended` : ''
        row++
      }
      if (row + (rows.length ? 2 : 1) > BEYOND_SPELL_ROW_COUNT) flush()
      heading()
      for (const spell of rows) {
        if (row === BEYOND_SPELL_ROW_COUNT) {
          flush()
          heading(true)
        }
        textFields[`spellPrepared${row}`] = spell.prepared ? 'X' : ''
        textFields[`spellName${row}`] = spell.name + (spell.ritual ? ' [R]' : '')
        const owners = spell.castingOwners ?? []
        const pageOwners =
          !vm.combinedSpellLayout && detail
            ? owners.filter(({ profileId }) => profileId === detail.profileId)
            : []
        const spellOwners = pageOwners.length ? pageOwners : owners
        const resolution = spellResolution(spell, spellOwners, casters)
        textFields[`spellSource${row}`] = [
          ...new Set(spellOwners.map(({ name }) => name).filter(Boolean)),
        ].join(', ')
        textFields[`spellSaveHit${row}`] = resolution.value
        const material = /(?:^|,\s*)M \(([\s\S]+)\)$/u.exec(spell.components)
        textFields[`spellCastingTime${row}`] = compactCastingTime(spell.castingTime)
        textFields[`spellRange${row}`] = spell.range
        textFields[`spellComponents${row}`] = spell.components
          .replace(/ \([\s\S]+\)$/u, '')
          .replace(/,\s+/gu, ',')
        textFields[`spellDuration${row}`] = spell.duration
          .replace(/^Concentration, /u, '')
          .replace(/\bInstantaneous\b/u, 'Instant')
        textFields[`spellPage${row}`] = spell.pageReference ?? ''
        textFields[`spellNotes${row}`] = [
          spell.concentration ? 'Concentration' : '',
          spell.castOnly && !spell.prepared ? 'Feature casting' : '',
          resolution.notes,
          material ? `M: ${material[1]}` : '',
          spell.castingNote,
        ]
          .filter(Boolean)
          .join('; ')
        row++
      }
    }
    if (row || !pages.length) flush()
    return pages
  })
}
