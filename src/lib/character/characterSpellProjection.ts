import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import {
  getFixedClassSpellCastingNotes,
  getManagedSpellCastingNotes,
  hasActiveMysticArcanum,
  isFixedClassSpellProfile,
} from '@/lib/calculations/managedSpellCasting'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import {
  buildRacialSpellcastingDetails,
  type SpellcastingClassDetail,
  type SpellcastingNumbers,
} from '@/lib/calculations/spellProfiles.casting'
import {
  formatCastingTime,
  formatComponents,
  formatDuration,
  formatRange,
  isRitualSpell,
} from '@/lib/calculations/spellUtils'
import type { AtWillInvocationSpellStatus } from '@/lib/character/atWillInvocationSpells'
import { isManagedClassSpellProfile } from '@/lib/character/managedClassSpellIdentity'
import type { ManagedClassSpellStatus } from '@/lib/character/managedClassSpells'
import type { ClassFixedSpellStatus } from '@/lib/character/optionalClassFixedSpells'
import type { Spell5e } from '@/types/5etools'
import type { Character } from '@/types/character'
export interface CharacterSheetSpellcastingSource extends SpellcastingNumbers {
  sourceName: string
  source: string
  sourceType: 'class' | 'racial' | 'feat' | 'unassigned'
  classDetail?: SpellcastingClassDetail
}

export interface CharacterSheetSpellRow {
  id?: string
  name: string
  prepared: boolean
  castOnly?: true
  allowsSpellSlots?: true
  level: string
  castingTimeAndDuration: string
  castingTime: string
  duration: string
  range: string
  components: string
  castingNote?: string
  notes: string
  concentration: boolean
  ritual: boolean
  material: boolean
  castingOwners?: Array<{ profileId?: string; name: string }>
  pageReference?: string
  savingThrows?: string[]
  requiresAttackRoll?: boolean
}

export function spellProfileReferences(profile: Character['spells']['spellProfiles'][number]) {
  return [
    ...(profile.cantrips ?? []),
    ...(profile.spellsKnown ?? []),
    ...(profile.preparedSpells ?? []),
    ...(profile.fixedSpells ?? []),
    ...(profile.alwaysPreparedSpells ?? []),
  ]
}

export function buildSpellRows(
  profiles: Character['spells']['spellProfiles'],
  spellsByKey: Readonly<Record<string, Spell5e>>,
  castingDetails: readonly SpellcastingClassDetail[],
  statuses: readonly ManagedClassSpellStatus[],
  fixedStatuses: readonly ClassFixedSpellStatus[],
  invocationSpells: readonly AtWillInvocationSpellStatus[],
  featCastings: CharacterCalculationContext['featCastings'],
  targetingNotes: CharacterCalculationContext['featSpellTargetingNotes'],
): CharacterSheetSpellRow[] {
  const prepared = new Set<string>()
  const cantrips = new Set<string>()
  const leveled = new Set<string>()
  const references: string[] = []
  const castingOwners = new Map<string, NonNullable<CharacterSheetSpellRow['castingOwners']>>()
  const addOwner = (reference: string, name: string, profileId?: string) => {
    const key = getSpellReferenceKey(reference)
    const owners = castingOwners.get(key) ?? []
    owners.push({ name, profileId })
    castingOwners.set(key, owners)
  }
  const fixedCasting = fixedStatuses.filter(
    (status) =>
      status.castingNote && profiles.some((profile) => isFixedClassSpellProfile(status, profile)),
  )
  for (const profile of profiles) {
    for (const reference of spellProfileReferences(profile)) {
      references.push(reference)
      addOwner(reference, profile.className || profile.raceName || profile.label, profile.id)
    }
    const ownerCantrips = new Set(
      profile.cantrips.map((reference) => getSpellReferenceKey(reference)),
    )
    for (const key of ownerCantrips) cantrips.add(key)
    for (const reference of profile.spellsKnown) leveled.add(getSpellReferenceKey(reference))
    // Readiness and fixed fields may mirror that owner's cantrip; another owner's
    // cantrip must never erase a separately saved leveled contribution.
    for (const reference of [
      ...profile.preparedSpells,
      ...(profile.fixedSpells ?? []),
      ...(profile.alwaysPreparedSpells ?? []),
    ]) {
      const key = getSpellReferenceKey(reference)
      if (!ownerCantrips.has(key)) leveled.add(key)
    }
    const detail = castingDetails.find((entry) => entry.profileId === profile.id)
    const alwaysReady =
      profile.alwaysPrepared ||
      (detail && (!detail.isPreparedCaster || detail.isLevelOnlyPreparedCaster))
    for (const reference of [
      ...profile.cantrips,
      ...profile.preparedSpells,
      ...(profile.alwaysPreparedSpells ?? []),
      ...(alwaysReady ? [...profile.spellsKnown, ...(profile.fixedSpells ?? [])] : []),
    ])
      prepared.add(getSpellReferenceKey(reference))
    for (const reference of profile.spellsKnown)
      if (hasActiveMysticArcanum(statuses, reference, profile))
        prepared.add(getSpellReferenceKey(reference))
  }
  for (const { reference, featureName, profileId } of invocationSpells) {
    references.push(reference)
    addOwner(reference, featureName, profileId)
  }
  const ordinaryKeys = new Set(references.map((reference) => getSpellReferenceKey(reference)))
  const featUses = featCastings.flatMap(({ profile, spellUses }) =>
    profiles.some(({ id }) => id === profile.id)
      ? spellUses.map((use) => ({ ...use, profileId: profile.id, profileLabel: profile.label }))
      : [],
  )
  const castOnlyRules = new Map(
    fixedCasting.flatMap((row) =>
      row.active && row.castOnly ? [[getSpellReferenceKey(row.reference), row.castOnly]] : [],
    ),
  )
  for (const use of featUses) {
    if (!use.castOnly || use.conditional) continue
    references.push(use.reference)
    const key = getSpellReferenceKey(use.reference)
    if (!castingOwners.get(key)?.some(({ profileId }) => profileId === use.profileId))
      addOwner(use.reference, use.profileLabel, use.profileId)
    if (!castOnlyRules.has(key))
      castOnlyRules.set(key, { castingTime: use.castingTime, ignoresMaterial: use.ignoresMaterial })
  }
  for (const row of fixedCasting) {
    if (!row.active || !row.castOnly) continue
    references.push(row.reference)
    // This rule grants a distinct casting route even if the spell is also prepared normally.
    addOwner(row.reference, row.featureName)
  }
  const uniqueReferences = [
    ...new Map(
      references.map((reference) => [getSpellReferenceKey(reference), reference]),
    ).values(),
  ]
  return uniqueReferences
    .map((reference) => {
      const key = getSpellReferenceKey(reference)
      const invocations = invocationSpells.filter(
        (row) => getSpellReferenceKey(row.reference) === key,
      )
      const spell = invocations[0]?.spell ?? resolveSpellReference(reference, spellsByKey)
      const matchingFeatUses = featUses.filter((use) => getSpellReferenceKey(use.reference) === key)
      const featCast = matchingFeatUses.find(({ conditional }) => !conditional)
      const allowsSpellSlots = matchingFeatUses.some(
        (use) => !use.conditional && !use.castOnly && use.allowsSpellSlots,
      )
      const knownOwners = profiles.filter((profile) =>
        spellProfileReferences(profile).some((ref) => getSpellReferenceKey(ref) === key),
      )
      const hasFeatRitual = matchingFeatUses.some(({ ritualOnly }) => ritualOnly)
      const fixedCast = castOnlyRules.get(key)
      const ritualOnly =
        hasFeatRitual &&
        !invocations.length &&
        (!fixedCast || /^Ritual(?: only)?$/i.test(fixedCast.castingTime ?? '')) &&
        knownOwners.every(({ id }) =>
          matchingFeatUses.some(({ profileId, ritualOnly }) => profileId === id && ritualOnly),
        )
      const materialWaived =
        knownOwners.length > 0 &&
        knownOwners.every(({ id }) =>
          matchingFeatUses.some(
            ({ profileId, ignoresMaterial, allowsSpellSlots }) =>
              id === profileId && ignoresMaterial && !allowsSpellSlots,
          ),
        )
      const castOnly = ordinaryKeys.has(key) ? undefined : fixedCast
      const featTime = matchingFeatUses.find(
        (use) => !use.conditional && use.castingTime,
      )?.castingTime
      const featCastingTime =
        featTime &&
        !invocations.length &&
        knownOwners.every(({ id }) =>
          matchingFeatUses.some(
            (use) => use.profileId === id && !use.conditional && use.castingTime === featTime,
          ),
        )
          ? featTime
          : undefined
      const castingTime = ritualOnly
        ? 'Ritual only'
        : (castOnly?.castingTime ?? featCastingTime ?? (spell ? formatCastingTime(spell.time) : ''))
      const duration = castOnly?.duration ?? (spell ? formatDuration(spell.duration) : '')
      const components =
        spell && !castOnly?.ignoresComponents
          ? formatComponents(
              castOnly?.ignoresMaterial || materialWaived
                ? { ...spell.components, m: undefined }
                : spell.components,
            )
          : ''
      const separator = reference.lastIndexOf('|')
      const fallbackName = (separator >= 0 ? reference.slice(0, separator) : reference).trim()
      const castingNote = [
        ...getManagedSpellCastingNotes(statuses, reference),
        ...getFixedClassSpellCastingNotes(fixedCasting, reference),
        ...matchingFeatUses.map(({ note }) => note),
        ...invocations.map(({ featureName, rules }) => `${featureName}: ${rules}`),
        ...(targetingNotes.get(key) ?? []),
      ].join(' ')
      return {
        id: key,
        name: spell?.name ?? fallbackName,
        castingOwners: castingOwners.get(key),
        pageReference: spell ? [spell.source, spell.page].filter(Boolean).join(' ') : '',
        savingThrows: Array.isArray(spell?.savingThrow)
          ? spell.savingThrow
              .filter((ability) => typeof ability === 'string')
              .map((ability) => ability.slice(0, 3).toUpperCase())
          : undefined,
        requiresAttackRoll: Array.isArray(spell?.spellAttack) && spell.spellAttack.length > 0,
        // Keep a cast-only route distinct from an ordinary prepared or learned spell.
        prepared: !ritualOnly && (prepared.has(key) || invocations.length > 0),
        ...(!allowsSpellSlots &&
          (castOnlyRules.has(key) || (featCast && spell?.level !== 0)) && {
            castOnly: true as const,
          }),
        ...(allowsSpellSlots && { allowsSpellSlots: true as const }),
        level: spell
          ? spell.level === 0
            ? 'C'
            : String(spell.level)
          : cantrips.has(getSpellReferenceKey(reference)) &&
              !leveled.has(getSpellReferenceKey(reference))
            ? 'C'
            : '?',
        castingTimeAndDuration: spell ? `${castingTime}; ${duration}` : '',
        castingTime,
        duration,
        range: spell ? formatRange(spell.range) : '',
        components,
        castingNote,
        notes: [spell ? `Range: ${formatRange(spell.range)}` : '', components, castingNote]
          .filter(Boolean)
          .join('; '),
        concentration: spell?.duration.some((duration) => duration.concentration) ?? false,
        ritual:
          hasFeatRitual ||
          (castOnly?.castingTime
            ? /^Ritual(?: only)?$/i.test(castOnly.castingTime)
            : (!featCast ||
                knownOwners.some(
                  ({ id, preparedSpells, alwaysPreparedSpells }) =>
                    !matchingFeatUses.some(
                      ({ profileId, conditional }) => profileId === id && !conditional,
                    ) ||
                    (matchingFeatUses.some(
                      ({ profileId, allowsSpellSlots }) => profileId === id && allowsSpellSlots,
                    ) &&
                      [...preparedSpells, ...(alwaysPreparedSpells ?? [])].some(
                        (reference) => getSpellReferenceKey(reference) === key,
                      )),
                )) &&
              isRitualSpell(spell)),
        material:
          !castOnly?.ignoresComponents &&
          !castOnly?.ignoresMaterial &&
          !materialWaived &&
          !!spell?.components?.m,
      }
    })
    .sort((left, right) => {
      const leftLevel =
        left.level === 'C' ? 0 : /^[1-9]$/.test(left.level) ? Number(left.level) : 99
      const rightLevel =
        right.level === 'C' ? 0 : /^[1-9]$/.test(right.level) ? Number(right.level) : 99
      return leftLevel - rightLevel || left.name.localeCompare(right.name)
    })
}

export function projectCharacterSpellcasting(
  calculationContext: CharacterCalculationContext,
  spellsByKey: Readonly<Record<string, Spell5e>>,
) {
  spellsByKey = calculationContext.lookups.raw.spellsByKey ?? spellsByKey
  const character = calculationContext.effectiveCharacter
  const effectiveAbilityScores = calculationContext.abilityScores.total
  const spellcastingDetails = calculationContext.classCasting.details
  const { featCastings } = calculationContext
  const spellProfiles = [
    ...character.spells.spellProfiles,
    ...featCastings.map(({ profile }) => profile),
  ]
  // Native suites exist before their first grant. Only applied spells need a PDF casting section.
  const racialProfilesWithSpells = new Set(
    character.spells.spellProfiles
      .filter((profile) => profile.type === 'racial' && spellProfileReferences(profile).length > 0)
      .map((profile) => profile.id),
  )
  const spellcastingSources: CharacterSheetSpellcastingSource[] = [
    ...spellcastingDetails.map((detail) => ({
      ...detail,
      sourceName: detail.className,
      source: detail.classSource ?? '',
      sourceType: 'class' as const,
      classDetail: detail,
    })),
    ...buildRacialSpellcastingDetails(
      character,
      effectiveAbilityScores,
      calculationContext.effects.declarations,
      calculationContext.effects.resolutionContext,
    )
      .filter((detail) => racialProfilesWithSpells.has(detail.profileId))
      .map((detail) => ({ ...detail, sourceType: 'racial' as const })),
    ...featCastings.map(({ detail }) => ({ ...detail, sourceType: 'feat' as const })),
  ]
  const unassignedSpellProfiles = spellProfiles.filter(
    (profile) => !spellcastingSources.some((caster) => caster.profileId === profile.id),
  )
  const separateUnassignedSpells =
    spellcastingSources[0]?.sourceType === 'feat' &&
    unassignedSpellProfiles.some((profile) => spellProfileReferences(profile).length > 0)
  const spellPageSources = separateUnassignedSpells
    ? [
        ...spellcastingSources,
        {
          profileId: 'unassigned',
          sourceName: 'Other Spells',
          source: '',
          sourceType: 'unassigned' as const,
          spellSaveDC: null,
          spellAttackBonus: null,
        },
      ]
    : spellcastingSources

  const fixedSpells = calculationContext.fixedClassSpellStatuses
  const invocationSpells = calculationContext.atWillInvocationSpellStatuses.filter(
    (row) => row.spell,
  )
  const spellcastingPages = spellPageSources.map((detail, index) => {
    const profiles = spellProfiles.filter((profile) => profile.id === detail.profileId)
    if (detail.sourceType === 'unassigned' || (index === 0 && !separateUnassignedSpells))
      profiles.push(...unassignedSpellProfiles)
    return {
      detail,
      spellRows: buildSpellRows(
        profiles,
        spellsByKey,
        spellcastingDetails,
        calculationContext.managedClassSpellStatuses.filter((status) =>
          profiles.some((profile) => isManagedClassSpellProfile(status.choice.slot, profile)),
        ),
        fixedSpells,
        invocationSpells.filter((row) => row.profileId === detail.profileId),
        featCastings,
        calculationContext.featSpellTargetingNotes,
      ),
    }
  })
  return { spellProfiles, spellcastingSources, spellcastingPages }
}
