import { findClassReference } from '@/lib/5etools/classReference'
import { hasDeclaredFeatMechanics } from '@/lib/5etools/declaredFeatAuthority'
import { getCurrentSelectedClass } from '@/lib/5etools/earnedClassFeatureSource'
import { EPIC_BOON_LEVEL, isRevisedEpicBoonOwner } from '@/lib/5etools/epicBoonAdvancement'
import {
  getFeatSkillChoiceBlocks,
  getFixedFeatExpertise,
  hasExpertiseChoice,
} from '@/lib/5etools/featExpertiseRules'
import { resolveCurrentOriginFeatChoicePool } from '@/lib/calculations/featChoices'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import { isExactOriginFeatChoice } from '@/lib/provenance/featSelectionIdentity'
import { addGrant } from '@/lib/provenance/ledger'
import { normalizeKey } from '@/lib/provenance/normalization'
import { makeSourceTag } from '@/lib/provenance/sourceLabels'
import type { SourceTag } from '@/lib/provenance/types'
import type { Feat5e } from '@/types/5etools'
import type { Character, FeatOptionSelections } from '@/types/character'
import type { ClassChoiceFeatureCatalogs } from './classChoiceFeatureCatalogs'
import {
  type FeatOptionTarget,
  getFeatOptionOwnerKey,
  getFeatOptionSourceTag,
  getFeatSelectionKey,
  getFixedFeatExpertiseSourceTag,
  isFeatExpertiseOptionGrant,
  isFixedFeatExpertiseGrant,
  isSameFeatOptionSource,
  isSameGrantSource,
} from './commands/featCommandIdentity'
import { getCurrentOriginFeatGrants } from './currentOriginFeatGrants'
import { getCurrentEpicBoonDeclaration, getEpicBoonClaims } from './epicBoonAuthority'
import { getFeatClassSlot } from './featClassSlot'
import { getFeatSetupOwners } from './featSetupOwners'

/** Full Feats setup obeys the same new-pick authority as the selective circle command. */
export function canChangeFeatExpertise(
  saved: Character,
  effective: Character,
  target: FeatOptionTarget,
  selections: FeatOptionSelections,
  feats: readonly Feat5e[],
  catalogs?: ClassChoiceFeatureCatalogs,
): boolean {
  const name = normalizeKey(selections.expertiseSkill ?? '')
  return (
    selections.expertiseSkill == null ||
    getFeatExpertiseSkillPool(saved, effective, target, selections, feats, catalogs).includes(name)
  )
}

/** Post-Finish proficiency, without writes, stale owned skills or implicit self-grants. */
export function getFeatExpertiseSkillPool(
  saved: Character,
  effective: Character,
  target: FeatOptionTarget,
  selections: FeatOptionSelections,
  feats: readonly Feat5e[],
  catalogs?: ClassChoiceFeatureCatalogs,
  skillNames: readonly string[] = ALL_SKILLS,
): string[] {
  const owner = getFeatExpertiseOwners(saved, feats, catalogs).find(
    (row) =>
      getFeatSelectionKey(row.target) === getFeatSelectionKey(target) &&
      getFeatOptionOwnerKey(row.target) === getFeatOptionOwnerKey(target),
  )
  if (!owner?.authorized || !owner.data) return []
  const proposed = (selections.skills ?? []).map(normalizeKey)
  const known = new Set(skillNames.map(normalizeKey))
  if (!areValidFeatSkills(owner.data, proposed, known)) return []
  const pool = new Set(
    effective.proficiencies.skills.map(normalizeKey).filter((name) => known.has(name)),
  )
  const sourceTag = getFeatOptionSourceTag(owner.target)
  for (const old of owner.options?.skills ?? []) {
    const name = normalizeKey(old)
    if (proposed.includes(name)) continue
    const tags = effective.provenance.proficiencies.skills[name] ?? []
    if (
      tags.some((tag) => isSameFeatOptionSource(tag, sourceTag)) &&
      !tags.some((tag) => !isSameFeatOptionSource(tag, sourceTag))
    )
      pool.delete(name)
  }
  for (const name of proposed) pool.add(name)
  return [...pool].filter(
    (name) =>
      name === normalizeKey(owner.options?.expertiseSkill ?? '') ||
      !effective.proficiencies.expertise.some((skill) => normalizeKey(skill) === name),
  )
}

function areValidFeatSkills(feat: Feat5e, names: string[], known: ReadonlySet<string>) {
  const blocks = getFeatSkillChoiceBlocks(feat)
  return (
    new Set(names).size === names.length &&
    (hasDeclaredFeatMechanics(feat)
      ? names.length === blocks.reduce((sum, block) => sum + block.count, 0)
      : names.length <= blocks.reduce((sum, block) => sum + block.count, 0)) &&
    names.every(
      (name) =>
        known.has(name) &&
        blocks.some(
          ({ pool }) => !pool.length || pool.some((entry) => normalizeKey(entry) === name),
        ),
    )
  )
}

type SetupOwner = ReturnType<typeof getFeatSetupOwners>[number]

function getCurrentFeatSkillOwners(
  character: Character,
  feats: readonly Feat5e[],
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const lookups = catalogs?.featOriginLookups
  let origins: ReturnType<typeof getCurrentOriginFeatGrants> | undefined
  const isCurrent = ({ target, data, provider }: SetupOwner) => {
    if (!data) return false
    if (provider || target.provenanceChoiceId) {
      if (!lookups) return false
      origins ??= getCurrentOriginFeatGrants(character, lookups)
      if (provider)
        return (origins.feats[normalizeKey(target.name)] ?? []).some(
          (tag) => isSameGrantSource(tag, provider) && tag.grantSource === provider.grantSource,
        )
      const isOwner = ({ id, domain }: { id: string; domain: string }) =>
        domain === 'feats' && id === target.provenanceChoiceId
      const saved = character.provenance.choices.filter(isOwner)
      const current = origins.choices.filter(isOwner)
      if (saved.length !== 1 || current.length !== 1) return false
      const [selection] = saved
      const [declaration] = current
      return (
        isSameGrantSource(selection.sourceTag, declaration.sourceTag) &&
        selection.selectedRefs?.length === selection.selected.length &&
        selection.selected.some((name) => normalizeKey(name) === normalizeKey(target.name)) &&
        selection.selected.length <= declaration.chooseCount &&
        resolveCurrentOriginFeatChoicePool(
          [data],
          isExactOriginFeatChoice(declaration) ? selection : declaration,
          character,
          Object.values(lookups.backgroundsByKey ?? {}),
          Object.values(lookups.racesByKey ?? {}),
        ).eligibleFeats.length === 1
      )
    }
    const slot = getFeatClassSlot(target)
    if (!slot) return true
    const owner = { name: slot.className, source: slot.classSource }
    const entry = findClassReference(owner, character.classProgression)
    if (!entry || entry.levels < slot.classLevel) return false
    if (catalogs?.classes && !getCurrentSelectedClass(character, entry, catalogs)) return false
    if (
      slot.classLevel !== EPIC_BOON_LEVEL ||
      (!target.epicBoonTarget && !isRevisedEpicBoonOwner(owner) && data.category !== 'EB')
    )
      return true
    const declaration = getCurrentEpicBoonDeclaration(owner, catalogs)
    const { ordinary, increases } = getEpicBoonClaims(character, owner)
    return (
      !!declaration &&
      (!target.epicBoonTarget || target.epicBoonTarget === declaration) &&
      ordinary.length === 1 &&
      increases.length === 0 &&
      getFeatSelectionKey(ordinary[0]) === getFeatSelectionKey(target)
    )
  }
  return getFeatSetupOwners(character, feats).map((row) => {
    const choice =
      !!row.data &&
      (!row.options?.deriveGrantsFromHomebrew || hasDeclaredFeatMechanics(row.data)) &&
      hasExpertiseChoice(row.data)
    const fixed = row.data && getFixedFeatExpertise(row.data)
    return { ...row, choice, fixed, current: Boolean(choice || fixed) && isCurrent(row) }
  })
}

export function getFeatExpertiseOwners(
  character: Character,
  feats: readonly Feat5e[],
  catalogs?: ClassChoiceFeatureCatalogs,
) {
  const rows = new Map<string, SetupOwner & { authorized: boolean }>()
  for (const row of getCurrentFeatSkillOwners(character, feats, catalogs)) {
    if (!row.choice && row.options?.expertiseSkill === undefined) continue
    const key = JSON.stringify([getFeatSelectionKey(row.target), getFeatOptionOwnerKey(row.target)])
    const prior = rows.get(key)
    const authorized = row.choice && row.current
    rows.set(
      key,
      prior
        ? {
            ...prior,
            label: `${prior.label}; ${row.label}`,
            authorized: prior.authorized || authorized,
          }
        : { ...row, authorized },
    )
  }
  return [...rows.entries()].map(([id, row]) => ({ ...row, id }))
}

export function createFeatSkillProjection(
  character: Character,
  feats: readonly Feat5e[],
  catalogs?: ClassChoiceFeatureCatalogs,
  options?: { persistable: true },
) {
  const owners = getCurrentFeatSkillOwners(character, feats, catalogs)
  const choiceTags = owners
    .filter((row) => row.choice || row.options?.expertiseSkill !== undefined)
    .map((row) => getFeatOptionSourceTag(row.target))
  const current = owners.filter(
    (row) => row.current && (!options?.persistable || !row.options?.deriveGrantsFromHomebrew),
  )
  const known = new Set(ALL_SKILLS)

  return {
    strip(base: Character) {
      const skills = stripFeatProficiencyGrants(
        base,
        'skills',
        (tag) =>
          isFixedFeatExpertiseGrant(tag) ||
          (isFeatExpertiseOptionGrant(tag) &&
            choiceTags.some((source) => isSameFeatOptionSource(tag, source))),
      )
      return stripFeatProficiencyGrants(
        skills,
        'expertise',
        (tag) => isFixedFeatExpertiseGrant(tag) || isFeatExpertiseOptionGrant(tag),
      )
    },
    grantFoundations(base: Character) {
      let result = base
      for (const owner of current) {
        if (owner.fixed) {
          const tag = getFixedFeatExpertiseSourceTag(owner.target)
          for (const name of owner.fixed.skills)
            result = grantFeatSkill(result, 'skills', name, tag)
          if (owner.fixed.expertise)
            result = grantFeatSkill(result, 'expertise', owner.fixed.expertise, tag)
        }
        const skills = (owner.options?.skills ?? []).map(normalizeKey)
        if (
          !owner.choice ||
          !owner.data ||
          !skills.length ||
          !areValidFeatSkills(owner.data, skills, known)
        )
          continue
        const tag = getFeatOptionSourceTag(owner.target)
        for (const name of skills) result = grantFeatSkill(result, 'skills', name, tag)
      }
      return result
    },
    grantExpertise(base: Character) {
      let result = base
      for (const owner of current) {
        const name = owner.options?.expertiseSkill
        if (
          !owner.choice ||
          !name ||
          !ALL_SKILLS.includes(name) ||
          !result.proficiencies.skills.some((skill) => normalizeKey(skill) === name)
        )
          continue
        result = grantFeatSkill(result, 'expertise', name, getFeatOptionSourceTag(owner.target))
      }
      return result
    },
  }
}

function grantFeatSkill(
  character: Character,
  domain: 'skills' | 'expertise',
  name: string,
  tag: SourceTag,
): Character {
  let ledger = character.provenance
  const proficient = character.proficiencies[domain].some((skill) => normalizeKey(skill) === name)
  if (proficient && !ledger.proficiencies[domain]?.[name]?.length)
    ledger = addGrant(ledger, domain, name, makeSourceTag('manual', 'User Choice', 'choice'))
  return {
    ...character,
    proficiencies: proficient
      ? character.proficiencies
      : {
          ...character.proficiencies,
          [domain]: [...character.proficiencies[domain], name],
        },
    provenance: addGrant(ledger, domain, name, tag),
  }
}

/** Strip derived Expertise so current rules can reapply eligible benefits. */
export function stripFeatExpertiseGrants(character: Character, onlyOwnerId?: string): Character {
  const owner = onlyOwnerId
    ? getFeatExpertiseOwners(character, []).find((row) => row.id === onlyOwnerId)
    : undefined
  if (onlyOwnerId && !owner) return character
  const sourceTag = owner && getFeatOptionSourceTag(owner.target)
  const selectedSkill = normalizeKey(owner?.options?.expertiseSkill ?? '')
  return stripFeatProficiencyGrants(
    character,
    'expertise',
    (tag, name) =>
      isFeatExpertiseOptionGrant(tag) &&
      (!sourceTag || (selectedSkill === name && isSameFeatOptionSource(tag, sourceTag))),
  )
}

function stripFeatProficiencyGrants(
  character: Character,
  domain: 'skills' | 'expertise',
  strip: (tag: SourceTag, name: string) => boolean,
) {
  const ledger = character.provenance
  const original = ledger.proficiencies[domain]
  if (!original) return character
  const removed = new Set<string>()
  let changed = false
  const retainedGrants = Object.fromEntries(
    Object.entries(original).flatMap(([name, tags]) => {
      const retained = tags.filter((tag) => !strip(tag, name))
      if (retained.length === tags.length) return [[name, tags]]
      changed = true
      if (retained.length) return [[name, retained]]
      removed.add(name)
      return []
    }),
  )
  if (!changed) return character
  return {
    ...character,
    proficiencies: {
      ...character.proficiencies,
      [domain]: character.proficiencies[domain].filter((name) => !removed.has(normalizeKey(name))),
    },
    provenance: { ...ledger, proficiencies: { ...ledger.proficiencies, [domain]: retainedGrants } },
  }
}
