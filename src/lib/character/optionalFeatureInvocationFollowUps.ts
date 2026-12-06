import {
  getInvocationTranscriptionMaxSpellRank,
  hasExactInvocationBookSpellSource,
  readDeclaredInvocationBook,
  readDeclaredInvocationRituals,
} from '@/lib/5etools/declaredInvocationBook'
import {
  getCurrentSelectedClass,
  permitsClassRuleSource,
} from '@/lib/5etools/earnedClassFeatureSource'
import { buildSpellLookup } from '@/lib/5etools/lookups'
import { auditSpellRouteMultiplicity } from '@/lib/5etools/spellRouteSources'
import {
  getInvocationActorKey,
  getRevisedInvocationCantripRule,
  meetsInvocationCantripCondition,
} from '@/lib/5etools/warlockInvocationCantripSource'
import { getSpellNameKey } from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity as norm } from '@/lib/provenance/normalization'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { OptionalFeatureLike, Spell5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import { getEffectiveClassChoiceFeatureRoutes } from './effectiveClassChoiceFeatures'
import { projectManagedClassSpellState } from './managedClassSpells'
import { getIndependentPreparedNames } from './selectedFeatureSpells'
import { getInvocationRepeatKey } from './warlockInvocationChoices'

function group(label: string, count: number, pool: readonly Spell5e[]) {
  return {
    label,
    count,
    pool: pool.map((spell) => ({
      ...spell,
      reference: `${spell.name}|${spell.source}`,
    })),
  }
}

export function getInvocationSpellFollowUp(
  character: Character,
  feature: OptionalFeatureLike,
  parent: string,
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  if (!catalogs || !getFeatureIsInvocation(feature)) return
  const cantrip = getRevisedInvocationCantripRule(feature)
  const book = readDeclaredInvocationBook(feature)
  const rituals = book ? undefined : readDeclaredInvocationRituals(feature)
  if (!cantrip && !book && !rituals) return
  const spells = (catalogs.spells ?? []).filter(
    (spell) => !spell.sourceIdentityConflict && permitsClassRuleSource(character, spell.source),
  )
  const context = { catalogs, spellsByKey: buildSpellLookup(spells) }
  const managed = cantrip || book ? projectManagedClassSpellState(character, context) : undefined
  if (cantrip) {
    const minimum = cantrip.prerequisite.level
    const native = getEffectiveClassChoiceFeatureRoutes(character, catalogs, {
      knownWarlockCantrips: managed?.knownWarlockCantrips,
    })
    const usedTargets = new Set(
      native.selectedOptions.map(({ option }) => getInvocationRepeatKey(option)),
    )
    const pool = character.classProgression
      .flatMap((entry) =>
        norm(entry.name) === 'warlock' &&
        entry.levels >= minimum &&
        getCurrentSelectedClass(character, entry, catalogs)
          ? (managed?.knownWarlockCantrips.get(getInvocationActorKey(entry)) ?? [])
          : [],
      )
      .filter(
        (spell) =>
          meetsInvocationCantripCondition(spell, cantrip.condition) &&
          !usedTargets.has(
            getInvocationRepeatKey({
              entityType: 'optionalFeature',
              name: feature.name,
              source: feature.source,
              invocationCantrip: { name: spell.name, source: spell.source },
            }),
          ),
      )
    return {
      kind: 'invocation-spells' as const,
      usage: 'target' as const,
      parent,
      groups: [group('Warlock cantrip', 1, pool)],
    }
  }
  const prepared =
    book &&
    getIndependentPreparedNames(character, {
      ...context,
      bookPreparationProfiles: managed?.bookPreparationProfiles,
    })
  const currentSpells = auditSpellRouteMultiplicity(spells).filter(
    (spell) =>
      getSourceCompatibility(spell.source, character.originSystem).compatible &&
      hasExactInvocationBookSpellSource(spell),
  )
  const eligible = currentSpells.filter(
    (spell) =>
      spell.classSpellRoutes?.some((route) =>
        [route[2], route[4], route[6]].every(
          (source) => !source || permitsClassRuleSource(character, source),
        ),
      ) && !(prepared && prepared.has(getSpellNameKey(spell.name))),
  )
  const ritualPool = (level: number) =>
    eligible.filter((spell) => spell.level === level && spell.meta?.ritual)
  if (book)
    return {
      kind: 'invocation-spells' as const,
      usage: 'book' as const,
      parent,
      groups: [
        group(
          'Cantrip',
          book.cantrips.count,
          eligible.filter((spell) => spell.level === book.cantrips.filter?.level),
        ),
        group('Ritual', book.rituals.count, ritualPool(book.rituals.filter?.level ?? 1)),
      ],
    }
  if (rituals) {
    const declaration = rituals.transcription
    const actor =
      declaration &&
      character.classProgression.find(
        (entry) =>
          norm(entry.name) === norm(declaration.printedClass) &&
          !!getCurrentSelectedClass(character, entry, catalogs),
      )
    const maxRank =
      declaration && actor
        ? getInvocationTranscriptionMaxSpellRank(actor.levels, declaration.roundUp)
        : 0
    return {
      kind: 'invocation-spells' as const,
      usage: 'ritual' as const,
      parent,
      groups: [
        group('Ritual', rituals.rituals.count, ritualPool(rituals.rituals.filter?.level ?? 1)),
      ],
      transcription:
        declaration && actor
          ? {
              ...declaration,
              pool: currentSpells.filter(
                (spell) => spell.level > 0 && spell.level <= maxRank && spell.meta?.ritual,
              ),
            }
          : undefined,
    }
  }
}

function getFeatureIsInvocation(feature: OptionalFeatureLike) {
  return (
    Array.isArray(feature.featureType) &&
    feature.featureType.includes('EI') &&
    !feature.sourceIdentityConflict
  )
}
