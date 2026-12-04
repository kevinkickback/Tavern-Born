import { getClassSpellProfilePolicy } from '@/lib/5etools/classCastingRules'
import {
  getSpellNameKey,
  getSpellReferenceKey,
  parseSpellReference,
} from '@/lib/calculations/spellIdentity'
import { SPECIAL_SPELL_PROFILE_ID } from '@/lib/calculations/spellProfiles.constants'
import type { ProvenanceLedger } from '@/lib/provenance/types'
import type { Character, CharacterClassEntry, SpellProfile } from '@/types/character'
import type {
  DailySpellHistoryReference,
  IndependentSpellHistoryChange,
  PendingPlayerHistoryEntry,
  RacialSpellHistoryChange,
} from '@/types/characterHistory'
import { getDailyClassSpellEntry } from './dailyClassSpells'
import { isPlainSpellIdentityPart, isPlainSpellReference } from './managedClassSpellIdentity'

export function dailySpellHistoryReference(
  owner: CharacterClassEntry,
  declaration: string | undefined,
  reference: string,
): DailySpellHistoryReference | undefined {
  if (!declaration || !isPlainSpellReference(reference)) return
  const { name, source } = parseSpellReference(reference)
  if (!source) return
  return {
    owner: { name: owner.name, source: owner.source },
    declaration,
    spell: { name, source },
  }
}

export function dailySpellPreparationChange(
  owner: CharacterClassEntry,
  declaration: string | undefined,
  reference: string,
  prepared: boolean,
): IndependentSpellHistoryChange | undefined {
  const address = dailySpellHistoryReference(owner, declaration, reference)
  return (
    address && {
      ...address,
      kind: 'daily-spell-preparation',
      ownerLabel: owner.name,
      before: !prepared,
      after: prepared,
    }
  )
}

function manualBonusSpells(profiles: readonly SpellProfile[], ledger: ProvenanceLedger) {
  const profile = profiles.find(
    ({ id, type }) => id === SPECIAL_SPELL_PROFILE_ID && type === 'special',
  )
  const owned = new Map<
    string,
    { spell: { name: string; source: string }; spellKind: 'cantrip' | 'spell' }
  >()
  if (!profile) return owned
  for (const [spellKind, refs] of [
    ['cantrip', profile.cantrips],
    ['spell', profile.spellsKnown],
  ] as const) {
    for (const reference of refs) {
      const { name, source } = parseSpellReference(reference)
      if (!isPlainSpellIdentityPart(name) || !isPlainSpellIdentityPart(source)) continue
      const key = getSpellReferenceKey(reference)
      const nameKey = getSpellNameKey(reference)
      if (
        ledger.spells[nameKey]?.some(
          (tag) =>
            tag.sourceType === 'manual' &&
            tag.grantType === 'choice' &&
            getSpellReferenceKey(nameKey, tag.grantSource) === key,
        )
      )
        owned.set(key, { spell: { name, source }, spellKind })
    }
  }
  return owned
}

export function describeBonusSpellChanges(
  previous: readonly SpellProfile[],
  previousLedger: ProvenanceLedger,
  next: readonly SpellProfile[],
  nextLedger: ProvenanceLedger,
): IndependentSpellHistoryChange[] {
  const before = manualBonusSpells(previous, previousLedger)
  const after = manualBonusSpells(next, nextLedger)
  return [...new Set([...before.keys(), ...after.keys()])].flatMap((key) => {
    const old = before.get(key)
    const saved = after.get(key)
    const changed = saved ?? old
    return changed && Boolean(old) !== Boolean(saved)
      ? [
          {
            kind: 'bonus-spell',
            ownerLabel: 'Bonus Spells',
            ...changed,
            before: !!old,
            after: !!saved,
          },
        ]
      : []
  })
}

export function describeRetiredDailySpells(
  previous: Character,
  next: Character,
): IndependentSpellHistoryChange[] {
  return previous.spells.spellProfiles.flatMap((profile) => {
    const owner = getDailyClassSpellEntry(previous, profile)
    if (!owner) return []
    const retained = next.spells.spellProfiles.find(
      (row) => row.id === profile.id && getDailyClassSpellEntry(next, row),
    )
    const remaining = new Set(
      retained?.preparedSpells.map((reference) => getSpellReferenceKey(reference)),
    )
    const declaration =
      profile.dailyCastingTarget ?? getClassSpellProfilePolicy(owner).rule?.declaration.target
    return profile.preparedSpells.flatMap((reference) => {
      if (remaining.has(getSpellReferenceKey(reference))) return []
      const change = dailySpellPreparationChange(owner, declaration, reference, false)
      return change ? [change] : []
    })
  })
}

export function captureIndependentSpellHistory(
  changes: readonly (IndependentSpellHistoryChange | RacialSpellHistoryChange)[] = [],
): PendingPlayerHistoryEntry[] {
  if (!changes.length) return []
  const operationId = crypto.randomUUID()
  const at = new Date().toISOString()
  return changes.map((change) => ({
    ...change,
    actor: 'player',
    operationId,
    at,
    id: crypto.randomUUID(),
  }))
}
