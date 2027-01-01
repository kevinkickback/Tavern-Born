import { BookOpen, Heart, type Icon, MagicWand, Medal, Star, TrendUp } from '@phosphor-icons/react'
import { getCreatorFeatSetupStatus } from '@/components/character/wizard/creatorChoiceGroups'
import { GameContent } from '@/components/editor/GameContent'
import { getRequiredChoiceSelectionCount } from '@/lib/5etools/classChoiceNormalization'
import {
  getSelectedSubclassData,
  getSubclassSelectionInfo,
  resolveClassProgressionRules,
} from '@/lib/5etools/classData'
import {
  getClassFeatureIdentity,
  getSubclassFeatureIdentity,
} from '@/lib/5etools/classFeatureIdentity'
import { findClassReference } from '@/lib/5etools/classReference'
import { deriveFeatOptionSteps, hasFeatOptions } from '@/lib/5etools/parsers/featOptions'
import { resolveSpellReference } from '@/lib/5etools/spellResolvers'
import { ABILITY_NAMES } from '@/lib/calculations/abilityScores'
import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import { getASILevelsFromClass, getProficiencyBonus } from '@/lib/calculations/gameRules'
import { getSpellProfileDisplayLabel } from '@/lib/calculations/raceDisplay'
import {
  getSpellNameKey,
  getSpellReferenceKey,
  parseSpellReference,
} from '@/lib/calculations/spellIdentity'
import { buildProvenanceChoiceTypes } from '@/lib/character/buildChoices'
import {
  createClassChoiceCatalogs,
  getCharacterClassChoices,
} from '@/lib/character/classChoiceOptions'
import { hasClassFeatSpellSetup } from '@/lib/character/classFeatChoices'
import { refreshClassProficiencyState } from '@/lib/character/classProficiencySelections'
import { EPIC_BOON_LEVEL } from '@/lib/character/epicBoonSlots'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import { resolveAvailableHistoricalChoices } from '@/lib/character/historicalProficiencyChoices'
import { createOptionalClassFeatureActivity } from '@/lib/character/optionalClassFeatureActivity'
import { optionalClassOwner } from '@/lib/character/optionalClassFeatureIdentity'
import { getEffectiveMaxHP, getTotalCharacterLevel } from '@/lib/characterUtils'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { validateClassChoices } from '@/lib/readiness/classReadiness'
import { getClassSpellGainsByLevel } from '@/pages/build/class/hooks/useClassSpellChoiceController'
import { getLevelUpProgressionChanges } from '@/pages/build/class/model/levelUpProgression'
import {
  getClassChoiceGainCount,
  getDisplayedClassFeatures,
} from '@/pages/build/class/model/pageUtils'
import type { Class5e, Subclass5e } from '@/types/5etools'
import type { Character } from '@/types/character'
import { GuidedLevelUpItem, guidedLevelRow, guidedLevelSurface } from './GuidedLevelUpItem'
import { getGuidedSubclassFeatures } from './guidedSubclassFeatures'

function spellsByOwner(context: CharacterCalculationContext) {
  const { character } = context
  const spells = new Map<string, { reference: string; owner: string }>()
  for (const profile of character.spells.spellProfiles) {
    const entry = findClassReference(
      { name: profile.className, source: profile.classSource },
      character.classProgression,
    )
    const label = profile.className ?? getSpellProfileDisplayLabel(profile)
    const owner = profile.classSource ? label + ' (' + profile.classSource + ')' : label
    for (const [status, references] of [
      ['Cantrip', profile.cantrips],
      ['Known', profile.spellsKnown],
      ['Prepared', profile.preparedSpells],
      ['Fixed grant', profile.fixedSpells ?? []],
      ['Always prepared', profile.alwaysPreparedSpells ?? []],
    ] as const) {
      for (const reference of references) {
        const referenceKey = getSpellReferenceKey(reference)
        spells.set(JSON.stringify([profile.id, referenceKey, status]), { reference, owner })
        if (!entry || profile.type !== 'class') continue
        const tags = character.provenance.spells[getSpellNameKey(reference)] ?? []
        for (const tag of tags) {
          const printedOwner =
            tag.sourceType === 'class'
              ? { name: entry.name, source: entry.source }
              : tag.sourceType === 'subclass'
                ? { name: entry.subclass, source: entry.subclassSource }
                : undefined
          if (
            !printedOwner?.name ||
            tag.grantType !== 'fixed' ||
            normalizeOwnerIdentity(tag.sourceName) !== normalizeOwnerIdentity(printedOwner.name) ||
            normalizeOwnerIdentity(tag.sourceRef) !== normalizeOwnerIdentity(printedOwner.source) ||
            getSpellReferenceKey(reference, tag.grantSource ?? '') !== referenceKey
          ) {
            continue
          }
          spells.set(
            JSON.stringify([
              profile.id,
              referenceKey,
              tag.sourceType,
              normalizeOwnerIdentity(tag.sourceName),
              normalizeOwnerIdentity(tag.sourceRef),
              tag.grantVariant,
            ]),
            { reference, owner: printedOwner.name },
          )
        }
      }
    }
  }
  for (const cast of context.fixedClassSpellStatuses) {
    if (!cast.active || !cast.castOnly) continue
    spells.set(
      JSON.stringify([cast.owner, cast.target, cast.level, getSpellReferenceKey(cast.reference)]),
      { reference: cast.reference, owner: cast.featureName },
    )
  }
  return spells
}

function countChoices(count: number, label: string, feature?: string) {
  if (count <= 0) return undefined
  return count + ' ' + label + (count === 1 ? '' : 's') + (feature ? ' (' + feature + ')' : '')
}

function ReviewReference({ tag, fields, label }: { tag: string; fields: string[]; label: string }) {
  if (fields.some((field) => /[|{}<>]/.test(field)) || /[|{}<>]/.test(label)) return label
  const markup = `{@${tag} ${[...fields, label].join('|')}}`
  return <GameContent entry={markup.replace(/&/g, '&amp;')} />
}

export function GuidedLevelUpReview({
  character,
  projected,
  before,
  after,
  rules,
  classLevel,
  subclass,
  subclassAvailable,
  levelPreview = false,
  showHitPoints = true,
}: {
  character: Character
  projected: Character
  before: CharacterCalculationContext
  after: CharacterCalculationContext
  rules: Class5e
  classLevel: number
  subclass?: Subclass5e
  subclassAvailable?: boolean
  levelPreview?: boolean
  showHitPoints?: boolean
}) {
  const previousHP = getEffectiveMaxHP(
    character,
    before.classes,
    before.abilityScores.total,
    before.effects.sourceDeclarations,
  )
  const projectedHP = getEffectiveMaxHP(
    projected,
    after.classes,
    after.abilityScores.total,
    after.effects.sourceDeclarations,
  )
  const oldLevel = getTotalCharacterLevel(character)
  const newLevel = getTotalCharacterLevel(projected)
  const changes: {
    key?: string
    label: string
    from: string | number
    to: string | number
    icon?: Icon
  }[] = []
  if (!levelPreview) {
    changes.push(
      { label: 'Character level', from: oldLevel, to: newLevel, icon: TrendUp },
      { label: `${rules.name} class level`, from: classLevel - 1, to: classLevel, icon: TrendUp },
    )
    if (showHitPoints)
      changes.push({ label: 'Maximum HP', from: previousHP, to: projectedHP, icon: Heart })
  }
  const oldProficiency = getProficiencyBonus(oldLevel)
  const newProficiency = getProficiencyBonus(newLevel)
  if (oldProficiency !== newProficiency) {
    changes.push({
      label: 'Proficiency bonus',
      icon: Medal,
      from: `+${oldProficiency}`,
      to: `+${newProficiency}`,
    })
  }
  for (const ability of ABILITY_NAMES) {
    const from = before.abilityScores.total[ability]
    const to = after.abilityScores.total[ability]
    if (from !== to)
      changes.push({ label: ability[0].toUpperCase() + ability.slice(1), from, to, icon: TrendUp })
  }
  for (const [label, pool] of [
    ['Spell slots', 'mergedSharedWithUsage'],
    ['Pact slots', 'mergedPactWithUsage'],
  ] as const) {
    for (let level = 1; level <= 9; level += 1) {
      const from = before.classCasting.slots[pool][level]?.max ?? 0
      const to = after.classCasting.slots[pool][level]?.max ?? 0
      if (from !== to)
        changes.push({ label: `${label} · level ${level}`, from, to, icon: MagicWand })
    }
  }

  const entry = findClassReference(rules, projected.classProgression)
  const currentRules = entry
    ? resolveClassProgressionRules(
        { name: entry.name, source: entry.source },
        after.lookups.primary.classChoiceClasses ?? [],
      )
    : undefined
  const catalogs = after.classChoices.catalogs
  const currentSubclass = entry ? getSelectedSubclassData(currentRules, entry) : undefined
  const classFeatures =
    currentRules && catalogs
      ? getDisplayedClassFeatures(currentRules, catalogs).filter(
          (feature) => feature.level === classLevel,
        )
      : []
  const activity = currentRules && createOptionalClassFeatureActivity(after.character, catalogs)
  const activeClassFeatures =
    currentRules && activity
      ? classFeatures.filter((feature) => {
          const target = getClassFeatureIdentity(feature)
          return (
            !!target &&
            activity.declared(
              optionalClassOwner(currentRules),
              target,
              classLevel,
              undefined,
              feature.isClassFeatureVariant === true,
            )
          )
        })
      : []
  const subclassFeatures = entry
    ? getGuidedSubclassFeatures(projected, entry, classLevel, currentRules, catalogs, subclass)
    : []
  const features = [
    ...activeClassFeatures.map((feature) => ({
      key: getClassFeatureIdentity(feature),
      tag: 'classFeature',
      fields: [
        feature.name,
        feature.className ?? '',
        feature.classSource ?? '',
        String(feature.level),
        feature.source,
      ],
      label: `${feature.name} (${feature.source})`,
    })),
    ...subclassFeatures.map((feature) => ({
      key: getSubclassFeatureIdentity(feature),
      tag: 'subclassFeature',
      fields: [
        feature.name,
        feature.className ?? '',
        feature.classSource ?? '',
        feature.subclassShortName ?? '',
        feature.subclassSource ?? '',
        String(feature.level),
        feature.source,
      ],
      label: `${feature.name} (${feature.source})`,
    })),
  ]
  const boon =
    classLevel === EPIC_BOON_LEVEL && entry
      ? after.classChoices.epicBoonSlots.find((slot) => findClassReference(entry, [slot.owner]))
      : undefined
  const hasAsi = getASILevelsFromClass(currentRules).includes(classLevel)
  const earnedChoices = (() => {
    if (!currentRules) return []
    const choiceActor = catalogs
      ? refreshClassProficiencyState(after.character, catalogs.classes ?? [], {
          ...catalogs,
          featExpertiseFeats: after.classChoices.feats,
        })
      : after.character
    const activity = createOptionalClassFeatureActivity(choiceActor, catalogs)
    const available = resolveAvailableHistoricalChoices(
      choiceActor,
      getCharacterClassChoices(currentRules, currentSubclass, activity, catalogs),
    )
    return available.flatMap((choice) => {
      if (choice.id === boon?.choiceId) return []
      const gains = getClassChoiceGainCount(choice, classLevel)
      return choice.level === classLevel || gains
        ? [{ choice, count: gains ?? getRequiredChoiceSelectionCount(choice, classLevel) }]
        : []
    })
  })()
  const spells = getClassSpellGainsByLevel(after.character, after, currentRules, currentSubclass, {
    unselectedOnly: !levelPreview,
  }).get(classLevel)
  const levelChoices: {
    key?: string
    label: string
    related?: string[]
    detail?: string
    count?: number
    feature?: { name?: string; source?: string }
  }[] = []
  const proficiencies: { label: string; values: string[] }[] = []
  if (levelPreview) {
    const tables = [
      ...(currentRules?.classTableGroups ?? []),
      ...(Array.isArray(currentSubclass?.subclassTableGroups)
        ? currentSubclass.subclassTableGroups
        : []),
    ]
    changes.push(...getLevelUpProgressionChanges(before, after, rules, tables, classLevel))
    if (subclassAvailable) {
      const { subclassFeatureName } = getSubclassSelectionInfo(currentRules)
      levelChoices.push({
        label: subclassFeatureName ?? 'Subclass',
        detail: subclass ? `${subclass.name} (${subclass.source})` : 'Choose a subclass',
      })
    }
    if (boon) levelChoices.push({ label: 'Epic Boon', detail: 'Choose a boon' })
    else if (hasAsi) {
      levelChoices.push({ label: 'Ability Score Improvement', detail: 'Ability scores or feat' })
    }
    for (const { choice, count } of earnedChoices) {
      const invocations =
        choice.source.kind === 'optional-feature-progression' &&
        choice.optionFilter?.featureTypes?.join() === 'EI'
      levelChoices.push({
        key: choice.id,
        label: choice.label,
        detail: count > 1 ? count + ' choices' : 'Choose an option',
        related: invocations ? ['Invocations', 'Invocations Known'] : undefined,
        count,
        feature: { name: choice.owner.featureName, source: choice.owner.featureSource },
      })
    }
    if (spells) {
      const cantrips = spells?.picksByDomain?.['class-cantrip'] ?? 0
      const featureCantrips = (spells?.cantrips ?? 0) - cantrips
      const spellbook = spells?.picksByDomain?.['class-spellbook'] ?? 0
      const known = spells?.picksByDomain?.['class-known'] ?? 0
      const otherSpells = (spells?.spells ?? 0) - spellbook - known
      if (cantrips)
        levelChoices.push({
          label: 'Cantrips',
          related: ['Cantrips Known'],
          count: cantrips,
          detail: `Choose ${cantrips}`,
        })
      if (featureCantrips)
        levelChoices.push({ label: 'Feature cantrips', detail: `Choose ${featureCantrips}` })
      if (known)
        levelChoices.push({
          label: 'Spells',
          related: ['Prepared Spells', 'Spells Known'],
          count: known,
          detail: `Choose ${known}`,
        })
      if (spellbook)
        levelChoices.push({
          label: 'Spellbook',
          detail: `Choose ${spellbook} ${spellbook === 1 ? 'spell' : 'spells'}`,
        })
      if (otherSpells)
        levelChoices.push({ label: 'Feature spells', detail: `Choose ${otherSpells}` })
      if (spells?.savantSpellbook)
        levelChoices.push({
          label: spells.savantSpellbook.name,
          detail: `${spells.savantSpellbook.count} spellbook choices`,
        })
      if (spells?.spellbookSpecialty)
        levelChoices.push({
          label: spells.spellbookSpecialty.name,
          detail: `${spells.spellbookSpecialty.count} spellbook choices`,
        })
      if (spells?.canSwap) levelChoices.push({ label: 'Replace a spell' })
      if (spells?.canTranscribeRituals) levelChoices.push({ label: 'Transcribe rituals' })
    }
    for (const [key, label] of [
      ['armor', 'Armor'],
      ['weapons', 'Weapons'],
      ['tools', 'Tools'],
      ['skills', 'Skills'],
      ['expertise', 'Expertise'],
      ['languages', 'Languages'],
      ['savingThrows', 'Saving throws'],
    ] as const) {
      const previous = new Set(before.character.proficiencies[key].map(normalizeKey))
      const values = after.character.proficiencies[key].filter(
        (value) => !previous.has(normalizeKey(value)),
      )
      if (values.length) proficiencies.push({ label, values })
    }
  }
  const priorFeatKeys = new Set(
    character.feats.map(({ name, source }) => JSON.stringify([name, source])),
  )
  const newFeats = projected.feats.filter(
    ({ name, source }) => !priorFeatKeys.has(JSON.stringify([name, source])),
  )
  const priorChoices = new Map(
    character.classChoiceSelections?.map((choice) => [choice.choiceId, choice.selected]),
  )
  const chosenOptions = (projected.classChoiceSelections ?? []).filter(
    (choice) =>
      choice.selected.length > 0 &&
      JSON.stringify(choice.selected) !== JSON.stringify(priorChoices.get(choice.choiceId)),
  )
  const disciplineChanges = (projected.mysticDisciplineReplacements ?? []).filter(
    (replacement) =>
      !character.mysticDisciplineReplacements?.some(
        (prior) => prior.classLevel === replacement.classLevel,
      ),
  )
  const oldSpells = spellsByOwner(before)
  const newSpells = spellsByOwner(after)
  type SpellChange = { name: string; spellName: string; source?: string; owners: Set<string> }
  const spellChanges = {
    Added: new Map<string, SpellChange>(),
    Removed: new Map<string, SpellChange>(),
  }
  const describeSpellChange = ({ name, owners }: SpellChange) =>
    owners.size ? name + ' · ' + [...owners].join(' / ') : name
  for (const [action, current, other, context] of [
    ['Added', newSpells, oldSpells, after],
    ['Removed', oldSpells, newSpells, before],
  ] as const) {
    const otherPrintings = new Set(
      [...other.values()].map(({ reference }) => getSpellReferenceKey(reference)),
    )
    for (const [key, { reference, owner }] of current) {
      if (other.has(key)) continue
      const printing = getSpellReferenceKey(reference)
      const change = spellChanges[action].get(printing)
      if (change) {
        if (otherPrintings.has(printing)) change.owners.add(owner)
        continue
      }
      const { name, source } = parseSpellReference(reference)
      const resolved = resolveSpellReference(reference, context.lookups.primary.spellsByKey ?? {})
      const spellName = resolved?.name ?? name
      spellChanges[action].set(printing, {
        name: source ? `${spellName} (${source.toUpperCase()})` : spellName,
        spellName,
        source: resolved?.source ?? source,
        owners: new Set(otherPrintings.has(printing) ? [owner] : []),
      })
    }
  }

  if (levelPreview) {
    const repeatedFeatures = new Set<string>()
    for (const { key, label } of changes) {
      if (!key?.startsWith('table:')) continue
      const column = normalizeKey(label)
      if (normalizeKey(rules.name) === 'rogue' && column === 'sneak attack')
        repeatedFeatures.add('sneak attack')
      if (
        normalizeKey(rules.name) === 'warlock' &&
        ['invocations', 'invocations known'].includes(column)
      )
        repeatedFeatures.add('eldritch invocations')
    }
    const rows: {
      key: string
      label: string
      matchLabel: string
      value?: string
      delta?: number
      featureSource?: string
    }[] = [
      ...changes.map(({ key, label, from, to }) => ({
        key: key ?? JSON.stringify([label, from, to]),
        label,
        matchLabel: normalizeKey(label),
        value: from === '—' ? String(to) : `${from} → ${to}`,
        delta: Number(to) - Number(from === '—' ? 0 : from),
      })),
      ...[
        ...activeClassFeatures.filter(
          (feature) =>
            normalizeKey(feature.source) !== normalizeKey(rules.source) ||
            !repeatedFeatures.has(normalizeKey(feature.name)),
        ),
        ...subclassFeatures,
      ].map(({ name, source }) => ({
        key: JSON.stringify([name, source]),
        label: `${name} (${source})`,
        matchLabel: normalizeKey(name),
        featureSource: normalizeKey(source),
      })),
    ]
    for (const { key, label, related, detail, count, feature } of levelChoices) {
      const names = [label, ...(related ?? [])].map(normalizeKey)
      const counted = rows.some(
        (row) =>
          row.delta !== undefined &&
          names.includes(row.matchLabel) &&
          count !== undefined &&
          count === row.delta,
      )
      const matchingFeature = rows.find((row) => {
        if (row.featureSource === undefined) return false
        return feature?.name && feature.source
          ? row.matchLabel === normalizeKey(feature.name) &&
              row.featureSource === normalizeKey(feature.source)
          : names.includes(row.matchLabel)
      })
      if (counted) {
        if (matchingFeature && !matchingFeature.value) rows.splice(rows.indexOf(matchingFeature), 1)
        continue
      }
      if (matchingFeature && !matchingFeature.value && detail) {
        const extra = label.toLowerCase().startsWith(`${matchingFeature.matchLabel} `)
          ? label.slice(matchingFeature.matchLabel.length + 1)
          : label
        matchingFeature.value =
          normalizeKey(label) === matchingFeature.matchLabel ? detail : `${extra} · ${detail}`
      } else {
        rows.push({
          key: `choice:${key ?? label}`,
          label,
          matchLabel: normalizeKey(label),
          value: detail,
        })
      }
    }
    for (const { label, values } of proficiencies) {
      rows.push({
        key: `proficiency:${label}`,
        label,
        matchLabel: normalizeKey(label),
        value: values.join(', '),
      })
    }
    for (const [action, spells] of Object.entries(spellChanges)) {
      for (const [printing, change] of spells) {
        const label = action + ' ' + describeSpellChange(change)
        rows.push({
          key: JSON.stringify(['spell', action, printing]),
          label,
          matchLabel: normalizeKey(change.name),
        })
      }
    }
    return rows.length ? (
      <dl className="divide-y divide-border text-sm">
        {[...new Map(rows.map((row) => [row.key, row])).values()].map(({ key, label, value }) => (
          <div key={key} className={guidedLevelRow}>
            <dt>{label}</dt>
            <dd className={value ? 'text-right font-medium tabular-nums text-primary' : 'sr-only'}>
              {value ?? 'Gained'}
            </dd>
          </div>
        ))}
      </dl>
    ) : (
      <p className="px-3 py-2.5 text-sm text-muted-foreground">
        This level has no additional features or choices.
      </p>
    )
  }

  const openChoices = new Map<string, string>()
  const featCatalog =
    after.classChoices.feats ?? Object.values(after.lookups.primary.featsByKey ?? {})
  if (entry && (earnedChoices.length || hasAsi || boon)) {
    const earnedCounts = new Map(earnedChoices.map(({ choice, count }) => [choice.id, count]))
    validateClassChoices(
      projected,
      after,
      {
        ...createClassChoiceCatalogs(catalogs),
        feats: featCatalog,
        weaponProficiencies: after.character.proficiencies.weapons,
      },
      ({ editor, label, required, status, progress }) => {
        if (!required || status === 'complete' || !editor || !('entry' in editor)) return
        if (!findClassReference(entry, [editor.entry])) return
        if (editor.kind === 'advancement' && editor.level === classLevel) {
          openChoices.set('advancement', boon ? 'Epic Boon' : 'Ability scores or feat')
        }
        if (
          editor.kind !== 'class-choice' ||
          (editor.level !== undefined && editor.level !== classLevel)
        )
          return
        const earned = earnedCounts.get(editor.id)
        if (!earned) return
        const remaining = progress
          ? Math.min(earned, progress.required - progress.selected)
          : earned
        if (remaining > 0)
          openChoices.set(editor.id, label + ' · ' + countChoices(remaining, 'choice'))
      },
    )
  }
  if (entry) {
    const existingChoices = new Set(character.provenance.choices.map(({ id }) => id))
    for (const { id, domain, sourceTag, chooseCount, selected } of projected.provenance.choices) {
      if (existingChoices.has(id) || domain === 'abilityBonuses' || domain === 'equipment') continue
      const owner =
        sourceTag.sourceType === 'class'
          ? entry
          : sourceTag.sourceType === 'subclass'
            ? { name: entry.subclass, source: entry.subclassSource }
            : undefined
      if (
        !owner?.name ||
        normalizeOwnerIdentity(owner.name) !== normalizeOwnerIdentity(sourceTag.sourceName) ||
        normalizeOwnerIdentity(owner.source) !== normalizeOwnerIdentity(sourceTag.sourceRef)
      )
        continue
      const remaining = chooseCount - selected.length
      if (remaining > 0)
        openChoices.set(
          id,
          buildProvenanceChoiceTypes[domain] + ' · ' + countChoices(remaining, 'choice'),
        )
    }
  }
  const existingFeatOwners = new Set(
    getFeatSetupOwners(character, featCatalog).map(({ focusKey }) => focusKey),
  )
  for (const { focusKey, target, data } of getFeatSetupOwners(projected, featCatalog)) {
    if (!data || existingFeatOwners.has(focusKey) || !hasFeatOptions(data)) continue
    if (
      target.classFeatChoiceId &&
      hasClassFeatSpellSetup(projected, target.classFeatChoiceId, target.name, target.source)
    )
      continue
    const setup = getCreatorFeatSetupStatus(
      projected,
      after.character,
      target,
      data,
      featCatalog,
      catalogs,
      after.lookups.primary,
      after.abilityScores.total,
    )
    if (!setup.sourceAvailable || setup.complete) continue
    const detail = setup.options
      ? 'Options to finish'
      : deriveFeatOptionSteps(data)
          .map(({ label }) => label)
          .join(', ')
    openChoices.set(focusKey, target.name + ' · ' + detail)
  }
  const spellbook = spells?.picksByDomain?.['class-spellbook'] ?? 0
  const arcanum = spells?.picksByDomain?.['class-arcanum'] ?? 0
  const remainingSpells = [
    countChoices(spells?.cantrips ?? 0, 'cantrip'),
    countChoices(spellbook, 'spellbook spell'),
    countChoices(arcanum, 'Mystic Arcanum choice'),
    countChoices((spells?.spells ?? 0) - spellbook - arcanum, 'spell'),
    countChoices(
      spells?.savantSpellbook?.count ?? 0,
      'spellbook spell',
      spells?.savantSpellbook?.name,
    ),
    countChoices(
      spells?.spellbookSpecialty?.count ?? 0,
      'spellbook choice',
      spells?.spellbookSpecialty?.name,
    ),
  ].filter(Boolean)

  return (
    <div className="space-y-4 text-sm">
      {changes.length > 0 && (
        <dl className={`${guidedLevelSurface} divide-y divide-border`}>
          {[...new Map(changes.map((change) => [JSON.stringify(change), change]))].map(
            ([key, { label, from, to, icon: ChangeIcon }]) => (
              <div key={key} className={guidedLevelRow}>
                <dt className="flex items-center gap-2">
                  {ChangeIcon && (
                    <ChangeIcon
                      className="size-4 shrink-0 text-primary"
                      weight="duotone"
                      aria-hidden
                    />
                  )}
                  {label}
                </dt>
                <dd className="font-semibold tabular-nums text-primary">
                  {from} → {to}
                </dd>
              </div>
            ),
          )}
        </dl>
      )}
      {(subclass || features.length > 0) && (
        <GuidedLevelUpItem
          title="Gained features"
          icon={<BookOpen className="size-4" weight="duotone" aria-hidden />}
          summary={
            <ul className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
              {subclass && (
                <li>
                  <ReviewReference
                    tag="subclass"
                    fields={[
                      subclass.name,
                      subclass.className,
                      subclass.classSource ?? '',
                      subclass.source,
                    ]}
                    label={`${subclass.name} (${subclass.source})`}
                  />
                </li>
              )}
              {[
                ...new Map(
                  features.map((feature) => [
                    feature.key ?? JSON.stringify(feature.fields),
                    feature,
                  ]),
                ).entries(),
              ].map(([key, { key: identity, tag, fields, label }]) => (
                <li key={key}>
                  {identity ? <ReviewReference tag={tag} fields={fields} label={label} /> : label}
                </li>
              ))}
            </ul>
          }
        />
      )}
      {openChoices.size > 0 && (
        <GuidedLevelUpItem
          title="Choices gained"
          icon={<Star className="size-4" weight="duotone" aria-hidden />}
          summary={
            <ul className="list-inside list-disc text-muted-foreground">
              {[...openChoices].map(([key, label]) => (
                <li key={key}>{label}</li>
              ))}
            </ul>
          }
        />
      )}
      {(chosenOptions.length > 0 || newFeats.length > 0 || disciplineChanges.length > 0) && (
        <GuidedLevelUpItem
          title="Selected options"
          icon={<Star className="size-4" weight="duotone" aria-hidden />}
          summary={
            <ul className="list-inside list-disc text-muted-foreground">
              {disciplineChanges.map(({ classLevel, from, to }) => (
                <li key={classLevel}>
                  Discipline · {from.name} ({from.source}) → {to.name} ({to.source})
                </li>
              ))}
              {newFeats.map(({ name, source }) => (
                <li key={`${name}|${source}`}>
                  {name} ({source})
                </li>
              ))}
              {chosenOptions.map((choice) => (
                <li key={choice.choiceId}>
                  {choice.label} ·{' '}
                  {choice.selected
                    .map((option) =>
                      option.source ? `${option.name} (${option.source})` : option.name,
                    )
                    .join(', ')}
                </li>
              ))}
            </ul>
          }
        />
      )}
      {(remainingSpells.length > 0 ||
        spellChanges.Added.size > 0 ||
        spellChanges.Removed.size > 0) && (
        <GuidedLevelUpItem
          title="Spell changes"
          icon={<MagicWand className="size-4" weight="duotone" aria-hidden />}
          summary={
            <dl className="space-y-1 text-muted-foreground">
              {remainingSpells.length > 0 && (
                <div className="flex flex-wrap gap-x-2">
                  <dt className="font-medium text-foreground">Still to choose</dt>
                  <dd>{remainingSpells.join(', ')}</dd>
                </div>
              )}
              {Object.entries(spellChanges).map(
                ([action, spells]) =>
                  spells.size > 0 && (
                    <div className="flex flex-wrap gap-x-2" key={action}>
                      <dt className="font-medium text-foreground">{action}</dt>
                      <dd>
                        <ul className="flex flex-wrap gap-x-3 gap-y-1">
                          {[...spells].map(([printing, { name, spellName, source, owners }]) => (
                            <li key={printing} className="flex flex-wrap gap-x-1">
                              {source ? (
                                <ReviewReference
                                  tag="spell"
                                  fields={[spellName, source]}
                                  label={name}
                                />
                              ) : (
                                name
                              )}
                              {owners.size > 0 && <span>{` · ${[...owners].join(' / ')}`}</span>}
                            </li>
                          ))}
                        </ul>
                      </dd>
                    </div>
                  ),
              )}
            </dl>
          }
        />
      )}
    </div>
  )
}
