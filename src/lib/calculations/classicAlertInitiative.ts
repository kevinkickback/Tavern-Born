import { findClassReference } from '@/lib/5etools/classReference'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { isSameGrantSource } from '@/lib/character/commands/featCommandIdentity'
import { getFeatClassSlot } from '@/lib/character/featClassSlot'
import { getCurrentOriginFeatGrants } from '@/lib/character/featPrerequisiteEvidence'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import { isExactOriginFeatChoice } from '@/lib/provenance/featSelectionIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Feat5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import type { CharacterEffect } from '@/types/effects'
import { resolveCurrentOriginFeatChoicePool } from './featChoices'

const CLASSIC_ALERT = { name: 'Alert', source: 'PHB' }
const CLASSIC_ALERT_INITIATIVE = 'You gain a +5 bonus to initiative.'

export function deriveClassicAlertInitiative(
  character: Character,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
): CharacterEffect[] {
  const matches = feats.filter(
    (feat) =>
      normalizeOwnerIdentity(feat.name) === 'alert' &&
      normalizeOwnerIdentity(feat.source) === 'phb',
  )
  const [alert] = matches
  if (matches.length !== 1 || alert.sourceIdentityConflict || !Array.isArray(alert.entries))
    return []
  const declaresBonus = alert.entries.some(
    (entry) =>
      entry === CLASSIC_ALERT_INITIATIVE ||
      (entry &&
        typeof entry === 'object' &&
        'type' in entry &&
        entry.type === 'list' &&
        'items' in entry &&
        Array.isArray(entry.items) &&
        entry.items.includes(CLASSIC_ALERT_INITIATIVE)),
  )
  if (!declaresBonus) return []

  const selected = getFeatSetupOwners(character, [alert]).some(({ target, data, provider }) => {
    // A fixed tag does not establish a player election.
    if (!data || provider) return false
    if (target.provenanceChoiceId) {
      const savedChoices = character.provenance.choices.filter(
        ({ domain, id }) => domain === 'feats' && id === target.provenanceChoiceId,
      )
      if (savedChoices.length !== 1) return false
      const [saved] = savedChoices
      const current = getCurrentOriginFeatGrants(character, lookups).choices.find(
        ({ id }) => id === target.provenanceChoiceId,
      )
      return (
        !!current &&
        isSameGrantSource(saved.sourceTag, current.sourceTag) &&
        saved.selectedRefs?.length === saved.selected.length &&
        saved.selected.some((name) => normalizeOwnerIdentity(name) === 'alert') &&
        saved.selected.length <= current.chooseCount &&
        resolveCurrentOriginFeatChoicePool(
          [alert],
          isExactOriginFeatChoice(current) ? saved : current,
          character,
          Object.values(lookups.backgroundsByKey ?? {}),
          Object.values(lookups.racesByKey ?? {}),
        ).eligibleFeats.length === 1
      )
    }
    const slot = getFeatClassSlot(target)
    return (
      !slot ||
      (findClassReference(
        { name: slot.className, source: slot.classSource },
        character.classProgression,
      )?.levels ?? 0) >= slot.classLevel
    )
  })
  return selected
    ? [
        {
          id: 'feat:Alert|PHB:initiative',
          label: CLASSIC_ALERT.name,
          source: { kind: 'feat', ...CLASSIC_ALERT },
          target: { kind: 'initiative' },
          operation: { kind: 'add', value: 5 },
        },
      ]
    : []
}
