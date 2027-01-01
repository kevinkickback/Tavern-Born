import {
  type ClassicSpellReprints,
  getClassicSpellReprints,
} from '@/lib/5etools/classicSpellReprints'
import {
  readDeclaredInvocationCast,
  readFixedInvocationSpell,
  readSupplementalInvocationCast,
} from '@/lib/5etools/declaredInvocationCasting'
import {
  getCurrentSelectedClass,
  permitsClassRuleSource,
} from '@/lib/5etools/earnedClassFeatureSource'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import {
  auditSpellRouteMultiplicity,
  hasUniqueSpellRouteSource,
} from '@/lib/5etools/spellRouteSources'
import { isRevisedInvocationSelection } from '@/lib/5etools/warlockInvocationCantripSource'
import { toAbilityName } from '@/lib/calculations/abilityNames'
import {
  formatSpellReference,
  getSpellReferenceKey,
  parseSpellReference,
} from '@/lib/calculations/spellIdentity'
import { toClassProfileId } from '@/lib/calculations/spellProfiles.constants'
import { renderEntriesToText } from '@/lib/entryText'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import type { Spell5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import {
  getInvocationLeaf,
  getInvocationSpellMinimumLevel,
  isInvocationPool,
  isInvocationPoolId,
} from './atWillInvocationRules'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getClassChoiceFeatureId } from './classChoiceIdentity'
import {
  getDeclaredInvocationLeaf,
  getDeclaredInvocationRequirement,
} from './declaredInvocationPrerequisites'
import {
  type ClassChoicePrerequisiteContext,
  getEffectiveClassChoiceFeatureRoutes,
} from './effectiveClassChoiceFeatures'
import type { ClassFixedSpellStatus } from './optionalClassFixedSpells'
import {
  getSavedRevisedInvocationOwner,
  hasEarnedRevisedInvocationSlots,
} from './warlockInvocationChoices'

/** Project authored Invocation spells after resolving choices, without saving another owner or slot. */
export function projectDeclaredInvocationSpells(
  character: Character,
  catalogs: ClassChoiceFeatureCatalogs | undefined,
  prerequisites: ClassChoicePrerequisiteContext,
  spellsByKey: Readonly<Record<string, Spell5e>> | undefined,
  rawSpellsByKey?: Readonly<Record<string, Spell5e>>,
) {
  const statuses: ClassFixedSpellStatus[] = []
  if (!character.classChoiceSelections?.some(({ choiceId }) => isInvocationPoolId(choiceId)))
    return { character, statuses }

  let reprints: ClassicSpellReprints | undefined
  let profiles = character.spells.spellProfiles
  const routes = getEffectiveClassChoiceFeatureRoutes(character, catalogs, prerequisites)
  for (const { choice, selection, option, ambiguousInvocationPool } of routes.selectedOptions) {
    const revised = isRevisedInvocationSelection(selection)
    if (
      !isInvocationPool(choice) ||
      ambiguousInvocationPool ||
      !permitsClassRuleSource(character, selection.classSource, catalogs?.sourceCatalog) ||
      !permitsClassRuleSource(character, option.source, catalogs?.sourceCatalog) ||
      (revised && !permitsClassRuleSource(character, 'XPHB', catalogs?.sourceCatalog)) ||
      character.classChoiceSelections?.filter((row) => row.choiceId === selection.choiceId)
        .length !== 1
    )
      continue
    const exact = getInvocationLeaf(option, catalogs)?.feature
    const homebrew = exact?.homebrewChoice
    if (homebrew && (homebrew.id !== choice.id || !homebrew.spell)) continue
    const feature =
      revised && !homebrew ? getDeclaredInvocationLeaf(choice, option, catalogs) : exact
    if (!feature) continue
    const fixed = !homebrew && readFixedInvocationSpell(feature)
    const declared = revised && !homebrew ? readDeclaredInvocationCast(feature) : undefined
    const supplemental = revised && !homebrew ? readSupplementalInvocationCast(feature) : undefined
    const cast = homebrew?.spell
      ? {
          reference: homebrew.spell,
          ability: undefined,
          learned: false,
          rules: (feature.entries ?? []).join(' '),
        }
      : (declared ??
        ((supplemental || (fixed && fixed.limited)) &&
          fixed && {
            reference: fixed.reference,
            ability: undefined,
            learned: false,
            rules: fixed.rules,
          }))
    if (!cast) continue
    const owner = revised
      ? getSavedRevisedInvocationOwner(character, selection)
      : character.classProgression.find(
          (row) =>
            norm(row.name) === norm(selection.className) &&
            norm(row.source) === norm(selection.classSource),
        )
    const cls = owner && getCurrentSelectedClass(character, owner, catalogs)
    const minimum =
      homebrew?.minimumLevel ??
      (supplemental
        ? getDeclaredInvocationRequirement(choice, option, catalogs)?.level
        : declared
          ? choice.level
          : getInvocationSpellMinimumLevel(feature, revised ? 'xphb' : 'phb'))
    if (
      !owner ||
      !cls ||
      !minimum ||
      owner.levels < minimum ||
      (revised && !hasEarnedRevisedInvocationSlots(choice, selection.selected, owner.levels))
    )
      continue
    const needsReprint = supplemental && norm(parseSpellReference(cast.reference).source) === 'phb'
    if (needsReprint) reprints ??= getClassicSpellReprints(rawSpellsByKey)
    const reprint = needsReprint
      ? reprints?.byClassic.get(getSpellReferenceKey(cast.reference))
      : undefined
    const reference = reprint?.revised ?? cast.reference
    const key = getSpellReferenceKey(reference)
    const candidates = supplemental
      ? Object.values(spellsByKey ?? {}).filter(
          (spell) => getSpellReferenceKey(spell.name, spell.source) === key,
        )
      : undefined
    const resolved =
      (!needsReprint || reprint) &&
      (candidates
        ? candidates.length === 1 && candidates[0]
        : resolveSpellReference(reference, spellsByKey ?? {}))
    const spell = resolved && auditSpellRouteMultiplicity([resolved])[0]
    const abilityMatches =
      !cast.ability || toAbilityName(cls.spellcastingAbility ?? '') === cast.ability
    const available =
      abilityMatches &&
      !!spell &&
      Number.isInteger(spell.level) &&
      spell.level > 0 &&
      spell.level <= 9 &&
      (!supplemental || spell.classSpellRouteSource?.input.targetOccurrences.length === 1) &&
      (!homebrew || (!spell.sourceIdentityConflict && hasUniqueSpellRouteSource(spell))) &&
      (!reprint || spell.level === reprint.classic.level) &&
      getSpellReferenceKey(spell.name, spell.source) === key &&
      permitsClassRuleSource(character, spell.source, catalogs?.sourceCatalog) &&
      !spell.classSpellRouteDiagnostics?.length
    statuses.push({
      owner: ['class', norm(owner.name), norm(owner.source)],
      target: getClassChoiceFeatureId(selection, option),
      featureName: feature.name,
      reference: available ? formatSpellReference(spell.name, spell.source) : reference,
      level: option.slotLevel,
      active: available,
      prepared: false,
      castOnly: cast.learned
        ? { castingTime: 'Magic Action' }
        : (
              homebrew
                ? homebrew.ignoresMaterial
                : /\bwithout (?:using|expending) material components\b/i.test(cast.rules)
            )
          ? { ignoresMaterial: true }
          : {},
      ...(available
        ? {
            castingNote: `${feature.name} (${feature.source}) — ${renderEntriesToText([cast.rules]).replace(/\s+([,.])/g, '$1')}`,
          }
        : {
            reason: abilityMatches
              ? 'Restore the exact spell printing from enabled content.'
              : 'Restore the Invocation’s declared class casting ability.',
          }),
    })
    if (available && cast.learned) {
      const id = toClassProfileId(owner.name, owner.source)
      profiles = profiles.map((profile) =>
        profile.id === id &&
        !profile.spellsKnown.some((spell) => getSpellReferenceKey(spell) === key)
          ? {
              ...profile,
              spellsKnown: [...profile.spellsKnown, cast.reference],
              fixedSpells: [...(profile.fixedSpells ?? []), cast.reference],
            }
          : profile,
      )
    }
  }
  return {
    character:
      profiles === character.spells.spellProfiles
        ? character
        : { ...character, spells: { ...character.spells, spellProfiles: profiles } },
    statuses,
  }
}
