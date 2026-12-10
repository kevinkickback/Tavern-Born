import {
  getClassLevelSpellReplacement,
  isCatalogCastingCopyOwner,
  isCatalogDerivedClassSpellSlot,
  isManagedClassSpellSlot,
} from '@/lib/5etools/classCastingRules'
import { getClericArcanaSpellRule } from '@/lib/5etools/clericArcanaSpells'
import { clericDomainCantrips } from '@/lib/5etools/clericDomainCantripSources'
import { isArcaneDabblerOwner } from '@/lib/5etools/mysticArcaneDabbler'
import { getSavantSpellbookGain } from '@/lib/5etools/savantSpellbookRules'
import { isInvocationRitualTranscriptionSlot } from '@/lib/5etools/selectedFeatureSpellIdentity'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { preserveDailyClassSpellIntent } from '@/lib/character/dailyClassSpells'
import {
  getManagedClassSpellFeatureLabel,
  getManagedClassSpellOwnerEntry,
  isManagedClassSpellProfile,
  isPlainSpellIdentityPart,
  managedClassSpellId,
} from '@/lib/character/managedClassSpellIdentity'
import { getManagedClassSpellSlots } from '@/lib/character/managedClassSpellSlots'
import { removeManagedClassSpellMaterialization } from '@/lib/character/managedClassSpellState'
import {
  type ManagedClassSpellContext,
  type ManagedClassSpellStatus,
  projectManagedClassSpellState,
} from '@/lib/character/managedClassSpells'
import {
  canRetainSpellbookInscription,
  getSavedSpellbookInscriptionPreparation,
} from '@/lib/character/necromancerFamiliarIdentity'
import { getOptionalClassFixedSpellNamesAtGain } from '@/lib/character/optionalClassFixedSpells'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import type { ProvenanceLedger } from '@/lib/provenance/types'
import {
  getInvalidManagedClassSpellPaths,
  isIndependentFixedClassSpell,
} from '@/lib/schema/managedClassSpellValidation'
import type { Character, CharacterClassEntry } from '@/types/character'
import type {
  ClassSpellSelectionPolicy,
  ManagedClassSpellChoice,
  ManagedClassSpellSlot,
} from '@/types/classCasting'
import type { CharacterCommandResult } from './commandResult'

export interface ManagedClassSpellRequest {
  slot: ManagedClassSpellSlot
  expected: Pick<ManagedClassSpellChoice, 'target' | 'revision'> | null
  /** Captured allocation watermark when an empty slot opened; required for a new Add. */
  expectedEmptyRevision?: number
  /** Omitted target is an explicit Clear; its inverse needs no current rules. */
  target?: ManagedClassSpellChoice['target']
  policy?: ClassSpellSelectionPolicy
  prepare?: boolean
}

/** Explain losses caused by editing learned spellbook membership. */
export function getManagedSpellEditConsequences(
  character: Character,
  requests: readonly ManagedClassSpellRequest[],
  statuses: readonly ManagedClassSpellStatus[],
  context: ManagedClassSpellContext | undefined,
  result?: CharacterCommandResult,
): string[] {
  const choices = character.managedClassSpellChoices ?? []
  const edited = new Set(
    requests.flatMap(({ slot, target, expected }) =>
      slot[1] === 'class-spellbook' &&
      expected &&
      (!target ||
        getSpellReferenceKey(target.name, target.source) !==
          getSpellReferenceKey(expected.target.name, expected.target.source))
        ? [managedClassSpellId(slot)]
        : [],
    ),
  )
  if (!edited.size) return []
  const spellLabel = ({ target }: ManagedClassSpellChoice) => `${target.name} (${target.source})`
  const losses = choices.flatMap((choice) =>
    edited.has(managedClassSpellId(choice.slot)) && choice.prepare
      ? [`The preparation request for ${spellLabel(choice)} will be cleared.`]
      : [],
  )
  const dependent = statuses.filter(
    ({ active, choice }) => active && choice.slot[1] === 'class-spellbook-specialty',
  )
  if (dependent.length && context) {
    const applied =
      result ??
      setManagedClassSpellChoicesCommand(character, character.provenance, requests, context)
    const next = {
      ...character,
      ...applied.characterPatch,
      provenance: applied.provenanceUpdate,
    }
    const active = new Set(
      projectManagedClassSpellState(next, context).statuses.flatMap(({ active, choice }) =>
        active ? [managedClassSpellId(choice.slot)] : [],
      ),
    )
    for (const { choice } of dependent) {
      if (!active.has(managedClassSpellId(choice.slot)))
        losses.push(
          `${spellLabel(choice)} will no longer be available through ${getManagedClassSpellFeatureLabel(choice.slot) ?? 'its spellbook specialty'}.`,
        )
    }
  }
  return losses.sort()
}

/** One addressed edit uses the same atomic protocol as a dialog's complete Finish. */
export function setManagedClassSpellChoiceCommand(
  character: Character,
  ledger: ProvenanceLedger,
  request: ManagedClassSpellRequest,
  context?: ManagedClassSpellContext,
): CharacterCommandResult {
  return setManagedClassSpellChoicesCommand(character, ledger, [request], context)
}

/** Validate every captured lifetime against the latest base before committing the complete set. */
export function setManagedClassSpellChoicesCommand(
  character: Character,
  ledger: ProvenanceLedger,
  requests: readonly ManagedClassSpellRequest[],
  context?: ManagedClassSpellContext,
): CharacterCommandResult {
  const unchanged = { characterPatch: {}, provenanceUpdate: ledger }
  if (!requests.length) return unchanged
  character = { ...character, provenance: ledger }
  if (getInvalidManagedClassSpellPaths(character).length)
    throw new RangeError(
      'The saved class spell choices are invalid. Review the character before editing.',
    )
  const choices = character.managedClassSpellChoices ?? []
  const watermark = character.managedClassSpellRevision ?? 0
  const addressed = new Set<string>()
  const edits = requests
    .map((request) => {
      if (!isManagedClassSpellSlot(request.slot))
        throw new RangeError('This class spell slot is invalid.')
      if (
        (request.slot[1] === 'feature-cantrip' ||
          request.slot[1] === 'feature-prepared' ||
          request.slot[1] === 'subclass-spell-replacement' ||
          request.slot[1] === 'class-level-spell-replacement' ||
          request.slot[1] === 'class-spellbook-specialty' ||
          getClericArcanaSpellRule(request.slot)) &&
        request.target &&
        request.policy !== 'default'
      )
        throw new RangeError('Feature spell choices must use their declared spell list.')
      const savant = getSavantSpellbookGain(request.slot)
      if (savant && request.target && request.policy !== 'default')
        throw new RangeError(
          `${savant.rule.name} choices must use the feature’s Wizard spell list.`,
        )
      const id = managedClassSpellId(request.slot)
      if (addressed.has(id)) throw new RangeError('A spell choice was addressed more than once.')
      addressed.add(id)
      const occupied = choices.find((choice) => managedClassSpellId(choice.slot) === id)
      if (
        request.expected === null &&
        request.target &&
        request.expectedEmptyRevision !== watermark
      )
        throw new RangeError('The empty spell choice changed. Reopen it before confirming.')
      if (
        request.expected === null
          ? !!occupied
          : !occupied ||
            request.expected.revision !== occupied.revision ||
            getSpellReferenceKey(request.expected.target.name, request.expected.target.source) !==
              getSpellReferenceKey(occupied.target.name, occupied.target.source)
      )
        throw new RangeError('This spell choice changed. Reopen it before confirming.')
      if (request.prepare !== undefined && typeof request.prepare !== 'boolean')
        throw new RangeError('Preparation must be an explicit choice.')
      if (
        request.target &&
        (Object.keys(request.target).length !== 2 ||
          !isPlainSpellIdentityPart(request.target.name) ||
          !isPlainSpellIdentityPart(request.target.source) ||
          !['default', 'ignore-class-list'].includes(request.policy ?? ''))
      )
        throw new RangeError('Choose an exact spell printing and an explicit class-list policy.')
      const prepare =
        request.prepare === undefined ? occupied?.prepare : request.prepare || undefined
      if (prepare && request.slot[1] !== 'class-spellbook')
        throw new RangeError('Only learned spellbook spells have preparation requests here.')
      const sameTarget =
        !!occupied &&
        !occupied.cleared &&
        !!request.target &&
        getSpellReferenceKey(request.target.name, request.target.source) ===
          getSpellReferenceKey(occupied.target.name, occupied.target.source)
      if (
        !sameTarget &&
        request.target &&
        (isInvocationRitualTranscriptionSlot(request.slot) ||
          request.slot[1] === 'class-level-spell-replacement') &&
        getManagedClassSpellOwnerEntry(request.slot, character.classProgression)?.levels !==
          request.slot[3]
      )
        throw new RangeError('Make this spell choice at the current class level.')
      const noop = !request.target
        ? !occupied || !!occupied.cleared
        : sameTarget && request.policy === occupied?.policy && prepare === occupied?.prepare
      const withdraw =
        !!occupied?.prepare && !prepare && sameTarget && request.policy === occupied.policy
      return { request, id, occupied, prepare, sameTarget, noop, withdraw }
    })
    .filter((edit) => !edit.noop)
  if (!edits.length) return unchanged
  const allocations = edits.filter((edit) => edit.request.target).length
  if (allocations > Number.MAX_SAFE_INTEGER - watermark)
    throw new RangeError(
      'The spell choice revision limit has been reached; selections can still be cleared.',
    )
  const removed = edits.flatMap((edit) => (edit.occupied && !edit.withdraw ? [edit.occupied] : []))
  const altered = new Set(edits.map(({ id }) => id))
  const affectedAcquisitions = new Set(
    removed.map(({ slot }) =>
      managedClassSpellId(getClassLevelSpellReplacement(slot)?.acquisition ?? slot),
    ),
  )
  const dependent = choices.filter(({ slot }) => {
    const replacement = getClassLevelSpellReplacement(slot)
    return (
      replacement &&
      !altered.has(managedClassSpellId(slot)) &&
      affectedAcquisitions.has(managedClassSpellId(replacement.acquisition))
    )
  })
  const inverse = removeManagedClassSpellMaterialization(character, [...removed, ...dependent])
  // Withdrawing a preparation request retains its learned membership/tag even without current sources.
  const droppedPreparations = edits.flatMap(({ occupied, sameTarget, prepare }) =>
    occupied?.prepare && (!sameTarget || !prepare) ? [occupied] : [],
  )
  const spellProfiles = inverse.spells.spellProfiles.map((profile) => {
    const withdrawals = droppedPreparations.filter(({ slot }) =>
      isManagedClassSpellProfile(slot, profile),
    )
    if (!withdrawals.length) return profile
    return {
      ...profile,
      preparedSpells: profile.preparedSpells.filter(
        (reference) =>
          (isIndependentFixedClassSpell(profile, reference) &&
            !canRetainSpellbookInscription(character, profile.id, reference)) ||
          !withdrawals.some(
            ({ target }) =>
              getSpellReferenceKey(target.name, target.source) === getSpellReferenceKey(reference),
          ),
      ),
    }
  })
  const changed = new Set(edits.map((edit) => edit.id))
  const next = choices.filter((choice) => !changed.has(managedClassSpellId(choice.slot)))
  let revision = watermark
  for (const edit of edits) {
    if (!edit.request.target) continue
    const policy = edit.request.policy
    if (policy !== 'default' && policy !== 'ignore-class-list')
      throw new RangeError('Choose a class-list policy.')
    next.push({
      slot: structuredClone(edit.request.slot),
      target: edit.sameTarget && edit.occupied ? edit.occupied.target : { ...edit.request.target },
      revision: ++revision,
      policy,
      ...(edit.prepare ? { prepare: true } : {}),
    })
  }
  const proposed = preserveDailyClassSpellIntent(character, {
    ...inverse,
    managedClassSpellChoices: next,
    ...(allocations ? { managedClassSpellRevision: revision } : {}),
    spells: { ...inverse.spells, spellProfiles },
  })
  if (getInvalidManagedClassSpellPaths(proposed).length) {
    // If the outgoing spell was learned again later, retain evidence that the later acquisition
    // was valid. The cleared record supplies no spell and the later choice can go dormant.
    const cleared = edits.flatMap(({ request, occupied }) =>
      !request.target && occupied?.slot[1] === 'class-level-spell-replacement'
        ? [{ ...occupied, cleared: true as const }]
        : [],
    )
    next.push(...cleared)
    if (!cleared.length || getInvalidManagedClassSpellPaths(proposed).length)
      throw new RangeError('A class already owns that spell choice or its slot is invalid.')
  }
  const grants = edits.filter((edit) => edit.request.target && !edit.withdraw)
  for (const { request } of grants) {
    if (request.slot[1] === 'class-level-spell-replacement') continue
    if (
      next.some(
        (choice) =>
          choice.slot[1] === 'class-level-spell-replacement' &&
          !choice.cleared &&
          !changed.has(managedClassSpellId(choice.slot)) &&
          choice.slot[3] === request.slot[3] &&
          choice.slot[0][1] === request.slot[0][1] &&
          choice.slot[0][2] === request.slot[0][2] &&
          getSpellNameKey(choice.target.name) === getSpellNameKey(request.target!.name),
      )
    )
      throw new RangeError('Choose another spell or clear this level’s spell replacement first.')
  }
  const projected =
    grants.length ||
    (context?.catalogs &&
      (dependent.length ||
        removed.some(
          ({ slot }) =>
            slot[1] === 'subclass-spell-replacement' || slot[1] === 'class-level-spell-replacement',
        )))
      ? projectManagedClassSpellState(
          proposed,
          context,
          proposed,
          new Set(grants.filter((edit) => !edit.sameTarget).map((edit) => edit.id)),
        )
      : { character: proposed, statuses: [] }
  for (const edit of grants) {
    if (
      edit.request.slot[1] !== 'feature-cantrip' &&
      edit.request.slot[1] !== 'feature-prepared' &&
      edit.request.slot[1] !== 'class-spellbook-specialty' &&
      !edit.sameTarget &&
      edit.request.target &&
      getOptionalClassFixedSpellNamesAtGain(character, edit.request.slot, context?.catalogs).has(
        getSpellNameKey(edit.request.target.name),
      )
    )
      throw new RangeError(
        'Choose another spell; this class already grants that spell at this level.',
      )
    const status = projected.statuses.find(
      (row) => managedClassSpellId(row.choice.slot) === edit.id,
    )
    if (!status?.active)
      throw new RangeError(status?.reason ?? 'The current rules cannot verify this spell choice.')
    if (edit.prepare && !edit.occupied?.prepare && !status.prepared)
      throw new RangeError(
        'This learned spell cannot be prepared within the current preparation limit.',
      )
  }
  if (getInvalidManagedClassSpellPaths(projected.character).length)
    throw new RangeError('The resulting spell ownership could not be verified.')
  return {
    characterPatch: {
      managedClassSpellChoices: next,
      ...(allocations ? { managedClassSpellRevision: revision } : {}),
      spells: preserveDailyClassSpellIntent(proposed, projected.character).spells,
    },
    provenanceUpdate: projected.character.provenance,
  }
}
/** Retire earned slot lifetimes independently of saved choices or current source availability. */
export function retainEarnedManagedClassSpells(
  character: Character,
  nextProgression: CharacterClassEntry[],
): Character {
  const earnedIds = (progression: CharacterClassEntry[]) =>
    new Set(
      progression
        .flatMap((entry) => getManagedClassSpellSlots(entry))
        .filter((slot) => getManagedClassSpellOwnerEntry(slot, progression))
        .map(managedClassSpellId),
    )
  const nextIds = earnedIds(nextProgression)
  // These source-derived slots have no catalog-free quota or level. Retire empty drafts on
  // an owner change or level loss while preserving saved selections that are still earned.
  const belongsTo = (entry: CharacterClassEntry, rule: (typeof clericDomainCantrips)[number]) =>
    norm(entry.name) === 'cleric' &&
    norm(entry.source) === rule.printing &&
    norm(entry.subclass) === rule.subclass &&
    norm(entry.subclassSource) === rule.source
  const ownerKey = (entry: CharacterClassEntry) =>
    JSON.stringify([entry.name, entry.source, entry.subclass, entry.subclassSource].map(norm))
  const lostDynamicProgress = character.classProgression.some(
    (entry) =>
      (isArcaneArcherCantripOwner(entry) ||
        isArcaneDabblerOwner(entry) ||
        (!!entry.subclass &&
          isCatalogCastingCopyOwner(['class', norm(entry.name), norm(entry.source)])) ||
        clericDomainCantrips.some((rule) => belongsTo(entry, rule))) &&
      !nextProgression.some(
        (next) => ownerKey(next) === ownerKey(entry) && next.levels >= entry.levels,
      ),
  )
  // A catalog-defined copy can have earned empty slots even when its source is unavailable.
  const lostClassLevel = character.classProgression.some(
    (entry) =>
      isCatalogCastingCopyOwner(['class', norm(entry.name), norm(entry.source)]) &&
      !nextProgression.some(
        (next) =>
          norm(next.name) === norm(entry.name) &&
          norm(next.source) === norm(entry.source) &&
          next.levels >= entry.levels,
      ),
  )
  const lostSlot =
    lostClassLevel ||
    lostDynamicProgress ||
    [...earnedIds(character.classProgression)].some((id) => !nextIds.has(id))
  const removed = (character.managedClassSpellChoices ?? []).filter((choice) =>
    choice.slot[1] === 'feature-cantrip' ||
    choice.slot[1] === 'feature-prepared' ||
    choice.slot[1] === 'class-level-spell-replacement' ||
    isCatalogDerivedClassSpellSlot(choice.slot) ||
    getSavantSpellbookGain(choice.slot) ||
    getClericArcanaSpellRule(choice.slot)
      ? !getManagedClassSpellOwnerEntry(choice.slot, nextProgression) ||
        !nextProgression.some(
          (entry) =>
            getManagedClassSpellOwnerEntry(choice.slot, [entry]) && entry.levels >= choice.slot[3],
        )
      : !nextIds.has(managedClassSpellId(choice.slot)),
  )
  const progressed = { ...character, classProgression: nextProgression }
  progressed.spells = {
    ...character.spells,
    spellProfiles: character.spells.spellProfiles.map((profile) => {
      const inscription = getSavedSpellbookInscriptionPreparation(character, profile)
      return {
        ...profile,
        preparedSpells: profile.preparedSpells.filter((reference) =>
          reference === inscription
            ? canRetainSpellbookInscription(progressed, profile.id, reference)
            : !canRetainSpellbookInscription(character, profile.id, reference),
        ),
      }
    }),
  }
  if (!lostSlot && !removed.length) return progressed
  const ids = new Set(removed.map((choice) => managedClassSpellId(choice.slot)))
  const inverse = removed.length
    ? preserveDailyClassSpellIntent(
        progressed,
        removeManagedClassSpellMaterialization(progressed, removed),
      )
    : progressed
  let retained = removed.length
    ? character.managedClassSpellChoices?.filter(
        (choice) => !ids.has(managedClassSpellId(choice.slot)),
      )
    : character.managedClassSpellChoices
  for (const choice of retained ?? []) {
    if (!choice.cleared) continue
    const without = retained?.filter((candidate) => candidate !== choice)
    if (!getInvalidManagedClassSpellPaths({ ...inverse, managedClassSpellChoices: without }).length)
      retained = without
  }
  return {
    ...inverse,
    ...(retained !== character.managedClassSpellChoices && { managedClassSpellChoices: retained }),
    // At exhaustion new allocations already reject; removal must remain available without wrapping.
    managedClassSpellRevision: Math.min(
      (character.managedClassSpellRevision ?? 0) + 1,
      Number.MAX_SAFE_INTEGER,
    ),
  }
}

import { isArcaneArcherCantripOwner } from '@/lib/5etools/arcaneArcherCantripSource'
