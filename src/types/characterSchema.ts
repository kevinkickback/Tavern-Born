import { z } from 'zod'
import { isManagedClassSpellSlot, isSavedDailyCastingTarget } from '@/lib/5etools/classCastingRules'
import { findClassReference } from '@/lib/5etools/classReference'
import { EPIC_BOON_LEVEL, isEpicBoonTarget } from '@/lib/5etools/epicBoonAdvancement'
import { isSkilledFeatTarget } from '@/lib/5etools/featSkillRules'
import { claimsKenseiChoice } from '@/lib/5etools/legacySubclassChoiceIdentity'
import { decodePsionicChoiceId } from '@/lib/5etools/psionicIdentity'
import {
  exactStartingItemUid,
  startingItemSelectionKey,
} from '@/lib/5etools/startingEquipmentIdentity'
import { isStormAuraChoiceId } from '@/lib/5etools/stormAuraIdentity'
import { isEarnedWeaponInscription } from '@/lib/5etools/weaponInscriptionIdentity'
import { ABILITY_NAMES, normalizeAbilityName } from '@/lib/calculations/abilityScores'
import {
  ABILITY_SCORE_EXTENDED_MAX,
  ABILITY_SCORE_MIN,
  MAX_CHARACTER_LEVEL,
} from '@/lib/calculations/gameRules'
import { getHitDiePoolId } from '@/lib/calculations/hitDice'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { sameAbilityAssignment } from '@/lib/character/abilityAssignmentHistory'
import { sameClassChoiceHistoryValue } from '@/lib/character/characterClassChoiceHistory'
import { matchesHistoryEpicBoonSlot } from '@/lib/character/characterFeatHistory'
import {
  matchesClassFeatSetupSlot,
  sameFeatHistoryOptions,
} from '@/lib/character/characterFeatSetupHistory'
import {
  matchesRacialSpellHistoryAbility,
  matchesRacialSpellHistoryChoice,
  matchesRacialSpellHistorySuite,
} from '@/lib/character/characterRacialSpellHistory'
import { migrateChoiceCompanionProfiles } from '@/lib/character/companionIdentity'
import { getFighterStylePair } from '@/lib/character/fighterStyleChoices'
import {
  allowsManagedSpellListBypass,
  isPlainSpellIdentityPart,
  isPlainSpellReference,
} from '@/lib/character/managedClassSpellIdentity'
import {
  getInvalidOptionalClassAdoptionIndexes,
  getOptionalClassAdoptionRule,
} from '@/lib/character/optionalClassFeatureIdentity'
import { raceHistoryAddress } from '@/lib/character/originChoiceHistory'
import { IMAGE_FRAMING_LIMITS } from '@/lib/imageFraming'
import { admitSavedPlaytestSources } from '@/lib/playtestSources'
import { isReservedProficiencyCheckNoteId } from '@/lib/provenance/conditionalProficiencyIdentity'
import {
  getEarnedMagicInitiateId,
  getFeatSelectionKey,
  getSelectedFeatOwnerKey,
  isEarnedFeatOwner,
  isFeatSetupHistoryOwner,
  isOriginFeatHistoryOwner,
} from '@/lib/provenance/featSelectionIdentity'
import {
  getInvalidFeatSelectionPaths,
  hasAddressedHomebrewSpellIntent,
  hasDerivedHomebrewFeatIntent,
} from '@/lib/provenance/featSelectionValidation'
import {
  getInvalidNativeRacialSpellPaths,
  validateNativeRacialSpellDescriptor,
} from '@/lib/provenance/nativeRacialSpellValidation'
import { normalizeKey, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import {
  getProficiencyChoiceOwner,
  isOrdinaryProficiencyDomain,
  matchesProficiencyChoiceAddress,
} from '@/lib/provenance/proficiencyChoiceIdentity'
import { getInvalidRaceAbilityChoicePaths } from '@/lib/provenance/raceAbilityChoiceIdentity'
import {
  getUnselectedRaceOwnerPaths,
  hasRaceAbilityOriginGrants,
} from '@/lib/provenance/raceOwnership'
import {
  hasValidRacialDefenseContext,
  isReservedRacialDefenseId,
} from '@/lib/provenance/racialDefenseValidation'
import { resolveRaceAsiChoicesInLedger } from '@/lib/provenance/resolveRaceAsiChoices'
import { getInvalidSpecialSpellPaths } from '@/lib/provenance/specialSpellValidation'
import { sourceTypes } from '@/lib/provenance/types'
import {
  CURRENT_CHARACTER_SCHEMA_VERSION,
  V1_0_CHARACTER_SCHEMA_VERSION,
} from '@/lib/schema/characterSchemaVersion'
import {
  getInvalidClassProficiencyPaths,
  getInvalidClassProficiencySelectionIds,
} from '@/lib/schema/classProficiencyValidation'
import {
  COMPANION_COVER_IDS,
  type CompanionCoverImage,
  isCompanionCoverImage,
  isCompanionProfileKey,
  isEarnedCompanionCoverKey,
} from '@/lib/schema/companionCoverIds'
import {
  COMPANION_NAME_MAX_LENGTH,
  COMPANION_NOTES_MAX_LENGTH,
} from '@/lib/schema/companionTextLimits'
import {
  battleFamiliarSetupSchema,
  companionCreatureReferenceSchema,
  companionSpellSetupSchema,
  customCompanionSchema,
  DRAKE_ESSENCES,
  earnedCompanionOverridesSchema,
  MAX_CUSTOM_COMPANIONS,
  type ManualCompanionStatistics,
} from '@/lib/schema/customCompanionSchema'
import { getInvalidFeatureOptionSelectionPaths } from '@/lib/schema/featureOptionValidation'
import { getInvalidFixedProficiencyPaths } from '@/lib/schema/fixedProficiencyValidation'
import {
  claimsLegacyStyleSelection,
  getInvalidLegacySubclassChoicePaths,
  isValidKenseiSelection,
  isValidLegacyStyleSelection,
} from '@/lib/schema/legacySubclassChoiceValidation'
import { getInvalidManagedClassSpellPaths } from '@/lib/schema/managedClassSpellValidation'
import {
  getInvalidPsionicPaths,
  getInvalidPsionicSelectionIds,
} from '@/lib/schema/psionicValidation'
import { getInvalidStartingEquipmentPaths } from '@/lib/schema/startingEquipmentValidation'
import { isValidStormAuraSelection } from '@/lib/schema/stormAuraValidation'
import type { Character } from './character'

export const MAX_CHARACTER_NAME_LENGTH = 100

const sourceSchema = z
  .string()
  .min(1)
  .transform((s) => s.toUpperCase())

const optionalOwnerPartSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .transform((s) => s.toLowerCase())
const optionalClassAdoptionSchema = z
  .object({
    owner: z.union([
      z.tuple([z.literal('class'), optionalOwnerPartSchema, optionalOwnerPartSchema]),
      z.tuple([
        z.literal('subclass'),
        optionalOwnerPartSchema,
        optionalOwnerPartSchema,
        optionalOwnerPartSchema,
        optionalOwnerPartSchema,
      ]),
    ]),
    target: z
      .string()
      .trim()
      .min(1)
      .max(1200)
      .transform((s) => s.toLowerCase()),
    earnedLevel: z.number().int().min(1).max(MAX_CHARACTER_LEVEL),
  })
  .strict()

const managedClassSpellChoiceSchema = z
  .object({
    slot: z.tuple([
      optionalClassAdoptionSchema.shape.owner,
      z.enum([
        'class-cantrip',
        'class-known',
        'class-spellbook',
        'class-spellbook-specialty',
        'subclass-spell-replacement',
        'class-level-spell-replacement',
        'class-arcanum',
        'feature-cantrip',
        'feature-prepared',
      ]),
      z
        .string()
        .trim()
        .min(1)
        .max(1200)
        .transform((value) => (value.startsWith('feature-spells:') ? value : value.toLowerCase())),
      z.number().int().min(1).max(MAX_CHARACTER_LEVEL),
      finiteInteger().nonnegative(),
    ]),
    target: z
      .object({
        name: z.string().trim().min(1).refine(isPlainSpellIdentityPart),
        source: z.string().trim().min(1).refine(isPlainSpellIdentityPart),
      })
      .strict(),
    revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    policy: z.enum(['default', 'ignore-class-list']),
    prepare: z.literal(true).optional(),
    cleared: z.literal(true).optional(),
  })
  .strict()

const managedHistoryValue = managedClassSpellChoiceSchema.shape.target.extend({
  policy: managedClassSpellChoiceSchema.shape.policy,
  prepared: z.boolean(),
})

const characterClassEntrySchema = z.object({
  name: z.string().min(1),
  source: z.string().min(1),
  levels: z.number().int().min(1).max(MAX_CHARACTER_LEVEL),
  subclass: z.string().optional(),
  subclassSource: z.string().optional(),
})

const nonBlankHistoryText = z.string().refine((value) => Boolean(value.trim()), {
  message: 'History identity text cannot be blank.',
})

const characterHistoryBase = z.object({
  id: z.uuid(),
  operationId: z.uuid(),
  order: z.number().int().positive(),
  at: z.iso.datetime(),
  ownerLabel: nonBlankHistoryText,
})

const spellHistoryBase = characterHistoryBase.extend({
  slot: managedClassSpellChoiceSchema.shape.slot,
})

const managedSpellHistoryEntry = spellHistoryBase
  .extend({
    actor: z.literal('player'),
    kind: z.literal('managed-spell'),
    before: managedHistoryValue.nullable(),
    after: managedHistoryValue.nullable(),
  })
  .strict()
  .refine(
    ({ slot, before, after }) =>
      [before, after].every(
        (value) =>
          !value ||
          ((!value.prepared || slot[1] === 'class-spellbook') &&
            (value.policy === 'default' || allowsManagedSpellListBypass(slot))),
      ),
    { message: 'Spell history preparation and list policy must match the slot.' },
  )
  .refine(({ before, after }) => JSON.stringify(before) !== JSON.stringify(after), {
    message: 'Spell history entries must record a change.',
  })

const catalogSpellStatus = managedHistoryValue.extend({ available: z.boolean() })
const catalogFingerprint = z.string().regex(/^[a-f\d]{64}$/i)
const catalogHistoryBase = characterHistoryBase.extend({
  actor: z.literal('catalog'),
  catalogBefore: catalogFingerprint,
  catalogAfter: catalogFingerprint,
})
function hasCatalogChange<T>({
  before,
  after,
  catalogBefore,
  catalogAfter,
}: {
  before: T
  after: T
  catalogBefore: string
  catalogAfter: string
}) {
  return before !== after && catalogBefore.toLowerCase() !== catalogAfter.toLowerCase()
}
const catalogReferenceIdentity = z.object({
  name: nonBlankHistoryText,
  source: nonBlankHistoryText,
})
const catalogReferenceHistoryEntry = catalogHistoryBase
  .extend({
    kind: z.literal('catalog-reference-status'),
    reference: z.union([
      catalogReferenceIdentity
        .extend({
          kind: z.enum(['race', 'background', 'class', 'feat']),
        })
        .strict(),
      catalogReferenceIdentity
        .extend({
          kind: z.enum(['subrace', 'subclass']),
          parent: catalogReferenceIdentity.strict(),
        })
        .strict(),
    ]),
    before: z.boolean(),
    after: z.boolean(),
  })
  .strict()
  .refine(hasCatalogChange)
const catalogAbilityHistoryEntry = catalogHistoryBase
  .extend({
    kind: z.literal('catalog-ability'),
    ability: z.enum(ABILITY_NAMES),
    before: finiteInteger().positive(),
    after: finiteInteger().positive(),
  })
  .strict()
  .refine(hasCatalogChange)
const catalogProficiencyHistoryEntry = catalogHistoryBase
  .extend({
    kind: z.literal('catalog-proficiency'),
    domain: z.enum([
      'armor',
      'weapons',
      'tools',
      'skills',
      'expertise',
      'languages',
      'savingThrows',
    ]),
    name: nonBlankHistoryText.refine((name) => normalizeKey(name) === name),
    before: z.boolean(),
    after: z.boolean(),
  })
  .strict()
  .refine(hasCatalogChange)
const catalogInitiativeHistoryEntry = catalogHistoryBase
  .extend({
    kind: z.literal('catalog-initiative'),
    before: finiteInteger(),
    after: finiteInteger(),
  })
  .strict()
  .refine(hasCatalogChange)
const catalogMovementHistoryEntry = catalogHistoryBase
  .extend({
    kind: z.literal('catalog-movement'),
    mode: nonBlankHistoryText,
    before: finiteInteger().nonnegative().nullable(),
    after: finiteInteger().nonnegative().nullable(),
  })
  .strict()
  .refine(hasCatalogChange)
const catalogSenseValue = z.union([z.literal(true), finiteInteger().nonnegative()]).nullable()
const catalogSenseHistoryEntry = catalogHistoryBase
  .extend({
    kind: z.literal('catalog-sense'),
    sense: nonBlankHistoryText.refine((name) => normalizeOwnerIdentity(name) === name),
    before: catalogSenseValue,
    after: catalogSenseValue,
  })
  .strict()
  .refine(hasCatalogChange)
const catalogSpellHistoryEntry = spellHistoryBase
  .extend({
    actor: z.literal('catalog'),
    kind: z.literal('catalog-spell-status'),
    catalogBefore: catalogFingerprint,
    catalogAfter: catalogFingerprint,
    before: catalogSpellStatus,
    after: catalogSpellStatus,
  })
  .strict()
  .refine(
    ({ slot, before, after, catalogBefore, catalogAfter }) =>
      catalogBefore !== catalogAfter &&
      before.name === after.name &&
      before.source === after.source &&
      before.policy === after.policy &&
      (before.policy === 'default' || allowsManagedSpellListBypass(slot)) &&
      (before.available || !before.prepared) &&
      (after.available || !after.prepared) &&
      (before.available !== after.available || before.prepared !== after.prepared),
    { message: 'Catalog history must change the status of the same saved spell printing.' },
  )

const classProgressionValue = characterClassEntrySchema
  .extend({
    name: nonBlankHistoryText,
    source: nonBlankHistoryText,
    subclass: nonBlankHistoryText.optional(),
    subclassSource: nonBlankHistoryText.optional(),
  })
  .strict()
  .refine(({ subclass, subclassSource }) => !!subclass === !!subclassSource, {
    message: 'Class progression history requires an exact subclass printing.',
  })
  .nullable()

const classProgressionHistoryEntry = characterHistoryBase
  .extend({
    actor: z.literal('player'),
    kind: z.literal('class-progression'),
    before: classProgressionValue,
    after: classProgressionValue,
  })
  .strict()
  .refine(
    ({ before, after }) => {
      if (!before || !after) return !!(before || after)
      return (
        normalizeOwnerIdentity(before.name) === normalizeOwnerIdentity(after.name) &&
        normalizeOwnerIdentity(before.source) === normalizeOwnerIdentity(after.source) &&
        (before.levels !== after.levels ||
          normalizeOwnerIdentity(before.subclass) !== normalizeOwnerIdentity(after.subclass) ||
          normalizeOwnerIdentity(before.subclassSource) !==
            normalizeOwnerIdentity(after.subclassSource))
      )
    },
    { message: 'Class progression history requires a change to the same exact class.' },
  )

const skilledSkillSet = z
  .array(z.string().refine((skill) => ALL_SKILLS.includes(skill)))
  .max(3)
  .refine((skills) => skills.every((skill, index) => !index || skills[index - 1] < skill), {
    message: 'Skilled history requires unique skills in canonical order.',
  })

const orderedChoiceHistorySelection = z
  .array(nonBlankHistoryText)
  .refine((names) =>
    names.every(
      (name, index) => name === normalizeKey(name) && (!index || names[index - 1] < name),
    ),
  )

const proficiencyChoiceHistoryEntry = characterHistoryBase
  .extend({
    actor: z.literal('player'),
    kind: z.literal('proficiency-choice'),
    choiceId: nonBlankHistoryText,
    domain: z.enum(['skills', 'tools', 'armor', 'weapons']),
    owner: z.union([
      catalogReferenceIdentity.extend({ type: z.enum(['race', 'background', 'class']) }).strict(),
      catalogReferenceIdentity
        .extend({
          type: z.literal('subrace'),
          parent: catalogReferenceIdentity.strict(),
        })
        .strict(),
    ]),
    before: orderedChoiceHistorySelection,
    after: orderedChoiceHistorySelection,
  })
  .strict()
  .refine(
    (entry) =>
      matchesProficiencyChoiceAddress(entry) &&
      JSON.stringify(entry.before) !== JSON.stringify(entry.after),
  )

const languageChoiceHistoryEntry = characterHistoryBase
  .extend({
    actor: z.literal('player'),
    kind: z.literal('language-choice'),
    choiceId: nonBlankHistoryText,
    owner: z.union([
      z.object({ type: z.literal('origin-2024') }).strict(),
      z
        .object({
          type: z.enum(['race', 'subrace', 'background']),
          name: nonBlankHistoryText,
          source: nonBlankHistoryText,
        })
        .strict(),
    ]),
    before: orderedChoiceHistorySelection,
    after: orderedChoiceHistorySelection,
  })
  .strict()
  .refine(
    ({ choiceId, owner, before, after }) => {
      const addressed =
        owner.type === 'origin-2024'
          ? choiceId === 'origin:2024:languages'
          : choiceId.startsWith(`${owner.type}:${normalizeKey(owner.name)}:languages:`)
      return addressed && JSON.stringify(before) !== JSON.stringify(after)
    },
    { message: 'Language history requires a change to the addressed choice.' },
  )

const skilledSkillHistoryEntry = characterHistoryBase
  .extend({
    actor: z.literal('player'),
    kind: z.literal('skilled-skills'),
    feat: z.object({ name: z.literal('Skilled'), source: z.enum(['PHB', 'XPHB']) }).strict(),
    owner: z.string().refine(isFeatSetupHistoryOwner),
    origin: z
      .object({
        type: z.enum(['race', 'subrace', 'background']),
        name: nonBlankHistoryText,
        source: nonBlankHistoryText,
      })
      .strict()
      .optional(),
    before: skilledSkillSet,
    after: skilledSkillSet,
  })
  .strict()
  .refine(
    ({ owner, origin }) =>
      origin ? isOriginFeatHistoryOwner(owner, origin) : !owner.startsWith('choice:'),
    {
      message: 'An origin choice requires its exact provider in Skilled history.',
    },
  )
  .refine(({ before, after }) => JSON.stringify(before) !== JSON.stringify(after), {
    message: 'Skilled history requires a change to the saved skill set.',
  })

const historyEquipmentReference = z
  .object({ name: nonBlankHistoryText, source: nonBlankHistoryText })
  .strict()

const historyEquipmentOwner = historyEquipmentReference
  .extend({ role: z.enum(['class', 'background']) })
  .strict()

const playerHistoryBase = characterHistoryBase.extend({ actor: z.literal('player') })
const packageValue = nonBlankHistoryText
  .refine((value) => value === normalizeOwnerIdentity(value) && value !== '_')
  .nullable()
const startingPackageHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('starting-package'),
    owner: historyEquipmentOwner,
    block: z.number().int().nonnegative(),
    before: packageValue,
    after: packageValue,
  })
  .strict()
  .refine(({ before, after }) => before !== after, { message: 'The package must change.' })

const startingItemHistoryValue = z.array(historyEquipmentReference)
const startingItemHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('starting-items'),
    owner: historyEquipmentOwner,
    slot: z.string().regex(/^\d+:.+:\d+$/),
    before: startingItemHistoryValue,
    after: startingItemHistoryValue,
  })
  .strict()
  .refine(
    ({ before, after }) => startingItemSelectionKey(before) !== startingItemSelectionKey(after),
    {
      message: 'The starting item selection must change.',
    },
  )

const equipmentItemHistoryValue = z
  .object({
    quantity: finiteInteger().nonnegative(),
    equipped: z.boolean(),
    attuned: z.boolean(),
  })
  .strict()
  .nullable()
const equipmentItemHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('equipment-item'),
    owner: historyEquipmentOwner.optional(),
    equipmentId: z.string().min(1),
    item: z.object({ name: z.string().min(1), source: nonBlankHistoryText.optional() }).strict(),
    before: equipmentItemHistoryValue,
    after: equipmentItemHistoryValue,
  })
  .strict()
  .refine(({ before, after }) => JSON.stringify(before) !== JSON.stringify(after), {
    message: 'The inventory row must change.',
  })

const equipmentCurrencyHistoryValue = z.number().int().safe().nonnegative()
const equipmentCurrencyHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('equipment-currency'),
    owner: historyEquipmentOwner.optional(),
    denomination: z.enum(['cp', 'sp', 'ep', 'gp', 'pp']),
    before: equipmentCurrencyHistoryValue,
    after: equipmentCurrencyHistoryValue,
  })
  .strict()
  .refine(({ before, after }) => before !== after, { message: 'The coin balance must change.' })

const historyClassOwner = z
  .object({ name: nonBlankHistoryText, source: nonBlankHistoryText })
  .strict()
const hitPointHistoryValue = z
  .object({
    current: finiteInteger().nonnegative(),
    temporary: finiteInteger().nonnegative(),
    initialized: z.boolean(),
  })
  .strict()
const hitPointHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('hit-points'),
    before: hitPointHistoryValue,
    after: hitPointHistoryValue,
  })
  .strict()
  .refine(({ before, after }) => JSON.stringify(before) !== JSON.stringify(after), {
    message: 'Hit points must change.',
  })

const hitPointLimitHistoryValue = finiteInteger().positive().nullable()
const hitPointLimitHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('hit-point-limit'),
    before: hitPointLimitHistoryValue,
    after: hitPointLimitHistoryValue,
  })
  .strict()
  .refine(({ before, after }) => before !== after, { message: 'The fixed maximum must change.' })

const adjustmentHistoryValue = z
  .object({
    label: z.string().min(1),
    amount: finiteInteger(),
    mode: z.enum(['flat', 'per-level']),
    sourceType: z.enum(['manual', 'item', 'feat', 'other']),
    sourceRef: z.string().optional(),
  })
  .strict()
  .nullable()
const hitPointAdjustmentHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('hit-point-adjustment'),
    adjustmentId: z.string().min(1),
    before: adjustmentHistoryValue,
    after: adjustmentHistoryValue,
  })
  .strict()
  .refine(({ before, after }) => JSON.stringify(before) !== JSON.stringify(after), {
    message: 'The hit point adjustment must change.',
  })

const hitPointDieHistoryValue = z
  .object({
    hitDie: finiteInteger().positive(),
    dieResult: finiteInteger().positive(),
    method: z.enum(['average', 'rolled', 'manual']),
  })
  .strict()
  .refine((value) => value.dieResult <= value.hitDie)
  .nullable()
const hitPointDieHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('hit-point-die'),
    owner: historyClassOwner,
    level: z.number().int().min(1).max(MAX_CHARACTER_LEVEL),
    entry: z.enum(['override', 'gain']),
    before: hitPointDieHistoryValue,
    after: hitPointDieHistoryValue,
  })
  .strict()
  .refine(
    ({ entry, before, after }) =>
      JSON.stringify(before) !== JSON.stringify(after) &&
      (entry !== 'override' || (before?.method !== 'average' && after?.method !== 'average')),
    { message: 'The saved hit die result must change and match its entry type.' },
  )

const runtimePoolHistoryEntry = playerHistoryBase
  .extend({
    kind: z.enum(['hit-dice-used', 'class-resource']),
    owner: historyClassOwner,
    poolId: nonBlankHistoryText,
    declarationTarget: nonBlankHistoryText.optional(),
    before: finiteInteger().nonnegative(),
    after: finiteInteger().nonnegative(),
  })
  .strict()
  .refine(
    ({ kind, owner, poolId, declarationTarget, before, after }) =>
      before !== after &&
      (kind === 'class-resource' || (!declarationTarget && poolId === getHitDiePoolId(owner))),
    { message: 'Resource history requires a change to the addressed pool.' },
  )

const quickRitualHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('quick-ritual'),
    before: z.boolean(),
    after: z.boolean(),
    spell: z.string().refine(isPlainSpellReference).optional(),
  })
  .strict()
  .refine(({ before, after, spell }) => before !== after && after === !!spell)

const choiceHistoryOwner = z
  .object({
    className: nonBlankHistoryText,
    classSource: nonBlankHistoryText,
    subclassName: nonBlankHistoryText.optional(),
    subclassSource: nonBlankHistoryText.optional(),
  })
  .strict()
  .refine(({ subclassName, subclassSource }) => !!subclassName === !!subclassSource)
const historyClassLevel = z.number().int().min(1).max(MAX_CHARACTER_LEVEL)

const abilityAssignmentHistoryValue = z.lazy(() =>
  z
    .object({
      method: abilityScoreMethodSchema.nullable(),
      scores: abilityScoresSchema.strict(),
    })
    .strict(),
)
const baseAbilityAssignmentHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('base-ability-assignment'),
    before: abilityAssignmentHistoryValue.nullable(),
    after: abilityAssignmentHistoryValue,
  })
  .strict()
  .refine(({ before, after }) => !sameAbilityAssignment(before, after))

const originRaceContext = z
  .object({
    parent: historyClassOwner,
    child: historyClassOwner.optional(),
  })
  .strict()
const originRaceHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('origin-race'),
    before: originRaceContext.nullable(),
    after: originRaceContext.nullable(),
  })
  .strict()
  .refine(({ before, after }) => raceHistoryAddress(before) !== raceHistoryAddress(after))
const originBackgroundHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('origin-background'),
    before: historyClassOwner.nullable(),
    after: historyClassOwner.nullable(),
  })
  .strict()
  .refine(
    ({ before, after }) =>
      normalizeOwnerIdentity(before?.name) !== normalizeOwnerIdentity(after?.name) ||
      normalizeOwnerIdentity(before?.source) !== normalizeOwnerIdentity(after?.source),
  )
const historyRaceSize = z.enum(['T', 'S', 'M', 'L', 'H', 'G']).nullable()
const originSizeHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('origin-size'),
    race: originRaceContext,
    before: historyRaceSize,
    after: historyRaceSize,
  })
  .strict()
  .refine(({ before, after }) => before !== after)
const originAbilitySlots = z
  .array(z.enum(ABILITY_NAMES).nullable())
  .refine((slots) => !slots.length || slots[slots.length - 1] !== null)
const raceAbilityDistributionIndex = z.union([z.literal(0), z.literal(1), z.literal(2)])
const originRacialAbilityHistoryValue = z
  .object({
    distribution: raceAbilityDistributionIndex,
    choices: z
      .array(originAbilitySlots)
      .refine((choices) => !choices.length || !!choices[choices.length - 1].length),
  })
  .strict()
const originRacialAbilityHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('origin-racial-abilities'),
    race: originRaceContext,
    before: originRacialAbilityHistoryValue,
    after: originRacialAbilityHistoryValue,
  })
  .strict()
  .refine(({ before, after }) => JSON.stringify(before) !== JSON.stringify(after))
const originBackgroundAbilityHistoryValue = z
  .object({
    distribution: z.number().int().nonnegative(),
    choices: originAbilitySlots,
  })
  .strict()
const originBackgroundAbilityHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('origin-background-abilities'),
    background: historyClassOwner,
    before: originBackgroundAbilityHistoryValue,
    after: originBackgroundAbilityHistoryValue,
  })
  .strict()
  .refine(({ before, after }) => JSON.stringify(before) !== JSON.stringify(after))

const racialSpellHistoryBase = playerHistoryBase.extend({
  ownerType: z.enum(['race', 'subrace']),
  context: originRaceContext,
})
const racialSpellSuiteHistoryEntry = racialSpellHistoryBase
  .extend({
    kind: z.literal('racial-spell-suite'),
    before: nonBlankHistoryText.nullable(),
    after: nonBlankHistoryText.nullable(),
  })
  .strict()
  .refine(
    (entry) =>
      entry.before !== entry.after &&
      [entry.before, entry.after].every(
        (suiteId) => !suiteId || matchesRacialSpellHistorySuite(entry, suiteId),
      ),
  )
const nativeHistorySpellSelection = z.array(z.string().refine(isPlainSpellReference))
const racialSpellChoiceHistoryEntry = racialSpellHistoryBase
  .extend({
    kind: z.literal('racial-spell-choice'),
    suiteId: nonBlankHistoryText,
    choiceId: nonBlankHistoryText,
    descriptor: z.lazy(() => raceSpellChoiceSchema.omit({ id: true, selected: true })),
    before: nativeHistorySpellSelection,
    after: nativeHistorySpellSelection,
  })
  .strict()
  .refine((entry) => {
    const { before, after, descriptor, suiteId } = entry
    const { fields, pool } = validateNativeRacialSpellDescriptor(descriptor)
    const validSelection = (refs: string[]) =>
      refs.length <= descriptor.count &&
      new Set(refs.map(getSpellNameKey)).size === refs.length &&
      (!pool || refs.every((ref) => pool.has(getSpellReferenceKey(ref))))
    return (
      matchesRacialSpellHistorySuite(entry, suiteId) &&
      matchesRacialSpellHistoryChoice(entry) &&
      !fields.length &&
      validSelection(before) &&
      validSelection(after) &&
      JSON.stringify(before.map((ref) => getSpellReferenceKey(ref)).sort()) !==
        JSON.stringify(after.map((ref) => getSpellReferenceKey(ref)).sort())
    )
  })
const nativeHistoryCastingAbility = z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).nullable()
const racialSpellAbilityHistoryEntry = racialSpellHistoryBase
  .extend({
    kind: z.literal('racial-spell-ability'),
    suiteId: nonBlankHistoryText,
    before: nativeHistoryCastingAbility,
    after: nativeHistoryCastingAbility,
  })
  .strict()
  .refine(
    (entry) =>
      entry.before !== entry.after &&
      matchesRacialSpellHistorySuite(entry, entry.suiteId) &&
      matchesRacialSpellHistoryAbility(entry),
  )

const historySpellPrinting = z
  .object({
    name: nonBlankHistoryText.refine(isPlainSpellIdentityPart),
    source: nonBlankHistoryText.refine(isPlainSpellIdentityPart),
  })
  .strict()
const dailyHistoryAddress = {
  owner: historyClassOwner,
  declaration: nonBlankHistoryText,
}
const changedDailyHistory = ({
  owner,
  declaration,
  before,
  after,
}: {
  owner: { name: string; source: string }
  declaration: string
  before: boolean
  after: boolean
}) => before !== after && isSavedDailyCastingTarget(owner, declaration)
const independentSpellHistoryBase = playerHistoryBase.extend({
  spell: historySpellPrinting,
  before: z.boolean(),
  after: z.boolean(),
})
const dailySpellPreparationHistoryEntry = independentSpellHistoryBase
  .extend({
    kind: z.literal('daily-spell-preparation'),
    ...dailyHistoryAddress,
  })
  .strict()
  .refine(changedDailyHistory, {
    message:
      'Daily preparation history requires a change under an exact class casting declaration.',
  })
const catalogDailyPreparationHistoryEntry = catalogHistoryBase
  .extend({
    kind: z.literal('catalog-daily-preparation-status'),
    spell: historySpellPrinting,
    ...dailyHistoryAddress,
    before: z.boolean(),
    after: z.boolean(),
  })
  .strict()
  .refine(changedDailyHistory)
const bonusSpellHistoryEntry = independentSpellHistoryBase
  .extend({ kind: z.literal('bonus-spell'), spellKind: z.enum(['cantrip', 'spell']) })
  .strict()
  .refine(({ before, after }) => before !== after, {
    message: 'Bonus spell ownership must change.',
  })

const classAdvancementHistorySlot = historyClassOwner
  .extend({
    level: historyClassLevel,
    epicBoonTarget: nonBlankHistoryText.optional(),
  })
  .strict()
  .refine(matchesHistoryEpicBoonSlot)

const featSetupHistoryName = nonBlankHistoryText.refine(
  (value) => normalizeOwnerIdentity(value) === value,
)
const featSetupHistorySpellRefs = nativeHistorySpellSelection.min(1).refine((refs) => {
  const keys = refs.map((ref) => getSpellReferenceKey(ref))
  return keys.every((key, index) => !index || keys[index - 1] < key)
})
const featSpellcastingAbilitySchema = z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha'])
const homebrewSpellSelectionsSchema = z
  .strictObject({
    activeBlock: z.string().regex(/^[a-f0-9]{64}$/),
    blocks: z
      .array(
        z.strictObject({
          id: z.string().regex(/^[a-f0-9]{64}$/),
          label: z.string().trim().min(1).max(80).optional(),
          spellcastingAbility: featSpellcastingAbilitySchema.optional(),
          abilityScore: z
            .string()
            .refine((value) => !!normalizeAbilityName(value))
            .optional(),
          choices: z
            .array(
              z.strictObject({
                id: z.string().regex(/^[a-f0-9]{64}$/),
                spells: z
                  .array(
                    z
                      .string()
                      .max(260)
                      .refine((value) => isPlainSpellReference(value)),
                  )
                  .min(1)
                  .max(6)
                  .refine(
                    (rows) =>
                      new Set(rows.map((value) => getSpellReferenceKey(value))).size ===
                      rows.length,
                  ),
              }),
            )
            .max(8)
            .refine((rows) => new Set(rows.map(({ id }) => id)).size === rows.length),
        }),
      )
      .min(1)
      .max(32)
      .refine((rows) => new Set(rows.map(({ id }) => id)).size === rows.length),
  })
  .refine(({ activeBlock, blocks }) => blocks.some(({ id }) => id === activeBlock))

const featSetupHistoryValue = z
  .object({
    homebrewSpellSelections: homebrewSpellSelectionsSchema.optional(),
    spellcastingClass: featSetupHistoryName.optional(),
    spellListOwner: nonBlankHistoryText.optional(),
    spellcastingAbility: featSpellcastingAbilitySchema.optional(),
    featVariant: featSetupHistoryName.optional(),
    spells: featSetupHistorySpellRefs.optional(),
    ritualBookSpells: featSetupHistorySpellRefs.optional(),
    skills: orderedChoiceHistorySelection.min(1).optional(),
    languages: orderedChoiceHistorySelection.min(1).optional(),
    tools: orderedChoiceHistorySelection.min(1).optional(),
    weapons: featSetupHistorySpellRefs.optional(),
    weaponMastery: nonBlankHistoryText.refine((value) => !!exactStartingItemUid(value)).optional(),
    abilityScore: z.enum(ABILITY_NAMES).optional(),
    savingThrow: z.enum(ABILITY_NAMES).optional(),
    optionalFeature: featSetupHistoryName.optional(),
    optionalFeatures: featSetupHistorySpellRefs.optional(),
    optionalFeatureFollowUps: z
      .array(z.lazy(() => optionalFeatureFollowUpSchema))
      .min(1)
      .optional(),
    maneuverAbility: z.enum(['str', 'dex']).optional(),
    expertiseSkill: nonBlankHistoryText.refine((value) => ALL_SKILLS.includes(value)).optional(),
  })
  .strict()
const featSetupHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('feat-setup'),
    feat: historyClassOwner,
    owner: z.string().refine(isFeatSetupHistoryOwner),
    origin: z
      .union([
        historyClassOwner.extend({ type: z.enum(['race', 'background']) }).strict(),
        historyClassOwner
          .extend({ type: z.literal('subrace'), parent: historyClassOwner })
          .strict(),
      ])
      .optional(),
    slot: classAdvancementHistorySlot.optional(),
    before: featSetupHistoryValue,
    after: featSetupHistoryValue,
  })
  .strict()
  .refine(({ feat, owner, origin, slot, before, after }) => {
    const originMatches = owner.startsWith('choice:')
      ? !!origin && isOriginFeatHistoryOwner(owner, origin)
      : origin === undefined
    const earned = slot && {
      ...feat,
      className: slot.name,
      classSource: slot.source,
      classLevel: slot.level,
      epicBoonTarget: slot.epicBoonTarget,
    }
    const slotMatches = owner.startsWith('class:')
      ? matchesClassFeatSetupSlot(owner, slot)
      : isEarnedFeatOwner(owner)
        ? !!earned &&
          owner ===
            getSelectedFeatOwnerKey('ordinary', { ...earned, id: getEarnedMagicInitiateId(earned) })
        : !slot || owner === 'selection:ordinary'
    return (
      originMatches &&
      slotMatches &&
      (!isSkilledFeatTarget(feat) ||
        JSON.stringify(before.tools ?? []) !== JSON.stringify(after.tools ?? [])) &&
      !sameFeatHistoryOptions(before, after)
    )
  })

const orderedFeatReferences = z.array(historyClassOwner).refine((refs) => {
  const keys = refs.map(getFeatSelectionKey)
  return keys.every((key, index) => !index || keys[index - 1] < key)
})

const featSelectionHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('feat-selection'),
    owner: z.union([
      z.object({ type: z.literal('class-slot'), slot: classAdvancementHistorySlot }).strict(),
      z.object({ type: z.enum(['ordinary', 'bonus']), feat: historyClassOwner }).strict(),
      z
        .object({
          type: z.literal('origin'),
          origin: historyClassOwner
            .extend({ type: z.enum(['race', 'subrace', 'background']) })
            .strict(),
          choiceId: nonBlankHistoryText,
        })
        .strict(),
    ]),
    before: orderedFeatReferences,
    after: orderedFeatReferences,
  })
  .strict()
  .refine(
    ({ owner, before, after }) => {
      if (
        JSON.stringify(before.map(getFeatSelectionKey)) ===
        JSON.stringify(after.map(getFeatSelectionKey))
      )
        return false
      switch (owner.type) {
        case 'class-slot':
          return before.length <= 1 && after.length <= 1
        case 'origin':
          return isOriginFeatHistoryOwner(`choice:${owner.choiceId}`, owner.origin)
        default:
          return [...before, ...after].every(
            (feat) => getFeatSelectionKey(feat) === getFeatSelectionKey(owner.feat),
          )
      }
    },
    { message: 'Feat history requires a change to the exact feat owner.' },
  )

const abilityImprovementHistoryValue = z
  .partialRecord(z.enum(ABILITY_NAMES), z.union([z.literal(1), z.literal(2)]))
  .refine((changes) => {
    const total = Object.values(changes).reduce<number>((sum, value) => sum + (value ?? 0), 0)
    return total > 0 && total <= 2
  })
const abilityImprovementHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('ability-improvement'),
    slot: classAdvancementHistorySlot,
    before: abilityImprovementHistoryValue.nullable(),
    after: abilityImprovementHistoryValue.nullable(),
  })
  .strict()
  .refine(
    ({ before, after }) => ABILITY_NAMES.some((ability) => before?.[ability] !== after?.[ability]),
    {
      message: 'Ability improvement history requires a change to the addressed class slot.',
    },
  )

const classChoiceHistoryValue = z.lazy(() =>
  characterClassChoiceSelectionSchema
    .pick({ favoredEnemy: true, proficiencyAtGain: true })
    .extend({ selected: z.array(characterClassChoiceOptionSchema.strict()) })
    .strict()
    .refine(({ selected, favoredEnemy, proficiencyAtGain }) =>
      Boolean(selected.length || favoredEnemy || proficiencyAtGain),
    ),
)
const classChoiceHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('class-choice'),
    owner: choiceHistoryOwner,
    choiceId: nonBlankHistoryText,
    choiceLabel: nonBlankHistoryText,
    choiceKind: z.lazy(() => characterClassChoiceSelectionSchema.shape.kind),
    level: historyClassLevel,
    before: classChoiceHistoryValue.nullable(),
    after: classChoiceHistoryValue.nullable(),
  })
  .strict()
  .refine(
    ({ choiceId, choiceKind, choiceLabel, level, owner, before, after }) =>
      !sameClassChoiceHistoryValue(before, after) &&
      [before, after].every((value) => {
        if (!value) return true
        const row = {
          ...owner,
          ...value,
          choiceId,
          kind: choiceKind,
          label: choiceLabel,
          classLevel: level,
        }
        return (
          row.selected.every(({ slotLevel }) => slotLevel >= level) &&
          !getInvalidFeatureOptionSelectionPaths({ classChoiceSelections: [row] }).length &&
          !getInvalidClassProficiencySelectionIds([row]).size &&
          !getInvalidPsionicSelectionIds([row]).size &&
          (!isStormAuraChoiceId(choiceId) || isValidStormAuraSelection(row)) &&
          (!claimsKenseiChoice(row) || isValidKenseiSelection(row)) &&
          (!claimsLegacyStyleSelection(row) || isValidLegacyStyleSelection(row))
        )
      }),
    { message: 'Class choice history requires a valid change to the addressed choice.' },
  )

const classAdoptionHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('class-feature-adoption'),
    owner: optionalClassAdoptionSchema.shape.owner,
    target: optionalClassAdoptionSchema.shape.target,
    level: historyClassLevel,
    before: z.boolean(),
    after: z.boolean(),
  })
  .strict()
  .refine(
    ({ owner, target, level, before, after }) =>
      before !== after && !!getOptionalClassAdoptionRule({ owner, target, earnedLevel: level }),
    { message: 'Class feature history requires the exact adoption owner and earned level.' },
  )

const mysticReplacementHistoryValue = z
  .object({ from: historyClassOwner, to: historyClassOwner })
  .strict()
  .refine(
    ({ from, to }) =>
      normalizeOwnerIdentity(from.name) !== normalizeOwnerIdentity(to.name) ||
      normalizeOwnerIdentity(from.source) !== normalizeOwnerIdentity(to.source),
  )
const mysticReplacementHistoryEntry = playerHistoryBase
  .extend({
    kind: z.literal('mystic-discipline-replacement'),
    owner: choiceHistoryOwner,
    choiceId: nonBlankHistoryText,
    slotLevel: historyClassLevel,
    level: historyClassLevel,
    before: mysticReplacementHistoryValue.nullable(),
    after: mysticReplacementHistoryValue.nullable(),
  })
  .strict()
  .refine(
    ({ owner, choiceId, slotLevel, level, before, after }) => {
      const decoded = decodePsionicChoiceId(choiceId)
      const address = [
        owner.className,
        owner.classSource,
        owner.subclassName,
        owner.subclassSource,
      ].map(normalizeOwnerIdentity)
      return (
        !!decoded &&
        decoded.pool !== 'talent' &&
        decoded.owner.every((part, index) => part === address[index]) &&
        slotLevel < level &&
        JSON.stringify(before) !== JSON.stringify(after)
      )
    },
    { message: 'Mystic history requires a change to an exact discipline allocation.' },
  )

const characterHistorySchema = z
  .object({
    version: z.literal(1),
    entries: z
      .array(
        z
          .discriminatedUnion('kind', [
            managedSpellHistoryEntry,
            dailySpellPreparationHistoryEntry,
            bonusSpellHistoryEntry,
            racialSpellSuiteHistoryEntry,
            racialSpellChoiceHistoryEntry,
            racialSpellAbilityHistoryEntry,
            catalogSpellHistoryEntry,
            catalogDailyPreparationHistoryEntry,
            catalogReferenceHistoryEntry,
            catalogAbilityHistoryEntry,
            catalogProficiencyHistoryEntry,
            catalogInitiativeHistoryEntry,
            catalogMovementHistoryEntry,
            catalogSenseHistoryEntry,
            classProgressionHistoryEntry,
            baseAbilityAssignmentHistoryEntry,
            originRaceHistoryEntry,
            originBackgroundHistoryEntry,
            originSizeHistoryEntry,
            originRacialAbilityHistoryEntry,
            originBackgroundAbilityHistoryEntry,
            featSelectionHistoryEntry,
            featSetupHistoryEntry,
            abilityImprovementHistoryEntry,
            skilledSkillHistoryEntry,
            languageChoiceHistoryEntry,
            proficiencyChoiceHistoryEntry,
            startingPackageHistoryEntry,
            startingItemHistoryEntry,
            equipmentItemHistoryEntry,
            equipmentCurrencyHistoryEntry,
            hitPointHistoryEntry,
            hitPointLimitHistoryEntry,
            hitPointAdjustmentHistoryEntry,
            hitPointDieHistoryEntry,
            runtimePoolHistoryEntry,
            quickRitualHistoryEntry,
            classChoiceHistoryEntry,
            classAdoptionHistoryEntry,
            mysticReplacementHistoryEntry,
          ])
          .refine(
            (entry) =>
              (entry.kind !== 'managed-spell' && entry.kind !== 'catalog-spell-status') ||
              isManagedClassSpellSlot(entry.slot),
            {
              path: ['slot'],
              message: 'Spell history requires a valid managed spell slot.',
            },
          ),
      )
      .min(1),
  })
  .strict()
  .refine(
    ({ entries }) =>
      entries.every(({ order }, index) => order === index + 1) &&
      new Set(entries.map(({ id }) => id.toLowerCase())).size === entries.length,
    { message: 'Character history requires unique event IDs and consecutive order.' },
  )

/** Any legal ability score, including magical boosted maximums. */
// Keep integer admission for fields without an explicit safe-integer limit.
function finiteInteger() {
  return z.number().refine(Number.isInteger, 'Expected an integer')
}

const abilityScoreSchema = z.number().int().min(ABILITY_SCORE_MIN).max(ABILITY_SCORE_EXTENDED_MAX)

const originSystemSchema = z.enum(['2014', '2024'])
const abilityScoreMethodSchema = z.enum(['point-buy', 'standard-array', 'custom'])

const abilityScoresSchema = z.object({
  strength: abilityScoreSchema,
  dexterity: abilityScoreSchema,
  constitution: abilityScoreSchema,
  intelligence: abilityScoreSchema,
  wisdom: abilityScoreSchema,
  charisma: abilityScoreSchema,
})

const variantRulesSchema = z
  .object({
    optionalClassFeatures: z.boolean().default(false),
    averageHitPoints: z.boolean().default(true),
    abilityScoreMethod: abilityScoreMethodSchema.optional(),
    anyRaceSubclasses: z.boolean().default(false),
    preferNewerPrintings: z.boolean().optional(),
    ignoreEquipRestrictions: z.boolean().default(false),
    ignoreHeavyWeaponRequirements: z.boolean().optional(),
    allowAbilityScoresAbove20: z.boolean().optional(),
  })
  .strict()

const hitPointGainSchema = z
  .object({
    className: z.string().min(1),
    classSource: z.string().min(1),
    classLevel: z.number().int().min(1).max(MAX_CHARACTER_LEVEL),
    characterLevel: z.number().int().min(2).max(MAX_CHARACTER_LEVEL),
    hitDie: finiteInteger().positive(),
    dieResult: finiteInteger().positive(),
    method: z.enum(['average', 'rolled', 'manual']),
  })
  .refine((gain) => gain.dieResult <= gain.hitDie, {
    message: 'Hit-point die result cannot exceed the hit die.',
    path: ['dieResult'],
  })

const hitPointLevelOverrideSchema = z
  .strictObject({
    className: z.string().min(1),
    classSource: z.string().min(1),
    classLevel: z.number().int().min(1).max(MAX_CHARACTER_LEVEL),
    hitDie: finiteInteger().positive(),
    dieResult: finiteInteger().positive(),
    method: z.enum(['rolled', 'manual']),
  })
  .refine((entry) => entry.dieResult <= entry.hitDie, {
    message: 'Hit-point die result cannot exceed the hit die.',
    path: ['dieResult'],
  })

const hitPointAdjustmentSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  amount: finiteInteger(),
  mode: z.enum(['flat', 'per-level']),
  sourceType: z.enum(['manual', 'item', 'feat', 'other']),
  sourceRef: z.string().optional(),
  createdAt: z.string(),
})

const armorClassAdjustmentSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  amount: finiteInteger(),
  sourceType: z.enum(['manual', 'item', 'feat', 'other']),
  sourceRef: z.string().optional(),
  createdAt: z.string(),
})

const movementModeSchema = z.enum(['walk', 'climb', 'swim', 'fly', 'burrow'])

const characterMovementSchema = z.object({
  speeds: z.partialRecord(movementModeSchema, finiteInteger().nonnegative()),
  hover: z.boolean().optional(),
  other: z.record(z.string(), z.union([finiteInteger().nonnegative(), z.boolean()])).optional(),
  unresolvedInheritedModes: z.array(movementModeSchema).optional(),
  source: z.object({
    kind: z.enum(['race', 'manual']),
    name: z.string().min(1),
    source: z.string().optional(),
  }),
})

const movementAdjustmentSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  mode: z.string().min(1),
  amount: finiteInteger(),
  sourceType: z.enum(['manual', 'item', 'feat', 'other']),
  sourceRef: z.string().optional(),
  createdAt: z.string(),
})

const effectAbilitySchema = z.enum([
  'strength',
  'dexterity',
  'constitution',
  'intelligence',
  'wisdom',
  'charisma',
])

const numericEffectTargetSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('ability-score'),
    ability: effectAbilitySchema,
  }),
  z.object({
    kind: z.literal('ability-check-modifier'),
    ability: effectAbilitySchema,
  }),
  z.object({
    kind: z.literal('skill-modifier'),
    skill: z.string().min(1),
    ability: effectAbilitySchema.optional(),
  }),
  z.object({
    kind: z.literal('saving-throw-modifier'),
    ability: effectAbilitySchema,
  }),
  z.object({ kind: z.literal('initiative') }),
  z.object({ kind: z.literal('armor-class') }),
  z.object({ kind: z.literal('hit-point-maximum') }),
  z.object({ kind: z.literal('speed'), mode: z.string().min(1).optional() }),
  z.object({ kind: z.literal('carrying-capacity') }),
  z.object({ kind: z.literal('attack-roll'), attackId: z.string().min(1).optional() }),
  z.object({
    kind: z.literal('damage'),
    attackId: z.string().min(1).optional(),
    damageType: z.string().min(1).optional(),
  }),
  z.object({ kind: z.literal('spell-attack'), profileId: z.string().min(1).optional() }),
  z.object({ kind: z.literal('spell-save-dc'), profileId: z.string().min(1).optional() }),
  z.object({ kind: z.literal('sense'), sense: z.string().min(1) }),
  z.object({ kind: z.literal('resource-maximum'), resourceId: z.string().min(1) }),
])

const traitEffectTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('damage-resistance'), damageType: z.string().min(1) }),
  z.object({ kind: z.literal('damage-immunity'), damageType: z.string().min(1) }),
  z.object({ kind: z.literal('condition-immunity'), condition: z.string().min(1) }),
])

const numericEffectOperationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('base'), value: z.number().finite() }),
  z.object({ kind: z.literal('set'), value: z.number().finite() }),
  z.object({ kind: z.literal('add'), value: z.number().finite() }),
  z.object({ kind: z.literal('multiply'), value: z.number().finite() }),
  z.object({ kind: z.literal('minimum'), value: z.number().finite() }),
  z.object({ kind: z.literal('maximum'), value: z.number().finite() }),
  z.object({ kind: z.literal('override'), value: z.number().finite() }),
])

const conditionalNoteOperationSchema = z.object({
  kind: z.literal('conditional-note'),
  note: z.string().min(1),
})

const characterEffectSourceSchema = z.object({
  kind: z.enum([
    'race',
    'subrace',
    'class',
    'subclass',
    'background',
    'feat',
    'spell',
    'item',
    'condition',
    'manual',
    'other',
  ]),
  name: z.string().min(1),
  source: z.string().min(1).optional(),
  entityId: z.string().min(1).optional(),
  provenance: z
    .object({
      choiceId: z.string().min(1).optional(),
      grantVariant: z.string().min(1).optional(),
    })
    .optional(),
})

const characterEffectRequirementSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('equipment'),
    itemId: z.string().min(1),
    state: z.enum(['equipped', 'attuned', 'equipped-and-attuned']),
  }),
  z.object({ kind: z.literal('flag'), key: z.string().min(1), expected: z.boolean() }),
])

const characterEffectBaseSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  source: characterEffectSourceSchema,
  priority: finiteInteger().optional(),
  requirements: z.array(characterEffectRequirementSchema).optional(),
  condition: z.string().min(1).optional(),
})

const characterEffectSchema = z.union([
  characterEffectBaseSchema.extend({
    target: numericEffectTargetSchema,
    operation: z.union([numericEffectOperationSchema, conditionalNoteOperationSchema]),
  }),
  characterEffectBaseSchema.extend({
    target: traitEffectTargetSchema,
    operation: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('grant') }),
      conditionalNoteOperationSchema,
    ]),
  }),
])

const manualActionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(['action', 'bonus-action', 'reaction', 'passive', 'special', 'attack']),
  description: z.string(),
  source: z.object({
    kind: z.literal('manual'),
    name: z.string().min(1),
    source: z.string().optional(),
    entityId: z.string().optional(),
  }),
  active: z.boolean(),
  inactiveReason: z.string().optional(),
  ability: z
    .enum(['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'])
    .optional(),
  proficient: z.boolean().optional(),
  attackBonus: finiteInteger().optional(),
  save: z
    .object({
      ability: z
        .enum(['strength', 'dexterity', 'constitution', 'intelligence', 'wisdom', 'charisma'])
        .optional(),
      dc: finiteInteger().nonnegative(),
    })
    .optional(),
  range: z.string().optional(),
  damage: z
    .array(
      z.object({
        dice: z.string().min(1).optional(),
        bonus: finiteInteger(),
        damageType: z.string().min(1).optional(),
      }),
    )
    .optional(),
  properties: z.array(z.string()).optional(),
  mastery: z.array(z.object({ name: z.string().min(1), source: z.string().optional() })).optional(),
  resourceCost: z
    .object({ resourceId: z.string().min(1), amount: finiteInteger().positive() })
    .optional(),
  recharge: z
    .object({
      rest: z.enum(['short', 'long']).optional(),
      note: z.string().min(1).optional(),
    })
    .optional(),
})

// Direct level-19 Epic Boons use the ordinary feat or ASI slot.
function isEpicBoonMirrorId(id: string): boolean {
  return /^class:[^|]+\|[^|]+\|choice:epic-boon\|19$/.test(id)
}

const classChoiceIdSchema = z
  .string()
  .min(1)
  .refine((id) => !isEpicBoonMirrorId(id), 'Epic Boons require the level-19 advancement slot.')

const exactOptionReferenceSchema = z.string().refine(isPlainSpellReference)
const optionalFeatureFollowUpSchema = z
  .strictObject({
    parent: exactOptionReferenceSchema,
    choices: z
      .array(exactOptionReferenceSchema)
      .min(1)
      .refine((choices) => new Set(choices.map(getSpellNameKey)).size === choices.length),
    ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).optional(),
    copiedRituals: z.array(exactOptionReferenceSchema).min(1).optional(),
  })
  .refine(({ choices, copiedRituals, ability }) => {
    if (!copiedRituals) return true
    return (
      !ability &&
      new Set([...choices, ...copiedRituals].map(getSpellNameKey)).size ===
        choices.length + copiedRituals.length
    )
  }, 'Copied rituals must be distinct from the initial selections.')

const characterClassChoiceOptionSchema = z
  .object({
    entityType: z.enum([
      'classFeature',
      'subclassFeature',
      'feat',
      'item',
      'optionalFeature',
      'psionic',
      'creature',
      'featureOption',
      'proficiency',
    ]),
    name: z.string().min(1),
    source: z.string().optional(),
    ref: z.string().min(1).optional(),
    invocationCantrip: managedClassSpellChoiceSchema.shape.target.optional(),
    optionalFeatureFollowUp: optionalFeatureFollowUpSchema.optional(),
    slotLevel: historyClassLevel,
  })
  .refine(
    (row) =>
      !row.optionalFeatureFollowUp ||
      (row.entityType === 'optionalFeature' &&
        getSpellReferenceKey(row.optionalFeatureFollowUp.parent) ===
          getSpellReferenceKey(`${row.name}|${row.source}`)),
  )

const characterClassChoiceSelectionSchema = z.object({
  choiceId: classChoiceIdSchema,
  label: z.string().min(1),
  kind: z.enum([
    'class-feature',
    'subclass-feature',
    'feat',
    'item',
    'optional-feature',
    'psionic',
    'creature',
    'feature-option',
    'proficiency',
  ]),
  inactive: z.boolean().optional(),
  className: z.string().min(1),
  classSource: z.string().min(1),
  subclassName: z.string().min(1).optional(),
  subclassSource: z.string().min(1).optional(),
  classLevel: historyClassLevel,
  favoredEnemy: z
    .object({
      mode: z.enum(['type', 'humanoid-races']),
      humanoidsConfirmed: z.literal(true).optional(),
      language: z
        .discriminatedUnion('kind', [
          z.object({ kind: z.literal('spoken'), name: z.string().min(1) }).strict(),
          z.object({ kind: z.literal('none') }).strict(),
        ])
        .optional(),
    })
    .strict()
    .optional(),
  proficiencyAtGain: z
    .object({ name: z.string().min(1), alreadyProficient: z.boolean() })
    .strict()
    .optional(),
  selected: z.array(characterClassChoiceOptionSchema),
})

const featureSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  source: z.string().min(1),
  description: z.string(),
  level: finiteInteger().optional(),
})

const featOptionReplacementSchema = z.strictObject({
  className: z.string().min(1),
  classSource: z.string().min(1),
  classLevel: finiteInteger().min(1).max(20),
  from: z.string().refine(isPlainSpellReference),
  to: z.string().refine(isPlainSpellReference),
})

const magicInitiateReplacementSchema = featOptionReplacementSchema
  .extend({ spellLevel: z.union([z.literal(0), z.literal(1)]) })
  .refine(({ from, to }) => getSpellNameKey(from) !== getSpellNameKey(to))

const replacementGainUnique = (
  rows: ReadonlyArray<{
    className: string
    classSource: string
    classLevel: number
  }>,
) =>
  new Set(
    rows.map(({ className, classSource, classLevel }) =>
      JSON.stringify([
        normalizeOwnerIdentity(className),
        normalizeOwnerIdentity(classSource),
        classLevel,
      ]),
    ),
  ).size === rows.length

const featOptionSelectionsShape = {
  homebrewSpellSelections: homebrewSpellSelectionsSchema.optional(),
  spellcastingClass: z.string().optional(),
  spellListOwner: z.string().min(1).optional(),
  spellcastingAbility: featSpellcastingAbilitySchema.optional(),
  featVariant: z.string().trim().min(1).optional(),
  spells: z.array(z.string()).optional(),
  ritualBookSpells: z.array(z.string().refine(isPlainSpellReference)).optional(),
  arcaneWarriorReplacements: z
    .array(
      z.object({
        className: z.string().min(1),
        classSource: z.string().min(1),
        classLevel: finiteInteger().min(1).max(20),
        from: z.string().refine(isPlainSpellReference),
        to: z.string().refine(isPlainSpellReference),
      }),
    )
    .max(19)
    .refine(
      (rows) =>
        new Set(
          rows.map(({ className, classSource, classLevel }) =>
            JSON.stringify([
              normalizeOwnerIdentity(className),
              normalizeOwnerIdentity(classSource),
              classLevel,
            ]),
          ),
        ).size === rows.length,
    )
    .optional(),
  magicInitiateReplacements: z
    .array(magicInitiateReplacementSchema)
    .min(1)
    .max(19)
    .refine(replacementGainUnique)
    .optional(),
  featSpellReplacements: z
    .array(
      featOptionReplacementSchema
        .extend({ spellLevel: finiteInteger().min(0).max(9) })
        .refine(({ from, to }) => getSpellNameKey(from) !== getSpellNameKey(to)),
    )
    .min(1)
    .max(19)
    .refine(replacementGainUnique)
    .optional(),
  skills: z.array(z.string()).optional(),
  languages: z.array(z.string()).optional(),
  tools: z.array(z.string()).optional(),
  weapons: z
    .array(z.string().refine((value) => !!exactStartingItemUid(value)))
    .max(4)
    .optional(),
  weaponMastery: z
    .string()
    .refine((value) => !!exactStartingItemUid(value))
    .optional(),
  abilityScore: z.string().optional(),
  deriveAbilityFromHomebrew: z.literal(true).optional(),
  deriveGrantsFromHomebrew: z.literal(true).optional(),
  optionalFeature: z.string().optional(),
  optionalFeatures: z.array(exactOptionReferenceSchema).optional(),
  optionalFeatureFollowUps: z
    .array(optionalFeatureFollowUpSchema)
    .min(1)
    .refine(
      (rows) =>
        new Set(rows.map(({ parent }) => getSpellReferenceKey(parent))).size === rows.length,
    )
    .optional(),
  optionalFeatureReplacements: z
    .array(
      featOptionReplacementSchema
        .extend({ followUp: optionalFeatureFollowUpSchema.optional() })
        .refine(
          ({ from, to, followUp }) =>
            getSpellNameKey(from) !== getSpellNameKey(to) &&
            (!followUp || getSpellReferenceKey(followUp.parent) === getSpellReferenceKey(to)),
        ),
    )
    .min(1)
    .max(19)
    .refine(
      (rows) =>
        new Set(
          rows.map(({ className, classSource, classLevel }) =>
            JSON.stringify([
              normalizeOwnerIdentity(className),
              normalizeOwnerIdentity(classSource),
              classLevel,
            ]),
          ),
        ).size === rows.length,
    )
    .optional(),
  maneuverAbility: z.enum(['str', 'dex']).optional(),
  expertiseSkill: z
    .string()
    .refine((value) => ALL_SKILLS.includes(value))
    .nullable()
    .optional(),
}

const featOptionSelectionsSchema = z
  .object(featOptionSelectionsShape)
  .refine(
    ({ deriveAbilityFromHomebrew, abilityScore, homebrewSpellSelections }) =>
      !deriveAbilityFromHomebrew ||
      !!normalizeAbilityName(abilityScore ?? '') ||
      homebrewSpellSelections?.blocks.some(
        ({ abilityScore }) => !!normalizeAbilityName(abilityScore ?? ''),
      ) === true,
    { path: ['abilityScore'], message: 'A homebrew ability choice requires an ability score.' },
  )

const featSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  source: z.string().min(1),
  description: z.string(),
  prerequisites: z.string().optional(),
  options: featOptionSelectionsSchema.optional(),
  className: z.string().optional(),
  classSource: z.string().optional(),
  classLevel: finiteInteger().min(1).optional(),
  epicBoonTarget: z.string().refine(isEpicBoonTarget).optional(),
})

const classFeatChoiceSchema = z
  .object({
    id: classChoiceIdSchema,
    className: z.string().min(1),
    classSource: z.string().min(1),
    subclassName: z.string().min(1).optional(),
    subclassSource: z.string().min(1).optional(),
    progressionName: z.string().min(1),
    categories: z.array(z.string()),
    feats: z.array(featSchema.extend({ classSpellSetup: z.literal(true).optional() })),
  })
  .superRefine((choice, ctx) => {
    if (!getFighterStylePair(choice.id)) return
    choice.feats.forEach((feat, index) => {
      if (feat.classLevel === undefined)
        ctx.addIssue({
          code: 'custom',
          path: ['feats', index, 'classLevel'],
          message: 'Fighter Fighting Style feats require an earned class level.',
        })
    })
  })

const inscriptionText = z
  .string()
  .min(1)
  .refine((value) => value === value.trim().toLowerCase())
const equipmentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.string().min(1),
  quantity: finiteInteger().min(0),
  equipped: z.boolean(),
  attuned: z.boolean().optional(),
  description: z.string().optional(),
  weight: z.number().optional(),
  value: z.number().optional(),
  rarity: z.string().optional(),
  source: z.string().optional(),
  reqAttune: z.boolean().optional(),
  ac: z.number().optional(),
  armorType: z.enum(['light', 'medium', 'heavy', 'shield']).optional(),
  weaponCategory: z.string().optional(),
  dmg1: z.string().optional(),
  dmg2: z.string().optional(),
  dmgType: z.string().optional(),
  properties: z
    .array(z.union([z.string(), z.object({ uid: z.string().min(1), note: z.string().optional() })]))
    .optional(),
  range: z.string().optional(),
  wondrous: z.boolean().optional(),
  tattoo: z.boolean().optional(),
  focus: z.array(z.string()).optional(),
  weaponInscriptions: z
    .array(
      z
        .object({
          owner: z.tuple([
            z.literal('subclass'),
            inscriptionText,
            inscriptionText,
            inscriptionText,
            inscriptionText,
          ]),
          target: z.string(),
          rune: inscriptionText,
        })
        .strict(),
    )
    .optional(),
})

const currencySchema = z.object({
  cp: z.number().int().safe().nonnegative(),
  sp: z.number().int().safe().nonnegative(),
  ep: z.number().int().safe().nonnegative(),
  gp: z.number().int().safe().nonnegative(),
  pp: z.number().int().safe().nonnegative(),
})

const startingItemReferenceSchema = z
  .object({ name: z.string().trim().min(1), source: z.string().trim().min(1) })
  .strict()
const startingItemChoicesSchema = z.record(z.string(), z.array(startingItemReferenceSchema))
const startingEquipmentGrantSchema = z
  .object({
    owner: startingItemReferenceSchema.optional(),
    items: z.array(
      z
        .object({
          key: z.string().min(1),
          reference: z.discriminatedUnion('kind', [
            startingItemReferenceSchema.extend({ kind: z.literal('item') }),
            z.object({ kind: z.literal('special'), name: z.string().min(1) }).strict(),
          ]),
          equipmentId: z.string().min(1),
          issuedQuantity: z.number().int().safe().positive(),
          consumedQuantity: z.number().int().safe().nonnegative(),
          remainingQuantity: z.number().int().safe().nonnegative(),
        })
        .strict(),
    ),
    declaredCurrency: currencySchema,
    remainingCurrency: currencySchema,
    spentCopper: z.number().int().safe().nonnegative(),
  })
  .strict()

const hitPointsSchema = z.object({
  current: finiteInteger().min(0),
  temporary: finiteInteger().min(0),
})

const portraitTransformSchema = z.object({
  zoom: z.number(),
  panX: z.number(),
  panY: z.number(),
  rotation: z.number(),
})

const companionCoverImageSchema = z.union([
  z.enum(COMPANION_COVER_IDS),
  z.custom<CompanionCoverImage>(isCompanionCoverImage),
])

const companionCoverTransformSchema = z.strictObject({
  zoom: z.number().min(IMAGE_FRAMING_LIMITS.zoom.min).max(IMAGE_FRAMING_LIMITS.zoom.max),
  panX: z.number().min(IMAGE_FRAMING_LIMITS.panX.min).max(IMAGE_FRAMING_LIMITS.panX.max),
  panY: z.number().min(IMAGE_FRAMING_LIMITS.panY.min).max(IMAGE_FRAMING_LIMITS.panY.max),
  rotation: z.literal(0),
})

const allySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  relationship: z.string(),
  description: z.string(),
})

const characterDetailsSchema = z.object({
  playerName: z.string().max(100).optional(),
  gender: z.string().optional(),
  alignment: z.string().optional(),
  faith: z.string().optional(),
  lifestyle: z.string().optional(),
  personalityTraits: z.string().optional(),
  personality: z.string().optional(),
  ideals: z.string().optional(),
  bonds: z.string().optional(),
  flaws: z.string().optional(),
  goals: z.string().optional(),
  fears: z.string().optional(),
  age: finiteInteger().optional(),
  height: z.string().optional(),
  weight: z.string().optional(),
  eyes: z.string().optional(),
  skin: z.string().optional(),
  hair: z.string().optional(),
  distinguishingMarks: z.string().optional(),
  physicalDescription: z.string().optional(),
  appearance: z.string().optional(),
  clothingStyle: z.string().optional(),
  mannerisms: z.string().optional(),
  faction: z.string().optional(),
  rank: z.string().optional(),
  factionNotes: z.string().optional(),
  patron: z.string().optional(),
  patronDetails: z.string().optional(),
  nemesis: z.string().optional(),
  allies: z.array(allySchema).optional(),
  origin: z.string().optional(),
  family: z.string().optional(),
  definingMoment: z.string().optional(),
  lifeEvents: z.string().optional(),
  backstory: z.string().optional(),
  organizationSelectionKey: z.string().optional(),
  organizationCustomName: z.string().optional(),
  organizationCustomDescription: z.string().optional(),
  organizationCustomImage: z.string().optional(),
  organizationCustomGradient: z.string().optional(),
})

const proficienciesSchema = z.object({
  armor: z.array(z.string()),
  weapons: z.array(z.string()),
  tools: z.array(z.string()),
  skills: z.array(z.string()),
  expertise: z.array(z.string()),
  languages: z.array(z.string()),
  savingThrows: z.array(z.string()),
})

const sourceTypeSchema = z.enum(sourceTypes)

const grantTypeSchema = z.enum(['fixed', 'choice', 'placeholder'])

const choiceStatusSchema = z.enum(['pending', 'resolved', 'partially-resolved'])

const choiceDomainSchema = z.enum([
  'skills',
  'languages',
  'tools',
  'armor',
  'weapons',
  'spells',
  'features',
  'feats',
  'abilityBonuses',
  'equipment',
])

const sourceTagSchema = z.object({
  sourceType: sourceTypeSchema,
  sourceName: z.string(),
  sourceRef: z.string().optional(),
  grantVariant: z
    .string()
    .refine(
      (id) => !isEpicBoonMirrorId(id) && !isEpicBoonMirrorId(id.replace(/^class:/, '')),
      'Epic Boon grants require the level-19 advancement slot.',
    )
    .optional(),
  grantType: grantTypeSchema,
  label: z.string(),
  grantSource: z.string().optional(),
})

const featSourceTagSchema = sourceTagSchema.superRefine((tag, context) => {
  if (tag.grantType === 'fixed' && tag.grantSource === undefined) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['grantSource'],
      message: 'Fixed feat grants require a separate target source.',
    })
  }
})

const spellSourceTagSchema = sourceTagSchema
  .extend({
    spellGrantedAtLevel: finiteInteger().min(1).optional(),
    spellAttributionMode: z.enum(['exact', 'inferred-lowest-eligible']).optional(),
  })
  .strict()
  .superRefine((tag, context) => {
    if (tag.sourceType !== 'race' && tag.sourceType !== 'subrace') return
    if (!tag.grantSource?.trim()) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['grantSource'],
        message: 'Racial spell grants require a separate target source.',
      })
    }
    if (tag.grantType === 'choice' && !tag.grantVariant?.trim()) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['grantVariant'],
        message: 'Racial spell choices require their descriptor identity.',
      })
    }
  })

const abilityBonusProvenanceRecordSchema = z.object({
  ability: z.string(),
  value: finiteInteger(),
  sourceTag: sourceTagSchema,
})

const choiceRecordSchema = z.object({
  id: z.string(),
  domain: choiceDomainSchema,
  sourceTag: sourceTagSchema,
  chooseCount: finiteInteger().min(1),
  amount: finiteInteger().optional(),
  optionPool: z.array(z.string()),
  selected: z.array(z.string()),
  selectedRefs: z
    .array(
      z.object({
        name: z.string().min(1),
        source: z.string().optional(),
        options: featOptionSelectionsSchema.optional(),
      }),
    )
    .optional(),
  status: choiceStatusSchema,
})

const sourceTagListMapSchema = z.record(z.string(), z.array(sourceTagSchema))
const spellSourceTagListMapSchema = z.record(z.string(), z.array(spellSourceTagSchema))

const proficiencyProvenanceSchema = z.object({
  armor: sourceTagListMapSchema,
  weapons: sourceTagListMapSchema,
  tools: sourceTagListMapSchema,
  languages: sourceTagListMapSchema,
  skills: sourceTagListMapSchema,
  expertise: sourceTagListMapSchema.optional(),
  savingThrows: sourceTagListMapSchema,
})

const provenanceLedgerSchema = z.object({
  proficiencies: proficiencyProvenanceSchema,
  abilityBonuses: z.array(abilityBonusProvenanceRecordSchema),
  features: sourceTagListMapSchema,
  feats: z.record(z.string(), z.array(featSourceTagSchema)),
  spells: spellSourceTagListMapSchema,
  equipment: sourceTagListMapSchema,
  choices: z.array(choiceRecordSchema),
})

export const wizardBasicsSchema = z.object({
  name: z
    .string()
    .min(1, 'Character name is required')
    .max(100, 'Name must be 100 characters or fewer'),
})

export const wizardRulesSchema = z.object({
  originSystem: originSystemSchema,
})

export const wizardContentSchema = z.object({
  allowedSources: z.array(sourceSchema),
})

export const wizardRaceSchema = z.object({
  race: z.string().min(1, 'Please select a race'),
})

export const wizardClassSchema = z.object({
  class: z.string().min(1, 'Please select a class'),
})

export const wizardBackgroundSchema = z.object({
  background: z.string().min(1, 'Please select a background'),
})

export const wizardAbilitiesSchema = z.object({
  abilityScoreMethod: abilityScoreMethodSchema,
  abilityScores: abilityScoresSchema,
})

const spellSlotLevelSchema = z
  .object({
    max: finiteInteger().min(0),
    used: finiteInteger().min(0),
  })
  .refine((sl) => sl.used <= sl.max, {
    message: 'Spell slots used cannot exceed max',
    path: ['used'],
  })

const spellSlotLevels = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const

const spellSlotsSchema = z
  .record(z.coerce.number().refine(Number.isInteger, 'Expected an integer'), spellSlotLevelSchema)
  .transform((slots) => {
    const normalized: Record<number, z.infer<typeof spellSlotLevelSchema>> = {}
    for (const level of spellSlotLevels) {
      normalized[level] = slots[level] ?? { max: 0, used: 0 }
    }
    return normalized
  })

const raceSpellChoiceSchema = z
  .object({
    id: z.string().min(1),
    level: z.number().int().min(0).max(MAX_CHARACTER_LEVEL),
    source: z.enum(['known', 'innate', 'prepared']),
    usage: z.string().regex(/^(direct|will|ritual|daily:(pb|[1-9]\d*e?)|rest:[1-9]\d*e?)$/),
    dailyUses: z.union([finiteInteger().positive(), z.literal('pb')]).optional(),
    count: finiteInteger().positive(),
    isCantrip: z.boolean(),
    filter: z
      .object({ level: z.number().int().min(0).max(9), classes: z.array(z.string().min(1)) })
      .strict()
      .optional(),
    pool: z.array(z.string().min(1)).optional(),
    selected: z.array(z.string().min(1)),
  })
  .strict()

const racialOwnerSchema = z
  .object({ name: z.string().trim().min(1), source: z.string().trim().min(1) })
  .strict()
const racialSpellStateSchema = z
  .object({
    context: z.object({ parent: racialOwnerSchema, child: racialOwnerSchema.optional() }).strict(),
    ownerType: z.enum(['race', 'subrace']),
    mode: z.enum(['mandatory', 'alternative']),
    suite: z
      .object({ id: z.string().min(1), name: z.string().min(1).optional() })
      .strict()
      .optional(),
    fixed: z.array(
      z
        .object({
          reference: z.string().min(1),
          isCantrip: z.boolean(),
          dailyUses: z.union([finiteInteger().positive(), z.literal('pb')]).optional(),
        })
        .strict(),
    ),
  })
  .strict()

const spellProfileSchema = z
  .object({
    id: z.string().min(1, 'Spell profile ID is required'),
    type: z.enum(['class', 'special', 'racial']),
    label: z.string().min(1, 'Spell profile label is required'),
    className: z.string().optional(),
    classSource: z.string().optional(),
    raceName: z.string().optional(),
    raceSource: z.string().optional(),
    racial: racialSpellStateSchema.optional(),
    castingAbility: z.string().optional(),
    castingAbilityOptions: z.array(z.string()).optional(),
    choices: z.array(raceSpellChoiceSchema).optional(),
    fixedSpells: z.array(z.string()).optional(),
    alwaysPreparedSpells: z.array(z.string()).optional(),
    cantrips: z.array(z.string()).default([]),
    spellsKnown: z.array(z.string()).default([]),
    preparedSpells: z.array(z.string()).default([]),
    dailyCastingTarget: z.string().min(1).optional(),
    alwaysPrepared: z.boolean().optional(),
  })
  .strict()
  .refine(
    (profile) => {
      if (profile.type === 'class' && !profile.className) {
        return false
      }
      return true
    },
    {
      message: 'Class-type spell profiles must have className',
      path: ['className'],
    },
  )

const spellSelectionSchema = z
  .object({
    spellProfiles: z.array(spellProfileSchema).min(1, 'At least one spell profile must exist'),
    spellSlots: spellSlotsSchema,
    pactSpellSlots: spellSlotsSchema.prefault({}),
  })
  .refine(
    (selection) => {
      const hasUnrestricted = selection.spellProfiles.some((p) => p.id === 'special:unrestricted')
      return hasUnrestricted
    },
    {
      message: 'Spell selection must include special:unrestricted profile',
      path: ['spellProfiles'],
    },
  )
  .refine(
    (selection) => {
      const unrestricted = selection.spellProfiles.find((p) => p.id === 'special:unrestricted')
      return unrestricted?.alwaysPrepared === true
    },
    {
      message: 'special:unrestricted spell profile must have alwaysPrepared set to true',
      path: ['spellProfiles'],
    },
  )

/** Full character schema for file import / data integrity checks. */
const asiChoiceSchema = z.object({
  id: z.string(),
  level: finiteInteger(),
  className: z.string(),
  classSource: z.string().min(1),
  epicBoonTarget: z.string().refine(isEpicBoonTarget).optional(),
  abilityChanges: z.record(z.string(), z.union([z.literal(1), z.literal(2)])),
})

const racialDefenseOwnerSchema = z
  .object({
    name: z.string().refine((value) => !!value.trim()),
    source: z.string().refine((value) => !!value.trim()),
  })
  .strict()
const racialDefenseFieldSchema = z
  .object({
    ownerType: z.enum(['race', 'subrace']),
    values: z
      .array(
        z
          .string()
          .min(1)
          .refine((value) => value === value.trim()),
      )
      .refine(
        (values) => new Set(values.map((value) => value.toLowerCase())).size === values.length,
      ),
  })
  .strict()
const racialDefenseStateSchema = z
  .object({
    context: z
      .object({ parent: racialDefenseOwnerSchema, child: racialDefenseOwnerSchema.optional() })
      .strict(),
    resist: racialDefenseFieldSchema,
    immune: racialDefenseFieldSchema,
    conditionImmune: racialDefenseFieldSchema,
  })
  .strict()

export const characterSchema = z
  .object({
    id: z.string().min(1),
    schemaVersion: z.literal(CURRENT_CHARACTER_SCHEMA_VERSION),
    name: z
      .string()
      .min(1)
      .max(MAX_CHARACTER_NAME_LENGTH)
      .refine((s) => s.trim().length > 0, {
        message: 'Character name cannot be only whitespace',
      }),
    originSystem: originSystemSchema,
    race: z.string(),
    raceSource: z.string().optional(),
    subrace: z.string().optional(),
    subraceSource: z.string().optional(),
    raceSize: z.enum(['T', 'S', 'M', 'L', 'H', 'G']).optional(),
    background: z.string(),
    backgroundSource: z.string().optional(),
    currency: currencySchema.optional(),
    experiencePoints: finiteInteger().min(0).default(0),
    classProgression: z.array(characterClassEntrySchema),
    abilityScores: abilityScoresSchema,
    proficiencies: proficienciesSchema,
    features: z.array(featureSchema),
    feats: z.array(featSchema),
    allowedSources: z.array(sourceSchema).default([]),
    playtestSourceApprovals: z.array(sourceSchema).optional(),
    variantRules: variantRulesSchema.optional(),
    raceAsiChoices: z.array(z.array(z.string())).optional(),
    raceAsiBlockIndex: raceAbilityDistributionIndex.optional(),
    backgroundAsiBlockIndex: finiteInteger().nonnegative().optional(),
    backgroundEquipmentChoices: z.array(z.string()).optional(),
    backgroundEquipmentItemChoices: startingItemChoicesSchema.optional(),
    backgroundAsiChoices: z.array(z.string()).optional(),
    initialClass: startingItemReferenceSchema.optional(),
    startingEquipmentGrants: z
      .object({
        class: startingEquipmentGrantSchema.optional(),
        background: startingEquipmentGrantSchema.optional(),
      })
      .strict()
      .optional(),
    classEquipmentChoices: z.record(z.string(), z.array(z.string())).optional(),
    classEquipmentItemChoices: z.record(z.string(), startingItemChoicesSchema).optional(),
    spells: spellSelectionSchema,
    equipment: z.array(equipmentSchema),
    pactWeapons: z
      .array(
        z.discriminatedUnion('kind', [
          z.strictObject({
            kind: z.literal('conjured'),
            owner: z.string().min(1),
            weapon: exactOptionReferenceSchema,
            usePactAbility: z.literal(true).optional(),
            damageType: z.string().min(1).optional(),
          }),
          z.strictObject({
            kind: z.literal('bonded'),
            owner: z.string().min(1),
            weapon: exactOptionReferenceSchema,
            equipmentId: z.string().min(1),
            dismissed: z.literal(true).optional(),
            usePactAbility: z.literal(true).optional(),
            damageType: z.string().min(1).optional(),
          }),
        ]),
      )
      .refine((rows) => new Set(rows.map(({ owner }) => owner)).size === rows.length)
      .optional(),
    visions: z
      .array(
        z.object({
          type: z.string().min(1),
          range: finiteInteger().positive().optional(),
        }),
      )
      .optional(),
    hitPoints: hitPointsSchema,
    hitPointsInitialized: z.boolean().optional(),
    hitPointGains: z.array(hitPointGainSchema).optional(),
    hitPointLevelOverrides: z
      .array(hitPointLevelOverrideSchema)
      .max(MAX_CHARACTER_LEVEL)
      .optional(),
    hitPointAdjustments: z.array(hitPointAdjustmentSchema).optional(),
    maxHitPointsOverride: finiteInteger().min(1).optional(),
    armorClassOverride: finiteInteger().min(0).optional(),
    armorClassAdjustments: z.array(armorClassAdjustmentSchema).optional(),
    movement: characterMovementSchema,
    movementAdjustments: z.array(movementAdjustmentSchema).optional(),
    movementOverrides: z.record(z.string(), finiteInteger().nonnegative()).optional(),
    // Accept old saves that used the retired toggle and discard it after validation.
    movementHoverOverride: z.boolean().optional(),
    racialDefenses: racialDefenseStateSchema.optional(),
    details: characterDetailsSchema,
    portrait: z.string().optional(),
    portraitTransform: portraitTransformSchema.optional(),
    pdfPortraitTransform: portraitTransformSchema.optional(),
    asiChoices: z.array(asiChoiceSchema).optional(),
    specialFeats: z.array(featSchema).optional(),
    classFeatChoices: z.array(classFeatChoiceSchema).optional(),
    classChoiceSelections: z.array(characterClassChoiceSelectionSchema).optional(),
    companionDetails: z
      .record(
        z.string().startsWith('["'),
        z
          .strictObject({
            name: z.string().trim().min(1).max(COMPANION_NAME_MAX_LENGTH).optional(),
            notes: z.string().trim().min(1).max(COMPANION_NOTES_MAX_LENGTH).optional(),
            overrides: earnedCompanionOverridesSchema.optional(),
            isProfile: z.literal(true).optional(),
            referenceOptions: z
              .array(z.string().trim().min(1).max(60))
              .min(1)
              .max(5)
              .refine((values) => new Set(values).size === values.length)
              .optional(),
            drakeEssence: z.enum(DRAKE_ESSENCES).optional(),
            semblanceForm: companionSpellSetupSchema.shape.summonForm,
            battleFamiliar: battleFamiliarSetupSchema.optional(),
            familiarOptions: companionSpellSetupSchema.shape.familiarOptions,
          })
          .refine(
            ({
              name,
              notes,
              overrides,
              drakeEssence,
              semblanceForm,
              isProfile,
              referenceOptions,
              battleFamiliar,
              familiarOptions,
            }) =>
              !!(
                name ||
                notes ||
                overrides ||
                drakeEssence ||
                semblanceForm ||
                isProfile ||
                referenceOptions ||
                battleFamiliar ||
                familiarOptions
              ),
          ),
      )
      .refine(
        (details) =>
          Object.entries(details).every(([key, detail]) =>
            detail.isProfile
              ? isCompanionProfileKey(key) &&
                !detail.overrides &&
                !detail.drakeEssence &&
                !detail.semblanceForm &&
                !detail.referenceOptions &&
                !detail.battleFamiliar &&
                !detail.familiarOptions
              : !isCompanionProfileKey(key) &&
                ((!detail.overrides &&
                  !detail.drakeEssence &&
                  !detail.semblanceForm &&
                  !detail.referenceOptions &&
                  !detail.battleFamiliar &&
                  !detail.familiarOptions) ||
                  isEarnedCompanionCoverKey(key)),
          ),
        { message: 'Companion overrides require an exact earned companion identity.' },
      )
      .optional(),
    wildCompanionForms: z
      .partialRecord(z.enum(['TCE', 'XPHB']), companionCreatureReferenceSchema)
      .optional(),
    customCompanions: z
      .array(customCompanionSchema)
      .max(MAX_CUSTOM_COMPANIONS)
      .refine((rows) => new Set(rows.map(({ id }) => id)).size === rows.length, {
        message: 'Custom companion IDs must be unique within their character.',
      })
      .optional(),
    companionCovers: z
      .record(
        z.union([
          z.templateLiteral(['custom:', z.uuid()]),
          z.string().refine(isEarnedCompanionCoverKey),
        ]),
        z.union([
          companionCoverImageSchema,
          z.strictObject({
            cover: companionCoverImageSchema.optional(),
            transform: companionCoverTransformSchema,
          }),
        ]),
      )
      .optional(),
    mysticDisciplineReplacements: z
      .array(
        z.strictObject({
          classLevel: z.number().int().min(2).max(MAX_CHARACTER_LEVEL),
          choiceId: classChoiceIdSchema,
          slotLevel: z.number().int().min(1).max(MAX_CHARACTER_LEVEL),
          from: z.strictObject({
            name: z.string().trim().min(1),
            source: z.string().trim().min(1),
          }),
          to: z.strictObject({ name: z.string().trim().min(1), source: z.string().trim().min(1) }),
        }),
      )
      .max(MAX_CHARACTER_LEVEL - 1)
      .optional(),
    optionalClassFeatureAdoptions: z.array(optionalClassAdoptionSchema).optional(),
    managedClassSpellChoices: z.array(managedClassSpellChoiceSchema).optional(),
    history: characterHistorySchema.optional(),
    managedClassSpellRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
    fixedFeatOptions: z.record(z.string(), featOptionSelectionsSchema).optional(),
    provenance: provenanceLedgerSchema,
    inspiration: z.boolean().optional(),
    deathSaves: z
      .object({
        successes: z.number().int().min(0).max(3),
        failures: z.number().int().min(0).max(3),
      })
      .optional(),
    conditions: z.array(z.string()).optional(),
    exhaustion: finiteInteger().min(0).optional(),
    hitDiceUsed: z.record(z.string(), finiteInteger().min(0)).optional(),
    ritualCasting: z.boolean().optional(),
    classResources: z.record(z.string(), finiteInteger().min(0)).optional(),
    quickRitualUsed: z.literal(true).optional(),
    manualEffects: z.array(characterEffectSchema).optional(),
    suppressedEffectIds: z.array(z.string().min(1)).optional(),
    effectFlags: z.record(z.string(), z.boolean()).optional(),
    manualActions: z.array(manualActionSchema).optional(),
    createdAt: z.string(),
    lastModified: z.string(),
  })
  .strict()
  .superRefine((char, ctx) => {
    for (const key of Object.keys(char.companionCovers ?? {})) {
      if (
        key.startsWith('custom:') &&
        !char.customCompanions?.some(({ id }) => key === `custom:${id}`)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['companionCovers', key],
          message: 'The companion cover must belong to an existing custom companion.',
        })
      }
    }
    const editedHitDice = new Set<string>()
    char.hitPointLevelOverrides?.forEach((entry, index) => {
      const { className, classSource, classLevel } = entry
      const key = JSON.stringify([className, classSource, classLevel])
      const owners = char.classProgression.filter(
        (row) => row.name === className && row.source === classSource,
      )
      if (editedHitDice.has(key) || owners.length !== 1 || owners[0].levels < classLevel)
        ctx.addIssue({
          code: 'custom',
          path: ['hitPointLevelOverrides', index],
          message: 'An edited hit die must belong to a unique earned class level.',
        })
      editedHitDice.add(key)
    })
    const inscriptions = new Set<string>()
    char.equipment.forEach((item, index) => {
      item.weaponInscriptions?.forEach((mark, markIndex) => {
        const key = JSON.stringify(mark.owner)
        if (
          inscriptions.has(key) ||
          item.quantity <= 0 ||
          char.equipment.filter((row) => row.id === item.id).length !== 1 ||
          !isEarnedWeaponInscription(mark, char.classProgression)
        )
          ctx.addIssue({
            code: 'custom',
            path: ['equipment', index, 'weaponInscriptions', markIndex],
            message: 'Invalid or duplicate weapon inscription.',
          })
        inscriptions.add(key)
      })
    })
    const invalidEpicBoon = (path: Array<string | number>) =>
      ctx.addIssue({
        code: 'custom',
        path: [...path, 'epicBoonTarget'],
        message: 'Invalid Epic Boon owner.',
      })
    const earnedEpicBoon = (name?: string, source?: string, level?: number) =>
      !!name?.trim() &&
      !!source?.trim() &&
      level === EPIC_BOON_LEVEL &&
      char.classProgression.filter(
        (entry) => entry.levels >= level && findClassReference({ name, source }, [entry]),
      ).length === 1
    char.feats.forEach((feat, index) => {
      if (feat.epicBoonTarget && !earnedEpicBoon(feat.className, feat.classSource, feat.classLevel))
        invalidEpicBoon(['feats', index])
    })
    char.asiChoices?.forEach((asi, index) => {
      if (asi.epicBoonTarget && !earnedEpicBoon(asi.className, asi.classSource, asi.level))
        invalidEpicBoon(['asiChoices', index])
    })
    char.specialFeats?.forEach((feat, index) => {
      if (feat.epicBoonTarget) invalidEpicBoon(['specialFeats', index])
    })
    char.classFeatChoices?.forEach((choice, index) => {
      choice.feats.forEach((feat, featIndex) => {
        if (feat.epicBoonTarget) invalidEpicBoon(['classFeatChoices', index, 'feats', featIndex])
      })
    })
    for (const path of getInvalidStartingEquipmentPaths(char as Character)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: 'Starting equipment, currency and exact owner balances must agree.',
      })
    }
    for (const path of getInvalidManagedClassSpellPaths(char as Character))
      ctx.addIssue({
        code: 'custom',
        path,
        message: 'Invalid class spell choice ownership relation.',
      })
    for (const index of getInvalidOptionalClassAdoptionIndexes(
      char.optionalClassFeatureAdoptions ?? [],
    ))
      ctx.addIssue({
        code: 'custom',
        path: ['optionalClassFeatureAdoptions', index],
        message: 'Invalid or conflicting optional class feature adoption.',
      })
    for (const path of getInvalidFixedProficiencyPaths(char as Character))
      ctx.addIssue({
        code: 'custom',
        path,
        message: 'Invalid source-owned fixed proficiency relation.',
      })
    for (const path of getInvalidLegacySubclassChoicePaths(char as Character))
      ctx.addIssue({
        code: 'custom',
        path,
        message: 'Invalid source-owned subclass selection relation.',
      })
    for (const path of getInvalidPsionicPaths(char as Character))
      ctx.addIssue({
        code: 'custom',
        path,
        message: 'Invalid source-owned psionic selection relation.',
      })
    const seenChoiceIds = new Set<string>()
    const duplicateChoiceIds = new Set<string>()
    for (const { id } of char.provenance.choices) {
      if (seenChoiceIds.has(id)) duplicateChoiceIds.add(id)
      seenChoiceIds.add(id)
    }
    for (const [index, { domain, id, sourceTag }] of char.provenance.choices.entries()) {
      if (!isOrdinaryProficiencyDomain(domain)) continue
      const owner = getProficiencyChoiceOwner(sourceTag, {
        name: char.race,
        source: char.raceSource,
      })
      if (!owner) continue
      if (
        duplicateChoiceIds.has(id) ||
        !matchesProficiencyChoiceAddress({ domain, owner, choiceId: id })
      )
        ctx.addIssue({
          code: 'custom',
          path: ['provenance', 'choices', index, 'id'],
          message: 'A proficiency choice must uniquely identify its printing and declaration.',
        })
    }
    for (const path of getInvalidClassProficiencyPaths(char as Character))
      ctx.addIssue({
        code: 'custom',
        path,
        message: 'Invalid source-owned class proficiency relation.',
      })
    for (const [index, selection] of (char.classChoiceSelections ?? []).entries()) {
      if (isStormAuraChoiceId(selection.choiceId) && !isValidStormAuraSelection(selection))
        ctx.addIssue({
          code: 'custom',
          path: ['classChoiceSelections', index],
          message: 'Invalid Storm Aura selection relation.',
        })
    }
    for (const path of getInvalidFeatureOptionSelectionPaths(char as Character)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message:
          'Feature options require a complete matching table-row reference and saved owner relation.',
      })
    }
    if (!hasValidRacialDefenseContext(char as Character)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['racialDefenses'],
        message:
          'Racial defenses require the complete selected race context and explicit field owners.',
      })
    }
    const manualIds = new Set<string>()
    char.manualEffects?.forEach((effect, index) => {
      const id = effect.id.trim()
      if (
        !id ||
        isReservedRacialDefenseId(id) ||
        isReservedProficiencyCheckNoteId(id) ||
        manualIds.has(id)
      )
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['manualEffects', index, 'id'],
          message:
            'Manual effect IDs must be nonblank, unique and outside derived source namespaces.',
        })
      manualIds.add(id)
    })
    for (const path of getInvalidSpecialSpellPaths(char as Character)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: 'Special spells require one kind and matching fixed ownership per target.',
      })
    }
    for (const path of getInvalidFeatSelectionPaths(char as Character)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: 'Selected feat setup requires one explicit copy owner and matching benefits.',
      })
    }
    for (const [nameKey, sourceKey] of [
      ['race', 'raceSource'],
      ['subrace', 'subraceSource'],
      ['background', 'backgroundSource'],
    ] as const) {
      if (char[nameKey]?.trim() && !char[sourceKey]?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${sourceKey} is required when ${nameKey} is selected`,
          path: [sourceKey],
        })
      }
    }
    if (char.subrace?.trim() && !char.race.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A selected subrace requires a selected race',
        path: ['race'],
      })
    }
    if (char.raceSize && (!char.race.trim() || !char.raceSource?.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A selected size requires a source-qualified race.',
        path: ['raceSize'],
      })
    }
    for (const path of getInvalidNativeRacialSpellPaths(char as Character)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path,
        message: 'Native racial spell setup, exact ownership and typed materialization must agree.',
      })
    }
    if (char.provenance) {
      if (char.originSystem === '2024' && hasRaceAbilityOriginGrants(char.provenance)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Revised origin cannot retain racial ability grants or choice blocks',
          path: ['provenance'],
        })
      }
      const invalidAbilityPaths = getInvalidRaceAbilityChoicePaths(char.provenance)
      for (const path of invalidAbilityPaths) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'Racial ability choices require explicit rules and unique canonical owner blocks',
          path: ['provenance', ...path],
        })
      }
      if (invalidAbilityPaths.length === 0) {
        const resolved = resolveRaceAsiChoicesInLedger(
          char,
          char.provenance,
          char.raceAsiChoices ?? [],
        )
        char.provenance.choices.forEach((record, index) => {
          const expected = resolved.choices[index]
          if (
            expected !== record &&
            (record.status !== expected.status ||
              record.selected.length !== expected.selected.length ||
              record.selected.some((ability, slot) => ability !== expected.selected[slot]))
          ) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'Racial ability records must agree with the bounded saved player choices',
              path: ['provenance', 'choices', index, 'selected'],
            })
          }
        })
      }
      for (const path of getUnselectedRaceOwnerPaths(char.provenance, char)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Racial grants must belong to the selected race or subrace printing',
          path: ['provenance', ...path],
        })
      }
    }
    char.classProgression.forEach((entry, index) => {
      if (entry.subclass && !entry.subclassSource) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'subclassSource is required when subclass is selected',
          path: ['classProgression', index, 'subclassSource'],
        })
      }
    })
    if (char.classProgression.length > 0) {
      const totalLevels = char.classProgression.reduce((sum, entry) => sum + entry.levels, 0)
      if (totalLevels > MAX_CHARACTER_LEVEL) {
        ctx.addIssue({
          code: z.ZodIssueCode.too_big,
          maximum: MAX_CHARACTER_LEVEL,
          origin: 'number',
          inclusive: true,
          message: `Total class levels cannot exceed ${MAX_CHARACTER_LEVEL} (got ${totalLevels})`,
          path: ['classProgression'],
        })
      }
    }
  })
  .transform(({ movementHoverOverride: _retiredHoverOverride, ...character }) =>
    admitSavedPlaytestSources(character),
  )

export const characterPersistenceSchema = characterSchema

/** File readers upgrade recognized legacy rows before applying the strict current contract. */
export function readSavedCharacter(value: unknown) {
  if (
    value !== null &&
    typeof value === 'object' &&
    'schemaVersion' in value &&
    value.schemaVersion === 19
  ) {
    const migrated = characterPersistenceSchema.safeParse({
      ...value,
      schemaVersion: CURRENT_CHARACTER_SCHEMA_VERSION,
    })
    return migrated.success && hasAddressedHomebrewSpellIntent(migrated.data)
      ? characterPersistenceSchema.safeParse(value)
      : migrated
  }

  if (
    value !== null &&
    typeof value === 'object' &&
    'schemaVersion' in value &&
    value.schemaVersion === 18
  ) {
    const migrated = characterPersistenceSchema.safeParse({
      ...value,
      schemaVersion: CURRENT_CHARACTER_SCHEMA_VERSION,
    })
    return migrated.success &&
      (hasDerivedHomebrewFeatIntent(migrated.data) ||
        hasAddressedHomebrewSpellIntent(migrated.data))
      ? characterPersistenceSchema.safeParse(value)
      : migrated
  }
  if (
    value !== null &&
    typeof value === 'object' &&
    'schemaVersion' in value &&
    value.schemaVersion === V1_0_CHARACTER_SCHEMA_VERSION
  ) {
    const migrated = characterPersistenceSchema.safeParse({
      ...value,
      schemaVersion: CURRENT_CHARACTER_SCHEMA_VERSION,
    })
    if (!migrated.success) return migrated

    const v17 = migrated.data
    if (hasDerivedHomebrewFeatIntent(v17) || hasAddressedHomebrewSpellIntent(v17))
      return characterPersistenceSchema.safeParse(value)
    const hasNewStatistics = (stats?: ManualCompanionStatistics) =>
      !!stats &&
      (stats.ownerScaling !== undefined ||
        stats.spellcastingText !== undefined ||
        stats.gear !== undefined ||
        stats.skillTraining !== undefined)
    const hasNewCompanions = v17.customCompanions?.some(
      (row) =>
        !!(
          row.bestiary ||
          row.spellSetup ||
          row.battleFamiliar ||
          row.snapshot ||
          row.rulesBasis ||
          row.formEdits ||
          row.rules
        ) || hasNewStatistics(row.statistics),
    )
    const hasNewDetails = Object.entries(v17.companionDetails ?? {}).some(
      ([key, detail]) =>
        isCompanionProfileKey(key) ||
        detail.drakeEssence !== undefined ||
        detail.semblanceForm !== undefined ||
        detail.referenceOptions !== undefined ||
        detail.battleFamiliar !== undefined ||
        detail.familiarOptions !== undefined ||
        hasNewStatistics(detail.overrides?.statistics) ||
        Object.values(detail.overrides?.rules ?? {}).some((group) =>
          group?.edits?.some(({ sourceKey }) => sourceKey !== undefined),
        ),
    )
    if (
      hasNewCompanions ||
      hasNewDetails ||
      v17.wildCompanionForms !== undefined ||
      Object.keys(v17.companionCovers ?? {}).some(isCompanionProfileKey)
    ) {
      return characterPersistenceSchema.safeParse(value)
    }
    return characterPersistenceSchema.safeParse(migrateChoiceCompanionProfiles(v17))
  }
  return characterPersistenceSchema.safeParse(value)
}

type PersistedCharacter = z.output<typeof characterPersistenceSchema>
type IsAssignable<Source, Target> = [Source] extends [Target] ? true : false

/** The normalized persistence output must always be safe to use as a runtime character. */
export type CharacterSchemaOutputContract = IsAssignable<PersistedCharacter, Character>
