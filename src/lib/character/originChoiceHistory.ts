import { normalizeAbilityName } from '@/lib/calculations/abilityScores'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Character, RacialSpellContext } from '@/types/character'
import type {
  OriginChoiceHistoryChange,
  PendingOriginChoiceHistoryEntry,
  PendingPlayerHistoryEntry,
} from '@/types/characterHistory'

type OriginDraft = Partial<
  Pick<
    Character,
    | 'race'
    | 'raceSource'
    | 'subrace'
    | 'subraceSource'
    | 'raceSize'
    | 'raceAsiBlockIndex'
    | 'raceAsiChoices'
    | 'background'
    | 'backgroundSource'
    | 'backgroundAsiBlockIndex'
    | 'backgroundAsiChoices'
    | 'originSystem'
  >
>

function printing(name?: string, source?: string) {
  return name?.trim() && source?.trim() ? { name, source } : null
}

function racePrinting(draft: OriginDraft): RacialSpellContext | null {
  const parent = printing(draft.race, draft.raceSource)
  const child = printing(draft.subrace, draft.subraceSource)
  if (!parent || (draft.subrace?.trim() && !child)) return null
  return { parent, ...(child && { child }) }
}

function printingAddress(ref?: { name: string; source: string } | null) {
  return ref ? [normalizeOwnerIdentity(ref.name), normalizeOwnerIdentity(ref.source)] : null
}

export function raceHistoryAddress(race: RacialSpellContext | null) {
  return race ? JSON.stringify([printingAddress(race.parent), printingAddress(race.child)]) : null
}

function backgroundAddress(ref?: { name: string; source: string } | null) {
  return JSON.stringify(printingAddress(ref))
}

function canonicalAbilities(choices: readonly string[] = []) {
  const selected = choices.map((choice) => normalizeAbilityName(choice))
  while (selected.length && selected[selected.length - 1] === null) selected.pop()
  return selected
}

function racialAbilities(draft: OriginDraft) {
  const choices = draft.raceAsiChoices?.map(canonicalAbilities) ?? []
  while (choices.length && choices[choices.length - 1].length === 0) choices.pop()
  return { distribution: draft.raceAsiBlockIndex ?? 0, choices }
}

function backgroundAbilities(draft: OriginDraft) {
  return {
    distribution: draft.backgroundAsiBlockIndex ?? 0,
    choices: canonicalAbilities(draft.backgroundAsiChoices),
  }
}

export function captureOriginChoiceHistory(
  previous: OriginDraft,
  next: OriginDraft,
  capture: 'all' | 'identities' | 'options' = 'all',
): PendingOriginChoiceHistoryEntry[] {
  const beforeRace = racePrinting(previous)
  const race = racePrinting(next)
  const beforeBackground = printing(previous.background, previous.backgroundSource)
  const background = printing(next.background, next.backgroundSource)
  const sameRace = raceHistoryAddress(beforeRace) === raceHistoryAddress(race)
  const sameBackground = backgroundAddress(beforeBackground) === backgroundAddress(background)
  const changes: OriginChoiceHistoryChange[] = []
  if (capture !== 'options') {
    const owner = race ?? beforeRace
    if (!sameRace && owner)
      changes.push({
        kind: 'origin-race',
        ownerLabel: owner.child?.name ?? owner.parent.name,
        before: beforeRace,
        after: race,
      })
    const backgroundOwner = background ?? beforeBackground
    if (!sameBackground && backgroundOwner)
      changes.push({
        kind: 'origin-background',
        ownerLabel: backgroundOwner.name,
        before: beforeBackground,
        after: background,
      })
  }
  if (capture !== 'identities' && sameRace && race) {
    const ownerLabel = race.child?.name ?? race.parent.name
    const before = previous.raceSize ?? null
    const after = next.raceSize ?? null
    if (before !== after) changes.push({ kind: 'origin-size', ownerLabel, race, before, after })
    const opening = racialAbilities(previous)
    const closing = racialAbilities(next)
    if (next.originSystem !== '2024' && JSON.stringify(opening) !== JSON.stringify(closing))
      changes.push({
        kind: 'origin-racial-abilities',
        ownerLabel,
        race,
        before: opening,
        after: closing,
      })
  }
  if (capture !== 'identities' && next.originSystem !== '2014' && sameBackground && background) {
    const before = backgroundAbilities(previous)
    const after = backgroundAbilities(next)
    if (JSON.stringify(before) !== JSON.stringify(after))
      changes.push({
        kind: 'origin-background-abilities',
        ownerLabel: background.name,
        background,
        before,
        after,
      })
  }
  if (!changes.length) return []
  const at = new Date().toISOString()
  const operationId = crypto.randomUUID()
  return changes.map((change) => ({
    ...change,
    actor: 'player',
    at,
    operationId,
    id: crypto.randomUUID(),
  }))
}

export function retainCreatorOriginHistory(
  events: readonly PendingOriginChoiceHistoryEntry[],
  draft: OriginDraft,
  previous?: OriginDraft,
) {
  const race = racePrinting(draft)
  const raceAddress = raceHistoryAddress(race)
  const changingAncestry = previous && raceHistoryAddress(racePrinting(previous)) !== raceAddress
  const background = backgroundAddress(printing(draft.background, draft.backgroundSource))
  return events.filter((event) => {
    if (event.kind === 'origin-background-abilities')
      return draft.originSystem !== '2014' && backgroundAddress(event.background) === background
    if (event.kind === 'origin-size' || event.kind === 'origin-racial-abilities') {
      if (raceHistoryAddress(event.race) === raceAddress) return true
      if (!race || backgroundAddress(event.race.parent) !== backgroundAddress(race.parent))
        return false
      if (!changingAncestry) return true
      if (event.kind === 'origin-size')
        return !!draft.raceSize && previous.raceSize === draft.raceSize
      const opening = racialAbilities(previous)
      const closing = racialAbilities(draft)
      return (
        opening.distribution === closing.distribution &&
        Array.from({
          length: Math.max(event.before.choices.length, event.after.choices.length),
        }).every(
          (_, index) =>
            JSON.stringify(event.before.choices[index]) ===
              JSON.stringify(event.after.choices[index]) ||
            (!!closing.choices[index]?.length &&
              JSON.stringify(opening.choices[index]) === JSON.stringify(closing.choices[index])),
        )
      )
    }
    return true
  })
}

export function withOriginChoiceHistory(
  previous: Character,
  next: Character,
  patch: Partial<Character>,
  events: readonly PendingPlayerHistoryEntry[],
): readonly PendingPlayerHistoryEntry[] {
  if (
    ![
      'race',
      'raceSource',
      'subrace',
      'subraceSource',
      'raceSize',
      'raceAsiBlockIndex',
      'raceAsiChoices',
      'background',
      'backgroundSource',
      'backgroundAsiBlockIndex',
      'backgroundAsiChoices',
    ].some((field) => field in patch)
  )
    return events
  const changes = captureOriginChoiceHistory(previous, next)
  return changes.length ? [...events, ...changes] : events
}
