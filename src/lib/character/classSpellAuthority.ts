import {
  type ArtificerSpellReprints,
  getArtificerReprintListRoutes,
  isTceArtificer,
} from '@/lib/5etools/artificerSpellReprints'
import { isCircleOfTheLand } from '@/lib/5etools/circleOfTheLand'
import { DECLARED_CASTING_LISTS } from '@/lib/5etools/classCastingRules'
import {
  decodeSubclassFeatureReference,
  getDeclaredSubclassSelectionLevel,
} from '@/lib/5etools/classFeatureIdentity'
import type { ResolvedRaceReference } from '@/lib/5etools/entityResolvers'
import {
  divineSoul,
  getCurrentDivineMagic,
  getLegacySorcererSpec,
} from '@/lib/5etools/legacySorcererSubclassRules'
import { OPTIONAL_CLASS_SECTION_RULES } from '@/lib/5etools/optionalClassSectionRules'
import { XPHB_LEGACY_SUBCLASS_KEYS } from '@/lib/5etools/rulesetMetadata'
import { matchesJoinedSpellClassFilter } from '@/lib/5etools/spellFilterSources'
import {
  auditSpellRouteMultiplicity,
  hasUniqueSpellRouteSource,
} from '@/lib/5etools/spellRouteSources'
import { hasWarlockPatronSpellConfiguration } from '@/lib/5etools/warlockPatronConfigurations'
import { getNativeExpandedSpellReferences } from '@/lib/calculations/nativeRacialSpells'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { getEffectiveSources } from '@/lib/sourceCompatibility'
import type { Spell5e, Subclass5e } from '@/types/5etools'
import type { AbilityScores, Character, CharacterClassEntry, SpellProfile } from '@/types/character'
import type { ClassSpellOwner, HomebrewClassCasting } from '@/types/classCasting'
import type { ClassSpellRoute } from '@/types/spellRoutes'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import type { FeatOptionClassGain } from './featOptionProgression'
import { createOptionalClassFeatureActivity } from './optionalClassFeatureActivity'
export interface ManagedClassSpellContext {
  catalogs?: ClassChoiceFeatureCatalogs
  /** Current filtered spell authority only; raw text lookups cannot replenish missing targets. */
  spellsByKey?: Readonly<Record<string, Spell5e>>
  /** Unfiltered classic producers prove inherited oath reprints. Grants still require a visible target. */
  oathSpellSourceByKey?: Readonly<Record<string, Spell5e>>
  classicSpellReprints?: ArtificerSpellReprints
  abilityScores?: AbilityScores
  /** Current non-feature spell providers used to qualify selected feature grants. */
  independentSpellProfiles?: readonly SpellProfile[]
  bookPreparationProfiles?: readonly SpellProfile[]
  /** Resolved only from current filtered race data; retained raw text cannot authorize a list. */
  currentRaceResolution?: ResolvedRaceReference
  featSpellListExpansions?: (
    character: Character,
    gain?: FeatOptionClassGain,
  ) => readonly ReadonlyMap<string, number>[]
}

const norm = normalizeOwnerIdentity
const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
const spellSections = OPTIONAL_CLASS_SECTION_RULES.sections.filter((row) =>
  row.members.every(([kind]) => kind === 'spell'),
)
export const sources = (
  character: Character,
  sourceCatalog?: readonly import('@/types/5etools').SourceBook[],
) =>
  character.allowedSources?.length
    ? new Set(
        getEffectiveSources(character.allowedSources, character.originSystem, sourceCatalog).map(
          norm,
        ),
      )
    : undefined
export const permitted = (allowed: ReadonlySet<string> | undefined, source: string) =>
  !allowed || allowed.has(norm(source))

/** One exact actor path; declared-list owner is intentionally separate from the actual actor owner. */
function routeAllowed(
  character: Character,
  owner: ClassSpellOwner,
  listOwner: readonly [string, string],
  route: ClassSpellRoute,
  context: ManagedClassSpellContext,
  allowOptional: boolean,
) {
  const allowed = sources(character, context?.catalogs?.sourceCatalog)
  if (
    route[3] !== listOwner[0] ||
    route[4] !== listOwner[1] ||
    ![route[2], route[4], ...(route[6] === null ? [] : [route[6]])].every((source) =>
      permitted(allowed, source),
    )
  )
    return false
  const ownSectionPath =
    owner[0] === 'class' &&
    owner[2] === 'phb' &&
    route[6] === 'tce' &&
    owner[1] === route[3] &&
    owner[2] === route[4]
  if (!ownSectionPath) return true
  const section = spellSections.find((row) => equal(row.owner, owner))
  if (!allowOptional || !section) return false
  const printedMember = section.members.some(
    ([kind, name, source]) =>
      kind === 'spell' &&
      getSpellReferenceKey(name, source) === getSpellReferenceKey(route[1], route[2]),
  )
  if (!printedMember) {
    // Homebrew authors declare target membership; the certified section still supplies adoption.
    // Require the exact predicate on the current approved, bundle-filtered target, not stale text.
    const candidates = Object.values(context.spellsByKey ?? {}).filter(
      (spell) =>
        getSpellReferenceKey(spell.name, spell.source) === getSpellReferenceKey(route[1], route[2]),
    )
    const current = candidates.length === 1 ? candidates[0] : undefined
    const checked = current?.installedHomebrew
      ? auditSpellRouteMultiplicity([current])[0]
      : undefined
    const authoredMember =
      checked &&
      hasUniqueSpellRouteSource(checked) &&
      checked.classSpellRouteDiagnostics?.length === 0 &&
      checked.classSpellRoutes?.some((candidate) => equal(candidate, route))
    if (!authoredMember) return false
  }
  return createOptionalClassFeatureActivity(character, context.catalogs).states.some(
    (row) =>
      row.root.target === section.target && equal(row.root.owner, owner) && row.state === 'active',
  )
}

function exactSubclassPath(
  spell: Spell5e,
  entry: CharacterClassEntry,
  provider: Subclass5e,
  requestedTarget?: string,
) {
  const requested = requestedTarget?.startsWith('subclass-feature|')
    ? decodeSubclassFeatureReference(requestedTarget.slice('subclass-feature|'.length))
    : undefined
  const className = norm(requested?.className ?? entry.name)
  const classSource = norm(requested?.classSource ?? entry.source)
  const shortName = norm(provider.shortName ?? provider.name)
  const names = new Set([norm(provider.name), shortName])
  const subSource = norm(requested?.subclassSource ?? entry.subclassSource)
  if (!shortName || !subSource || (requested && norm(requested.subclassShortName) !== shortName))
    return false
  return (
    spell.classes?.fromSubclass?.some(
      (row) =>
        norm(row.class.name) === className &&
        norm(row.class.source) === classSource &&
        norm(row.subclass.source) === subSource &&
        (row.subclass.name !== undefined || row.subclass.shortName !== undefined) &&
        (row.subclass.name === undefined || names.has(norm(row.subclass.name))) &&
        (row.subclass.shortName === undefined || norm(row.subclass.shortName) === shortName),
    ) === true
  )
}

export function isBackgroundFeatSpellListOption(
  character: Character,
  spell: Spell5e,
  classes: string,
) {
  return (
    !spell.sourceIdentityConflict &&
    classes
      .split(';')
      .some((name) =>
        hasCurrentClassSpellListRoute(
          character,
          { name, source: character.originSystem === '2024' ? 'XPHB' : 'PHB', levels: 1 },
          spell,
          {},
          { directOnly: true, allowOptional: false },
        ),
      )
  )
}

/** Current list membership, independent of numeric gain/level and every hard selection bound. */
export function hasCurrentClassSpellListRoute(
  character: Character,
  entry: CharacterClassEntry,
  spell: Spell5e,
  context: ManagedClassSpellContext,
  options: {
    owner?: ClassSpellOwner
    requestedTarget?: string
    allowOptional?: boolean
    directOnly?: boolean
    expandedAtGain?: ReadonlyMap<string, number>
    /** Exact feature already certified for the current class choice or preparation. */
    castingFeature?: string
    /** Direct class casting already checked against the current catalog and feature. */
    authoredCasting?: HomebrewClassCasting
    acquisitionLevel?: number
  } = {},
) {
  const allowed = sources(character, context?.catalogs?.sourceCatalog)
  if (!permitted(allowed, spell.source)) return false
  const owner: ClassSpellOwner = options.owner ?? ['class', norm(entry.name), norm(entry.source)]
  const checked = auditSpellRouteMultiplicity([spell])[0]
  if (options.directOnly && checked.classSpellRouteDiagnostics?.length !== 0) return false
  const routes = checked.classSpellRouteSource ? (checked.classSpellRoutes ?? []) : []
  const authored = options.authoredCasting
  if (authored && hasUniqueSpellRouteSource(checked) && permitted(allowed, owner[2])) {
    const key = getSpellReferenceKey(checked.name, checked.source)
    if (authored.spellList?.some((reference) => getSpellReferenceKey(reference) === key))
      return true
    if (authored.listBase) {
      const list: [string, string] = [norm(authored.listBase.name), norm(authored.listBase.source)]
      const exact = context.catalogs?.classes?.filter(
        (row) =>
          norm(row.name) === list[0] &&
          norm(row.source) === list[1] &&
          !row.sourceIdentityConflict &&
          !row.installedHomebrew,
      )
      if (
        exact?.length === 1 &&
        routes.some((route) =>
          routeAllowed(character, ['class', ...list], list, route, context, false),
        )
      )
        return true
    }
  }
  const lists = options.requestedTarget
    ? DECLARED_CASTING_LISTS[options.requestedTarget]
    : undefined
  const listOwners = lists ?? [[owner[1], owner[2]]]
  if (
    listOwners.some(([name, source]) =>
      routes.some(
        (route) =>
          (!options.directOnly || matchesJoinedSpellClassFilter(route, [name])) &&
          routeAllowed(
            character,
            owner,
            [name, source],
            route,
            context,
            options.allowOptional !== false,
          ),
      ),
    )
  )
    return true
  if (
    character.originSystem === '2024' &&
    isTceArtificer(entry) &&
    owner[0] === 'class' &&
    owner[1] === 'artificer' &&
    owner[2] === 'tce' &&
    checked.classSpellRouteSource?.input.targetOccurrences.length === 1 &&
    permitted(allowed, entry.source) &&
    getArtificerReprintListRoutes(spell, context.classicSpellReprints).some(
      (route) =>
        route[3] === 'artificer' &&
        route[4] === 'tce' &&
        matchesJoinedSpellClassFilter(route, ['artificer']) &&
        (route[6] === null || permitted(allowed, route[6])),
    )
  )
    return true
  if (options.directOnly) return false
  const target = getSpellReferenceKey(spell.name, spell.source)
  if (options.expandedAtGain?.get(target) === spell.level && hasUniqueSpellRouteSource(spell))
    return true
  if (
    spell.level > 0 &&
    !spell.sourceIdentityConflict &&
    (options.castingFeature === 'Spellcasting' || options.castingFeature === 'Pact Magic') &&
    context
      .featSpellListExpansions?.(
        character,
        options.acquisitionLevel === undefined
          ? undefined
          : {
              className: entry.name,
              classSource: entry.source,
              classLevel: options.acquisitionLevel,
            },
      )
      .some((expansion) => expansion.get(target) === spell.level) &&
    hasUniqueSpellRouteSource(spell)
  )
    return true
  const currentParent = context.catalogs?.classes?.filter(
    (row) => norm(row.name) === norm(entry.name) && norm(row.source) === norm(entry.source),
  )
  const currentSubclasses =
    currentParent?.length === 1
      ? currentParent[0].subclasses?.filter(
          (row) =>
            norm(row.name) === norm(entry.subclass) &&
            norm(row.source) === norm(entry.subclassSource) &&
            norm(row.className) === norm(entry.name) &&
            norm(row.classSource) === norm(entry.source),
        )
      : []
  const currentSubclass = currentSubclasses?.length === 1 ? currentSubclasses[0] : undefined
  if (
    currentSubclass?.homebrewSubclassSpells &&
    !currentParent?.[0]?.sourceIdentityConflict &&
    !currentSubclass.sourceIdentityConflict &&
    owner[0] === 'class' &&
    owner[1] === norm(entry.name) &&
    owner[2] === norm(entry.source) &&
    !options.requestedTarget &&
    allowed?.has(norm(currentSubclass.source)) &&
    permitted(allowed, entry.source) &&
    hasUniqueSpellRouteSource(spell) &&
    currentSubclass.homebrewSubclassSpells.some(
      (grant) =>
        grant.mode === 'expanded' &&
        grant.classLevel <= Math.min(entry.levels, options.acquisitionLevel ?? entry.levels) &&
        grant.spellLevel === spell.level &&
        getSpellReferenceKey(grant.reference) === target,
    )
  )
    return true
  if (
    currentSubclasses?.length === 1 &&
    !isCircleOfTheLand(entry.name, entry.source, entry.subclass ?? '', entry.subclassSource) &&
    !hasWarlockPatronSpellConfiguration(entry) &&
    permitted(allowed, entry.subclassSource ?? '') &&
    exactSubclassPath(spell, entry, currentSubclasses[0], options.requestedTarget)
  ) {
    const parent = currentParent?.[0]
    const subclassGain = getDeclaredSubclassSelectionLevel(parent?.classFeatureRefs)
    const levelAtAcquisition = Math.min(entry.levels, options.acquisitionLevel ?? entry.levels)
    if (subclassGain !== undefined && levelAtAcquisition >= subclassGain) {
      if (getLegacySorcererSpec(entry) !== divineSoul) return true
      const magic = parent && getCurrentDivineMagic(parent, currentSubclasses[0])
      if (magic && levelAtAcquisition >= magic.rules.level) return true
    }
  }
  const resolution = context.currentRaceResolution
  if (
    !resolution?.parentRace ||
    !permitted(allowed, resolution.parentRace.source) ||
    (character.subrace &&
      (!resolution.subraceData || !permitted(allowed, resolution.subraceData.source)))
  )
    return false
  if (
    Object.values(context.spellsByKey ?? {}).filter(
      (row) => getSpellReferenceKey(row.name, row.source) === target,
    ).length !== 1
  )
    return false
  return [...getNativeExpandedSpellReferences(character, resolution)].some(
    (reference) => getSpellReferenceKey(reference) === target,
  )
}

/** Magical Secrets uses current published class membership of the exact spell printing. */
export function hasBardMagicalSecretsRoute(
  character: Character,
  spell: Spell5e,
  source: 'phb' | 'xphb',
  context?: ManagedClassSpellContext,
) {
  const allowed = sources(character, context?.catalogs?.sourceCatalog)
  const checked = auditSpellRouteMultiplicity([spell])[0]
  return (
    checked.classSpellRouteSource?.input.targetOccurrences.length === 1 &&
    checked.classSpellRoutes?.some(
      (route) =>
        (source === 'phb' ||
          (route[4] === 'xphb' && ['cleric', 'druid', 'wizard'].includes(route[3]))) &&
        matchesJoinedSpellClassFilter(route, [route[3]]) &&
        permitted(allowed, route[2]) &&
        permitted(allowed, route[4]) &&
        (route[6] === null || permitted(allowed, route[6])),
    ) === true
  )
}

export function currentClasses(character: Character, context?: ManagedClassSpellContext) {
  const allowed = sources(character, context?.catalogs?.sourceCatalog)
  const catalog = context?.catalogs?.classes ?? []
  return catalog
    .filter(
      (row) =>
        permitted(allowed, row.source) &&
        catalog.filter(
          (other) => norm(other.name) === norm(row.name) && norm(other.source) === norm(row.source),
        ).length === 1,
    )
    .map((row) => ({
      ...row,
      subclasses: row.subclasses?.filter(
        (subclass) =>
          permitted(allowed, subclass.source) ||
          // Retained subclasses are selectable under 2024 rules. Their spell grants and
          // individual spell sources still require the usual authority.
          (character.originSystem === '2024' &&
            !subclass.sourceIdentityConflict &&
            subclass.className === row.name &&
            subclass.classSource === row.source &&
            XPHB_LEGACY_SUBCLASS_KEYS.has(
              [row.name, row.source, subclass.name, subclass.source].join('|'),
            )),
      ),
    }))
}
