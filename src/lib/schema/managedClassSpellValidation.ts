import { getBardLoreSpellRule, isClassicMagicalSecretsSlot } from '@/lib/5etools/bardSpellSources'
import {
  getClassLevelSpellReplacement,
  getClassSpellProfilePolicy,
  isCatalogDerivedClassSpellSlot,
  isManagedClassSpellSlot,
  isSavedDailyCastingTarget,
} from '@/lib/5etools/classCastingRules'
import { getClassicSorcererReplacementRule } from '@/lib/5etools/classicSorcererBonusSpells'
import { getClericArcanaSpellRule } from '@/lib/5etools/clericArcanaSpells'
import { getClassFeatureSpellSemantics } from '@/lib/5etools/featureSpellSemantics'
import { isArcaneDabblerSlot } from '@/lib/5etools/mysticArcaneDabbler'
import { getSavantSpellbookGain } from '@/lib/5etools/savantSpellbookRules'
import {
  isGiantPowerSpellSlot,
  isSelectedInvocationRitualSlot,
} from '@/lib/5etools/selectedFeatureSpellIdentity'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import {
  getClassLevelSpellReplacementGroup,
  getManagedClassSpellDomain,
  getManagedClassSpellOwnerEntry,
  isManagedClassSpellProfile,
  isManagedClassSpellTag,
  isPlainSpellIdentityPart,
  isPlainSpellReference,
  managedClassSpellId,
  managedClassSpellUniquenessGroup,
  matchesManagedClassSpellTag,
} from '@/lib/character/managedClassSpellIdentity'
import { isNecromancerFamiliarPreparation } from '@/lib/character/necromancerFamiliarIdentity'
import { hasSavedSelectedFeatureSpellOwner } from '@/lib/character/selectedFeatureSpellOwnership'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { SourceTag } from '@/lib/provenance/types'
import type { Character, SpellProfile } from '@/types/character'

type Path = Array<string | number>
export const isIndependentFixedClassSpell = (profile: SpellProfile, reference: string) =>
  [...(profile.fixedSpells ?? []), ...(profile.alwaysPreparedSpells ?? [])].some(
    (fixed) =>
      isPlainSpellReference(fixed) &&
      getSpellReferenceKey(fixed) === getSpellReferenceKey(reference),
  )

const logicalSpellKey = (choice: NonNullable<Character['managedClassSpellChoices']>[number]) =>
  JSON.stringify([
    choice.slot[0].slice(1, 3),
    managedClassSpellUniquenessGroup(choice.slot),
    getSpellNameKey(choice.target.name),
  ])

function inspectChronologicalChoices(choices: NonNullable<Character['managedClassSpellChoices']>) {
  const current = new Map<string, (typeof choices)[number]>()
  const duplicates = new Set<(typeof choices)[number]>()
  // A prior swap can be dormant for source reasons. Preserve every structurally reachable
  // predecessor without allowing an unrelated or cleared record to materialize a spell.
  const possible = new Map<string, Set<string>>()
  const materializableSwaps = new Set<(typeof choices)[number]>()
  const ordered = [...choices].sort(
    (a, b) =>
      a.slot[3] - b.slot[3] ||
      Number(a.slot[1] === 'class-level-spell-replacement') -
        Number(b.slot[1] === 'class-level-spell-replacement'),
  )
  for (const choice of ordered) {
    const swap = getClassLevelSpellReplacement(choice.slot)
    if (swap) {
      const id = managedClassSpellId(swap.acquisition)
      const previous = possible.get(id)
      if (!choice.cleared && previous?.has(swap.outgoing)) {
        materializableSwaps.add(choice)
        previous.add(getSpellReferenceKey(choice.target.name, choice.target.source))
      }
      const predecessor = current.get(id)
      if (
        predecessor &&
        getSpellReferenceKey(predecessor.target.name, predecessor.target.source) === swap.outgoing
      ) {
        current.set(managedClassSpellId(swap.acquisition), { ...choice, slot: swap.acquisition })
      }
      continue
    }
    if ([...current.values()].some((other) => logicalSpellKey(other) === logicalSpellKey(choice)))
      duplicates.add(choice)
    const id = managedClassSpellId(choice.slot)
    current.set(id, choice)
    possible.set(id, new Set([getSpellReferenceKey(choice.target.name, choice.target.source)]))
  }
  return { duplicates, materializableSwaps }
}

/** Strict saved relation only. A valid relation supplies no current rules or casting permission. */
export function getInvalidManagedClassSpellPaths(character: Character): Path[] {
  const invalid: Path[] = []
  const choices = character.managedClassSpellChoices ?? []
  const watermark = character.managedClassSpellRevision
  if (
    (watermark === undefined && choices.length) ||
    (watermark !== undefined && (!Number.isSafeInteger(watermark) || watermark < 0))
  )
    invalid.push(['managedClassSpellRevision'])
  const byId = new Map<string, (typeof choices)[number]>()
  const levelReplacementGroups = new Set<string>()
  const chronology = choices.some(({ slot }) => slot[1] === 'class-level-spell-replacement')
    ? inspectChronologicalChoices(choices)
    : undefined
  const logical = new Set<string>()
  const revisions = new Set<number>()
  const replacementGains = new Set<string>()
  const ordinaryGains = new Set(
    choices.flatMap((choice) =>
      choice.slot[1] === 'class-known'
        ? [
            JSON.stringify([
              choice.slot[0].slice(1, 3),
              choice.slot[3],
              getSpellNameKey(choice.target.name),
            ]),
          ]
        : [],
    ),
  )
  choices.forEach((choice, index) => {
    const id = managedClassSpellId(choice.slot)
    const replacement = getClassicSorcererReplacementRule(choice.slot)
    const replacementGain = JSON.stringify(choice.slot.slice(0, 4))
    const levelReplacementGroup = getClassLevelSpellReplacementGroup(choice.slot)
    const logicalKey = logicalSpellKey(choice)
    if (
      !isManagedClassSpellSlot(choice.slot) ||
      (isCatalogDerivedClassSpellSlot(choice.slot) &&
        (getManagedClassSpellOwnerEntry(choice.slot, character.classProgression)?.levels ?? 0) <
          choice.slot[3]) ||
      (isGiantPowerSpellSlot(choice.slot) &&
        normalizeOwnerIdentity(choice.target.source) !== choice.slot[0][2]) ||
      ((choice.slot[1] === 'feature-cantrip' || isSelectedInvocationRitualSlot(choice.slot)) &&
        ((getManagedClassSpellOwnerEntry(choice.slot, character.classProgression)?.levels ?? 0) <
          choice.slot[3] ||
          !hasSavedSelectedFeatureSpellOwner(character, choice.slot) ||
          choice.policy !== 'default')) ||
      (choice.slot[1] === 'class-spellbook-specialty' && choice.policy !== 'default') ||
      (levelReplacementGroup !== undefined &&
        (choice.policy !== 'default' ||
          (!choice.cleared && levelReplacementGroups.has(levelReplacementGroup)) ||
          (getManagedClassSpellOwnerEntry(choice.slot, character.classProgression)?.levels ?? 0) <
            choice.slot[3])) ||
      (replacement &&
        (character.originSystem !== '2014' ||
          replacementGains.has(replacementGain) ||
          ordinaryGains.has(
            JSON.stringify([
              choice.slot[0].slice(1, 3),
              choice.slot[3],
              getSpellNameKey(choice.target.name),
            ]),
          ) ||
          choice.policy !== 'default' ||
          (getManagedClassSpellOwnerEntry(choice.slot, character.classProgression)?.levels ?? 0) <
            choice.slot[3])) ||
      ((getSavantSpellbookGain(choice.slot) ||
        isArcaneDabblerSlot(choice.slot) ||
        getBardLoreSpellRule(choice.slot) ||
        getClericArcanaSpellRule(choice.slot)) &&
        (choice.policy !== 'default' ||
          (getManagedClassSpellOwnerEntry(choice.slot, character.classProgression)?.levels ?? 0) <
            choice.slot[3])) ||
      !Number.isSafeInteger(choice.revision) ||
      choice.revision < 1 ||
      choice.revision > (watermark ?? 0) ||
      revisions.has(choice.revision) ||
      !['default', 'ignore-class-list'].includes(choice.policy) ||
      Object.keys(choice).some(
        (key) => !['slot', 'target', 'revision', 'policy', 'prepare', 'cleared'].includes(key),
      ) ||
      Object.keys(choice.target).length !== 2 ||
      !isPlainSpellIdentityPart(choice.target.name) ||
      !isPlainSpellIdentityPart(choice.target.source) ||
      (choice.cleared !== undefined && (choice.cleared !== true || !levelReplacementGroup)) ||
      (choice.prepare !== undefined &&
        (choice.prepare !== true || choice.slot[1] !== 'class-spellbook')) ||
      byId.has(id) ||
      (chronology?.duplicates.has(choice) ?? logical.has(logicalKey))
    )
      invalid.push(['managedClassSpellChoices', index])
    logical.add(logicalKey)
    byId.set(id, choice)
    if (replacement) replacementGains.add(replacementGain)
    if (levelReplacementGroup && !choice.cleared) levelReplacementGroups.add(levelReplacementGroup)
    revisions.add(choice.revision)
  })

  const profiles = character.spells.spellProfiles
  const parentProfiles = new Set<string>()
  profiles.forEach((profile, index) => {
    const path: Path = ['spells', 'spellProfiles', index]
    if (profile.type !== 'class') {
      if (profile.dailyCastingTarget !== undefined) invalid.push([...path, 'dailyCastingTarget'])
      return
    }
    const name = normalizeOwnerIdentity(profile.className)
    const source = normalizeOwnerIdentity(profile.classSource)
    const parent = JSON.stringify([name, source])
    if (
      !name ||
      !source ||
      profile.id !== `class:${profile.className}|${profile.classSource}` ||
      parentProfiles.has(parent)
    )
      invalid.push(path)
    parentProfiles.add(parent)
    const entries = character.classProgression.filter(
      (row) =>
        normalizeOwnerIdentity(row.name) === name && normalizeOwnerIdentity(row.source) === source,
    )
    const entry = entries[0] ?? {
      name: profile.className ?? '',
      source: profile.classSource ?? '',
      levels: 1,
    }
    const { mode } = getClassSpellProfilePolicy(entry)
    const retainedDaily =
      profile.dailyCastingTarget !== undefined &&
      entries.length === 1 &&
      isSavedDailyCastingTarget(entry, profile.dailyCastingTarget)
    if (profile.dailyCastingTarget !== undefined && !retainedDaily)
      invalid.push([...path, 'dailyCastingTarget'])
    const materialized = choices.filter(
      (choice) =>
        isManagedClassSpellProfile(choice.slot, profile) &&
        (character.provenance.spells[getSpellNameKey(choice.target.name)] ?? []).filter((tag) =>
          matchesManagedClassSpellTag(choice, getSpellNameKey(choice.target.name), tag),
        ).length === 1,
    )
    for (const field of [
      'cantrips',
      'spellsKnown',
      'preparedSpells',
      'fixedSpells',
      'alwaysPreparedSpells',
    ] as const) {
      const values = profile[field] ?? []
      const seen = new Set<string>()
      values.forEach((reference, member) => {
        const key = getSpellReferenceKey(reference)
        if (!isPlainSpellReference(reference) || seen.has(key))
          invalid.push([...path, field, member])
        seen.add(key)
        if (field === 'fixedSpells' || field === 'alwaysPreparedSpells') return
        const fixed = isIndependentFixedClassSpell(profile, reference)
        const owned = materialized.filter(
          (choice) =>
            getSpellReferenceKey(choice.target.name, choice.target.source) === key &&
            (field === 'cantrips'
              ? getManagedClassSpellDomain(choice.slot) === 'class-cantrip' ||
                choice.slot[1] === 'feature-cantrip' ||
                isClassicMagicalSecretsSlot(choice.slot) ||
                !!getBardLoreSpellRule(choice.slot)
              : field === 'spellsKnown'
                ? getManagedClassSpellDomain(choice.slot) === 'class-known' ||
                  choice.slot[1] === 'subclass-spell-replacement' ||
                  choice.slot[1] === 'feature-prepared' ||
                  choice.slot[1] === 'class-spellbook' ||
                  getManagedClassSpellDomain(choice.slot) === 'class-arcanum'
                : choice.slot[1] === 'class-spellbook' && choice.prepare === true),
        )
        if (
          !fixed &&
          !(
            field === 'preparedSpells' &&
            (mode === 'daily' ||
              retainedDaily ||
              isNecromancerFamiliarPreparation(character, profile.id, reference))
          ) &&
          owned.length < 1
        )
          invalid.push([...path, field, member])
      })
    }
    if (
      profile.cantrips.some((reference) =>
        profile.spellsKnown.some((known) => getSpellNameKey(known) === getSpellNameKey(reference)),
      )
    )
      invalid.push(path)
  })

  const materializedLineages = new Set<string>()
  for (const [name, tags] of Object.entries(character.provenance.spells)) {
    tags.forEach((tag, index) => {
      const path: Path = ['provenance', 'spells', name, index]
      if (!isManagedClassSpellTag(tag)) {
        // Current numeric acquisitions have one protocol; old class-choice tags cannot bypass it.
        if (
          (tag.sourceType === 'class' || tag.sourceType === 'subclass') &&
          tag.grantType === 'choice'
        )
          invalid.push(path)
        return
      }
      const choice = byId.get(tag.grantVariant ?? '')
      const lineage =
        choice &&
        managedClassSpellId(getClassLevelSpellReplacement(choice.slot)?.acquisition ?? choice.slot)
      const matchingProfiles = choice
        ? profiles.filter((profile) => isManagedClassSpellProfile(choice.slot, profile))
        : []
      const target = choice && getSpellReferenceKey(choice.target.name, choice.target.source)
      const fields =
        choice && (isClassicMagicalSecretsSlot(choice.slot) || getBardLoreSpellRule(choice.slot))
          ? (['cantrips', 'spellsKnown'] as const)
          : choice &&
              (getManagedClassSpellDomain(choice.slot) === 'class-cantrip' ||
                choice.slot[1] === 'feature-cantrip')
            ? (['cantrips'] as const)
            : (['spellsKnown'] as const)
      if (
        !choice ||
        !lineage ||
        materializedLineages.has(lineage) ||
        (choice.slot[1] === 'class-level-spell-replacement' &&
          !chronology?.materializableSwaps.has(choice)) ||
        choice.slot[1] === 'class-spellbook-specialty' ||
        name !== getSpellNameKey(name) ||
        !isPlainSpellIdentityPart(name) ||
        !matchesManagedClassSpellTag(choice, name, tag) ||
        tags.filter((other) => other.grantVariant === tag.grantVariant).length !== 1 ||
        matchingProfiles.length !== 1 ||
        fields
          .flatMap((field) => matchingProfiles[0][field])
          .filter((reference) => getSpellReferenceKey(reference) === target).length !== 1 ||
        ((isArcaneDabblerSlot(choice.slot) ||
          isSelectedInvocationRitualSlot(choice.slot) ||
          !!getClericArcanaSpellRule(choice.slot)) &&
          matchingProfiles[0].alwaysPreparedSpells?.filter(
            (reference) => getSpellReferenceKey(reference) === target,
          ).length !== 1)
      )
        invalid.push(path)
      else materializedLineages.add(lineage)
    })
  }

  const auditForeign = (tag: SourceTag, path: Path) => {
    if (isManagedClassSpellTag(tag)) invalid.push(path)
  }
  // Format13 has one Class-owned Warrior setup protocol. Ordinary/Bonus/fixed feat owners remain
  // independent; old-format originals are exported by the existing incompatible-record path.
  for (const [index, owner] of (character.classFeatChoices ?? []).entries())
    for (const [featIndex, feat] of owner.feats.entries())
      if (
        (feat.classSpellSetup || getClassFeatureSpellSemantics('feat', feat.name, feat.source)) &&
        feat.options?.spells?.length
      )
        invalid.push(['classFeatChoices', index, 'feats', featIndex, 'options', 'spells'])
  for (const [domain, values] of Object.entries(character.provenance.proficiencies))
    for (const [name, tags] of Object.entries(values as Record<string, SourceTag[]>))
      tags.forEach((tag, index) => {
        auditForeign(tag, ['provenance', 'proficiencies', domain, name, index])
      })
  for (const domain of ['features', 'feats', 'equipment'] as const)
    for (const [name, tags] of Object.entries(character.provenance[domain]))
      tags.forEach((tag, index) => {
        auditForeign(tag, ['provenance', domain, name, index])
      })
  character.provenance.abilityBonuses.forEach((row, index) => {
    auditForeign(row.sourceTag, ['provenance', 'abilityBonuses', index])
  })
  character.provenance.choices.forEach((row, index) => {
    auditForeign(row.sourceTag, ['provenance', 'choices', index])
  })
  return invalid
}
