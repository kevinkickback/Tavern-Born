import { decodeClassFeatureReference } from '@/lib/5etools/classFeatureIdentity'
import { EPIC_BOON_LEVEL, isEpicBoonTarget } from '@/lib/5etools/epicBoonAdvancement'
import { ABILITY_NAMES } from '@/lib/calculations/abilityScores'
import { MAX_CHARACTER_LEVEL } from '@/lib/calculations/gameRules'
import {
  getFeatSelectionKey,
  isOriginFeatHistoryOwner,
} from '@/lib/provenance/featSelectionIdentity'
import type { ChoiceRecord } from '@/lib/provenance/types'
import type { AsiChoice, Character, Feat } from '@/types/character'
import type {
  ClassAdvancementHistorySlot,
  FeatAbilityHistoryChange,
  FeatSelectionHistoryOwner,
  PendingPlayerHistoryEntry,
} from '@/types/characterHistory'
import { groupPlayerHistory } from './characterSpellHistory'

type FeatOwnerRow = {
  owner: FeatSelectionHistoryOwner
  selected: Array<{ name: string; source: string }>
  ownerLabel: string
}
type AsiRow = {
  slot: ClassAdvancementHistorySlot
  selected: NonNullable<Extract<FeatAbilityHistoryChange, { kind: 'ability-improvement' }>['after']>
}

export function matchesHistoryEpicBoonSlot({ level, epicBoonTarget }: ClassAdvancementHistorySlot) {
  // A configured class can gain the exact declaration of another printing.
  if (!epicBoonTarget) return true
  if (level !== EPIC_BOON_LEVEL || !isEpicBoonTarget(epicBoonTarget)) return false
  const declaration = decodeClassFeatureReference(epicBoonTarget.slice('class-feature|'.length))
  return !!declaration && declaration.classSource === declaration.source
}

export function getClassAdvancementHistorySlot(
  {
    className,
    classSource,
    epicBoonTarget,
  }: Pick<Feat | AsiChoice, 'className' | 'classSource' | 'epicBoonTarget'>,
  level: number | undefined,
): ClassAdvancementHistorySlot | undefined {
  if (
    !className?.trim() ||
    !classSource?.trim() ||
    !level ||
    level < 1 ||
    level > MAX_CHARACTER_LEVEL
  )
    return
  const slot = {
    name: className,
    source: classSource,
    level,
    ...(epicBoonTarget && { epicBoonTarget }),
  }
  return matchesHistoryEpicBoonSlot(slot) ? slot : undefined
}

function slotKey(slot: ClassAdvancementHistorySlot) {
  return JSON.stringify([getFeatSelectionKey(slot), slot.level, slot.epicBoonTarget ?? ''])
}

function featOwnerKey(owner: FeatSelectionHistoryOwner) {
  switch (owner.type) {
    case 'class-slot':
      return JSON.stringify([owner.type, slotKey(owner.slot)])
    case 'origin':
      return JSON.stringify([
        owner.type,
        owner.origin.type,
        getFeatSelectionKey(owner.origin),
        owner.choiceId,
      ])
    default:
      return JSON.stringify([owner.type, getFeatSelectionKey(owner.feat)])
  }
}

function originFeatOwner(
  choice: ChoiceRecord,
): Extract<FeatSelectionHistoryOwner, { type: 'origin' }> | undefined {
  if (choice.domain !== 'feats') return
  const { sourceType, sourceName, sourceRef } = choice.sourceTag
  if (sourceType !== 'race' && sourceType !== 'subrace' && sourceType !== 'background') return
  if (!sourceName.trim() || !sourceRef?.trim()) return
  const origin = { type: sourceType, name: sourceName, source: sourceRef }
  return isOriginFeatHistoryOwner(`choice:${choice.id}`, origin)
    ? { type: 'origin', origin, choiceId: choice.id }
    : undefined
}

function printedFeat({ name, source }: { name: string; source?: string }) {
  return name.trim() && source?.trim() ? { name, source } : undefined
}

function selectedFeatRows(feats: readonly Feat[], type: 'ordinary' | 'bonus'): FeatOwnerRow[] {
  return feats.flatMap((entry) => {
    const feat = printedFeat(entry)
    if (!feat) return []
    const slot =
      type === 'ordinary' ? getClassAdvancementHistorySlot(entry, entry.classLevel) : undefined
    if (
      !slot &&
      type === 'ordinary' &&
      (entry.className || entry.classSource || entry.classLevel || entry.epicBoonTarget)
    )
      return []
    return [
      {
        owner: slot ? { type: 'class-slot', slot } : { type, feat },
        ownerLabel: slot?.name ?? (type === 'bonus' ? 'Bonus Feats' : feat.name),
        selected: [feat],
      },
    ]
  })
}

function originFeatRows(choices: readonly ChoiceRecord[]): FeatOwnerRow[] {
  return choices.flatMap((choice) => {
    const owner = originFeatOwner(choice)
    if (!owner) return []
    const selected = new Map(
      choice.selectedRefs?.flatMap((entry) => {
        const feat = printedFeat(entry)
        return feat ? [[getFeatSelectionKey(feat), feat] as const] : []
      }),
    )
    return [
      {
        owner,
        ownerLabel: owner.origin.name,
        selected: [...selected.keys()].sort().flatMap((key) => {
          const feat = selected.get(key)
          return feat ? [feat] : []
        }),
      },
    ]
  })
}

function abilityRows(choices: readonly AsiChoice[]): AsiRow[] {
  return choices.flatMap((choice) => {
    const slot = getClassAdvancementHistorySlot(choice, choice.level)
    const selected = Object.fromEntries(
      ABILITY_NAMES.flatMap((ability) => {
        const bonus = choice.abilityChanges[ability]
        return bonus ? [[ability, bonus] as const] : []
      }),
    )
    const total = Object.values(selected).reduce<number>((sum, bonus) => sum + bonus, 0)
    return slot && total > 0 && total <= 2 ? [{ slot, selected }] : []
  })
}

function indexRows<Row>(rows: readonly Row[], address: (row: Row) => string) {
  const indexed = new Map<string, Row | null>()
  for (const row of rows) {
    const key = address(row)
    indexed.set(key, indexed.has(key) ? null : row)
  }
  return indexed
}

function changedRows<Row>(
  before: readonly Row[],
  after: readonly Row[],
  address: (row: Row) => string,
) {
  const opening = indexRows(before, address)
  const closing = indexRows(after, address)
  return [...new Set([...opening.keys(), ...closing.keys()])].flatMap((key) => {
    const previous = opening.get(key)
    const next = closing.get(key)
    const row = next ?? previous
    return previous === null || next === null || !row ? [] : [{ previous, next, row }]
  })
}

/** Record changes after the draft parser accepts an explicitly edited section. */
export function withFeatChoiceHistory(
  previous: Character,
  next: Character,
  patch: Partial<Character>,
  events: readonly PendingPlayerHistoryEntry[],
): readonly PendingPlayerHistoryEntry[] {
  if (
    !('feats' in patch || 'specialFeats' in patch || 'provenance' in patch || 'asiChoices' in patch)
  )
    return events
  const feats = (character: Character) => [
    ...('feats' in patch ? selectedFeatRows(character.feats, 'ordinary') : []),
    ...('specialFeats' in patch ? selectedFeatRows(character.specialFeats ?? [], 'bonus') : []),
    ...('provenance' in patch ? originFeatRows(character.provenance.choices) : []),
  ]
  const changes: FeatAbilityHistoryChange[] = []
  const addressed = new Set(
    events.flatMap((entry) => {
      if (entry.kind === 'feat-selection') return [featOwnerKey(entry.owner)]
      if (entry.kind === 'ability-improvement') return [slotKey(entry.slot)]
      return []
    }),
  )
  for (const { previous: old, next: saved, row } of changedRows(
    feats(previous),
    feats(next),
    ({ owner }) => featOwnerKey(owner),
  )) {
    const before = old?.selected ?? []
    const after = saved?.selected ?? []
    if (
      addressed.has(featOwnerKey(row.owner)) ||
      JSON.stringify(before.map(getFeatSelectionKey)) ===
        JSON.stringify(after.map(getFeatSelectionKey))
    )
      continue
    changes.push({
      kind: 'feat-selection',
      owner: row.owner,
      ownerLabel: row.ownerLabel,
      before,
      after,
    })
  }
  if ('asiChoices' in patch) {
    for (const { previous: old, next: saved, row } of changedRows(
      abilityRows(previous.asiChoices ?? []),
      abilityRows(next.asiChoices ?? []),
      ({ slot }) => slotKey(slot),
    )) {
      const before = old?.selected ?? null
      const after = saved?.selected ?? null
      if (addressed.has(slotKey(row.slot)) || JSON.stringify(before) === JSON.stringify(after))
        continue
      changes.push({
        kind: 'ability-improvement',
        slot: row.slot,
        ownerLabel: row.slot.name,
        before,
        after,
      })
    }
  }
  if (!changes.length) return events
  const operationId = crypto.randomUUID()
  const at = new Date().toISOString()
  return groupPlayerHistory(
    events,
    changes.map((change) => ({
      ...change,
      actor: 'player',
      id: crypto.randomUUID(),
      operationId,
      at,
    })),
  )
}

export function retainCreatorFeatHistory(
  events: readonly PendingPlayerHistoryEntry[],
  character: Character,
) {
  const active = new Set(
    originFeatRows(character.provenance.choices).map(({ owner }) => featOwnerKey(owner)),
  )
  return events.filter(
    (entry) =>
      entry.kind !== 'feat-selection' ||
      entry.owner.type !== 'origin' ||
      active.has(featOwnerKey(entry.owner)),
  )
}
