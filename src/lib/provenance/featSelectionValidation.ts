import { isArcanaCastingFeat } from '@/lib/5etools/arcanaFeatSpellRules'
import {
  getCoreFeatSpellKind,
  getInheritedFeatSpellStorageRule,
} from '@/lib/5etools/coreFeatSpellRules'
import {
  getFeatOptionalFeatureStorageRule,
  getGenericFeatOptionStorageRule,
} from '@/lib/5etools/featOptionalFeatureRules'
import {
  hasAuditedFeatProficiencyTarget,
  isClassicWeaponMaster,
  isResilientFeat,
} from '@/lib/5etools/featProficiencyRules'
import { isSkilledFeatTarget } from '@/lib/5etools/featSkillRules'
import { isRevisedWeaponMaster } from '@/lib/5etools/revisedWeaponMasterRules'
import { exactStartingItemUid } from '@/lib/5etools/startingEquipmentIdentity'
import { normalizeAbilityName } from '@/lib/calculations/abilityScores'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import {
  getSpellNameKey,
  getSpellReferenceKey,
  isSourceQualifiedSpellReference,
} from '@/lib/calculations/spellIdentity'
import { SPECIAL_SPELL_PROFILE_ID } from '@/lib/calculations/spellProfiles.constants'
import {
  getFeatOptionGrantName,
  getFeatOptionSourceTag,
  getFixedFeatExpertiseSourceTag,
  isFeatExpertiseOptionGrant,
  isFixedFeatExpertiseGrant,
  isSameFeatOptionSource,
  isSameGrantSource,
} from '@/lib/character/commands/featCommandIdentity'
import {
  getFeatOptionEarnedGains,
  hasValidFeatOptionProgression,
} from '@/lib/character/featOptionProgression'
import { getFeatSetupOwners } from '@/lib/character/featSetupOwners'
import type { Character, FeatOptionSelections } from '@/types/character'
import {
  getEarnedMagicInitiateId,
  getFeatSelectionKey,
  getSelectedFeatOwnerKey,
  hasEarnedMagicInitiateId,
  isFeatSetupOwnerIdentity,
  isRevisedMagicInitiate,
} from './featSelectionIdentity'
import { normalizeKey, normalizeOwnerIdentity } from './normalization'
import { hasInvalidRevisedRacialFeatGrants } from './revisedHumanFeatIdentity'
import type { SourceTag } from './types'

type Path = Array<string | number>
type Owner = { expected: Set<string>; seen: Set<string>; markers: number; path: Path }

export function hasDerivedHomebrewFeatIntent(character: Character) {
  return (
    [
      ...character.feats,
      ...(character.specialFeats ?? []),
      ...(character.classFeatChoices ?? []).flatMap((row) => row.feats),
      ...character.provenance.choices.flatMap((row) => row.selectedRefs ?? []),
    ].some((row) => row.options?.deriveGrantsFromHomebrew) ||
    Object.values(character.fixedFeatOptions ?? {}).some(
      (options) => options.deriveGrantsFromHomebrew,
    )
  )
}

export function hasAddressedHomebrewSpellIntent(character: Character) {
  return (
    [
      ...character.feats,
      ...(character.specialFeats ?? []),
      ...(character.classFeatChoices ?? []).flatMap((row) => row.feats),
      ...character.provenance.choices.flatMap((row) => row.selectedRefs ?? []),
    ].some((row) => !!row.options?.homebrewSpellSelections) ||
    Object.values(character.fixedFeatOptions ?? {}).some(
      (options) => !!options.homebrewSpellSelections,
    ) ||
    character.history?.entries.some(
      (entry) =>
        entry.kind === 'feat-setup' &&
        (!!entry.before.homebrewSpellSelections || !!entry.after.homebrewSpellSelections),
    ) === true
  )
}

function weaponOptionName(reference: string) {
  const name = exactStartingItemUid(reference)?.name
  return name && normalizeKey(name)
}

/** Each saved choice within a domain must identify a distinct benefit. */
export function getRepeatedFeatOptionDomains(options: FeatOptionSelections | undefined) {
  return (['skills', 'languages', 'tools', 'weapons', 'spells'] as const).filter((domain) => {
    const values = options?.[domain] ?? []
    const keys = values.map((value) =>
      domain === 'spells' ? getSpellReferenceKey(value) : normalizeKey(value),
    )
    return new Set(keys).size !== keys.length
  })
}

/** Catalog-independent admission of selected-copy setup and its reversible benefits. */
export function getInvalidFeatSelectionPaths(character: Character): Path[] {
  const invalid: Path[] = []
  if (character.originSystem === '2024' && hasInvalidRevisedRacialFeatGrants(character.provenance))
    invalid.push(['provenance', 'feats'])
  const owners = new Map<string, Owner>()
  const ownerKey = (kind: string, feat: { name: string; source?: string }) =>
    JSON.stringify([kind, getFeatSelectionKey(feat)])
  const benefitKey = (domain: string, key: string) => JSON.stringify([domain, key])
  const profileIndex = character.spells.spellProfiles.findIndex(
    (entry) => entry.id === SPECIAL_SPELL_PROFILE_ID,
  )
  const profile = character.spells.spellProfiles[profileIndex]
  const hasProficiency = (
    domain: 'skills' | 'languages' | 'tools' | 'expertise' | 'savingThrows' | 'weapons',
    key: string,
  ) =>
    character.proficiencies[domain].some(
      (entry) =>
        (domain === 'savingThrows' ? normalizeAbilityName(entry) : normalizeKey(entry)) === key,
    )

  character.provenance.choices.forEach((choice, index) => {
    if (choice.domain !== 'feats') return
    choice.selectedRefs?.forEach((ref, refIndex) => {
      if (ref.options !== undefined && (!ref.name.trim() || !ref.source?.trim()))
        invalid.push(['provenance', 'choices', index, 'selectedRefs', refIndex])
    })
  })

  for (const [field, kind] of [
    ['feats', 'ordinary'],
    ['specialFeats', 'bonus'],
  ] as const) {
    const ids = new Set<string>()
    const earnedSlots = new Set<string>()
    for (const [index, feat] of (character[field] ?? []).entries()) {
      const key = ownerKey(getSelectedFeatOwnerKey(kind, feat), feat)
      const path: Path = [field, index]
      if (owners.has(key) || ids.has(feat.id) || !feat.name.trim() || !feat.source.trim())
        invalid.push(path)
      ids.add(feat.id)
      const slotId = kind === 'ordinary' ? getEarnedMagicInitiateId(feat) : undefined
      if (
        hasEarnedMagicInitiateId(feat) &&
        (character.originSystem !== '2024' || feat.id !== slotId)
      )
        invalid.push(path)
      if (slotId) {
        if (earnedSlots.has(slotId)) invalid.push(path)
        earnedSlots.add(slotId)
      }
      const owner: Owner = { expected: new Set(), seen: new Set(), markers: 0, path }
      owners.set(key, owner)
      for (const domain of getRepeatedFeatOptionDomains(feat.options))
        invalid.push([...path, 'options', domain])
      const add = (domain: string, value: string) => owner.expected.add(benefitKey(domain, value))
      const source = getFeatOptionSourceTag({ ...feat, selectionKind: kind })
      for (const domain of ['skills', 'languages', 'tools'] as const) {
        if (feat.options?.deriveGrantsFromHomebrew) continue
        for (const name of feat.options?.[domain] ?? []) {
          const normalized = normalizeKey(name)
          if (domain === 'skills' && feat.options?.expertiseSkill !== undefined) {
            // An inactive Expertise feat retains its authored skill choices without grants.
            if (
              !character.provenance.proficiencies.skills[normalized]?.some(
                (tag) => isFeatExpertiseOptionGrant(tag) && isSameFeatOptionSource(tag, source),
              )
            )
              continue
          }
          add(domain, normalized)
          if (!hasProficiency(domain, normalized)) invalid.push([...path, 'options', domain])
        }
      }
      if (feat.options?.expertiseSkill) {
        const skill = feat.options.expertiseSkill
        // The intent can stay saved without a materialized benefit.
        if (
          character.provenance.proficiencies.expertise?.[skill]?.some(
            (tag) => isFeatExpertiseOptionGrant(tag) && isSameGrantSource(tag, source),
          )
        )
          add('expertise', skill)
      }
      if (feat.options?.abilityScore) {
        const ability = normalizeAbilityName(feat.options.abilityScore)
        if (!ability) invalid.push([...path, 'options', 'abilityScore'])
        else {
          if (!feat.options.deriveAbilityFromHomebrew) add('abilityBonuses', `${ability}:1`)
          if (
            isResilientFeat(feat) &&
            character.provenance.proficiencies.savingThrows[ability]?.some((tag) =>
              isSameFeatOptionSource(tag, source),
            )
          ) {
            add('savingThrows', ability)
            if (!hasProficiency('savingThrows', ability))
              invalid.push([...path, 'options', 'abilityScore'])
          }
        }
      }
      const weaponOptions = feat.options?.weapons ?? []
      for (const reference of weaponOptions) {
        const name = weaponOptionName(reference)
        if (!name) {
          invalid.push([...path, 'options', 'weapons'])
          continue
        }
        add('weapons', name)
      }
      if (feat.options?.optionalFeature) add('features', normalizeKey(feat.options.optionalFeature))
      for (const reference of feat.options?.spells ?? []) {
        const target = getSpellReferenceKey(reference)
        if (!isSourceQualifiedSpellReference(reference))
          invalid.push([...path, 'options', 'spells'])
        if (feat.options?.deriveGrantsFromHomebrew) continue
        // Arcana feats derive a separate casting profile. Legacy special-profile grants, if
        // present, still have to match the exact spell and owner.
        if (
          isArcanaCastingFeat(feat.name, feat.source) &&
          !character.provenance.spells[getSpellNameKey(reference)]?.some(
            (tag) =>
              isSameFeatOptionSource(tag, source) &&
              getSpellReferenceKey(reference, tag.grantSource ?? '') === target,
          )
        )
          continue
        add('spells', target)
        const count = (field: 'cantrips' | 'spellsKnown' | 'fixedSpells') => {
          const matches = (profile?.[field] ?? []).filter(
            (value) => getSpellReferenceKey(value) === target,
          )
          if (matches.some((value) => !isSourceQualifiedSpellReference(value)))
            invalid.push(['spells', 'spellProfiles', profileIndex, field])
          return matches.length
        }
        const cantrips = count('cantrips')
        const known = count('spellsKnown')
        if (
          !((cantrips === 1 && known === 0) || (cantrips === 0 && known === 1)) ||
          count('fixedSpells') !== 1
        ) {
          invalid.push([...path, 'options', 'spells'])
        }
      }
    }
  }

  const setupOwners = getFeatSetupOwners(character, [])
  const earnedOptionGains = getFeatOptionEarnedGains(character)
  const validMagicInitiateProgression = new Set<FeatOptionSelections>()
  const validWeaponMasteries = new Set<FeatOptionSelections>()
  const validOptionalFeatures = new Set<FeatOptionSelections>()
  const validInheritedListOptions = new Set<FeatOptionSelections>()
  const validInheritedListReplacements = new Set<FeatOptionSelections>()
  const validOptionalProgression = new Set<FeatOptionSelections>()
  for (const { target, options } of setupOwners) {
    const inheritedRule = getInheritedFeatSpellStorageRule(target)
    if (
      options?.spellListOwner &&
      options.spellcastingClass &&
      character.originSystem === '2024' &&
      inheritedRule &&
      isFeatSetupOwnerIdentity(options.spellListOwner, inheritedRule.parent)
    ) {
      validInheritedListOptions.add(options)
      if (
        options.featSpellReplacements?.every(({ spellLevel }) =>
          inheritedRule.ranks.some((rank) => rank === spellLevel),
        ) &&
        hasValidFeatOptionProgression(
          options.spells,
          options.featSpellReplacements,
          earnedOptionGains,
        )
      )
        validInheritedListReplacements.add(options)
    }
    const optionalRule =
      getFeatOptionalFeatureStorageRule(target) ??
      (options && getGenericFeatOptionStorageRule(target, options))
    if (
      optionalRule &&
      options?.optionalFeatures?.length === optionalRule.count &&
      optionalRule.maneuverAbility === !!options.maneuverAbility &&
      (!optionalRule.castingAbilities ||
        optionalRule.castingAbilities.some((ability) => ability === options.spellcastingAbility)) &&
      !options.optionalFeature &&
      (!options.optionalFeatureFollowUps ||
        (optionalRule.followUps &&
          options.optionalFeatureFollowUps.every(({ parent }) =>
            options.optionalFeatures?.some(
              (ref) => getSpellReferenceKey(ref) === getSpellReferenceKey(parent),
            ),
          ))) &&
      new Set(options.optionalFeatures.map(getSpellNameKey)).size === optionalRule.count
    )
      validOptionalFeatures.add(options)
    if (
      options?.magicInitiateReplacements?.length &&
      character.originSystem === '2024' &&
      isRevisedMagicInitiate(target) &&
      hasValidFeatOptionProgression(
        options.spells,
        options.magicInitiateReplacements,
        earnedOptionGains,
      )
    )
      validMagicInitiateProgression.add(options)
    if (
      options?.optionalFeatureReplacements?.length &&
      optionalRule?.exchange &&
      (optionalRule.followUps ||
        options.optionalFeatureReplacements.every(({ followUp }) => !followUp)) &&
      validOptionalFeatures.has(options) &&
      hasValidFeatOptionProgression(
        options.optionalFeatures,
        options.optionalFeatureReplacements,
        earnedOptionGains,
      )
    )
      validOptionalProgression.add(options)
    if (options?.weaponMastery !== undefined) {
      const ability = normalizeAbilityName(options.abilityScore ?? '')
      const tag = getFeatOptionSourceTag(target)
      if (
        character.originSystem === '2024' &&
        isRevisedWeaponMaster(target) &&
        !!exactStartingItemUid(options.weaponMastery) &&
        (options.abilityScore === 'str' || options.abilityScore === 'dex') &&
        character.provenance.abilityBonuses.filter(
          (bonus) =>
            bonus.ability === ability &&
            bonus.value === 1 &&
            bonus.sourceTag.grantType === 'choice' &&
            isSameFeatOptionSource(bonus.sourceTag, tag),
        ).length === 1
      )
        validWeaponMasteries.add(options)
    }
    if (options?.ritualBookSpells?.length) {
      const references = [...(options.spells ?? []), ...options.ritualBookSpells]
      if (
        getCoreFeatSpellKind(target) !== 'classic-ritual' ||
        new Set(references.map((reference) => getSpellNameKey(reference))).size !==
          references.length
      )
        invalid.push(['provenance', 'spells'])
    }
    if (!options?.weapons?.length) continue
    const names = options.weapons.map(weaponOptionName)
    const ability = normalizeAbilityName(options.abilityScore ?? '')
    const tag = getFeatOptionSourceTag(target)
    if (
      !isClassicWeaponMaster(target) ||
      (ability !== 'strength' && ability !== 'dexterity') ||
      !character.provenance.abilityBonuses.some(
        (bonus) =>
          bonus.ability === ability &&
          bonus.value === 1 &&
          bonus.sourceTag.grantType === 'choice' &&
          isSameFeatOptionSource(bonus.sourceTag, tag),
      ) ||
      names.length !== 4 ||
      new Set(names).size !== 4 ||
      names.some(
        (name) =>
          !name ||
          !hasProficiency('weapons', name) ||
          !character.provenance.proficiencies.weapons[name]?.some(
            (grant) => grant.grantType === 'choice' && isSameFeatOptionSource(grant, tag),
          ),
      )
    )
      invalid.push(['provenance', 'proficiencies', 'weapons'])
  }
  const checkNativeOptions = (options: FeatOptionSelections | undefined, path: Path) => {
    const target = setupOwners.find((owner) => owner.options === options)?.target
    if (
      options?.deriveGrantsFromHomebrew &&
      ((target &&
        (getFeatOptionalFeatureStorageRule(target) ||
          getCoreFeatSpellKind(target) ||
          hasAuditedFeatProficiencyTarget(target) ||
          isSkilledFeatTarget(target) ||
          isRevisedWeaponMaster(target))) ||
        Object.keys(options).some(
          (key) =>
            ![
              'abilityScore',
              'deriveAbilityFromHomebrew',
              'deriveGrantsFromHomebrew',
              'skills',
              'tools',
              'languages',
              'expertiseSkill',
              'optionalFeatures',
              'spellcastingAbility',
              'spells',
              'homebrewSpellSelections',
            ].includes(key),
        ))
    )
      invalid.push([...path, 'deriveGrantsFromHomebrew'])
    if (
      options?.homebrewSpellSelections &&
      (!options.deriveGrantsFromHomebrew ||
        Object.keys(options).some(
          (key) =>
            ![
              'homebrewSpellSelections',
              'deriveGrantsFromHomebrew',
              'deriveAbilityFromHomebrew',
            ].includes(key),
        ) ||
        (options.homebrewSpellSelections.blocks.some((block) => block.abilityScore !== undefined) &&
          !options.deriveAbilityFromHomebrew))
    )
      invalid.push([...path, 'homebrewSpellSelections'])
    if (options?.spellListOwner !== undefined && !validInheritedListOptions.has(options))
      invalid.push([...path, 'spellListOwner'])
    if (
      options?.featSpellReplacements !== undefined &&
      !validInheritedListReplacements.has(options)
    )
      invalid.push([...path, 'featSpellReplacements'])
    if (options?.magicInitiateReplacements?.length && !validMagicInitiateProgression.has(options))
      invalid.push([...path, 'magicInitiateReplacements'])
    if (options?.optionalFeatureReplacements?.length && !validOptionalProgression.has(options))
      invalid.push([...path, 'optionalFeatureReplacements'])
    if (options?.weaponMastery !== undefined && !validWeaponMasteries.has(options))
      invalid.push([...path, 'weaponMastery'])
    if (
      options &&
      (options.optionalFeatures !== undefined ||
        options.maneuverAbility !== undefined ||
        options.optionalFeatureFollowUps !== undefined) &&
      !validOptionalFeatures.has(options)
    )
      invalid.push([...path, 'optionalFeatures'])
  }
  for (const field of ['feats', 'specialFeats'] as const)
    character[field]?.forEach(({ options }, index) => {
      checkNativeOptions(options, [field, index, 'options'])
    })
  character.classFeatChoices?.forEach((choice, index) => {
    choice.feats.forEach(({ options }, featIndex) => {
      checkNativeOptions(options, ['classFeatChoices', index, 'feats', featIndex, 'options'])
    })
  })
  for (const [key, options] of Object.entries(character.fixedFeatOptions ?? {}))
    checkNativeOptions(options, ['fixedFeatOptions', key])
  character.provenance.choices.forEach((choice, index) => {
    choice.selectedRefs?.forEach(({ options }, refIndex) => {
      checkNativeOptions(options, [
        'provenance',
        'choices',
        index,
        'selectedRefs',
        refIndex,
        'options',
      ])
    })
  })
  const seenExpertiseGrants = new Set<string>()
  const seenLinkedGrants = new Set<string>()
  const inspect = (tag: SourceTag, domain: string, key: string, path: Path) => {
    if (
      (['skills', 'tools', 'languages', 'expertise', 'spells'].includes(domain) ||
        (domain === 'abilityBonuses' &&
          setupOwners.some(
            (owner) =>
              owner.options?.homebrewSpellSelections &&
              isSameFeatOptionSource(tag, getFeatOptionSourceTag(owner.target)),
          ))) &&
      setupOwners.some(
        (owner) =>
          owner.options?.deriveGrantsFromHomebrew &&
          (isSameFeatOptionSource(tag, getFeatOptionSourceTag(owner.target)) ||
            isSameFeatOptionSource(tag, getFixedFeatExpertiseSourceTag(owner.target))),
      )
    ) {
      invalid.push(path)
      return
    }
    const kind = tag.grantVariant
    const selected = kind?.startsWith('selection:')
    if (tag.sourceType === 'feat' && /^(selection:|class:|choice:|fixed:)/.test(kind ?? '')) {
      const feat = {
        name: getFeatOptionGrantName({ ...tag, grantType: 'choice' }),
        source: tag.sourceRef,
      }
      if (
        domain === 'savingThrows' ||
        domain === 'weapons' ||
        (domain === 'abilityBonuses' && (isClassicWeaponMaster(feat) || isResilientFeat(feat)))
      ) {
        const owner = setupOwners.find(({ target }) =>
          isSameFeatOptionSource(tag, getFeatOptionSourceTag(target)),
        )
        const ability = normalizeAbilityName(owner?.options?.abilityScore ?? '')
        const grant = JSON.stringify([owner?.focusKey, domain, key])
        const matches =
          domain === 'abilityBonuses'
            ? !!ability && key === `${ability}:1`
            : domain === 'savingThrows'
              ? isResilientFeat(feat) && key === ability && hasProficiency(domain, key)
              : isClassicWeaponMaster(feat) &&
                hasProficiency(domain, key) &&
                owner?.options?.weapons?.some((reference) => weaponOptionName(reference) === key)
        if (tag.grantType !== 'choice' || !owner || !matches || seenLinkedGrants.has(grant)) {
          invalid.push(path)
          return
        }
        seenLinkedGrants.add(grant)
      }
    }
    if (kind?.startsWith('expertise:') || (domain === 'expertise' && tag.sourceType === 'feat')) {
      const variant = /^(expertise:)?fixed:/.test(kind ?? '') ? normalizeOwnerIdentity(kind) : kind
      const grant = JSON.stringify([
        domain,
        key,
        normalizeOwnerIdentity(tag.sourceName),
        normalizeOwnerIdentity(tag.sourceRef),
        variant,
      ])
      const fixed = isFixedFeatExpertiseGrant(tag)
      const valid =
        ALL_SKILLS.includes(key) &&
        !seenExpertiseGrants.has(grant) &&
        (domain === 'skills' || domain === 'expertise') &&
        hasProficiency(domain, key) &&
        hasProficiency('skills', key) &&
        setupOwners.some((owner) =>
          fixed
            ? isSameFeatOptionSource(tag, getFixedFeatExpertiseSourceTag(owner.target)) &&
              (domain === 'skills' ||
                (character.provenance.proficiencies.skills[key] ?? []).some(
                  (foundation) =>
                    isFixedFeatExpertiseGrant(foundation) &&
                    isSameFeatOptionSource(tag, foundation),
                ))
            : domain === 'expertise' &&
              isFeatExpertiseOptionGrant(tag) &&
              owner.options?.expertiseSkill === key &&
              isSameFeatOptionSource(tag, getFeatOptionSourceTag(owner.target)),
        )
      if (!valid) {
        invalid.push(path)
        return
      }
      seenExpertiseGrants.add(grant)
      if (fixed) return
    }
    if (selected && (tag.sourceType !== 'feat' || tag.grantType !== 'choice')) {
      const owner = owners.get(
        ownerKey(kind ?? '', { name: tag.sourceName, source: tag.sourceRef }),
      )
      if (
        domain !== 'feats' ||
        tag.sourceType !== 'manual' ||
        tag.grantType !== 'choice' ||
        !owner ||
        key !== normalizeKey(tag.sourceName)
      )
        invalid.push(path)
      else if (++owner.markers !== 1) invalid.push(path)
      return
    }
    if (tag.sourceType !== 'feat' || tag.grantType !== 'choice') return
    // Old unqualified setup tags have no reversible selected-copy owner.
    if (!kind) {
      invalid.push(path)
      return
    }
    if (!selected && domain === 'skills' && isFeatExpertiseOptionGrant(tag)) {
      if (
        !setupOwners.some(
          (owner) =>
            isSameFeatOptionSource(tag, getFeatOptionSourceTag(owner.target)) &&
            owner.options?.skills?.some((skill) => normalizeKey(skill) === key),
        )
      ) {
        invalid.push(path)
        return
      }
    }
    if (kind.startsWith('choice:')) {
      const choices = character.provenance.choices.filter(
        (choice) => choice.domain === 'feats' && choice.id === kind.slice('choice:'.length),
      )
      const refs = choices.length === 1 ? (choices[0].selectedRefs ?? []) : []
      const matches = refs.filter(
        (ref) =>
          getFeatSelectionKey(ref) ===
          getFeatSelectionKey({ name: tag.sourceName, source: tag.sourceRef }),
      )
      if (
        !tag.sourceName.trim() ||
        !tag.sourceRef?.trim() ||
        matches.length !== 1 ||
        matches[0].options === undefined
      )
        invalid.push(path)
      return
    }
    if (!selected) return
    const owner = owners.get(ownerKey(kind, { name: tag.sourceName, source: tag.sourceRef }))
    const benefit = benefitKey(domain, key)
    if (!owner?.expected.has(benefit) || owner.seen.has(benefit)) {
      invalid.push(path)
      return
    }
    owner.seen.add(benefit)
  }
  const inspectMapEntry = (tag: SourceTag, domain: string, key: string, path: Path) => {
    const normalized = domain === 'spells' ? getSpellNameKey(key) : normalizeKey(key)
    // Commands remove benefits by canonical map key; admission must not hide an alias there.
    if (
      (tag.grantVariant?.startsWith('selection:') ||
        tag.grantVariant?.startsWith('expertise:') ||
        (domain === 'expertise' && tag.sourceType === 'feat')) &&
      (!normalized || key !== normalized)
    ) {
      invalid.push(path)
      return
    }
    inspect(
      tag,
      domain,
      domain === 'spells' ? getSpellReferenceKey(key, tag.grantSource ?? '') : normalized,
      path,
    )
  }
  const ledger = character.provenance
  for (const domain of [
    'armor',
    'weapons',
    'tools',
    'languages',
    'skills',
    'expertise',
    'savingThrows',
  ] as const) {
    for (const [key, tags] of Object.entries(ledger.proficiencies[domain] ?? {})) {
      tags.forEach((tag, index) => {
        inspectMapEntry(tag, domain, key, ['provenance', 'proficiencies', domain, key, index])
      })
    }
  }
  for (const domain of ['features', 'feats', 'spells', 'equipment'] as const) {
    for (const [key, tags] of Object.entries(ledger[domain])) {
      tags.forEach((tag, index) => {
        inspectMapEntry(tag, domain, key, ['provenance', domain, key, index])
      })
    }
  }
  ledger.abilityBonuses.forEach((record, index) => {
    inspect(record.sourceTag, 'abilityBonuses', `${record.ability}:${record.value}`, [
      'provenance',
      'abilityBonuses',
      index,
    ])
  })
  ledger.choices.forEach((record, index) => {
    inspect(record.sourceTag, 'choices', record.id, ['provenance', 'choices', index])
  })
  for (const owner of owners.values()) {
    if (owner.markers !== 1) invalid.push(owner.path)
    if (owner.expected.size !== owner.seen.size) invalid.push([...owner.path, 'options'])
  }
  return invalid
}
