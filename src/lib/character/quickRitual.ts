import { getCoreFeatSpellKind, getCoreFeatSpellRule } from '@/lib/5etools/coreFeatSpellRules'
import type { EntityLookupSet } from '@/lib/5etools/entityResolvers'
import { asArray, asObject } from '@/lib/5etools/parsers/shared'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { hasUniqueSpellRouteSource } from '@/lib/5etools/spellRouteSources'
import { hasActiveMysticArcanum } from '@/lib/calculations/managedSpellCasting'
import {
  getSpellReferenceKey,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import type { SpellcastingClassDetail } from '@/lib/calculations/spellProfiles.casting'
import { isRitualSpell } from '@/lib/calculations/spellUtils'
import type { Feat5e, Spell5e } from '@/types/5etools'
import type { Character, SpellProfile } from '@/types/character'
import { hasCurrentFeatCastingOwner } from './featCastingOwner'
import { getFeatSetupOwners } from './featSetupOwners'
import type { ManagedClassSpellStatus } from './managedClassSpells'

const quickRitualText =
  'Once per long rest, cast one prepared ritual spell in its normal casting time without using a spell slot.'
const quickRitualDeclaration =
  "With this benefit, you can cast a {@variantrule Ritual|XPHB} spell that you have prepared using its regular casting time rather than the extended time for a {@variantrule Ritual|XPHB}. Doing so doesn't require a spell slot. Once you cast the spell in this way, you can't use this benefit again until you finish a {@variantrule Long Rest|XPHB}."

export interface QuickRitual {
  description: string
  used: boolean
  spells: Spell5e[]
}

function hasQuickRitualDeclaration(feat: Feat5e) {
  if (getCoreFeatSpellRule(feat)?.kind !== 'revised-ritual') return false
  const entries = asArray(feat.entries)
    .map(asObject)
    .filter((entry) => entry.type === 'entries' && entry.name === 'Quick Ritual')
  if (entries.length !== 1) return false
  const details = asArray(entries[0].entries)
  return details.length === 1 && details[0] === quickRitualDeclaration
}

export function deriveQuickRitual(
  character: Character,
  feats: readonly Feat5e[],
  lookups: EntityLookupSet,
  featProfiles: readonly SpellProfile[],
  classes: readonly SpellcastingClassDetail[],
  managedStatuses: readonly ManagedClassSpellStatus[],
): QuickRitual | undefined {
  if (character.originSystem !== '2024') return
  const matches = feats.filter((feat) => getCoreFeatSpellKind(feat) === 'revised-ritual')
  if (
    matches.length !== 1 ||
    !hasQuickRitualDeclaration(matches[0]) ||
    !getFeatSetupOwners(character, matches).some(
      (owner) => owner.data && hasCurrentFeatCastingOwner(character, owner, lookups),
    )
  )
    return
  const classProfiles = new Map(classes.map((entry) => [entry.profileId, entry]))
  const spells = new Map<string, Spell5e>()
  for (const profile of [...character.spells.spellProfiles, ...featProfiles]) {
    if (profile.type === 'racial') continue
    const classOwner = classProfiles.get(profile.id)
    if (profile.type === 'class' && !classOwner) continue
    const prepared = [
      ...profile.preparedSpells,
      ...(profile.alwaysPreparedSpells ?? []),
      ...(profile.alwaysPrepared || classOwner?.isLevelOnlyPreparedCaster
        ? profile.spellsKnown.filter(
            (reference) => !hasActiveMysticArcanum(managedStatuses, reference, profile),
          )
        : []),
    ]
    for (const reference of prepared) {
      if (!isSourceQualifiedSpellReference(reference)) continue
      const spell = resolveSpellReference(reference, lookups.spellsByKey ?? {})
      const key = getSpellReferenceKey(reference)
      if (
        spell &&
        !spell.sourceIdentityConflict &&
        getSpellReferenceKey(spell.name, spell.source) === key &&
        hasUniqueSpellRouteSource(spell) &&
        isRitualSpell(spell)
      )
        spells.set(key, spell)
    }
  }
  return {
    description: quickRitualText,
    used: character.quickRitualUsed === true,
    spells: [...spells.values()].sort((left, right) => left.name.localeCompare(right.name)),
  }
}
