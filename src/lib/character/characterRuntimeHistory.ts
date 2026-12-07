import { formatSpellReference, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { getHitPointLevelKey } from '@/lib/characterUtils'
import type {
  Character,
  CharacterClassEntry,
  HitPointAdjustment,
  HitPointGain,
} from '@/types/character'
import type { PendingPlayerHistoryEntry, RuntimeHistoryChange } from '@/types/characterHistory'
import { isPlainSpellReference } from './managedClassSpellIdentity'
import type { QuickRitual } from './quickRitual'

function recordRuntimeChanges(changes: RuntimeHistoryChange[]): PendingPlayerHistoryEntry[] {
  if (!changes.length) return []
  const at = new Date().toISOString()
  const operationId = crypto.randomUUID()
  return changes.map((change) => ({
    ...change,
    actor: 'player',
    id: crypto.randomUUID(),
    at,
    operationId,
  }))
}

export function changeQuickRitualUse(
  character: Character,
  ritual: QuickRitual,
  reference?: string,
) {
  const before = character.quickRitualUsed === true
  const after = reference !== undefined
  if (ritual.used !== before || before === after) return { patch: {}, events: [] }
  const chosen =
    reference && isPlainSpellReference(reference)
      ? ritual.spells.find(
          ({ name, source }) =>
            getSpellReferenceKey(name, source) === getSpellReferenceKey(reference),
        )
      : undefined
  if (after && !chosen) throw new RangeError('Choose a currently prepared ritual spell.')
  return {
    patch: { quickRitualUsed: after ? (true as const) : undefined },
    events: recordRuntimeChanges([
      {
        kind: 'quick-ritual',
        ownerLabel: 'Quick Ritual',
        before,
        after,
        ...(chosen && { spell: formatSpellReference(chosen.name, chosen.source) }),
      },
    ]),
  }
}

function adjustmentValue(adjustment?: HitPointAdjustment) {
  if (!adjustment) return null
  const { label, amount, mode, sourceType, sourceRef } = adjustment
  return { label, amount, mode, sourceType, ...(sourceRef !== undefined && { sourceRef }) }
}

function dieValue(entry?: Pick<HitPointGain, 'hitDie' | 'dieResult' | 'method'>) {
  if (!entry) return null
  const { hitDie, dieResult, method } = entry
  return { hitDie, dieResult, method }
}

function dieHistoryChange(
  entry: 'override' | 'gain',
  previous?: Omit<HitPointGain, 'characterLevel'>,
  next?: Omit<HitPointGain, 'characterLevel'>,
): RuntimeHistoryChange | undefined {
  const address = next ?? previous
  const before = dieValue(previous)
  const after = dieValue(next)
  if (address && JSON.stringify(before) !== JSON.stringify(after))
    return {
      kind: 'hit-point-die',
      ownerLabel: address.className,
      owner: { name: address.className, source: address.classSource },
      level: address.classLevel,
      entry,
      before,
      after,
    }
}

export function captureHitPointSettingsHistory(character: Character, patch: Partial<Character>) {
  const next = { ...character, ...patch }
  const ownerLabel = 'Hit Points'
  const changes: RuntimeHistoryChange[] = []
  const before = { ...character.hitPoints, initialized: character.hitPointsInitialized === true }
  const after = { ...next.hitPoints, initialized: next.hitPointsInitialized === true }
  if (JSON.stringify(before) !== JSON.stringify(after))
    changes.push({ kind: 'hit-points', ownerLabel, before, after })
  const previousLimit = character.maxHitPointsOverride ?? null
  const limit = next.maxHitPointsOverride ?? null
  if (previousLimit !== limit)
    changes.push({ kind: 'hit-point-limit', ownerLabel, before: previousLimit, after: limit })
  const oldAdjustments = new Map(character.hitPointAdjustments?.map((item) => [item.id, item]))
  const newAdjustments = new Map(next.hitPointAdjustments?.map((item) => [item.id, item]))
  for (const id of new Set([...oldAdjustments.keys(), ...newAdjustments.keys()])) {
    const previous = adjustmentValue(oldAdjustments.get(id))
    const current = adjustmentValue(newAdjustments.get(id))
    if (JSON.stringify(previous) !== JSON.stringify(current))
      changes.push({
        kind: 'hit-point-adjustment',
        ownerLabel,
        adjustmentId: id,
        before: previous,
        after: current,
      })
  }
  const oldLevels = new Map(
    character.hitPointLevelOverrides?.map((item) => [getHitPointLevelKey(item), item]),
  )
  const newLevels = new Map(
    next.hitPointLevelOverrides?.map((item) => [getHitPointLevelKey(item), item]),
  )
  for (const id of new Set([...oldLevels.keys(), ...newLevels.keys()])) {
    const change = dieHistoryChange('override', oldLevels.get(id), newLevels.get(id))
    if (change) changes.push(change)
  }
  return recordRuntimeChanges(changes)
}

/** Class advancement owns explicit manual or rolled die results for newly earned levels. */
export function captureProgressionDieHistory(previous: Character, next: Character) {
  const known = new Map(previous.hitPointGains?.map((gain) => [getHitPointLevelKey(gain), gain]))
  return recordRuntimeChanges(
    (next.hitPointGains ?? []).flatMap((gain) => {
      if (gain.method === 'average') return []
      const change = dieHistoryChange('gain', known.get(getHitPointLevelKey(gain)), gain)
      return change ? [change] : []
    }),
  )
}

interface RuntimePoolChange {
  id: string
  owner: Pick<CharacterClassEntry, 'name' | 'source'>
  label: string
  declarationTarget?: string
  max: number
  value: number
}

export function changeRuntimePools(
  character: Character,
  kind: 'hit-dice-used' | 'class-resource',
  pools: readonly RuntimePoolChange[],
) {
  const hitDice = kind === 'hit-dice-used'
  const values = { ...(hitDice ? character.hitDiceUsed : character.classResources) }
  const changes: RuntimeHistoryChange[] = []
  for (const pool of pools) {
    if (!Number.isFinite(pool.value)) continue
    const before = values[pool.id] ?? (hitDice ? 0 : pool.max)
    const after = Math.max(0, Math.min(pool.max, Math.trunc(pool.value)))
    if (Math.max(0, Math.min(pool.max, before)) === after) continue
    if (hitDice && after === 0) delete values[pool.id]
    else values[pool.id] = after
    changes.push({
      kind,
      ownerLabel: pool.label,
      owner: pool.owner,
      poolId: pool.id,
      ...(pool.declarationTarget && { declarationTarget: pool.declarationTarget }),
      before,
      after,
    })
  }
  return {
    patch: hitDice ? { hitDiceUsed: values } : { classResources: values },
    events: recordRuntimeChanges(changes),
  }
}
