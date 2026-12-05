import { decodeRaceSpellIdentity, getRaceSpellChoiceKey } from '@/lib/5etools/raceSpellIdentity'
import { ABILITY_ABBREV_ORDER } from '@/lib/calculations/abilityNames'
import { getNativeRacialProfileId } from '@/lib/calculations/nativeRacialSpells'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { Character, RacialSpellContext, SpellProfile } from '@/types/character'
import type {
  PendingPlayerHistoryEntry,
  RacialSpellAbility,
  RacialSpellHistoryChange,
} from '@/types/characterHistory'
import { isPlainSpellReference } from './managedClassSpellIdentity'
import { raceHistoryAddress } from './originChoiceHistory'

type RacialHistoryOwner = { context: RacialSpellContext; ownerType: 'race' | 'subrace' }

function retainedOwnerAddress({ context, ownerType }: RacialHistoryOwner) {
  const scope = ownerType === 'race' ? { parent: context.parent } : context
  return JSON.stringify([raceHistoryAddress(scope), ownerType])
}

function readSuiteFingerprint(value: unknown) {
  if (typeof value !== 'string') return
  try {
    const decoded: unknown = JSON.parse(value)
    if (
      Array.isArray(decoded) &&
      decoded.length === 7 &&
      Array.isArray(decoded[2]) &&
      Array.isArray(decoded[4]) &&
      JSON.stringify(decoded) === value
    )
      return { abilities: decoded[2], choices: decoded[4] }
  } catch {
    return
  }
}

export function matchesRacialSpellHistorySuite(
  { context, ownerType }: RacialHistoryOwner,
  suiteId: string,
) {
  if (ownerType === 'subrace' && !context.child) return false
  const parts = decodeRaceSpellIdentity(suiteId, 'racial-suite')
  return (
    parts?.length === 2 &&
    parts[0] === getNativeRacialProfileId(context, ownerType) &&
    !!readSuiteFingerprint(parts[1])
  )
}

export function matchesRacialSpellHistoryChoice({
  suiteId,
  choiceId,
  descriptor,
}: Pick<
  Extract<RacialSpellHistoryChange, { kind: 'racial-spell-choice' }>,
  'suiteId' | 'choiceId' | 'descriptor'
>) {
  const suite = decodeRaceSpellIdentity(suiteId, 'racial-suite')
  const choice = decodeRaceSpellIdentity(choiceId, 'racial-choice')
  const fingerprint = readSuiteFingerprint(suite?.[1])
  return (
    !!suite &&
    choice?.length === 3 &&
    choice[0] === suite[0] &&
    choice[1] === suiteId &&
    descriptor.level !== undefined &&
    choice[2] === getRaceSpellChoiceKey({ ...descriptor, level: descriptor.level }) &&
    fingerprint?.choices.includes(choice[2])
  )
}

export function matchesRacialSpellHistoryAbility({
  suiteId,
  before,
  after,
}: Pick<
  Extract<RacialSpellHistoryChange, { kind: 'racial-spell-ability' }>,
  'suiteId' | 'before' | 'after'
>) {
  const suite = decodeRaceSpellIdentity(suiteId, 'racial-suite')
  const fingerprint = readSuiteFingerprint(suite?.[1])
  return (
    !!fingerprint?.abilities.length &&
    [before, after].every((value) => value === null || fingerprint.abilities.includes(value))
  )
}

function owner(profile: SpellProfile | undefined) {
  const state = profile?.type === 'racial' ? profile.racial : undefined
  if (!state) return
  const { context, ownerType } = state
  const printing = ownerType === 'race' ? context.parent : context.child
  return printing && { context, ownerType, ownerLabel: printing.name }
}

function selected(profile: SpellProfile, choiceId: string) {
  return [...(profile.choices?.find(({ id }) => id === choiceId)?.selected ?? [])]
    .filter(isPlainSpellReference)
    .sort((left, right) => {
      const a = getSpellReferenceKey(left)
      const b = getSpellReferenceKey(right)
      return a < b ? -1 : a > b ? 1 : 0
    })
}

function racialAbility(value?: string): RacialSpellAbility | null {
  return ABILITY_ABBREV_ORDER.find((ability) => ability === value) ?? null
}

export function describeRacialSpellChange(
  previous: SpellProfile,
  next: SpellProfile | undefined,
  address: { kind: 'suite' | 'ability' } | { kind: 'choice'; choiceId: string },
): RacialSpellHistoryChange[] {
  const historyOwner = owner(previous)
  if (!historyOwner || !next || next.id !== previous.id) return []
  const beforeSuite = previous.racial?.suite?.id ?? null
  const afterSuite = next.racial?.suite?.id ?? null
  if (address.kind === 'suite')
    return beforeSuite === afterSuite
      ? []
      : [{ ...historyOwner, kind: 'racial-spell-suite', before: beforeSuite, after: afterSuite }]
  if (!beforeSuite || beforeSuite !== afterSuite) return []
  if (address.kind === 'ability') {
    const before = racialAbility(previous.castingAbility)
    const after = racialAbility(next.castingAbility)
    return before === after
      ? []
      : [{ ...historyOwner, kind: 'racial-spell-ability', suiteId: beforeSuite, before, after }]
  }
  if (address.kind === 'choice') {
    const entry = previous.choices?.find(({ id }) => id === address.choiceId)
    if (!entry) return []
    const { id: choiceId, selected: _selected, ...descriptor } = entry
    const before = selected(previous, address.choiceId)
    const after = selected(next, address.choiceId)
    return JSON.stringify(before.map((ref) => getSpellReferenceKey(ref))) ===
      JSON.stringify(after.map((ref) => getSpellReferenceKey(ref)))
      ? []
      : [
          {
            ...historyOwner,
            kind: 'racial-spell-choice',
            suiteId: beforeSuite,
            choiceId,
            descriptor,
            before,
            after,
          },
        ]
  }
  return []
}

export function retainCreatorRacialSpellHistory(
  entries: readonly PendingPlayerHistoryEntry[],
  character: Character,
  previous?: Character,
) {
  const index = (snapshot: Character) =>
    new Map(
      snapshot.spells.spellProfiles.flatMap((profile) => {
        const current = owner(profile)
        return current ? [[retainedOwnerAddress(current), profile] as const] : []
      }),
    )
  const active = index(character)
  const opening = previous && index(previous)
  const suiteKey = (profile: SpellProfile) => {
    const id = profile.racial?.suite?.id
    return id && decodeRaceSpellIdentity(id, 'racial-suite')?.[1]
  }
  const descriptorKey = (choiceId: string) =>
    decodeRaceSpellIdentity(choiceId, 'racial-choice')?.[2]
  return entries.filter((entry) => {
    if (
      entry.kind !== 'racial-spell-suite' &&
      entry.kind !== 'racial-spell-choice' &&
      entry.kind !== 'racial-spell-ability'
    )
      return true
    const address = retainedOwnerAddress(entry)
    const profile = active.get(address)
    if (!profile) return false
    const earlier = opening?.get(address)
    if (!opening || earlier?.id === profile.id) return true
    if (
      !earlier ||
      earlier.racial?.mode !== profile.racial?.mode ||
      suiteKey(earlier) !== suiteKey(profile)
    )
      return false
    if (entry.kind === 'racial-spell-suite') return true
    if (entry.kind === 'racial-spell-ability')
      return earlier.castingAbility === profile.castingAbility
    const key = descriptorKey(entry.choiceId)
    const before = earlier.choices?.find(({ id }) => descriptorKey(id) === key)
    const after = profile.choices?.find(({ id }) => descriptorKey(id) === key)
    return (
      !!before &&
      !!after &&
      JSON.stringify(before.selected.map((ref) => getSpellReferenceKey(ref)).sort()) ===
        JSON.stringify(after.selected.map((ref) => getSpellReferenceKey(ref)).sort())
    )
  })
}
