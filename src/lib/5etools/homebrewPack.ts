import { z } from 'zod'
import {
  getRaceAbilityData,
  getRaceAbilityDistributionIndices,
} from '@/lib/calculations/abilityScores'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { isBladeDependentInvocation } from '@/lib/character/warlockInvocationSource'
import { hasUnsafeJsonNumber } from '@/lib/homebrew/jsonNumbers'
import { homebrewSourceCreditSchema } from '@/lib/homebrew/sourceCredits'
import {
  iterateProficiencyBlocks,
  toProficiencyBlocks,
} from '@/lib/provenance/applyProficiencyBlocks'
import { normalizeKey } from '@/lib/provenance/normalization'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type {
  Background5e,
  Class5e,
  ClassFeature,
  GameData,
  Item5e,
  Race5e,
  Subclass5e,
} from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import type { ClassSpellOwner } from '@/types/classCasting'
import {
  HOMEBREW_SPELL_ORIGIN_PREFIX,
  type HomebrewSelection,
  homebrewItemRechargeLabels,
  type InstalledHomebrewPack,
  isHomebrewDocumentWithinLimit,
  MAX_HOMEBREW_CLASS_FEATURES,
  MAX_HOMEBREW_COPY_FEATURES,
  MAX_HOMEBREW_DOCUMENT_ROWS,
  MAX_HOMEBREW_GENERATED_ITEMS,
  MAX_HOMEBREW_PACK_MIB,
  MAX_HOMEBREW_PACK_SOURCES,
  MAX_HOMEBREW_SPELL_CLASSES,
} from '@/types/homebrew'
import { isCircleOfTheLand } from './circleOfTheLand'
import {
  decodeSubclassFeatureReference,
  getClassFeatureIdentity,
  getClassFeatureReferenceLevel,
  getDeclaredSubclassSelectionLevel,
  getSubclassFeatureIdentity,
} from './classFeatureIdentity'
import { normalizeClassRules } from './classRuleNormalization'
import { DAMAGE_TYPE_LABELS, SP_SCHOOL_ABV_TO_FULL } from './constants'
import { readHomebrewInvocationCast } from './declaredInvocationCasting'
import { getEntityLookupKey } from './entityIdentity'
import { getHomebrewVariantBases } from './fixedBonusEquipment'
import {
  getDeclaredFeatOptionGroups,
  homebrewClassOptionProgressions,
  homebrewFixedArmorGrants,
  homebrewFixedWeaponGrants,
  homebrewOptionProgressions,
  homebrewPrerequisites,
} from './homebrewChoiceRules'
import {
  homebrewCastingAddress,
  homebrewCastingFields,
  makeHomebrewCastingProof,
  readHomebrewCastingAddress,
} from './homebrewClassCasting'
import { homebrewCastingSchema } from './homebrewClassCastingSchema'
import {
  createHomebrewClassToolValidator,
  createHomebrewClassWeaponValidator,
  homebrewClassMulticlassing,
  homebrewClassProficiencies,
} from './homebrewClassProficiencies'
import { createHomebrewCreatureSchema } from './homebrewCreatureSchema'
import {
  createHomebrewFeatSpellValidator,
  getHomebrewFeatSpellDeclarations,
} from './homebrewFeatSpells'
import { getHomebrewOptionalChoiceId } from './homebrewOptionalChoices'
import { prepareHomebrewOriginCopies } from './homebrewOriginCopies'
import {
  createHomebrewBackgroundValidator,
  createHomebrewClassEquipmentValidator,
  createHomebrewWeaponReferenceValidator,
  homebrewBackgroundFields,
  homebrewClassEquipment,
  homebrewSpeciesFields,
} from './homebrewOrigins'
import { collectHomebrewReferences } from './homebrewReferences'
import reservedSourceIds from './homebrewReservedSources.json'
import { createHomebrewSpeciesSpellValidator, homebrewSpeciesSpells } from './homebrewSpeciesSpells'
import { prepareHomebrewSubclassCopy } from './homebrewSubclassCopies'
import {
  createHomebrewSubclassSpellParser,
  homebrewSubclassSpellBlocks,
  homebrewSubclassSpellList,
} from './homebrewSubclassSpells'
import { buildGameDataLookups } from './lookups'
import {
  getNativeHomebrewPreparationIssue,
  nativeHomebrewClassCastingFields,
  readNativeHomebrewClassCasting,
} from './nativeHomebrewClassCasting'
import { decodeOptionalDeclaration } from './optionalClassDeclarationStructure'
import {
  parseBackgrounds,
  parseCreatures,
  parseFeats,
  parseItems,
  parseOptionalFeatures,
} from './parsers/basic'
import { parseClassDocument } from './parsers/classes'
import { parsePsionics } from './parsers/psionics'
import { parseRaces } from './parsers/races'
import { asObject } from './parsers/shared'
import { parseSpells } from './parsers/spells'
import playtestSourceIds from './playtestSourceIds.json'
import { associatePrimaryItemTypes } from './primaryItemTypes'
import { isSourcePage } from './sourceCitation'
import { hasUniqueSpellRouteSource } from './spellRouteSources'
import { hasWarlockPatronSpellConfiguration } from './warlockPatronConfigurations'

// Supported projection of the 5etools brew schema at a088bfdb955c307a4e57c4280c0a8fb8ec79087a.
// Strict objects keep unknown mechanics out of the app's trusted parsed records.
const RESERVED_SOURCES = new Set([
  ...reservedSourceIds.map((id) => id.toUpperCase()),
  ...playtestSourceIds,
])
const identity = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^|\s](?:[^|\r\n]*[^|\s])?$/)
const playableName = identity.refine(
  (name) => !(normalizeKey(name) in Object.prototype),
  'This name is reserved by character grants.',
)
const prose = z
  .string()
  .min(1)
  .max(8192)
  .refine((value) => !value.includes('{#'), 'Entry references are unsupported.')
const page = z
  .custom<import('@/types/5etools').SourcePage>(
    isSourcePage,
    'Expected a non-negative page number or text citation.',
  )
  .optional()
const entryList = (entry: z.ZodType) => z.array(entry).min(1).max(32)
const tableText = z.union([prose, z.literal(''), z.number()])
const rollValue = z.number().int().nonnegative()
const tableCell = z.union([
  tableText,
  z.strictObject({ type: z.literal('cell'), entry: tableText }),
  z.strictObject({
    type: z.literal('cell'),
    roll: z.union([
      z.strictObject({ exact: rollValue, pad: z.boolean().optional() }),
      z
        .strictObject({ min: rollValue, max: rollValue, pad: z.boolean().optional() })
        .refine(({ min, max }) => min <= max),
    ]),
  }),
])
const table = z
  .strictObject({
    type: z.literal('table'),
    caption: z.union([prose, z.literal('')]).optional(),
    colLabels: z.array(prose).min(1).max(12),
    colStyles: z.array(z.string().max(128)).max(12).optional(),
    rows: z.array(z.array(tableCell).min(1).max(12)).min(1).max(32),
  })
  .refine(({ colLabels, rows }) => rows.every((row) => row.length === colLabels.length), {
    path: ['rows'],
    message: 'Every row must match the table columns.',
  })

// Bound nesting before validation and accept only shapes used by the shared entry renderer.
function createEntrySchema(leaf: z.ZodType, listItem?: z.ZodType, allowFeatureMarker = false) {
  let entry = leaf
  for (let depth = 0; depth < 3; depth += 1) {
    entry = z.union([
      leaf,
      z.discriminatedUnion('type', [
        z.strictObject({
          type: z.enum(['abilityDc', 'abilityAttackMod']),
          name: prose,
          source: identity.optional(),
          page,
          attributes: z.tuple([z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha'])]),
        }),
        z.strictObject({
          type: z.literal('entries'),
          page,
          name: prose.optional(),
          entries: entryList(entry),
          ...(allowFeatureMarker && {
            data: z.strictObject({ isFeature: z.boolean() }).optional(),
          }),
        }),
        z.strictObject({
          type: z.enum(['section', 'inset', 'insetReadaloud']),
          page,
          name: prose.optional(),
          entries: entryList(entry),
        }),
        z.strictObject({
          type: z.literal('list'),
          style: z.literal('list-hang-notitle').optional(),
          items: entryList(listItem ?? entry),
        }),
        z
          .strictObject({
            type: z.literal('item'),
            name: prose,
            entry: prose.optional(),
            entries: entryList(entry).optional(),
          })
          .refine((item) => Boolean(item.entry) !== Boolean(item.entries), {
            message: 'Provide one list-item body.',
          }),
        table,
      ]),
    ])
  }
  return entry
}
const entry = createEntrySchema(prose)
const entries = entryList(entry)
const creature = createHomebrewCreatureSchema({ identity, page, prose, entries })
const psionicTalent = z.strictObject({
  name: identity,
  source: identity,
  page,
  type: z.literal('T'),
  entries,
})
const originEntry = createEntrySchema(prose, undefined, true)
const originIdentity = {
  name: identity,
  source: identity,
  page,
  entries: entryList(originEntry),
  fluffEntries: entryList(originEntry).optional(),
}
const race = z.strictObject({
  ...originIdentity,
  ...homebrewSpeciesFields,
  sizeEntry: originEntry.optional(),
  additionalSpells: homebrewSpeciesSpells.optional(),
})
const subrace = z.strictObject({
  ...originIdentity,
  ...homebrewSpeciesFields,
  size: homebrewSpeciesFields.size.optional(),
  speed: homebrewSpeciesFields.speed.optional(),
  raceName: identity,
  raceSource: identity,
  sizeEntry: originEntry.optional(),
  additionalSpells: homebrewSpeciesSpells.optional(),
  overwrite: z
    .strictObject({
      ability: z.boolean().optional(),
      skillProficiencies: z.boolean().optional(),
    })
    .optional(),
})
const background = z.strictObject({ ...originIdentity, ...homebrewBackgroundFields })
const abilityNames = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const
const level = z.number().int().min(1).max(20)
const featAbilityAmount = z.number().int().min(1).max(30)
const fixedFeatAbility = featAbilityAmount.optional()
const featAbilityMaximum = z.number().int().min(20).max(30).optional()
const featAbility = z.union([
  z
    .strictObject({
      str: fixedFeatAbility,
      dex: fixedFeatAbility,
      con: fixedFeatAbility,
      int: fixedFeatAbility,
      wis: fixedFeatAbility,
      cha: fixedFeatAbility,
      max: featAbilityMaximum,
    })
    .refine((block) => abilityNames.some((key) => block[key] !== undefined)),
  z.strictObject({
    max: featAbilityMaximum,
    choose: z.strictObject({
      from: z
        .array(z.enum(abilityNames))
        .min(1)
        .max(6)
        .refine((choices) => new Set(choices).size === choices.length),
      count: z.literal(1).default(1),
      amount: featAbilityAmount.optional(),
    }),
  }),
])
const feat = z
  .strictObject({
    name: playableName,
    source: identity,
    page,
    entries,
    category: z.enum(['O', 'G', 'FS', 'EB']).optional(),
    prerequisite: homebrewPrerequisites,
    armorProficiencies: homebrewFixedArmorGrants,
    weaponProficiencies: homebrewFixedWeaponGrants,
    skillProficiencies: homebrewSpeciesFields.skillProficiencies,
    toolProficiencies: homebrewSpeciesFields.toolProficiencies,
    languageProficiencies: homebrewSpeciesFields.languageProficiencies,
    expertise: z.tuple([z.strictObject({ anyProficientSkill: z.literal(1) })]).optional(),
    optionalfeatureProgression: homebrewOptionProgressions,
    additionalSpells: z.array(z.custom<AdditionalSpellBlock>()).min(1).max(6).optional(),
    ability: z.array(featAbility).length(1).optional(),
    repeatable: z.boolean().optional(),
    resist: homebrewSpeciesFields.resist,
    immune: homebrewSpeciesFields.immune,
    conditionImmune: homebrewSpeciesFields.conditionImmune,
  })
  .refine(
    (row) =>
      !row.additionalSpells ||
      (JSON.stringify(row.additionalSpells).length <= 8192 &&
        getHomebrewFeatSpellDeclarations({ ...row, installedHomebrew: true }).length > 0),
    'Use a supported spell package with matching casting rules text; additional training choices and class-option grants are unsupported.',
  )
  .refine((row) => !row.ability || !row.repeatable)
  .refine(
    (row) =>
      (['skills', 'tools', 'languages'] as const).every((domain) => {
        const field = (
          {
            skills: 'skillProficiencies',
            tools: 'toolProficiencies',
            languages: 'languageProficiencies',
          } as const
        )[domain]
        const declarations = [...iterateProficiencyBlocks(toProficiencyBlocks(row[field]), domain)]
        return (
          declarations.filter((entry) => entry.kind !== 'fixed').length <= 1 &&
          declarations.every(
            (entry) =>
              entry.kind === 'fixed' ||
              (entry.kind === 'choose' && domain === 'skills') ||
              (entry.kind === 'generic-tool' && domain === 'tools') ||
              (entry.kind === 'any-standard' && !entry.standardOnly),
          )
        )
      }),
    'Use fixed proficiencies and one supported choice pool per proficiency type.',
  )
  .refine(
    (row) =>
      !row.optionalfeatureProgression ||
      getDeclaredFeatOptionGroups({ ...row, installedHomebrew: true }).length > 0,
    'Feat option grants require one fixed-count progression and one option type.',
  )
  .refine(
    (row) =>
      !row.repeatable ||
      (!row.armorProficiencies &&
        !row.weaponProficiencies &&
        !row.skillProficiencies &&
        !row.toolProficiencies &&
        !row.languageProficiencies &&
        !row.expertise &&
        !row.optionalfeatureProgression &&
        !row.additionalSpells),
    'Repeatable grants require a separate acquisition model.',
  )
const reprintReferences = z
  .array(
    z.union([
      z.string().min(1).max(256),
      z.strictObject({
        uid: z.string().min(1).max(256),
        tag: identity.optional(),
        edition: z.enum(['classic', 'one']).optional(),
      }),
    ]),
  )
  .max(32)
  .optional()
const classAnnotations = {
  otherSources: z
    .array(z.strictObject({ source: identity, page }))
    .max(32)
    .optional(),
  additionalSources: z
    .array(z.strictObject({ source: identity, page }))
    .max(32)
    .optional(),
  referenceSources: z.array(identity).max(32).optional(),
  reprintedAs: reprintReferences,
}
const classRow = z
  .strictObject({
    name: identity,
    source: identity,
    page,
    entries: entries.optional(),
    fluffEntries: entries.optional(),
    fluff: z.strictObject({ entries: entries.optional() }).optional(),
    alias: z.array(identity).max(32).optional(),
    ...classAnnotations,
    edition: z.enum(['classic', 'one']).optional(),
    hd: z.strictObject({
      number: z.literal(1),
      faces: z.union([z.literal(6), z.literal(8), z.literal(10), z.literal(12)]),
    }),
    proficiency: z
      .array(z.enum(abilityNames))
      .max(6)
      .refine(
        (abilities) => new Set(abilities).size === abilities.length,
        'Choose distinct saving throw proficiencies.',
      )
      .optional(),
    primaryAbility: z
      .array(
        z
          .partialRecord(z.enum(abilityNames), z.literal(true))
          .refine((group) => Object.keys(group).length > 0),
      )
      .min(1)
      .max(6)
      .optional(),
    startingProficiencies: homebrewClassProficiencies.optional(),
    multiclassing: homebrewClassMulticlassing.optional(),
    subclassTitle: identity.optional(),
    classTableGroups: z
      .array(
        z
          .strictObject({
            title: prose.optional(),
            colLabels: z.array(prose).min(1).max(12),
            colStyles: z.array(z.string().max(128)).max(12).optional(),
            rows: z.array(z.array(tableText).min(1).max(12)).length(20).optional(),
            rowsSpellProgression: z
              .array(z.array(z.number().int().min(0).max(40)).min(1).max(9))
              .length(20)
              .optional(),
          })
          .refine(
            ({ colLabels, rows, rowsSpellProgression }) =>
              Boolean(rows) !== Boolean(rowsSpellProgression) &&
              (rows ?? rowsSpellProgression ?? []).every((row) => row.length === colLabels.length),
          ),
      )
      .max(12)
      .optional(),
    startingEquipment: homebrewClassEquipment.optional(),
    homebrewCasting: homebrewCastingSchema.optional(),
    ...nativeHomebrewClassCastingFields,
    optionalfeatureProgression: homebrewClassOptionProgressions,
    classFeatures: z
      .array(
        z.union([
          z.string().max(1024),
          z.strictObject({
            classFeature: z.string().max(1024),
            gainSubclassFeature: z.boolean().optional(),
            gainSubclassFeatureHasContent: z.boolean().optional(),
            tableDisplayName: prose.optional(),
          }),
        ]),
      )
      .min(1)
      .max(MAX_HOMEBREW_CLASS_FEATURES),
  })
  .superRefine((row, context) => {
    const { issue } = readNativeHomebrewClassCasting(row)
    if (issue) context.addIssue({ code: 'custom', path: ['spellcastingAbility'], message: issue })
    if (
      !row.homebrewCasting &&
      row.classTableGroups?.some((group) => group.rowsSpellProgression) &&
      !readNativeHomebrewClassCasting(row).casting
    )
      context.addIssue({
        code: 'custom',
        path: ['classTableGroups'],
        message: 'A spell-slot table requires a supported casting declaration.',
      })
  })

const classFeature = z.strictObject({
  ...classAnnotations,
  header: z.number().int().min(0).max(4).optional(),
  name: identity,
  source: identity,
  className: identity,
  classSource: identity,
  level: z.number().int().min(1).max(20),
  page,
  entries: entryList(
    createEntrySchema(
      prose.refine((value) => value.trim().length > 0, 'Enter feature rules text.'),
    ),
  ),
})

const subclass = z.strictObject({
  ...classAnnotations,
  entries: entries.optional(),
  fluffEntries: entries.optional(),
  fluff: z.strictObject({ entries: entries.optional() }).optional(),
  name: identity,
  shortName: identity,
  source: identity,
  className: identity,
  classSource: identity,
  page,
  edition: z.enum(['classic', 'one']).optional(),
  subclassFeatures: z.array(z.string().max(1024)).min(1).max(32),
  additionalSpells: homebrewSubclassSpellBlocks.optional(),
  subclassSpells: homebrewSubclassSpellList.optional(),
  optionalfeatureProgression: homebrewClassOptionProgressions,
})
const subclassOwner = subclass.pick({
  name: true,
  shortName: true,
  source: true,
  className: true,
  classSource: true,
})
const subclassCopy = subclassOwner.extend({
  _copy: subclassOwner.extend({
    _preserve: z
      .strictObject({ page: z.literal(true).optional(), hasFluff: z.literal(true).optional() })
      .optional(),
  }),
})
const subclassFeature = z.strictObject({
  ...classAnnotations,
  name: identity,
  source: identity,
  className: identity,
  classSource: identity,
  subclassShortName: identity,
  subclassSource: identity,
  level,
  page,
  header: z.number().int().min(0).max(4).optional(),
  entries: entryList(
    createEntrySchema(
      z.union([
        prose,
        z.strictObject({
          type: z.literal('refSubclassFeature'),
          subclassFeature: z.string().max(1024),
        }),
      ]),
      entry,
    ),
  ),
})
const exactReference = z.strictObject({ name: identity, source: identity })
const optionalFeature = exactReference.extend({
  name: playableName,
  page,
  entries,
  featureType: z
    .array(identity)
    .min(1)
    .max(16)
    .refine((rows) => new Set(rows).size === rows.length),
  additionalSpells: z.array(z.custom<AdditionalSpellBlock>()).length(1).optional(),
  consumes: z
    .strictObject({
      name: z.literal('Superiority Die'),
      amount: z.literal(1).optional(),
    })
    .optional(),
  prerequisite: homebrewPrerequisites,
})
const measuredDistance = z.strictObject({
  type: z.enum(['feet', 'yards', 'miles']),
  amount: z.number().int().positive(),
})
const source = z.strictObject({
  json: identity.regex(/^[-a-zA-Z0-9&+!](?:[-a-zA-Z0-9&+! ]*[-a-zA-Z0-9&+!])?$/),
  full: identity,
  abbreviation: identity,
  version: identity,
  ...homebrewSourceCreditSchema.shape,
  color: z
    .string()
    .regex(/^(?:[a-f0-9]{3}|[a-f0-9]{6})$/i)
    .optional(),
  colorNight: z
    .string()
    .regex(/^(?:[a-f0-9]{3}|[a-f0-9]{6})$/i)
    .optional(),
  targetSchema: z.string().min(1).max(64).optional(),
})

const tags = <T extends readonly [string, ...string[]]>(values: T) =>
  z.array(z.enum(values)).max(32).optional()
const upstreamTags = z
  .array(z.string().regex(/^[A-Z][A-Z0-9]{0,7}$/))
  .max(32)
  .optional()
const dice = z.string().regex(/^[1-9]\d{0,3}d[1-9]\d{0,3}$/)
const spellDamageTags = tags([
  'acid',
  'bludgeoning',
  'cold',
  'fire',
  'force',
  'lightning',
  'necrotic',
  'piercing',
  'poison',
  'psychic',
  'radiant',
  'slashing',
  'thunder',
])
const spellConditionTags = z.array(identity).max(32).optional()
const spell = z.strictObject({
  ...exactReference.shape,
  name: playableName,
  page,
  level: z.number().int().min(0).max(9),
  school: z.enum(Object.keys(SP_SCHOOL_ABV_TO_FULL)),
  subschools: z
    .array(identity)
    .min(1)
    .max(32)
    .refine((values) => new Set(values).size === values.length)
    .optional(),
  time: z
    .array(
      z.strictObject({
        number: z.number().int().positive(),
        unit: z.enum(['action', 'bonus', 'reaction', 'round', 'minute', 'hour']),
        condition: prose.optional(),
      }),
    )
    .min(1)
    .max(1),
  range: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('special') }),
    z.strictObject({
      type: z.literal('point'),
      distance: z.union([
        z.strictObject({ type: z.enum(['self', 'touch', 'sight', 'unlimited', 'plane']) }),
        measuredDistance,
      ]),
    }),
    z.strictObject({
      type: z.enum([
        'line',
        'cone',
        'emanation',
        'radius',
        'sphere',
        'hemisphere',
        'cylinder',
        'cube',
      ]),
      distance: measuredDistance,
    }),
  ]),
  duration: z
    .array(
      z.discriminatedUnion('type', [
        z.strictObject({ type: z.literal('instant') }),
        z.strictObject({ type: z.literal('special') }),
        z.strictObject({
          type: z.literal('permanent'),
          ends: z
            .array(z.enum(['dispel', 'trigger', 'discharge']))
            .min(1)
            .max(3)
            .optional(),
        }),
        z.strictObject({
          type: z.literal('timed'),
          concentration: z.boolean().optional(),
          duration: z.strictObject({
            type: z.enum(['turn', 'round', 'minute', 'hour', 'day', 'week']),
            amount: z.number().int().positive(),
            upTo: z.boolean().optional(),
          }),
        }),
      ]),
    )
    .min(1)
    .max(1),
  components: z
    .strictObject({
      v: z.boolean().optional(),
      s: z.boolean().optional(),
      m: z
        .union([
          z.boolean(),
          prose,
          z.strictObject({
            text: prose,
            cost: z.number().int().positive().optional(),
            consume: z.union([z.boolean(), z.literal('optional')]).optional(),
          }),
        ])
        .optional(),
    })
    .optional(),
  meta: z.strictObject({ ritual: z.boolean().optional() }).optional(),
  damageInflict: spellDamageTags,
  damageResist: spellDamageTags,
  damageImmune: spellDamageTags,
  damageVulnerable: spellDamageTags,
  conditionInflict: spellConditionTags,
  conditionImmune: spellConditionTags,
  savingThrow: tags([
    'strength',
    'dexterity',
    'constitution',
    'intelligence',
    'wisdom',
    'charisma',
  ]),
  spellAttack: tags(['M', 'R', 'O']),
  areaTags: upstreamTags,
  miscTags: upstreamTags,
  affectsCreatureType: tags([
    'aberration',
    'beast',
    'celestial',
    'construct',
    'dragon',
    'elemental',
    'fey',
    'fiend',
    'giant',
    'humanoid',
    'monstrosity',
    'ooze',
    'plant',
    'undead',
  ]),
  entries,
  fluff: z.strictObject({ entries }).optional(),
  scalingLevelDice: z
    .strictObject({
      label: identity,
      scaling: z.strictObject({ 1: dice, 5: dice, 11: dice, 17: dice }),
    })
    .optional(),
  entriesHigherLevel: z.array(entry).max(4).optional(),
  abilityCheck: tags([
    'strength',
    'dexterity',
    'constitution',
    'intelligence',
    'wisdom',
    'charisma',
  ]),
  classes: z
    .strictObject({
      fromClassList: z
        .array(exactReference.extend({ definedInSource: identity.optional() }))
        .max(MAX_HOMEBREW_SPELL_CLASSES)
        .optional(),
      fromClassListVariant: z
        .array(exactReference.extend({ definedInSource: identity.optional() }))
        .max(MAX_HOMEBREW_SPELL_CLASSES)
        .optional(),
      fromSubclass: z
        .array(
          z.strictObject({
            class: exactReference,
            subclass: exactReference.extend({ shortName: identity.optional() }),
          }),
        )
        .max(32)
        .optional(),
    })
    .optional(),
  feats: z.array(exactReference).max(256).optional(),
  backgrounds: z.array(exactReference).max(256).optional(),
  races: z
    .array(
      exactReference.extend({ baseName: identity.optional(), baseSource: identity.optional() }),
    )
    .max(256)
    .optional(),
  optionalfeatures: z
    .array(exactReference.extend({ featureType: z.array(identity).max(32).optional() }))
    .max(256)
    .optional(),
})

export const homebrewWeaponTypes = ['M', 'R', 'M|PHB', 'R|PHB', 'M|XPHB', 'R|XPHB'] as const
export const homebrewArmorTypes = [
  'LA',
  'MA',
  'HA',
  'S',
  'LA|PHB',
  'MA|PHB',
  'HA|PHB',
  'S|PHB',
  'LA|XPHB',
  'MA|XPHB',
  'HA|XPHB',
  'S|XPHB',
] as const
export const MAX_HOMEBREW_WEAPON_PROPERTIES = 12
export const homebrewWeaponProperty = /^[A-Z][A-Z0-9]?(?:\|X?PHB)?$/
const fixedItemBonus = z.union([
  z.number().int().min(-10).max(10),
  z.string().regex(/^[+-](?:[1-9]|10)$/),
])
const weaponRange = z
  .string()
  .regex(/^[1-9]\d{0,3}\/[1-9]\d{0,3}$/)
  .refine((range) => {
    const [normal, long] = range.split('/').map(Number)
    return long >= normal
  })
const itemChargeValue = z.union(
  [
    z.number().int().positive(),
    z.string().regex(/^[1-9]\d{0,9}$/),
    z.string().regex(/^\{@dice (?:[1-9]\d{0,3})?d[1-9]\d{0,3}(?: *[+-] *\d{1,4})?\}$/i),
  ],
  { error: 'Enter a positive number or dice roll, such as 1d6 + 1.' },
)
const item = z
  .strictObject({
    ...exactReference.shape,
    name: playableName,
    page,
    type: z
      .enum([
        'G',
        'G|PHB',
        'G|XPHB',
        'A',
        'A|PHB',
        'A|XPHB',
        'P',
        'P|PHB',
        'P|XPHB',
        'RD|DMG',
        'RD|XDMG',
        'RG|DMG',
        'RG|XDMG',
        'SC|DMG',
        'SC|XPHB',
        'WD|DMG',
        'WD|XDMG',
        ...homebrewWeaponTypes,
        ...homebrewArmorTypes,
      ])
      .optional(),
    wondrous: z.boolean().optional(),
    rarity: z.enum([
      'none',
      'common',
      'uncommon',
      'rare',
      'very rare',
      'legendary',
      'artifact',
      'unknown',
      'unknown (magic)',
      'varies',
    ]),
    weight: z.number().nonnegative().optional(),
    value: z.number().nonnegative().nullable().optional(),
    reqAttune: z.union([z.boolean(), prose]).optional(),
    charges: itemChargeValue.optional(),
    recharge: z.enum(Object.keys(homebrewItemRechargeLabels)).optional(),
    rechargeAmount: itemChargeValue.optional(),
    tier: z.enum(['minor', 'major']).optional(),
    weapon: z.literal(true).optional(),
    armor: z.literal(true).optional(),
    weaponCategory: z.enum(['simple', 'martial']).optional(),
    dmg1: dice.optional(),
    dmg2: dice.optional(),
    dmgType: z.enum(Object.keys(DAMAGE_TYPE_LABELS)).optional(),
    property: z
      .array(z.string().regex(homebrewWeaponProperty))
      .max(MAX_HOMEBREW_WEAPON_PROPERTIES)
      .optional(),
    range: weaponRange.optional(),
    ac: z.number().int().min(1).max(30).optional(),
    bonusAc: fixedItemBonus.optional(),
    bonusWeapon: fixedItemBonus.optional(),
    bonusWeaponAttack: fixedItemBonus.optional(),
    bonusWeaponDamage: fixedItemBonus.optional(),
    bonusSpellAttack: fixedItemBonus.optional(),
    bonusSpellSaveDc: fixedItemBonus.optional(),
    bonusSavingThrow: fixedItemBonus.optional(),
    bonusAbilityCheck: fixedItemBonus.optional(),
    resist: homebrewSpeciesFields.resist,
    immune: homebrewSpeciesFields.immune,
    conditionImmune: homebrewSpeciesFields.conditionImmune,
    entries: entries.optional(),
  })
  .refine(({ type, wondrous }) => type || wondrous === true, {
    path: ['type'],
    message: 'Declare a supported item type or mark the item as wondrous.',
  })
  .refine(
    ({ type, bonusAc }) =>
      bonusAc === undefined || homebrewArmorTypes.some((value) => value === type),
    {
      path: ['bonusAc'],
      message: 'Only equipment with a body armor or shield slot can grant this intrinsic bonus.',
    },
  )
  .refine(
    (row) => {
      const type = row.type?.split('|')[0]
      const weapon = type === 'M' || type === 'R'
      const armor = type === 'LA' || type === 'MA' || type === 'HA' || type === 'S'
      if (weapon) {
        const properties = (row.property ?? []).map((reference) => reference.split('|')[0])
        return (
          !!(row.weaponCategory && row.dmg1 && row.dmgType) &&
          !row.armor &&
          row.ac === undefined &&
          Boolean(row.dmg2) === properties.includes('V') &&
          Boolean(row.range) === (type === 'R' || properties.includes('T')) &&
          !(
            row.bonusWeapon !== undefined &&
            (row.bonusWeaponAttack !== undefined || row.bonusWeaponDamage !== undefined)
          )
        )
      }
      if (
        [
          row.weapon,
          row.weaponCategory,
          row.dmg1,
          row.dmg2,
          row.dmgType,
          row.property,
          row.range,
          row.bonusWeapon,
          row.bonusWeaponAttack,
          row.bonusWeaponDamage,
        ].some((value) => value !== undefined)
      )
        return false
      if (armor) return row.ac !== undefined && (type === 'S' ? row.ac <= 5 : row.ac >= 10)
      return !row.armor && row.ac === undefined
    },
    {
      path: ['type'],
      message:
        'Use complete weapon damage and range or a numeric armor class, with intrinsic bonuses for that item type.',
    },
  )
const variantInherits = z
  .strictObject({
    source: identity,
    rarity: z.enum(['common', 'uncommon', 'rare', 'very rare', 'legendary', 'artifact']),
    namePrefix: z.string().max(64).optional(),
    nameSuffix: z.string().max(64).optional(),
    reqAttune: z.boolean().optional(),
    bonusAc: fixedItemBonus.optional(),
    bonusWeapon: fixedItemBonus.optional(),
    charges: itemChargeValue.optional(),
    recharge: z.enum(Object.keys(homebrewItemRechargeLabels)).optional(),
    rechargeAmount: itemChargeValue.optional(),
    entries,
  })
  .refine((row) => !!(row.namePrefix?.trim() || row.nameSuffix?.trim()), {
    path: ['nameSuffix'],
    message: 'Enter a name prefix or suffix for the generated items.',
  })
const magicvariant = z.strictObject({
  name: identity,
  source: identity.optional(),
  type: z.enum(['GV', 'GV|DMG', 'GV|XDMG']).optional(),
  edition: z.enum(['classic', 'one']).optional(),
  requires: z.array(exactReference).min(1).max(64),
  inherits: variantInherits,
})

const playableSpell = spell.refine(
  ({ level, scalingLevelDice }) => !scalingLevelDice || level === 0,
  {
    path: ['scalingLevelDice'],
    message: 'Character-level dice scaling is supported for cantrips.',
  },
)

const document = z
  .strictObject({
    $schema: z.string().max(2048).optional(),
    _meta: z.strictObject({
      sources: z.array(source).min(1).max(MAX_HOMEBREW_PACK_SOURCES),
      edition: z.enum(['classic', 'one']),
      dateAdded: z.number().int().nonnegative(),
      dateLastModified: z.number().int().nonnegative(),
      _dateLastModifiedHash: z.string().length(10).optional(),
      status: z.enum(['ready', 'wip', 'deprecated']).optional(),
    }),
    spell: z.array(playableSpell).min(1).max(MAX_HOMEBREW_DOCUMENT_ROWS).optional(),
    item: z.array(item).min(1).max(MAX_HOMEBREW_DOCUMENT_ROWS).optional(),
  })
  .refine((pack) => pack.spell || pack.item, 'Add at least one supported spell or item.')

export interface PackIssue {
  kind: 'invalid' | 'unsupported' | 'conflict' | 'missing'
  path: string
  message: string
}

export function getHomebrewSpellPreviewTiming(row: Record<string, unknown>) {
  const first = (value: unknown) => (Array.isArray(value) ? value.slice(0, 1) : undefined)
  return {
    time: spell.shape.time.safeParse(first(row.time)).data,
    range: spell.shape.range.safeParse(row.range).data,
    duration: spell.shape.duration.safeParse(first(row.duration)).data,
  }
}

/** Preview shape validation does not approve an entry for character use. */
export function hasHomebrewPreviewShape(
  family: 'spell' | 'item' | 'psionic',
  row: unknown,
): boolean {
  return { spell: playableSpell, item, psionic: psionicTalent }[family].safeParse(row).success
}

export function getHomebrewRowIssues(
  family:
    | 'spell'
    | 'item'
    | 'feat'
    | 'background'
    | 'race'
    | 'class'
    | 'subclass'
    | 'subrace'
    | 'optionalfeature'
    | 'magicvariant'
    | 'monster'
    | 'psionic',
  index: number,
  rows: readonly unknown[],
): PackIssue[] {
  const row =
    family === 'background' || family === 'race' || family === 'subrace'
      ? originBody(rows[index])
      : family === 'monster' || family === 'psionic'
        ? asObject(rows[index])
        : directOptionBody(rows[index])
  const rowKey = family === 'subclass' ? subclassRowKey : namedRowKey
  const key = rowKey(row)
  if (key && rows.some((value, other) => other !== index && rowKey(asObject(value)) === key)) {
    return [
      {
        kind: 'conflict',
        path: `${family}.${index}.name`,
        message: 'This name and source are already used by another entry in the pack.',
      },
    ]
  }
  const schema = {
    spell: playableSpell,
    item,
    feat,
    background,
    race,
    class: classRow,
    subclass,
    subrace,
    optionalfeature: optionalFeature,
    magicvariant,
    monster: creature,
    psionic: psionicTalent,
  }[family]
  const parsed = schema.safeParse(row)
  if (!parsed.success) {
    return parsed.error.issues.map(({ path, message }) => ({
      kind: 'invalid',
      path: [family, index, ...path].join('.'),
      message,
    }))
  }
  return [
    {
      kind: 'unsupported',
      path: `${family}.${index}`,
      message: 'This entry did not pass playable import. Check its source and pack dependencies.',
    },
  ]
}

export function getHomebrewSubclassFeatureRowIssues(
  row: Record<string, unknown>,
  subclassIndex: number,
  position: number,
): PackIssue[] {
  const result = subclassFeature.safeParse(directOptionBody(row))
  if (result.success) return []
  return result.error.issues.map(({ path, message }) => ({
    kind: 'invalid',
    path: ['subclass', subclassIndex, 'features', position, ...path].join('.'),
    message,
  }))
}

type PackPreview =
  | { ok: false; issues: PackIssue[] }
  | {
      ok: true
      data: GameData
      metadata: z.infer<typeof document>['_meta']
      counts: {
        spells: number
        items: number
        feats?: number
        classes?: number
        subclasses?: number
        species?: number
        subspecies?: number
        backgrounds?: number
        optionalFeatures?: number
        creatures?: number
        psionics?: number
      }
      partial?: {
        selection: HomebrewSelection
        references: NonNullable<GameData['homebrewReferences']>
        skipped: number
        skippedBookChapters: number
        unresolved: PackIssue[]
        additionalOptions?: {
          name: string
          source: string
          kind:
            | 'Feat'
            | 'Class'
            | 'Subclass'
            | 'Species'
            | 'Subspecies'
            | 'Background'
            | 'Maneuver'
            | 'Invocation'
            | 'Class option'
            | 'Creature'
            | 'Psionic talent'
          id: string
          requiredSources?: string[]
        }[]
      }
    }

const sourceKey = (value: string) => value.trim().toUpperCase()
const nameKey = (value: string) => value.trim().toLowerCase()
const entityKey = (name: string, sourceId: string) =>
  getEntityLookupKey(nameKey(name), sourceKey(sourceId))
const exactClassKey = (name: string, sourceId: string) =>
  getEntityLookupKey(nameKey(name), nameKey(sourceId))

function collectCatalogSourceIds(data: GameData) {
  const ids = new Set(data.sources.map(({ abbreviation }) => sourceKey(abbreviation)))
  const collections = [
    ...Object.values(data).filter(Array.isArray),
    data.races.flatMap(({ subraces }) => subraces ?? []),
    data.classes.flatMap(({ subclasses }) => subclasses ?? []),
  ]
  for (const rows of collections) {
    for (const row of rows) {
      const { source } = asObject(row)
      if (typeof source === 'string') ids.add(sourceKey(source))
    }
  }
  return ids
}

function projectHomebrewPack(
  raw: string,
  base: GameData,
  occupiedSources: ReadonlySet<string>,
  mixed?: true | HomebrewSelection,
): PackPreview {
  if (!isHomebrewDocumentWithinLimit(raw)) {
    return {
      ok: false,
      issues: [
        { kind: 'invalid', path: '', message: `Pack exceeds ${MAX_HOMEBREW_PACK_MIB} MiB.` },
      ],
    }
  }
  let input: unknown
  try {
    input = JSON.parse(raw)
  } catch {
    return {
      ok: false,
      issues: [{ kind: 'invalid', path: '', message: 'Expected a valid JSON document.' }],
    }
  }
  if (mixed === true) {
    const strict = projectStrictHomebrew(input, base, occupiedSources)
    return strict.ok
      ? strict
      : projectMixedHomebrew(input, base, occupiedSources, undefined, strict.issues)
  }
  return mixed
    ? projectMixedHomebrew(input, base, occupiedSources, mixed)
    : projectStrictHomebrew(input, base, occupiedSources)
}

function projectStrictHomebrew(
  input: unknown,
  base: GameData,
  occupiedSources: ReadonlySet<string>,
): PackPreview {
  const parsed = document.safeParse(input)
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues
        .flatMap<PackIssue>((issue) => {
          if (issue.code === 'unrecognized_keys') {
            return issue.keys.map((key) => ({
              kind: 'unsupported',
              path: [...issue.path, key].join('.'),
              message: 'This field is outside the supported homebrew format.',
            }))
          }
          return [{ kind: 'invalid', path: issue.path.join('.'), message: issue.message }]
        })
        .slice(0, 32),
    }
  }

  const result = projectPlayableHomebrew(parsed.data, base, occupiedSources)
  return result.ok ? result : { ...result, issues: result.issues.slice(0, 32) }
}

function projectPlayableHomebrew(
  pack: z.infer<typeof document>,
  base: GameData,
  occupiedSources: ReadonlySet<string>,
  usedSourcesOnly = false,
): PackPreview {
  const issues: PackIssue[] = []
  const sources = new Map<string, string>()
  const sourceBooks = new Map(base.sources.map((book) => [sourceKey(book.abbreviation), book]))
  for (const [index, book] of pack._meta.sources.entries()) {
    const key = sourceKey(book.json)
    if (
      /^X?UA/.test(key) ||
      RESERVED_SOURCES.has(key) ||
      occupiedSources.has(key) ||
      sources.has(key)
    ) {
      issues.push({
        kind: 'conflict',
        path: `_meta.sources.${index}.json`,
        message: `Source ${book.json} is reserved or already in use.`,
      })
    }
    sources.set(key, book.json)
  }

  for (const family of ['spell', 'item'] as const) {
    const seen = new Set<string>()
    for (const [index, row] of (pack[family] ?? []).entries()) {
      const declared = sources.get(sourceKey(row.source))
      if (!declared) {
        issues.push({
          kind: 'missing',
          path: `${family}.${index}.source`,
          message: `Source ${row.source} is not declared in this pack.`,
        })
      } else if (
        sourceKey(declared).toLowerCase() !== nameKey(declared) ||
        nameKey(row.source) !== nameKey(declared)
      ) {
        issues.push({
          kind: 'unsupported',
          path: `${family}.${index}.source`,
          message: `Source ${row.source} cannot be matched exactly in character sources.`,
        })
      }
      const key = entityKey(row.name, row.source)
      if (seen.has(key)) {
        issues.push({
          kind: 'conflict',
          path: `${family}.${index}.name`,
          message: `${row.name} is already declared for ${row.source}.`,
        })
      }
      seen.add(key)
    }
  }

  const classes = new Map<string, GameData['classes']>()
  for (const owner of base.classes) {
    const key = exactClassKey(owner.name, owner.source)
    const owners = classes.get(key) ?? []
    owners.push(owner)
    classes.set(key, owners)
  }
  const edition = pack._meta.edition === 'one' ? '2024' : '2014'
  const compatible = (source: string) =>
    getSourceCompatibility(sourceBooks.get(sourceKey(source)) ?? source, edition).compatible
  for (const [index, row] of (pack.spell ?? []).entries()) {
    const routes = new Set<string>()
    for (const channel of ['fromClassList', 'fromClassListVariant'] as const) {
      for (const [routeIndex, route] of (row.classes?.[channel] ?? []).entries()) {
        const key = exactClassKey(route.name, route.source)
        const routeKey = JSON.stringify([
          channel,
          key,
          route.definedInSource?.trim().toLowerCase() ?? null,
        ])
        const path = `spell.${index}.classes.${channel}.${routeIndex}`
        const owners = classes.get(key)
        if (!owners?.length) {
          issues.push({
            kind: 'missing',
            path,
            message: `Class ${route.name} (${route.source}) is unavailable.`,
          })
        } else if (
          owners.length !== 1 ||
          owners[0].sourceIdentityConflict ||
          routes.has(routeKey)
        ) {
          issues.push({
            kind: 'conflict',
            path,
            message: `Class ${route.name} (${route.source}) is ambiguous or declared twice.`,
          })
        } else if (!compatible(route.source)) {
          issues.push({
            kind: 'unsupported',
            path,
            message: `Class ${route.name} (${route.source}) is incompatible with the pack's rules edition.`,
          })
        }
        if (
          route.definedInSource &&
          !sourceBooks.has(sourceKey(route.definedInSource)) &&
          !sources.has(sourceKey(route.definedInSource))
        ) {
          issues.push({
            kind: 'missing',
            path,
            message: `Defining source ${route.definedInSource} is unavailable.`,
          })
        } else if (route.definedInSource && !compatible(route.definedInSource)) {
          issues.push({
            kind: 'unsupported',
            path,
            message: `Defining source ${route.definedInSource} is incompatible with the pack's rules edition.`,
          })
        }
        routes.add(routeKey)
      }
    }
    for (const [routeIndex, route] of (row.classes?.fromSubclass ?? []).entries()) {
      const parentKey = exactClassKey(route.class.name, route.class.source)
      const owners = classes.get(parentKey) ?? []
      const { name, source, shortName } = route.subclass
      const path = `spell.${index}.classes.fromSubclass.${routeIndex}`
      const candidates = owners
        .flatMap(({ subclasses }) => subclasses ?? [])
        .filter((candidate) => {
          const candidateShortName =
            typeof candidate.shortName === 'string' ? candidate.shortName : candidate.name
          return (
            typeof candidate.name === 'string' &&
            typeof candidate.source === 'string' &&
            typeof candidate.className === 'string' &&
            typeof candidate.classSource === 'string' &&
            exactClassKey(candidate.className, candidate.classSource) === parentKey &&
            nameKey(candidate.source) === nameKey(source) &&
            [candidate.name, candidateShortName].some(
              (label) => nameKey(label) === nameKey(name),
            ) &&
            (shortName === undefined || nameKey(candidateShortName) === nameKey(shortName))
          )
        })
      const [candidate] = candidates
      const label = `Subclass ${name} (${source}) on ${route.class.name} (${route.class.source})`
      if (
        owners.length > 1 ||
        owners[0]?.sourceIdentityConflict ||
        candidates.length > 1 ||
        candidate?.sourceIdentityConflict
      ) {
        issues.push({ kind: 'conflict', path, message: `${label} is ambiguous.` })
        continue
      }
      if (!candidate) {
        issues.push({ kind: 'missing', path, message: `${label} is unavailable.` })
        continue
      }
      if (
        sourceBooks.get(sourceKey(candidate.source))?.group === 'homebrew' &&
        !sources.has(sourceKey(candidate.source))
      ) {
        issues.push({
          kind: 'unsupported',
          path,
          message: `${label} must be declared in this pack to grant its spells.`,
        })
        continue
      }
      const candidateShortName =
        typeof candidate.shortName === 'string' ? candidate.shortName : candidate.name
      const key = `${parentKey}|${entityKey(candidateShortName, candidate.source)}`
      if (routes.has(key)) {
        issues.push({ kind: 'conflict', path, message: `${label} is declared twice.` })
      } else if (!compatible(route.class.source) || !compatible(candidate.source)) {
        issues.push({
          kind: 'unsupported',
          path,
          message: `${label} is incompatible with the pack's rules edition.`,
        })
      } else if (getDeclaredSubclassSelectionLevel(owners[0].classFeatureRefs) === undefined) {
        issues.push({
          kind: 'missing',
          path,
          message: `${label} has no verified subclass selection level.`,
        })
      } else if (
        isCircleOfTheLand(route.class.name, route.class.source, candidate.name, candidate.source) ||
        hasWarlockPatronSpellConfiguration({
          ...route.class,
          subclass: candidate.name,
          subclassSource: candidate.source,
        })
      ) {
        issues.push({
          kind: 'unsupported',
          path,
          message: `${label} uses a configurable spell list.`,
        })
      }
      routes.add(key)
    }
  }

  if (issues.length) return { ok: false, issues }

  const withCanonicalSource = <T extends { source: string }>(row: T) => ({
    ...row,
    source: sources.get(sourceKey(row.source)) ?? row.source,
  })
  const spells = parseSpells(
    { spell: pack.spell?.map(withCanonicalSource) },
    {
      origin: `${HOMEBREW_SPELL_ORIGIN_PREFIX}${[...sources.values()].map((id) => id.toLowerCase()).join('|')}`,
    },
  ) as GameData['spells']
  const checkedItems = associatePrimaryItemTypes(
    parseItems({
      item: pack.item?.map(({ value, ...row }) => ({
        ...withCanonicalSource(row),
        ...(value != null && { value }),
      })),
    }) as GameData['items'],
    base.itemTypes,
    base.itemEntries ?? [],
  )
  for (const [index, row] of checkedItems.entries()) {
    if (!row.type && row.wondrous) continue
    if (!row.primaryItemTypeText || row.primaryItemTypeText.diagnostics?.length) {
      issues.push({
        kind: row.primaryItemTypeText ? 'conflict' : 'missing',
        path: `item.${index}.type`,
        message: `Item type ${row.type} must resolve to one usable definition.`,
      })
    }
  }
  const properties = new Map<string, { sourceIdentityConflict?: unknown }[]>()
  if (pack.item?.some((row) => row.property?.length)) {
    for (const value of base.itemProperties) {
      const property = asObject(value)
      if (
        typeof property.abbreviation !== 'string' ||
        (property.source !== undefined && typeof property.source !== 'string')
      )
        continue
      const key = entityKey(property.abbreviation, property.source?.trim() || 'PHB')
      const matches = properties.get(key) ?? []
      matches.push(property)
      properties.set(key, matches)
    }
  }
  for (const [index, row] of (pack.item ?? []).entries()) {
    const seen = new Set<string>()
    for (const reference of row.property ?? []) {
      const [abbreviation, source = 'PHB'] = reference.split('|')
      const key = entityKey(abbreviation, source)
      const matches = properties.get(key) ?? []
      if (seen.has(abbreviation) || matches.length !== 1 || matches[0].sourceIdentityConflict) {
        issues.push({
          kind: 'conflict',
          path: `item.${index}.property`,
          message: `Weapon property ${reference} must resolve to one usable definition.`,
        })
        break
      }
      seen.add(abbreviation)
    }
  }
  if (issues.length) return { ok: false, issues }
  const items = checkedItems.map((row) => ({ ...row, installedHomebrew: true as const }))
  const data: GameData = {
    ...base,
    spells: [...base.spells, ...spells],
    items: [...base.items, ...items],
    sources: [
      ...base.sources,
      ...pack._meta.sources
        .filter(
          (book) =>
            !usedSourcesOnly ||
            spells.some((row) => row.source === book.json) ||
            items.some((row) => row.source === book.json),
        )
        .map((book) => ({
          abbreviation: book.json.toUpperCase(),
          name: book.full,
          group: 'homebrew',
          hasCharacterOptions: true,
          ...(pack._meta.edition === 'one' && { minimumRuleset: '2024' as const }),
        })),
    ],
  }
  return {
    ok: true,
    data,
    metadata: pack._meta,
    counts: { spells: spells.length, items: items.length },
  }
}

const mixedMetadata = z.object({
  sources: z
    .array(
      z.object({
        json: identity
          .regex(/^[-\p{L}\p{M}\p{N}_&+! .':,()/]+$/u)
          .refine(
            (id) => sourceKey(id).length <= 128,
            'Source ID is too long after normalization.',
          ),
        full: identity,
        abbreviation: identity.optional(),
        version: z.preprocess(
          (value) =>
            (typeof value === 'string' || typeof value === 'number') && String(value).trim()
              ? String(value).trim()
              : 'Unspecified',
          identity,
        ),
      }),
    )
    .min(1)
    .max(MAX_HOMEBREW_PACK_SOURCES),
  edition: z.enum(['classic', 'one']),
  dateAdded: z.number().int().nonnegative().default(0),
  dateLastModified: z.number().int().nonnegative().default(0),
})
const playableMetadataKeys = new Set(Object.keys(document.shape._meta.shape))
// These declarations provide labels or external presentation, independent of direct rows.
const directOptionMetadataKeys = new Set([
  ...playableMetadataKeys,
  'ai',
  'featCategories',
  'fonts',
  'optionalFeatureTypes',
  'unlisted',
  // Upstream uses these only to resolve _copy rows. Direct row schemas still reject _copy.
  'dependencies',
  'internalCopies',
])
// Supported origins resolve only exact dependencies, and equipment amounts are already in copper.
const directOriginMetadataKeys = new Set([...directOptionMetadataKeys, 'currencyConversions'])
const copyMetadata = z.object({
  dependencies: z.record(identity, z.array(identity)).optional(),
  internalCopies: z.array(identity).optional(),
})

function supportsDirectRows(meta: Record<string, unknown>) {
  return (
    Object.keys(meta).every((key) => directOptionMetadataKeys.has(key)) &&
    copyMetadata.safeParse(meta).success
  )
}

// Native custom type declarations are presentation metadata, not aliases for Mystic talents.
const psionicTypeMetadata = z
  .record(
    identity,
    z.strictObject({
      full: identity,
      short: identity,
      color: z
        .string()
        .regex(/^(?:[a-fA-F0-9]{6}|[a-fA-F0-9]{3})$/u)
        .optional(),
      hasOrder: z.boolean().optional(),
      isAltDisplay: z.boolean().optional(),
    }),
  )
  .refine(
    (types) =>
      Object.keys(types).length <= 64 &&
      Object.keys(types).every((key) => !['T', 'D'].includes(key.trim().toUpperCase())),
  )
function supportsPsionicTalentRows(meta: Record<string, unknown>) {
  const { psionicTypes, ...ordinary } = meta
  return (
    supportsDirectRows(ordinary) &&
    (psionicTypes === undefined || psionicTypeMetadata.safeParse(psionicTypes).success)
  )
}

function namedRowKey(row: Record<string, unknown>) {
  if (typeof row.name === 'string' && typeof row.source === 'string') {
    return entityKey(row.name.trim(), row.source.trim())
  }
}

function subclassRowKey(row: Record<string, unknown>, key = namedRowKey(row)) {
  if (key && typeof row.className === 'string' && typeof row.classSource === 'string') {
    return `${exactClassKey(row.className, row.classSource)}|${key}`
  }
}

function selectPlayableRows<T>(
  schema: z.ZodType<T>,
  records: unknown,
  selected?: number[],
  keyFor = namedRowKey,
  limit = MAX_HOMEBREW_DOCUMENT_ROWS,
) {
  if (!Array.isArray(records)) return []
  const occurrences = new Map<string, number>()
  for (const record of records) {
    const row = asObject(record)
    const key = keyFor(row)
    if (key) occurrences.set(key, (occurrences.get(key) ?? 0) + 1)
  }
  return (selected ?? records.map((_, index) => index))
    .flatMap((index) => {
      const row = asObject(records[index])
      const key = keyFor(row)
      if (!key || occurrences.get(key) !== 1) return []
      const parsed = schema.safeParse(row)
      return parsed.success ? [{ index, row: parsed.data }] : []
    })
    .slice(0, limit)
}

function directOptionBody(row: unknown) {
  // Virtual tabletop data is separate from the 5etools rules record.
  const {
    foundryImg,
    foundrySystem,
    foundryActivities,
    foundryEffects,
    foundryFlags,
    foundryAdvancement,
    hasFluff,
    hasFluffImages,
    ...body
  } = asObject(row)
  return body
}

export function getPlayableHomebrewFeatRows(rows: unknown, selected?: number[]) {
  return selectPlayableRows(
    feat,
    Array.isArray(rows) ? rows.map(directOptionBody) : undefined,
    selected,
  )
}

function classItemCatalog(
  content: Record<string, unknown>,
  metadata: z.infer<typeof mixedMetadata>,
  base: GameData,
  occupiedSources: ReadonlySet<string>,
  saved?: HomebrewSelection,
) {
  if (
    !Array.isArray(content.item) ||
    !content.item.length ||
    !Array.isArray(content.class) ||
    !content.class.some((row) => {
      const body = directOptionBody(row)
      const starting = asObject(body.startingProficiencies)
      const multiclass = asObject(asObject(body.multiclassing).proficienciesGained)
      return (
        body.startingEquipment ||
        [starting, multiclass].some(
          (training) =>
            training.toolProficiencies ||
            (Array.isArray(training.weapons) &&
              training.weapons.some(
                (weapon) => typeof weapon === 'string' && !['simple', 'martial'].includes(weapon),
              )),
        )
      )
    })
  )
    return base
  let items = selectPlayableRows(
    item,
    content.item.map(directOptionBody),
    saved?.item,
    undefined,
    content.item.length,
  )
  // Items have no class dependency. Check their identities, types and properties before
  // publishing classes that depend on their exact same-pack printings.
  const _meta = {
    ...metadata,
    sources: metadata.sources.map((book) => ({
      ...book,
      abbreviation: book.abbreviation ?? book.json,
    })),
  }
  for (let attempt = 0; attempt < 3 && items.length; attempt++) {
    const result = projectPlayableHomebrew(
      { _meta, item: items.map(({ row }) => row) },
      base,
      occupiedSources,
      true,
    )
    if (result.ok) return result.data
    const rejected = new Set<number>()
    for (const issue of result.issues) {
      const [family, position] = issue.path.split('.')
      if (family !== 'item' || !items[Number(position)]) return base
      rejected.add(Number(position))
    }
    items = items.filter((_, index) => !rejected.has(index))
  }
  return base
}

function projectHomebrewClasses(
  content: Record<string, unknown>,
  metadata: z.infer<typeof mixedMetadata>,
  base: GameData,
  saved?: HomebrewSelection,
  occupiedSources: ReadonlySet<string> = new Set(),
) {
  const issues: PackIssue[] = []
  if (!Array.isArray(content.class) || !content.class.length || (saved && !saved.class?.length))
    return { classes: [], issues }
  const rows = content.class.map(directOptionBody)
  const sources = new Map(metadata.sources.map(({ json }) => [sourceKey(json), json]))
  const classItems = classItemCatalog(content, metadata, base, occupiedSources, saved)
  const incomingSources = new Set(metadata.sources.map(({ json }) => nameKey(json)))
  const validateEquipment = createHomebrewClassEquipmentValidator(
    classItems,
    incomingSources,
    metadata.edition,
  )
  const validateWeapons = createHomebrewClassWeaponValidator(
    classItems,
    incomingSources,
    metadata.edition,
  )
  const validateTools = createHomebrewClassToolValidator(
    classItems,
    incomingSources,
    metadata.edition,
  )
  const homebrewSources = new Set(
    base.sources
      .filter(({ group }) => group === 'homebrew')
      .map(({ abbreviation }) => sourceKey(abbreviation)),
  )
  const officialNames = new Set(
    base.classes
      .filter(({ source }) => !homebrewSources.has(sourceKey(source)))
      .map(({ name }) => nameKey(name)),
  )
  const features = new Map<string, { index: number; row: Record<string, unknown> } | null>()
  if (Array.isArray(content.classFeature))
    for (const [index, value] of content.classFeature.entries()) {
      const row = directOptionBody(value)
      const key = getClassFeatureIdentity(row)
      if (key) features.set(key, features.has(key) ? null : { index, row })
    }

  const classes = selectPlayableRows(classRow, rows, saved && (saved.class ?? [])).flatMap(
    ({ index, row }) => {
      const source = sources.get(sourceKey(row.source))
      if (!source || (row.edition && row.edition !== metadata.edition)) return []
      const invalidTraining = !validateWeapons(source, row.startingProficiencies)
        ? 'startingProficiencies'
        : !validateWeapons(source, row.multiclassing?.proficienciesGained)
          ? 'multiclassing.proficienciesGained'
          : undefined
      if (invalidTraining) {
        issues.push({
          kind: 'missing',
          path: `class.${index}.${invalidTraining}.weapons`,
          message:
            'Fixed weapon training must name compatible weapons from Game Data or this source. Qualified item tags require an exact unique printing.',
        })
        return []
      }
      const invalidTools = !validateTools({ name: row.name, source }, row.startingProficiencies)
        ? 'startingProficiencies'
        : !validateTools({ name: row.name, source }, row.multiclassing?.proficienciesGained)
          ? 'multiclassing.proficienciesGained'
          : undefined
      if (invalidTools) {
        issues.push({
          kind: 'missing',
          path: `class.${index}.${invalidTools}.toolProficiencies`,
          message:
            'Tool choices need enough distinct compatible concrete tools from Game Data or this source.',
        })
        return []
      }
      const equipmentIssue =
        row.startingEquipment &&
        validateEquipment({ name: row.name, source }, row.startingEquipment)
      if (equipmentIssue) {
        issues.push({
          kind: 'missing',
          path: `class.${index}.startingEquipment`,
          message: equipmentIssue,
        })
        return []
      }
      if (officialNames.has(nameKey(row.name))) {
        issues.push({
          kind: 'conflict',
          path: `class.${index}.name`,
          message: 'Choose a class name that is different from the official classes in Game Data.',
        })
        return []
      }
      const seen = new Set<string>()
      const ownedFeatures = row.classFeatures.flatMap((reference) => {
        const uid = typeof reference === 'string' ? reference : reference.classFeature
        const declaration = decodeOptionalDeclaration(uid, 'classFeature')
        if (!declaration) return []
        const { decoded: target, target: key } = declaration
        if (
          seen.has(key) ||
          nameKey(target.className) !== nameKey(row.name) ||
          sourceKey(target.classSource ?? '') !== sourceKey(source) ||
          sourceKey(target.source ?? '') !== sourceKey(source)
        )
          return []
        const entry = features.get(key)
        if (!entry) return []
        const parsed = classFeature.safeParse(entry.row)
        if (!parsed.success) return []
        seen.add(key)
        return [
          {
            index: entry.index,
            gainSubclassFeature:
              typeof reference !== 'string' && reference.gainSubclassFeature === true,
            row: { ...parsed.data, className: row.name, classSource: source, source },
          },
        ]
      })
      const gains = ownedFeatures
        .filter(({ gainSubclassFeature }) => gainSubclassFeature)
        .map(({ row }) => row.level)
      const homebrewCasting = row.homebrewCasting ?? readNativeHomebrewClassCasting(row).casting
      const preparationIssue =
        homebrewCasting &&
        !row.homebrewCasting &&
        getNativeHomebrewPreparationIssue(
          row,
          homebrewCasting,
          ownedFeatures.map(({ row: feature, gainSubclassFeature }) => ({
            ...feature,
            gainSubclassFeature,
          })),
        )
      if (preparationIssue) {
        issues.push({
          kind: 'missing',
          path: `class.${index}.preparedSpells`,
          message: preparationIssue,
        })
        return []
      }
      if (homebrewCasting) {
        const owner: ClassSpellOwner = ['class', nameKey(row.name), nameKey(source)]
        const address = homebrewCastingAddress(owner, homebrewCasting.level, homebrewCasting.mode)
        if (!readHomebrewCastingAddress(owner, address)) {
          issues.push({
            kind: 'invalid',
            path: `class.${index}.name`,
            message:
              'Use a class name and source ID without hash signs, braces, or control characters for spellcasting.',
          })
          return []
        }
      }
      if (
        homebrewCasting &&
        !ownedFeatures.some(
          ({ row: feature, gainSubclassFeature }) =>
            nameKey(feature.name) === 'spellcasting' &&
            feature.level === homebrewCasting.level &&
            !gainSubclassFeature,
        )
      ) {
        issues.push({
          kind: 'missing',
          path: `class.${index}.homebrewCasting`,
          message:
            'Add a Spellcasting feature at the first casting level and use a separate feature for any subclass gain.',
        })
        return []
      }
      if (new Set(gains).size !== gains.length) {
        issues.push({
          kind: 'conflict',
          path: `class.${index}.classFeatures`,
          message: 'Mark at most one subclass feature gain per class level.',
        })
        return []
      }
      if (
        ownedFeatures.length !== row.classFeatures.length ||
        !ownedFeatures.some(({ row }) => row.level === 1)
      ) {
        issues.push({
          kind: 'missing',
          path: `class.${index}.classFeatures`,
          message:
            'Add a level 1 feature and give every feature a unique name at its level and rules text from this class.',
        })
        return []
      }
      const parsed = parseClassDocument({
        class: [
          {
            ...row,
            ...(homebrewCasting && homebrewCastingFields(homebrewCasting, row.classTableGroups)),
            source,
            edition: metadata.edition,
            classFeatures: (gains.length
              ? [...ownedFeatures].sort((a, b) => a.row.level - b.row.level)
              : ownedFeatures
            ).map(({ row: feature, gainSubclassFeature }) => {
              const classFeature = [feature.name, row.name, source, feature.level, source].join('|')
              return gainSubclassFeature ? { classFeature, gainSubclassFeature } : classFeature
            }),
          },
        ],
        classFeature: ownedFeatures.map(({ row: feature }) => feature),
      })
      const cls = parsed.classes[0] as Class5e | undefined
      if (
        !cls ||
        cls.classFeatureRefs?.length !== ownedFeatures.length ||
        cls.classFeatureRefs.some(({ feature }) => !feature || feature.sourceIdentityConflict)
      )
        return []
      const installedClass = {
        ...cls,
        installedHomebrew: true as const,
        ...(homebrewCasting && { homebrewCasting }),
      }
      return [
        {
          index,
          row: {
            ...installedClass,
            normalizedRules: normalizeClassRules(installedClass, cls.classFeatureRefs),
          },
          features: parsed.classFeatures as ClassFeature[],
          casting: homebrewCasting && makeHomebrewCastingProof(installedClass, homebrewCasting),
          featureIndices: ownedFeatures.map(({ index }) => index),
        },
      ]
    },
  )
  return { classes, issues }
}

/** Show only draft parents whose exact declarations pass the importer. */
export function getHomebrewSubclassEditorCatalog(
  content: Record<string, unknown>,
  catalog: GameData,
) {
  const result = mixedMetadata.safeParse(content._meta)
  if (!result.success || !supportsDirectRows(asObject(content._meta))) return catalog
  const ownSources = new Set(result.data.sources.map(({ json }) => sourceKey(json)))
  const externalItems = catalog.items.filter(
    (row) => !row.installedHomebrew || !ownSources.has(sourceKey(row.source)),
  )
  const projected = projectHomebrewClasses(content, result.data, {
    ...catalog,
    items: externalItems,
  }).classes
  const draftClasses = projected.map(({ row }) => row)
  if (!draftClasses.length) return catalog
  const draftKeys = new Set(draftClasses.map(({ name, source }) => exactClassKey(name, source)))
  const registered = new Set(catalog.sources.map(({ abbreviation }) => sourceKey(abbreviation)))
  return {
    ...catalog,
    classes: [
      ...catalog.classes.filter(({ name, source }) => !draftKeys.has(exactClassKey(name, source))),
      ...draftClasses,
    ],
    classFeatures: [
      ...catalog.classFeatures.filter(
        ({ className, classSource }) =>
          !draftKeys.has(exactClassKey(className ?? '', classSource ?? '')),
      ),
      ...projected.flatMap(({ features }) => features),
    ],
    classCastingSources: [
      ...(catalog.classCastingSources ?? []).filter(
        (proof) => !projected.some(({ casting }) => casting && casting.target === proof.target),
      ),
      ...projected.flatMap(({ casting }) => (casting ? [casting] : [])),
    ],
    sources: [
      ...catalog.sources,
      ...result.data.sources
        .filter(
          ({ json }) =>
            !registered.has(sourceKey(json)) &&
            draftClasses.some(({ source }) => sourceKey(source) === sourceKey(json)),
        )
        .map(({ json, full }) => ({
          abbreviation: sourceKey(json),
          name: full,
          group: 'homebrew' as const,
          ...(result.data.edition === 'one' && { minimumRuleset: '2024' as const }),
        })),
    ],
  }
}

function originBody(value: unknown) {
  const { fluff, alias, ...body } = directOptionBody(value)
  const described = entryList(originEntry).safeParse(asObject(fluff).entries)
  return described.success ? { ...body, fluffEntries: described.data } : body
}

function subraceParentKey(value: unknown) {
  const row = asObject(value)
  const copy = asObject(row._copy)
  const name = row.raceName ?? copy.raceName
  const source = row.raceSource ?? copy.raceSource ?? row.source
  if (typeof name === 'string' && typeof source === 'string') return entityKey(name, source)
}

function* nestedSubclassFeatureReferences(entries: unknown[]): Generator<string> {
  for (const entry of entries) {
    const node = asObject(entry)
    if (node.type === 'refSubclassFeature' && typeof node.subclassFeature === 'string')
      yield node.subclassFeature
    else if (Array.isArray(node.entries)) yield* nestedSubclassFeatureReferences(node.entries)
  }
}

function projectDirectOptions(
  content: Record<string, unknown>,
  metadata: z.infer<typeof document>['_meta'],
  base: GameData,
  saved: HomebrewSelection | undefined,
) {
  const sources = new Map(metadata.sources.map(({ json }) => [sourceKey(json), json]))
  const meta = asObject(content._meta)
  const metaKeys = Object.keys(meta)
  const includes = asObject(meta.includes)
  const canUseRows = supportsDirectRows(meta)
  const canUseOrigins = metaKeys.every(
    (key) =>
      directOriginMetadataKeys.has(key) ||
      (key === 'includes' &&
        Array.isArray(includes.optionalfeature) &&
        Object.keys(includes).length === 1),
  )
  const canonicalSource = (sourceId: string) => {
    const declared = sources.get(sourceKey(sourceId))
    return declared && sourceKey(declared).toLowerCase() === nameKey(declared)
      ? declared
      : undefined
  }
  const selectOrigins = <T extends { source: string; edition?: 'classic' | 'one' }>(
    schema: z.ZodType<T>,
    family: 'race' | 'subrace' | 'background',
    keyFor = namedRowKey,
  ) => {
    const records = content[family]
    if (!canUseOrigins || !Array.isArray(records)) return []
    const selected = saved ? (saved[family] ?? []) : undefined
    const bodies = records.map(originBody)
    return selectPlayableRows(
      schema,
      family === 'subrace'
        ? bodies
        : prepareHomebrewOriginCopies(bodies, selected, family, base, metadata.edition),
      selected,
      keyFor,
    ).flatMap(({ index, row }) => {
      if (meta.includes && family !== 'subrace' && asObject(records[index])._copy === undefined)
        return []
      const source = canonicalSource(row.source)
      if (!source || (row.edition && row.edition !== metadata.edition)) return []
      return [
        {
          index,
          row: {
            ...row,
            source,
            edition: metadata.edition,
            ...(family !== 'background' && { homebrewAbilityDistributions: true as const }),
          },
        },
      ]
    })
  }
  function projectSpecies(spellCatalog: GameData) {
    const validateWeapon = createHomebrewWeaponReferenceValidator(
      spellCatalog,
      new Set(metadata.sources.map(({ json }) => nameKey(json))),
      metadata.edition,
    )
    const validateSpells = createHomebrewSpeciesSpellValidator(
      spellCatalog,
      metadata.edition === 'one' ? '2024' : '2014',
    )
    const children = Array.isArray(content.subrace) ? content.subrace : []
    const declaredParents = new Set(children.map(subraceParentKey))
    const childCandidates = selectOrigins(subrace, 'subrace', (row) => {
      const child = namedRowKey(row)
      const parent = subraceParentKey(row)
      if (child && parent) return `${parent}|${child}`
    })
    const compatibleSpecies = (row: z.infer<typeof subrace> | z.infer<typeof race>) =>
      (metadata.edition === 'classic' || (!row.ability && !row.languageProficiencies)) &&
      Object.keys(row.weaponProficiencies?.[0] ?? {}).every(
        (name) =>
          ['simple', 'martial'].includes(nameKey(name)) || validateWeapon(row.source, { name }),
      ) &&
      validateSpells(row)
    const subraces: typeof childCandidates = []
    const races = selectOrigins(race, 'race').filter(({ row }) => {
      if (!compatibleSpecies(row)) return false
      const key = entityKey(row.name, row.source)
      if (!declaredParents.has(key)) return true
      const matched = childCandidates.filter(({ row: child }) => {
        if (
          child.source !== row.source ||
          subraceParentKey(child) !== key ||
          !compatibleSpecies(child)
        )
          return false
        // Each owner uses one ability pool per distribution. A single saved index cannot
        // represent independent distributions from an additive parent and child.
        if (
          !child.overwrite?.ability &&
          (row.ability?.length ?? 0) > 1 &&
          (child.ability?.length ?? 0) > 1
        )
          return false
        return getRaceAbilityDistributionIndices(row, child).every((mode) => {
          const { choices } = getRaceAbilityData(row, child, mode)
          return (
            new Set(choices.flatMap(({ from }) => from)).size >=
            choices.reduce((total, { count }) => total + count, 0)
          )
        })
      })
      subraces.push(
        ...matched.map(({ index, row: child }) => ({
          index,
          row: { ...child, raceName: row.name, raceSource: row.source },
        })),
      )
      return matched.length > 0
    })
    return { races, subraces }
  }
  const backgroundCandidates = selectOrigins(background, 'background')
  const feats = canUseRows
    ? getPlayableHomebrewFeatRows(content.feat, saved ? (saved.feat ?? []) : undefined).flatMap(
        ({ row, index }) => {
          const source = canonicalSource(row.source)
          return source ? [{ index, row: { ...row, source } }] : []
        },
      )
    : []
  const creatures =
    canUseRows && Array.isArray(content.monster)
      ? selectPlayableRows(
          creature,
          content.monster,
          saved ? (saved.monster ?? []) : undefined,
        ).flatMap(({ row, index }) => {
          const source = canonicalSource(row.source)
          if (!source || (row.edition && row.edition !== metadata.edition)) return []
          return [{ index, row: { ...row, source, edition: metadata.edition } }]
        })
      : []
  const psionics =
    supportsPsionicTalentRows(meta) && meta.unlisted !== true
      ? selectPlayableRows(
          psionicTalent,
          content.psionic,
          saved ? (saved.psionic ?? []) : undefined,
        ).flatMap(({ row, index }) => {
          const source = canonicalSource(row.source)
          return source ? [{ index, row: { ...row, source } }] : []
        })
      : []
  const rawFeatures = content.optionalfeature
  const classSource = metadata.edition === 'one' ? 'XPHB' : 'PHB'
  function projectOptionalFeatures(spellCatalog: GameData) {
    return canUseRows && meta.unlisted !== true && Array.isArray(rawFeatures)
      ? selectPlayableRows(
          optionalFeature,
          rawFeatures.map(directOptionBody),
          saved ? (saved.optionalfeature ?? []) : undefined,
        ).flatMap<{
          index: number
          row: z.infer<typeof optionalFeature>
          choice?: { id: string; minimumLevel: number; spell?: string; ignoresMaterial?: true }
        }>(({ row, index }) => {
          const source = canonicalSource(row.source)
          const [type] = row.featureType
          if (!source) return []
          if (!row.featureType.some((type) => type === 'EI' || type === 'MV:B')) {
            return row.additionalSpells || row.consumes
              ? []
              : [{ index, row: { ...row, source }, choice: undefined }]
          }
          if (
            row.featureType.length !== 1 ||
            (row.prerequisite &&
              (row.prerequisite.length !== 1 ||
                Object.keys(row.prerequisite[0]).some((key) => key !== 'level')))
          )
            return []
          const prerequisite = row.prerequisite?.[0].level
          const prerequisiteClass =
            typeof prerequisite === 'object' ? asObject(prerequisite.class) : undefined
          if (!source || (type === 'EI' && row.consumes) || (type !== 'EI' && row.additionalSpells))
            return []
          if (
            typeof prerequisite === 'object' &&
            (prerequisiteClass?.name !== (type === 'EI' ? 'Warlock' : 'Fighter') ||
              (prerequisiteClass.source !== undefined && prerequisiteClass.source !== classSource))
          )
            return []
          if (type !== 'EI' && type !== 'MV:B') return []
          const id = getHomebrewOptionalChoiceId(base.classes, type, classSource)
          if (
            !id ||
            (type === 'EI' &&
              (nameKey(row.name) === 'pact of the blade' ||
                isBladeDependentInvocation(id, {
                  entityType: 'optionalFeature',
                  name: row.name,
                  source,
                })))
          )
            return []
          const { prerequisite: _rawPrerequisite, additionalSpells, ...feature } = row
          const cast = additionalSpells && readHomebrewInvocationCast(row)
          const targets =
            cast &&
            spellCatalog.spells.filter(
              (spell) =>
                getSpellReferenceKey(spell.name, spell.source) ===
                getSpellReferenceKey(cast.reference),
            )
          const target = targets && targets.length === 1 ? targets[0] : undefined
          if (additionalSpells) {
            const book =
              target &&
              spellCatalog.sources.find(
                ({ abbreviation }) => sourceKey(abbreviation) === sourceKey(target.source),
              )
            if (
              !target ||
              !Number.isInteger(target.level) ||
              target.level < 1 ||
              target.level > 9 ||
              target.sourceIdentityConflict ||
              !hasUniqueSpellRouteSource(target) ||
              target.classSpellRouteDiagnostics?.length ||
              !book ||
              book.hasCharacterOptions === false ||
              (book.group === 'homebrew' && sourceKey(target.source) !== sourceKey(source)) ||
              !getSourceCompatibility(book, metadata.edition === 'one' ? '2024' : '2014').compatible
            )
              return []
          }
          return [
            {
              index,
              row: { ...feature, source },
              choice: {
                id,
                minimumLevel:
                  typeof prerequisite === 'object' ? prerequisite.level : (prerequisite ?? 1),
                ...(target && { spell: getEntityLookupKey(target.name, target.source) }),
                ...(cast?.ignoresMaterial && { ignoresMaterial: true as const }),
              },
            },
          ]
        })
      : []
  }
  const candidates = canUseRows
    ? selectPlayableRows(
        z.union([subclass, subclassCopy]),
        Array.isArray(content.subclass) ? content.subclass.map(directOptionBody) : undefined,
        saved ? (saved.subclass ?? []) : undefined,
        subclassRowKey,
      )
    : []
  const shortNames = new Map<string, number>()
  if (candidates.length && Array.isArray(content.subclass)) {
    for (const value of content.subclass) {
      const row = asObject(value)
      if (typeof row.shortName !== 'string' || typeof row.source !== 'string') continue
      const key = subclassRowKey(row, entityKey(row.shortName, row.source))
      if (key) shortNames.set(key, (shortNames.get(key) ?? 0) + 1)
    }
  }

  const featureRows = new Map<string, { index: number; row: unknown }[]>()
  if (candidates.length && Array.isArray(content.subclassFeature)) {
    for (const [index, row] of content.subclassFeature.entries()) {
      const key = getSubclassFeatureIdentity(asObject(row))
      if (!key) continue
      const matches = featureRows.get(key) ?? []
      matches.push({ index, row })
      featureRows.set(key, matches)
    }
  }

  const subclasses: {
    index: number
    parent: Class5e
    row: Subclass5e
    featureIndices: number[]
  }[] = []
  const edition = metadata.edition === 'one' ? '2024' : '2014'
  const parseSubclassSpells = createHomebrewSubclassSpellParser(base, edition)
  const copyDependencies = asObject(meta.dependencies).subclass as string[] | undefined
  const copyIssues: PackIssue[] = []
  for (const { row, index } of candidates) {
    const source = canonicalSource(row.source)
    if (!source || ('edition' in row && row.edition && row.edition !== metadata.edition)) continue
    const parentKey = exactClassKey(row.className, row.classSource)
    if (shortNames.get(`${parentKey}|${entityKey(row.shortName, source)}`) !== 1) continue
    const owners = base.classes.filter(
      ({ name, source }) => exactClassKey(name, source) === parentKey,
    )
    const [parent] = owners
    if (owners.length !== 1 || parent.sourceIdentityConflict) {
      if ('_copy' in row)
        copyIssues.push({
          kind: owners.length ? 'conflict' : 'missing',
          path: `subclass.${index}.classSource`,
          message: `Requires one exact ${row.className} (${row.classSource}) class in Game Data.`,
        })
      continue
    }
    const book = base.sources.find(
      ({ abbreviation }) => sourceKey(abbreviation) === sourceKey(parent.source),
    )
    if (!getSourceCompatibility(book ?? parent.source, edition).compatible) continue
    if ('_copy' in row) {
      const option = prepareHomebrewSubclassCopy(
        { ...row, source, className: parent.name, classSource: parent.source },
        base,
        parent,
        copyDependencies ?? [],
        edition,
        parseSubclassSpells,
      )
      if (option) subclasses.push({ index, parent, row: option, featureIndices: [] })
      else
        copyIssues.push({
          kind: 'missing',
          path: `subclass.${index}._copy`,
          message: `Could not resolve ${row._copy.name} (${row._copy.source}) on ${row._copy.className} (${row._copy.classSource}) with compatible features and spells.`,
        })
      continue
    }
    const selectionLevel = getDeclaredSubclassSelectionLevel(parent.classFeatureRefs)
    if (!selectionLevel) continue
    const spells =
      row.additionalSpells &&
      parseSubclassSpells(row.additionalSpells, parent, selectionLevel, row.subclassSpells)
    if ((row.additionalSpells || row.subclassSpells) && !spells) continue
    const levels = new Set(
      parent.classFeatureRefs
        ?.filter(({ gainSubclassFeature }) => gainSubclassFeature)
        .map(getClassFeatureReferenceLevel),
    )
    const targets = new Set<string>()
    const features: { index: number; row: z.infer<typeof subclassFeature> }[] = []
    const collectFeature = (ref: string, depth: number, inheritedLevel?: number): boolean => {
      if (ref.split('|').length > 7 || depth > 5 || features.length >= MAX_HOMEBREW_COPY_FEATURES)
        return false
      const target = decodeSubclassFeatureReference(ref)
      const key = getSubclassFeatureIdentity(target)
      if (
        !key ||
        targets.has(key) ||
        exactClassKey(target.className ?? '', target.classSource ?? '') !== parentKey ||
        nameKey(target.subclassShortName ?? '') !== nameKey(row.shortName) ||
        nameKey(target.subclassSource ?? '') !== nameKey(source) ||
        nameKey(target.source ?? '') !== nameKey(source) ||
        !levels.has(target.level) ||
        (inheritedLevel !== undefined && inheritedLevel !== target.level)
      )
        return false
      targets.add(key)
      const matches = featureRows.get(key)
      if (matches?.length !== 1) return false
      const parsed = subclassFeature.safeParse(directOptionBody(matches[0].row))
      if (!parsed.success) return false
      features.push({ index: matches[0].index, row: parsed.data })
      for (const child of nestedSubclassFeatureReferences(parsed.data.entries)) {
        if (!collectFeature(child, depth + 1, parsed.data.level)) return false
      }
      return true
    }
    if (
      !row.subclassFeatures.every((ref) => collectFeature(ref, 0)) ||
      !features.some(({ row }) => row.level === selectionLevel)
    )
      continue
    const parsed = parseClassDocument({
      class: [{ name: parent.name, source: parent.source }],
      subclass: [{ ...row, source, className: parent.name, classSource: parent.source }],
      subclassFeature: features.map(({ row: feature }) => ({
        ...feature,
        source,
        subclassSource: source,
        subclassShortName: row.shortName,
        className: parent.name,
        classSource: parent.source,
      })),
    })
    const [option] = (parsed.classes[0] as Class5e).subclasses ?? []
    if (
      !option ||
      option.subclassFeatureRefs?.length !== row.subclassFeatures.length ||
      option.subclassFeatureRefs.some(
        ({ feature, sourceIdentityConflict }) => !feature || sourceIdentityConflict,
      )
    )
      continue
    subclasses.push({
      index,
      parent,
      row: {
        ...option,
        installedHomebrew: true,
        ...(spells && { homebrewSubclassSpells: spells }),
      },
      featureIndices: features.map(({ index }) => index),
    })
  }
  return {
    canUseRows,
    feats,
    creatures,
    psionics,
    subclasses,
    projectSpecies,
    backgroundCandidates,
    copyIssues,
    projectOptionalFeatures,
  }
}

function authoredVariantBaseFamily(row: Record<string, unknown>) {
  if (
    row.rarity !== 'none' ||
    row.reqAttune ||
    row.charges !== undefined ||
    ['bonusAc', 'bonusWeapon', 'bonusWeaponAttack', 'bonusWeaponDamage'].some(
      (field) => row[field] !== undefined,
    )
  )
    return undefined
  const type = typeof row.type === 'string' ? row.type.split('|')[0] : ''
  if (type === 'M' || type === 'R') return 'weapon'
  if (type === 'LA' || type === 'MA' || type === 'HA') return 'armor'
  if (type === 'S') return 'shield'
  if (type === 'A') return 'ammunition'
  return undefined
}

export function getHomebrewVariantDraftBases(rows: readonly unknown[], ownerSource: string) {
  return rows.flatMap((row) => {
    const result = item.safeParse(directOptionBody(row))
    if (
      !result.success ||
      sourceKey(result.data.source) !== sourceKey(ownerSource) ||
      !authoredVariantBaseFamily(result.data)
    )
      return []
    const { name, source } = result.data
    return [{ name, source }]
  })
}

function projectHomebrewVariants(
  raw: unknown,
  rawConcrete: unknown,
  metadata: z.infer<typeof mixedMetadata>,
  catalog: GameData,
  remaining: number,
  issues: PackIssue[],
  saved?: HomebrewSelection,
) {
  if (!Array.isArray(raw) || !raw.length || (saved && !saved.magicvariant?.length)) return []
  const sourceIds = new Map(metadata.sources.map(({ json }) => [sourceKey(json), json]))
  const occupied = new Set(
    [...catalog.items, ...catalog.itemsBase].map(({ name, source }) => entityKey(name, source)),
  )
  if (Array.isArray(rawConcrete))
    for (const value of rawConcrete) {
      const { name, source } = asObject(value)
      if (typeof name === 'string' && typeof source === 'string')
        occupied.add(entityKey(name, source))
    }
  const eligible = new Map(
    getHomebrewVariantBases(catalog).map((value) => [
      entityKey(value.item.name, value.item.source),
      value,
    ]),
  )
  const authoredBases = new Map(
    catalog.items.flatMap((item) => {
      if (
        !item.installedHomebrew ||
        item.magicVariantGenerated ||
        item.sourceIdentityConflict ||
        !sourceIds.has(sourceKey(item.source))
      )
        return []
      const family = authoredVariantBaseFamily(asObject(item))
      return family ? [[entityKey(item.name, item.source), { item, family }] as const] : []
    }),
  )
  const candidates = selectPlayableRows(
    magicvariant,
    raw.map((input) => {
      const row = directOptionBody(input)
      return { ...row, source: row.source ?? asObject(row.inherits).source }
    }),
    saved?.magicvariant,
  ).flatMap(({ index, row }) => {
    const owningSource = sourceIds.get(sourceKey(row.inherits.source))
    const source = row.source ?? row.inherits.source
    const path = `magicvariant.${index}`
    const issue = (message: string) => issues.push({ path, kind: 'unsupported', message })
    if (
      !owningSource ||
      sourceKey(source) !== sourceKey(owningSource) ||
      (row.edition && row.edition !== metadata.edition) ||
      (row.type?.includes('|') && row.type !== (metadata.edition === 'one' ? 'GV|XDMG' : 'GV|DMG'))
    ) {
      issue('The recipe and its inherited fields must use the same pack source and edition.')
      return []
    }
    const requires = row.requires.map(({ name, source }) => entityKey(name, source))
    const {
      namePrefix = '',
      nameSuffix = '',
      source: _source,
      entries,
      ...inherited
    } = row.inherits
    if (new Set(requires).size !== requires.length) {
      issue('Choose each exact base item printing only once.')
      return []
    }
    const expanded = JSON.stringify(entries).replace(/\{=([^}]+)\}/g, (token, key) => {
      const value = asObject(inherited)[key]
      return typeof value === 'string' || typeof value === 'number'
        ? JSON.stringify(String(value)).slice(1, -1)
        : token
    })
    if (/\{=[^}]+\}/.test(expanded)) {
      issue('Use ordinary rules text or a field supplied by this recipe.')
      return []
    }
    const variantEntries = JSON.parse(expanded) as unknown[]
    const items = requires.flatMap((key): Item5e[] => {
      const own = authoredBases.get(key)
      const base =
        eligible.get(key) ??
        (own && sourceKey(own.item.source) === sourceKey(owningSource) ? own : undefined)
      if (
        !base ||
        (metadata.edition === 'classic' && sourceKey(base.item.source) === 'XPHB') ||
        (inherited.bonusWeapon !== undefined &&
          base.family !== 'weapon' &&
          base.family !== 'ammunition') ||
        (inherited.bonusAc !== undefined && base.family !== 'armor' && base.family !== 'shield')
      )
        return []
      const {
        name: baseName,
        source: baseSource,
        value: _value,
        srd: _srd,
        srd52: _srd52,
        basicRules: _basic,
        basicRules2024: _basic24,
        page: _page,
        reprintedAs: _reprints,
        referenceSources: _references,
        hasFluff: _fluff,
        hasFluffImages: _images,
        ...physical
      } = base.item
      const name = `${namePrefix}${baseName}${nameSuffix}`.trim()
      if (!playableName.safeParse(name).success) return []
      const template = { name: row.name, source: owningSource }
      return [
        {
          ...physical,
          ...inherited,
          name,
          source: owningSource,
          entries: [...variantEntries, ...(base.item.entries ?? [])],
          startingEquipmentCategory: 'Other',
          baseItem: `${nameKey(baseName)}|${nameKey(baseSource)}`,
          genericVariant: template,
          magicVariantGenerated: { base: { name: baseName, source: baseSource }, template },
          installedHomebrew: true,
        },
      ]
    })
    if (items.length !== requires.length) {
      issue(
        'Choose an exact compatible public or same-pack mundane equipment printing with compatible bonuses for each base.',
      )
      return []
    }
    return [
      {
        index,
        path,
        items: associatePrimaryItemTypes(items, catalog.itemTypes, catalog.itemEntries ?? []),
      },
    ]
  })
  const claims = new Map<string, number>()
  for (const { items } of candidates)
    for (const { name, source } of items) {
      const key = entityKey(name, source)
      claims.set(key, (claims.get(key) ?? 0) + 1)
    }
  return candidates.filter(({ path, items }) => {
    if (
      items.some(({ name, source, type, primaryItemTypeText }) => {
        const key = entityKey(name, source)
        return (
          occupied.has(key) ||
          claims.get(key) !== 1 ||
          (!!type && (!primaryItemTypeText || !!primaryItemTypeText.diagnostics?.length))
        )
      })
    ) {
      issues.push({
        path,
        kind: 'conflict',
        message: 'Generated names must be unique in this source and use an available item type.',
      })
      return false
    }
    if (items.length > remaining) {
      issues.push({
        path,
        kind: 'unsupported',
        message: 'This recipe would exceed the playable item limit for the pack.',
      })
      return false
    }
    remaining -= items.length
    return true
  })
}

function projectMixedHomebrew(
  input: unknown,
  base: GameData,
  occupiedSources: ReadonlySet<string>,
  saved?: HomebrewSelection,
  strictIssues?: PackIssue[],
): PackPreview {
  const content = asObject(input)
  const metadata = mixedMetadata.safeParse(content._meta)
  if (!metadata.success) {
    return {
      ok: false,
      issues: metadata.error.issues.slice(0, 32).map(({ path, message }) => ({
        kind: 'invalid',
        path: ['_meta', ...path].join('.'),
        message,
      })),
    }
  }
  const _meta = {
    ...metadata.data,
    sources: metadata.data.sources.map((book) => ({
      ...book,
      abbreviation: book.abbreviation ?? book.json,
    })),
  }
  const envelope = projectPlayableHomebrew({ _meta }, base, occupiedSources, true)
  if (!envelope.ok) return envelope
  const rawMetadata = asObject(content._meta)
  const options =
    supportsDirectRows(rawMetadata) && rawMetadata.unlisted !== true
      ? projectHomebrewClasses(content, _meta, base, saved, occupiedSources)
      : { classes: [], issues: [] }
  const classes = options.classes
  const classBase = classes.length
    ? {
        ...base,
        classes: [...base.classes, ...classes.map(({ row }) => row)],
        classFeatures: [...base.classFeatures, ...classes.flatMap(({ features }) => features)],
        classCastingSources: [
          ...(base.classCastingSources ?? []),
          ...classes.flatMap(({ casting }) => (casting ? [casting] : [])),
        ],
      }
    : base
  const direct = projectDirectOptions(content, _meta, classBase, saved)
  const byParent = new Map<Class5e, Subclass5e[]>()
  for (const { parent, row } of direct.subclasses) {
    const rows = byParent.get(parent) ?? []
    rows.push(row)
    byParent.set(parent, rows)
  }
  const withSubclasses = byParent.size
    ? {
        ...classBase,
        classes: classBase.classes.map((parent) => {
          const added = byParent.get(parent)
          return added
            ? { ...parent, subclasses: [...(parent.subclasses ?? []), ...added] }
            : parent
        }),
      }
    : classBase
  const { spell: rawSpells, item: rawItems } = content
  const canUseSpellAndItemRows = direct.canUseRows && asObject(content._meta).unlisted !== true
  // Validate each direct row; input bytes bound the document without truncating approved options.
  let spells =
    canUseSpellAndItemRows && Array.isArray(rawSpells)
      ? selectPlayableRows(
          playableSpell,
          rawSpells.map(directOptionBody),
          saved?.spell,
          undefined,
          rawSpells.length,
        )
      : []
  let items =
    canUseSpellAndItemRows && Array.isArray(rawItems)
      ? selectPlayableRows(
          item,
          rawItems.map(directOptionBody),
          saved?.item,
          undefined,
          rawItems.length,
        )
      : []
  let playable: Extract<PackPreview, { ok: true }> = envelope
  const unresolved: PackIssue[] = [...options.issues, ...direct.copyIssues]
  if (saved) {
    for (const [family, rows, indexes] of [
      ['spell', spells, saved.spell],
      ['item', items, saved.item],
      ['feat', direct.feats, saved.feat ?? []],
      ['monster', direct.creatures, saved.monster ?? []],
      ['psionic', direct.psionics, saved.psionic ?? []],
      ['class', classes, saved.class ?? []],
      ['subclass', direct.subclasses, saved.subclass ?? []],
    ] as const) {
      const admitted = new Set(rows.map(({ index }) => index))
      for (const index of indexes) {
        if (!admitted.has(index))
          unresolved.push({
            kind: 'unsupported',
            path: `${family}.${index}`,
            message: 'This previously installed character option no longer passes validation.',
          })
      }
    }
  }
  // Class/identity failures and item-type failures are reported in two stages.
  // Drop only the affected original rows, then rerun the existing full validator.
  for (let attempt = 0; attempt < 3 && (spells.length || items.length); attempt += 1) {
    const candidate = projectPlayableHomebrew(
      {
        _meta,
        spell: spells.map(({ row }) => row),
        item: items.map(({ row }) => row),
      },
      withSubclasses,
      occupiedSources,
      true,
    )
    if (candidate.ok) {
      playable = candidate
      break
    }
    const rejectedSpells = new Set<number>()
    const rejectedItems = new Set<number>()
    for (const issue of candidate.issues) {
      const [family, position, ...fields] = issue.path.split('.')
      const index = Number(position)
      const rows = family === 'spell' ? spells : items
      if ((family !== 'spell' && family !== 'item') || !rows[index]) return candidate
      const rejected = family === 'spell' ? rejectedSpells : rejectedItems
      rejected.add(index)
      unresolved.push({
        ...issue,
        path: [family, rows[index].index, ...fields].join('.'),
      })
    }
    spells = spells.filter((_, index) => !rejectedSpells.has(index))
    items = items.filter((_, index) => !rejectedItems.has(index))
  }
  const validateFeatSpells = createHomebrewFeatSpellValidator(
    playable.data,
    _meta.edition === 'one' ? '2024' : '2014',
  )
  const validateFeatWeapon = createHomebrewWeaponReferenceValidator(
    playable.data,
    new Set(_meta.sources.map(({ json }) => nameKey(json))),
    _meta.edition,
  )
  const feats = direct.feats.filter(
    ({ row }) =>
      validateFeatSpells({ ...row, installedHomebrew: true }) &&
      Object.keys(row.weaponProficiencies?.[0] ?? {}).every(
        (name) =>
          ['simple', 'martial'].includes(nameKey(name)) || validateFeatWeapon(row.source, { name }),
      ),
  )
  const { races, subraces } = direct.projectSpecies(playable.data)
  const optionalFeatures = direct.projectOptionalFeatures(playable.data)
  const variants = projectHomebrewVariants(
    canUseSpellAndItemRows ? content.magicvariant : undefined,
    rawItems,
    _meta,
    playable.data,
    MAX_HOMEBREW_GENERATED_ITEMS,
    unresolved,
    saved,
  )
  const variantItems = variants.flatMap(({ items }) => items)
  let backgrounds = direct.backgroundCandidates
  if (backgrounds.length) {
    const validateBackground = createHomebrewBackgroundValidator(
      playable.data,
      new Set(_meta.sources.map(({ json }) => nameKey(json))),
      feats.map(({ row }) => row),
      _meta.edition,
    )
    backgrounds = backgrounds.filter(({ row }) => validateBackground(row as Background5e))
  }
  if (saved) {
    for (const [family, rows] of [
      ['optionalfeature', optionalFeatures],
      ['race', races],
      ['subrace', subraces],
      ['background', backgrounds],
      ['magicvariant', variants],
    ] as const) {
      for (const index of saved[family] ?? []) {
        if (!rows.some((row) => row.index === index))
          unresolved.push({
            kind: 'unsupported',
            path: `${family}.${index}`,
            message: 'This previously installed character option no longer passes validation.',
          })
      }
    }
  }
  const selection: HomebrewSelection = saved ?? {
    spell: playable.counts.spells ? spells.map(({ index }) => index) : [],
    item: playable.counts.items ? items.map(({ index }) => index) : [],
    ...(feats.length && { feat: feats.map(({ index }) => index) }),
    ...(direct.creatures.length && { monster: direct.creatures.map(({ index }) => index) }),
    ...(direct.psionics.length && { psionic: direct.psionics.map(({ index }) => index) }),
    ...(classes.length && { class: classes.map(({ index }) => index) }),
    ...(direct.subclasses.length && { subclass: direct.subclasses.map(({ index }) => index) }),
    ...(optionalFeatures.length && {
      optionalfeature: optionalFeatures.map(({ index }) => index),
    }),
    ...(races.length && { race: races.map(({ index }) => index) }),
    ...(subraces.length && { subrace: subraces.map(({ index }) => index) }),
    ...(backgrounds.length && { background: backgrounds.map(({ index }) => index) }),
    ...(variants.length && { magicvariant: variants.map(({ index }) => index) }),
  }
  const approved = new Set([
    ...selection.spell.map((index) => `spell.${index}`),
    ...selection.item.map((index) => `item.${index}`),
    ...variants.map(({ index }) => `magicvariant.${index}`),
    ...feats.map(({ index }) => `feat.${index}`),
    ...direct.creatures.map(({ index }) => `monster.${index}`),
    ...direct.psionics.map(({ index }) => `psionic.${index}`),
    ...classes.map(({ index }) => `class.${index}`),
    ...classes.flatMap(({ featureIndices }) =>
      featureIndices.map((index) => `classFeature.${index}`),
    ),
    ...direct.subclasses.map(({ index }) => `subclass.${index}`),
    ...optionalFeatures.map(({ index }) => `optionalfeature.${index}`),
    ...direct.subclasses.flatMap(({ featureIndices }) =>
      featureIndices.map((index) => `subclassFeature.${index}`),
    ),
    ...races.map(({ index }) => `race.${index}`),
    ...subraces.map(({ index }) => `subrace.${index}`),
    ...backgrounds.map(({ index }) => `background.${index}`),
  ])
  const { references, skipped, skippedBookChapters } = collectHomebrewReferences(
    content,
    _meta.sources,
    _meta.edition,
    approved,
  )
  if (
    !Object.values(playable.counts).some(Boolean) &&
    !variantItems.length &&
    !feats.length &&
    !direct.creatures.length &&
    !direct.psionics.length &&
    !classes.length &&
    !direct.subclasses.length &&
    !optionalFeatures.length &&
    !races.length &&
    !backgrounds.length &&
    !references.length
  ) {
    return {
      ok: false,
      issues: unresolved.length
        ? unresolved
        : (strictIssues ?? [
            {
              kind: 'unsupported',
              path: '',
              message: 'No supported character options or readable reference entries were found.',
            },
          ]),
    }
  }
  const additionalOptions = [
    ...direct.psionics.map(({ index, row: { name, source } }) => ({
      name,
      source,
      id: `psionic.${index}`,
      kind: 'Psionic talent' as const,
    })),
    ...direct.creatures.map(({ index, row: { name, source } }) => ({
      name,
      source,
      id: `monster.${index}`,
      kind: 'Creature' as const,
    })),
    ...feats.map(({ index, row: { name, source } }) => ({
      name,
      source,
      id: `feat.${index}`,
      kind: 'Feat' as const,
    })),
    ...classes.map(({ index, row: { name, source } }) => ({
      name,
      source,
      id: `class.${index}`,
      kind: 'Class' as const,
    })),
    ...direct.subclasses.map(({ index, row }) => ({
      name: row.name,
      source: row.source,
      id: `subclass.${index}`,
      kind: 'Subclass' as const,
      ...(row.homebrewSubclassCopySources && {
        requiredSources: row.homebrewSubclassCopySources.map(
          (id) =>
            base.sources.find(({ abbreviation }) => sourceKey(abbreviation) === id)?.name ?? id,
        ),
      }),
    })),
    ...optionalFeatures.map(({ index, row }) => ({
      name: row.name,
      source: row.source,
      id: `optionalfeature.${index}`,
      kind:
        row.featureType[0] === 'MV:B'
          ? ('Maneuver' as const)
          : row.featureType[0] === 'EI'
            ? ('Invocation' as const)
            : ('Class option' as const),
    })),
    ...(
      [
        ['race', 'Species', races],
        ['subrace', 'Subspecies', subraces],
        ['background', 'Background', backgrounds],
      ] as const
    ).flatMap(([family, kind, rows]) =>
      rows.map(({ index, row }) => ({
        name: row.name,
        source: row.source,
        id: `${family}.${index}`,
        kind,
      })),
    ),
  ]
  const usedSources = new Set([...additionalOptions, ...variantItems].map(({ source }) => source))
  const registeredSources = new Set(playable.data.sources.map(({ abbreviation }) => abbreviation))
  return {
    ...playable,
    counts: {
      ...playable.counts,
      items: playable.counts.items + variantItems.length,
      ...(feats.length && { feats: feats.length }),
      ...(direct.creatures.length && { creatures: direct.creatures.length }),
      ...(direct.psionics.length && { psionics: direct.psionics.length }),
      ...(classes.length && { classes: classes.length }),
      ...(direct.subclasses.length && { subclasses: direct.subclasses.length }),
      ...(optionalFeatures.length && { optionalFeatures: optionalFeatures.length }),
      ...(races.length && { species: races.length }),
      ...(subraces.length && { subspecies: subraces.length }),
      ...(backgrounds.length && { backgrounds: backgrounds.length }),
    },
    data: {
      ...playable.data,
      items: [...playable.data.items, ...variantItems],
      creatures: direct.creatures.length
        ? [
            ...(base.creatures ?? []),
            ...parseCreatures({ monster: direct.creatures.map(({ row }) => row) }),
          ]
        : base.creatures,
      psionics: direct.psionics.length
        ? [
            ...(base.psionics ?? []),
            ...parsePsionics({ psionic: direct.psionics.map(({ row }) => row) }),
          ]
        : base.psionics,
      classes: withSubclasses.classes,
      classFeatures: classBase.classFeatures,
      classCastingSources: classBase.classCastingSources,
      optionalfeatures: optionalFeatures.length
        ? [
            ...base.optionalfeatures,
            ...parseOptionalFeatures(
              { optionalfeature: optionalFeatures.map(({ row }) => row) },
              `homebrew:${_meta.sources.map(({ json }) => json).join('|')}`,
            ).map((row, index) => ({
              ...asObject(row),
              ...(optionalFeatures[index].choice && {
                homebrewChoice: optionalFeatures[index].choice,
              }),
            })),
          ]
        : base.optionalfeatures,
      races: races.length
        ? [
            ...base.races,
            ...(parseRaces({
              race: races.map(({ row }) => row),
              subrace: subraces.map(({ row }) => row),
            }) as Race5e[]),
          ]
        : base.races,
      backgrounds: backgrounds.length
        ? [
            ...base.backgrounds,
            ...(parseBackgrounds({
              background: backgrounds.map(({ row }) => row),
            }) as Background5e[]),
          ]
        : base.backgrounds,
      feats: feats.length
        ? [
            ...playable.data.feats,
            ...parseFeats({ feat: feats.map(({ row }) => row) }).map((row) => ({
              ...row,
              installedHomebrew: true as const,
            })),
          ]
        : playable.data.feats,
      sources: [
        ...playable.data.sources,
        ..._meta.sources
          .filter(({ json }) => usedSources.has(json) && !registeredSources.has(sourceKey(json)))
          .map(({ json, full }) => ({
            abbreviation: sourceKey(json),
            name: full,
            group: 'homebrew' as const,
            hasCharacterOptions: true,
            ...(_meta.edition === 'one' && { minimumRuleset: '2024' as const }),
          })),
      ],
      homebrewReferences: [...(base.homebrewReferences ?? []), ...references],
    },
    partial: {
      selection,
      references,
      skipped: Math.max(0, skipped),
      skippedBookChapters,
      unresolved,
      ...(additionalOptions.length && { additionalOptions }),
    },
  }
}

type PackReview =
  | Exclude<PackPreview, { ok: true }>
  | Omit<Extract<PackPreview, { ok: true }>, 'data'>

/** Validate through the ordinary parser without constructing UI indexes or exposing partial data. */
export function reviewHomebrewPack(
  raw: string,
  base: GameData,
  installed: readonly InstalledHomebrewPack[] = [],
  replacing?: InstalledHomebrewPack,
  allowMixed = false,
): PackReview {
  const result = prepareHomebrewContent(raw, base, installed, replacing, allowMixed)
  if (!result.ok) return result
  const { data: _data, ...review } = result
  return review
}

/** Prepare an additive projection for a preview. The caller retains the original document. */
export function prepareHomebrewPack(
  raw: string,
  base: GameData,
  installed: readonly InstalledHomebrewPack[] = [],
  replacing?: InstalledHomebrewPack,
  allowMixed = false,
): PackPreview {
  const result = prepareHomebrewContent(raw, base, installed, replacing, allowMixed)
  if (result.ok) result.data.lookups = buildGameDataLookups(result.data)
  return result
}

function prepareHomebrewContent(
  raw: string,
  base: GameData,
  installed: readonly InstalledHomebrewPack[] = [],
  replacing?: InstalledHomebrewPack,
  allowMixed = false,
): PackPreview {
  if (replacing) {
    const position = installed.findIndex(({ id }) => id === replacing.id)
    base = projectInstalledHomebrewContent(
      base,
      position < 0 ? installed : installed.slice(0, position),
    ).data
    installed = installed.filter(({ id }) => id !== replacing.id)
  }
  const occupied = collectCatalogSourceIds(base)
  for (const pack of installed) {
    if (pack.installed === false) continue
    for (const source of pack.sources) occupied.add(sourceKey(source.id))
  }
  const result = projectHomebrewPack(raw, base, occupied, allowMixed || undefined)
  if (result.ok && replacing) {
    const previousSources = new Set(replacing.sources.map(({ id }) => id))
    const incomingSources = result.metadata.sources
    if (
      incomingSources.length !== previousSources.size ||
      incomingSources.some(({ json }) => !previousSources.has(json))
    ) {
      return {
        ok: false,
        issues: [
          {
            kind: 'conflict',
            path: '_meta.sources',
            message: 'An update must declare the same source IDs as the installed pack.',
          },
        ],
      }
    }
  }
  return result
}

export function reviewInstalledHomebrew(base: GameData, packs: readonly InstalledHomebrewPack[]) {
  const { data: _data, ...review } = projectInstalledHomebrewContent(base, packs)
  return review
}

export function projectInstalledHomebrew(base: GameData, packs: readonly InstalledHomebrewPack[]) {
  const result = projectInstalledHomebrewContent(base, packs)
  if (result.data !== base) result.data.lookups = buildGameDataLookups(result.data)
  return result
}

function projectInstalledHomebrewContent(base: GameData, packs: readonly InstalledHomebrewPack[]) {
  let data = base
  const blocked: Record<string, PackIssue[]> = Object.create(null)
  const occupied = collectCatalogSourceIds(base)
  const active = packs.filter((pack) => pack.installed !== false)
  const applied = new Set<string>()
  const sourceCollisions = active.flatMap(({ sources }) =>
    sources.filter(({ id }) => occupied.has(sourceKey(id))).map(({ id }) => id),
  )
  for (const pack of active) {
    const result = projectHomebrewPack(pack.document, data, occupied, pack.selection)
    if (!result.ok) {
      blocked[pack.id] = result.issues
      continue
    }
    const reportedSources = result.metadata.sources.map((source) => source.json)
    if (
      reportedSources.length !== pack.sources.length ||
      reportedSources.some((id, index) => id !== pack.sources[index].id)
    ) {
      blocked[pack.id] = [
        {
          kind: 'invalid',
          path: '_meta.sources',
          message: 'The saved source IDs no longer match this file.',
        },
      ]
      continue
    }
    data = result.data
    applied.add(pack.id)
    if (result.partial?.unresolved.length) blocked[pack.id] = result.partial.unresolved
    for (const id of reportedSources) occupied.add(sourceKey(id))
  }
  return { data, blocked, sourceCollisions, applied }
}

/** Retry supported options through the same ordered importer, retaining prior approved intent. */
export function reviewStoredHomebrewOptions(
  pack: InstalledHomebrewPack,
  base: GameData,
  installed: readonly InstalledHomebrewPack[] = [pack],
) {
  if (hasUnsafeJsonNumber(pack.document)) return pack.selection
  const document = asObject(JSON.parse(pack.document))
  const preview = reviewHomebrewPack(pack.document, base, installed, pack, true)
  if (!preview.ok) return pack.selection
  const all = Object.fromEntries(
    [
      'spell',
      'item',
      'magicvariant',
      'feat',
      'class',
      'subclass',
      'race',
      'subrace',
      'background',
      'optionalfeature',
      'monster',
      'psionic',
    ].map((key) => [
      key,
      Array.isArray(document[key]) ? document[key].map((_, index) => index) : [],
    ]),
  ) as unknown as HomebrewSelection
  const selected = pack.selection ?? all
  const newlyValid = preview.partial?.selection ?? all
  return Object.fromEntries(
    Object.keys(all).map((key) => [
      key,
      [
        ...new Set([
          ...(selected[key as keyof HomebrewSelection] ?? []),
          ...(newlyValid[key as keyof HomebrewSelection] ?? []),
        ]),
      ].sort((a, b) => a - b),
    ]),
  ) as unknown as HomebrewSelection
}
