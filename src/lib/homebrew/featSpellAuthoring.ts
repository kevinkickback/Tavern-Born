import { getScheduledFeatSpellParagraphs } from '@/lib/5etools/homebrewFeatSpellSchedules'
import { getHomebrewFeatSpellDeclarations } from '@/lib/5etools/homebrewFeatSpells'
import { asArray, asObject } from '@/lib/5etools/parsers/shared'
import { SPELL_SCHOOL_LABEL_FALLBACKS } from '@/lib/5etools/rulesetMetadata'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { Feat5e } from '@/types/5etools'
import {
  type FeatSpellScheduleRow,
  readFeatSpellSchedule,
  writeFeatSpellSchedule,
} from './featSpellScheduleAuthoring'

export interface FeatSpellDraft {
  name?: string
  kind: 'fixed' | 'linked' | 'scheduled'
  rows?: FeatSpellScheduleRow[]
  scheduleLinked?: true
  reference: string
  prepared: boolean
  abilities: string[]
  schools: string[]
}
const titles: Record<string, string> = { int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' }

function spellSection(draft: FeatSpellDraft) {
  if (draft.kind === 'scheduled') {
    let entries: string[] = []
    try {
      entries =
        getScheduledFeatSpellParagraphs(
          writeFeatSpellSchedule(
            draft.rows ?? [],
            draft.abilities,
            undefined,
            !!draft.scheduleLinked,
          ),
        ) ?? []
    } catch {
      /* Incomplete draft; ordinary admission supplies the error. */
    }
    return { type: 'entries', name: draft.name?.trim() || 'Spellcasting', entries }
  }
  const spell = `{@spell ${draft.reference}}`
  const schools = draft.schools
    .map((key) => SPELL_SCHOOL_LABEL_FALLBACKS[key].toLowerCase())
    .join(' or ')
  const filter = `level=1|school=${draft.schools.join(';')}`
  const names = draft.abilities.map((key) => titles[key])
  const abilities =
    names.length > 2
      ? `${names.slice(0, -1).join(', ')}, or ${names[names.length - 1]}`
      : names.join(' or ')
  const text =
    draft.kind === 'linked'
      ? [
          draft.prepared
            ? `Choose one {@filter level 1 spell from the ${schools}|spells|${filter}} school of magic. You always have that spell and the ${spell} spell prepared.`
            : `You learn the ${spell} spell and one {@filter 1st-level spell|spells|${filter}} of your choice. The {@filter spell|spells|${filter}} must be from the ${schools} school of magic.`,
          "You can cast each of these spells without expending a spell slot. Once you cast either spell in this way, you can't cast that spell in this way again until you finish a Long Rest.",
          "You can also cast these spells using spell slots you have of the appropriate level. The spells' spellcasting ability is the ability increased by this feat.",
        ].join(' ')
      : `${draft.prepared ? 'You always have' : 'You learn'} the ${spell} spell${draft.prepared ? ' prepared' : ''}. You can cast it once without expending a spell slot, and you regain the ability to cast it in that way when you finish a Long Rest. You can also cast it using any spell slots you have of the appropriate level. ${abilities} is your spellcasting ability for this spell (choose when you gain this feat).`
  return { type: 'entries', name: draft.name?.trim() || 'Spellcasting', entries: [text] }
}

/** Only exact generated content belongs to these controls; a shared heading is not ownership. */
export function readAuthoredFeatSpellDraft(row: Record<string, unknown>, blockIndex = 0) {
  const declarations = getHomebrewFeatSpellDeclarations({
    ...row,
    installedHomebrew: true,
  } as Feat5e)
  const declaration = declarations[blockIndex]
  const rule = declaration?.rule
  if (
    !rule ||
    (rule.kind === 'fixed-ability' &&
      (rule.cantrip ||
        rule.unlocks?.length ||
        rule.references.length !== 1 ||
        rule.castingFromAbilityIncrease ||
        rule.freeCastDamageCannotBreakConcentration ||
        rule.freeCastNeedsNoConcentration))
  )
    return
  if (rule.kind === 'scheduled') {
    const draft: FeatSpellDraft = {
      kind: 'scheduled',
      ...(rule.castingFromAbilityIncrease && { scheduleLinked: true as const }),
      ...(declaration.named && { name: declaration.label }),
      reference: '',
      prepared: false,
      schools: ['D', 'E'],
      abilities: rule.abilities,
      rows: readFeatSpellSchedule(
        (row.additionalSpells as import('@/types/additionalSpells').AdditionalSpellBlock[])[
          blockIndex
        ],
      ),
    }
    const index = asArray(row.entries).findIndex(
      (entry) => JSON.stringify(entry) === JSON.stringify(spellSection(draft)),
    )
    return index < 0 ? undefined : { draft, index, id: declaration.id }
  }
  const draft: FeatSpellDraft = {
    ...(declaration.named && { name: declaration.label }),
    kind: rule.kind === 'fixed-ability' ? 'fixed' : 'linked',
    reference: rule.kind === 'fixed-ability' ? rule.references[0] : rule.fixedReference,
    prepared: rule.prepared,
    abilities: rule.abilities,
    schools: rule.kind === 'increased-ability' ? rule.spellChoice.filter.schools : ['D', 'E'],
  }
  const section = spellSection(draft)
  const index = asArray(row.entries).findIndex(
    (entry) => JSON.stringify(entry) === JSON.stringify(section),
  )
  return index < 0 ? undefined : { draft, index, id: declaration.id }
}

export function writeAuthoredFeatSpellDraft(
  row: Record<string, unknown>,
  draft: FeatSpellDraft | undefined,
  blockIndex = 0,
) {
  const existing = readAuthoredFeatSpellDraft(row, blockIndex)
  const blocks = [...asArray(row.additionalSpells)]
  if (blocks[blockIndex] && !existing) return {}
  const entries = asArray(row.entries).filter((_, index) => index !== existing?.index)
  const patch: Record<string, unknown> = { entries }
  if (!draft) {
    blocks.splice(blockIndex, 1)
    patch.additionalSpells = blocks.length ? blocks : undefined
    if ((existing?.draft.kind === 'linked' || existing?.draft.scheduleLinked) && !blocks.length)
      patch.ability = undefined
    return patch
  }
  draft = { ...draft, reference: getSpellReferenceKey(draft.reference) }
  patch.entries = [...entries, spellSection(draft)]
  const named = draft.name?.trim() ? { name: draft.name.trim() } : {}
  const block =
    draft.kind === 'scheduled'
      ? writeFeatSpellSchedule(
          draft.rows ?? [],
          draft.abilities,
          draft.name,
          !!draft.scheduleLinked,
        )
      : draft.kind === 'linked'
        ? {
            ...named,
            ability: 'inherit',
            innate: {
              _: {
                daily: {
                  '1e': [draft.reference, { choose: `level=1|school=${draft.schools.join(';')}` }],
                },
              },
            },
          }
        : {
            ...named,
            ability: { choose: draft.abilities },
            [draft.prepared ? 'prepared' : 'innate']: { _: { daily: { '1e': [draft.reference] } } },
          }
  if (draft.kind === 'linked' || (draft.kind === 'scheduled' && draft.scheduleLinked))
    patch.ability = [{ choose: { from: ['int', 'wis', 'cha'], amount: 1 } }]
  else if (
    (existing?.draft.kind === 'linked' || existing?.draft.scheduleLinked) &&
    blocks.length <= 1
  )
    patch.ability = undefined
  blocks[blockIndex] = block
  patch.additionalSpells = blocks
  return patch
}

export function readAuthoredFeatSpellDrafts(row: Record<string, unknown>) {
  const blocks = asArray(row.additionalSpells)
  const drafts = blocks.map((_, index) => readAuthoredFeatSpellDraft(row, index))
  return drafts.every((draft) => draft !== undefined) ? drafts : []
}

export function addAuthoredFeatSpellAlternative(row: Record<string, unknown>) {
  const drafts = readAuthoredFeatSpellDrafts(row)
  if (!drafts.length || drafts.length >= 6) return
  let next = row
  if (!drafts[0].draft.name)
    next = {
      ...row,
      ...writeAuthoredFeatSpellDraft(row, { ...drafts[0].draft, name: 'Option 1' }, 0),
    }
  const names = asArray(next.additionalSpells).map((block) =>
    String(asObject(block).name).trim().toLowerCase(),
  )
  let number = 2
  while (names.includes(`option ${number}`)) number++
  return writeAuthoredFeatSpellDraft(
    next,
    { ...drafts[0].draft, name: `Option ${number}` },
    drafts.length,
  )
}

/** Reordering affects display only; semantic addresses and owned source sections stay intact. */
export function moveAuthoredFeatSpellAlternative(
  row: Record<string, unknown>,
  from: number,
  to: number,
) {
  const blocks = [...asArray(row.additionalSpells)]
  if (!readAuthoredFeatSpellDrafts(row).length || !blocks[from] || !blocks[to]) return
  ;[blocks[from], blocks[to]] = [blocks[to], blocks[from]]
  return { additionalSpells: blocks }
}

/** Imported prose stays intact until the owner explicitly selects the section to replace. */
export function convertFeatSpellSection(
  row: Record<string, unknown>,
  index: number,
  draft: FeatSpellDraft,
  blockIndex = 0,
) {
  const entries = [...asArray(row.entries)]
  const blocks = [...asArray(row.additionalSpells)]
  if (!Number.isInteger(index) || index < 0 || index >= entries.length || !blocks[blockIndex])
    return
  const selected = entries[index]
  if (typeof selected !== 'string' && !asObject(selected).type) return
  const originalName = asObject(blocks[blockIndex]).name
  const generated = writeAuthoredFeatSpellDraft(
    { ...row, additionalSpells: undefined, entries: [] },
    { ...draft, ...(typeof originalName === 'string' && { name: originalName }) },
  )
  blocks[blockIndex] = asArray(generated.additionalSpells)[0]
  entries[index] = asArray(generated.entries)[0]
  return { ...generated, additionalSpells: blocks, entries }
}
