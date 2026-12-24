import { z } from 'zod'
import {
  getRaceAbilityData,
  getRaceAbilityDistributionIndices,
} from '@/lib/calculations/abilityScores'
import { getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import { isBladeDependentInvocation } from '@/lib/character/warlockInvocationSource'
import { normalizeKey } from '@/lib/provenance/normalization'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Background5e, Class5e, GameData, Race5e, Subclass5e } from '@/types/5etools'
import type { AdditionalSpellBlock } from '@/types/additionalSpells'
import {
  HOMEBREW_SPELL_ORIGIN_PREFIX,
  type HomebrewSelection,
  type InstalledHomebrewPack,
  isHomebrewDocumentWithinLimit,
  MAX_HOMEBREW_ENTITIES_PER_FAMILY,
  MAX_HOMEBREW_PACK_MIB,
  MAX_HOMEBREW_PACK_SOURCES,
} from '@/types/homebrew'
import { isCircleOfTheLand } from './circleOfTheLand'
import {
  decodeSubclassFeatureReference,
  getClassFeatureReferenceLevel,
  getDeclaredSubclassSelectionLevel,
  getSubclassFeatureIdentity,
} from './classFeatureIdentity'
import { DAMAGE_TYPE_LABELS, SP_SCHOOL_ABV_TO_FULL } from './constants'
import { readHomebrewInvocationCast } from './declaredInvocationCasting'
import { getEntityLookupKey } from './entityIdentity'
import { getHomebrewOptionalChoiceId } from './homebrewOptionalChoices'
import { prepareHomebrewOriginCopies } from './homebrewOriginCopies'
import {
  createHomebrewBackgroundValidator,
  homebrewBackgroundFields,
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
import { parseBackgrounds, parseFeats, parseItems, parseOptionalFeatures } from './parsers/basic'
import { parseClassDocument } from './parsers/classes'
import { parseRaces } from './parsers/races'
import { asObject } from './parsers/shared'
import { parseSpells } from './parsers/spells'
import playtestSourceIds from './playtestSourceIds.json'
import { associatePrimaryItemTypes } from './primaryItemTypes'
import { hasUniqueSpellRouteSource } from './spellRouteSources'
import { hasWarlockPatronSpellConfiguration } from './warlockPatronConfigurations'

// Supported projection of the 5etools brew schema at a088bfdb955c307a4e57c4280c0a8fb8ec79087a.
// Strict objects keep unknown mechanics out of the app's trusted parsed records.
const MAX_ENTITIES = MAX_HOMEBREW_ENTITIES_PER_FAMILY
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
    caption: prose.optional(),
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
          type: z.literal('entries'),
          name: prose.optional(),
          entries: entryList(entry),
          ...(allowFeatureMarker && {
            data: z.strictObject({ isFeature: z.boolean() }).optional(),
          }),
        }),
        z.strictObject({
          type: z.enum(['section', 'inset', 'insetReadaloud']),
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
const page = z.number().int().nonnegative().optional()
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
const abilityRequirement = z
  .partialRecord(z.enum(abilityNames), z.number().int().min(1).max(30))
  .refine((record) => Object.keys(record).length > 0)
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
    prerequisite: z
      .array(
        z
          .strictObject({
            level: level.optional(),
            ability: z.array(abilityRequirement).min(1).max(6).optional(),
            spellcasting: z.literal(true).optional(),
            spellcasting2020: z.literal(true).optional(),
            spellcastingFeature: z.literal(true).optional(),
          })
          .refine((record) => Object.keys(record).length > 0),
      )
      .min(1)
      .max(12)
      .optional(),
    ability: z.array(featAbility).length(1).optional(),
    repeatable: z.boolean().optional(),
  })
  .refine((row) => !row.ability || !row.repeatable)
const subclass = z.strictObject({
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
  featureType: z.tuple([z.enum(['EI', 'MV:B'])]),
  additionalSpells: z.array(z.custom<AdditionalSpellBlock>()).length(1).optional(),
  consumes: z
    .strictObject({
      name: z.literal('Superiority Die'),
      amount: z.literal(1).optional(),
    })
    .optional(),
  prerequisite: z
    .tuple([
      z.strictObject({
        level: z.union([
          level,
          z.strictObject({
            level,
            class: z.strictObject({
              name: z.enum(['Warlock', 'Fighter']),
              source: z.enum(['PHB', 'XPHB']).optional(),
              visible: z.boolean().optional(),
              visibleStats: z.boolean().optional(),
            }),
          }),
        ]),
      }),
    ])
    .optional(),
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
  authors: z.array(identity).max(32).optional(),
  convertedBy: z.array(identity).max(32).optional(),
  dateReleased: z.iso.date().optional(),
  url: z.string().min(3).max(2048).optional(),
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
    .array(z.enum(['arcane', 'divine', 'primal']))
    .min(1)
    .max(3)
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
            type: z.enum(['turn', 'round', 'minute', 'hour', 'day']),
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
      fromClassList: z.array(exactReference).min(1).max(32).optional(),
      fromSubclass: z
        .array(
          z.strictObject({
            class: exactReference,
            subclass: exactReference.extend({ shortName: identity.optional() }),
          }),
        )
        .min(1)
        .max(32)
        .optional(),
    })
    .refine(({ fromClassList, fromSubclass }) => fromClassList || fromSubclass, {
      message: 'Declare at least one class or subclass spell list.',
    }),
})

const weaponTypes = ['M', 'R', 'M|PHB', 'R|PHB', 'M|XPHB', 'R|XPHB'] as const
const armorTypes = [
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
const weaponProperty = /^[A-Z][A-Z0-9]?(?:\|X?PHB)?$/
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
        ...weaponTypes,
        ...armorTypes,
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
    reqAttune: z.boolean().optional(),
    tier: z.enum(['minor', 'major']).optional(),
    weapon: z.literal(true).optional(),
    armor: z.literal(true).optional(),
    weaponCategory: z.enum(['simple', 'martial']).optional(),
    dmg1: dice.optional(),
    dmg2: dice.optional(),
    dmgType: z.enum(Object.keys(DAMAGE_TYPE_LABELS)).optional(),
    property: z.array(z.string().regex(weaponProperty)).max(12).optional(),
    range: weaponRange.optional(),
    ac: z.number().int().min(1).max(30).optional(),
    bonusAc: fixedItemBonus.optional(),
    bonusWeapon: fixedItemBonus.optional(),
    bonusWeaponAttack: fixedItemBonus.optional(),
    bonusWeaponDamage: fixedItemBonus.optional(),
    entries: entries.optional(),
  })
  .refine(({ type, wondrous }) => type || wondrous === true, {
    path: ['type'],
    message: 'Declare a supported item type or mark the item as wondrous.',
  })
  .refine(
    ({ type, bonusAc }) => bonusAc === undefined || armorTypes.some((value) => value === type),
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
    spell: z.array(playableSpell).min(1).max(MAX_ENTITIES).optional(),
    item: z.array(item).min(1).max(MAX_ENTITIES).optional(),
  })
  .refine((pack) => pack.spell || pack.item, 'Add at least one supported spell or item.')

export interface PackIssue {
  kind: 'invalid' | 'unsupported' | 'conflict' | 'missing'
  path: string
  message: string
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
        subclasses?: number
        species?: number
        subspecies?: number
        backgrounds?: number
        optionalFeatures?: number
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
            | 'Subclass'
            | 'Species'
            | 'Subspecies'
            | 'Background'
            | 'Maneuver'
            | 'Invocation'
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
  const raw = asObject(input)
  for (const family of ['spell', 'item'] as const) {
    const rows = raw[family]
    if (Array.isArray(rows) && rows.length > MAX_ENTITIES) {
      return {
        ok: false,
        issues: [
          {
            kind: 'invalid',
            path: family,
            message: `At most ${MAX_ENTITIES} entries can be used as character options.`,
          },
        ],
      }
    }
  }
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
    for (const [routeIndex, route] of (row.classes.fromClassList ?? []).entries()) {
      const key = exactClassKey(route.name, route.source)
      const path = `spell.${index}.classes.fromClassList.${routeIndex}`
      const owners = classes.get(key)
      if (!owners?.length) {
        issues.push({
          kind: 'missing',
          path,
          message: `Class ${route.name} (${route.source}) is unavailable.`,
        })
      } else if (owners.length !== 1 || owners[0].sourceIdentityConflict || routes.has(key)) {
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
      routes.add(key)
    }
    for (const [routeIndex, route] of (row.classes.fromSubclass ?? []).entries()) {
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
    { spell: pack.spell?.slice(0, MAX_ENTITIES).map(withCanonicalSource) },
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
  const items = checkedItems
    .slice(0, MAX_ENTITIES)
    .map((row) => ({ ...row, installedHomebrew: true as const }))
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
  limit = MAX_ENTITIES,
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
    ? selectPlayableRows(
        feat,
        Array.isArray(content.feat) ? content.feat.map(directOptionBody) : undefined,
        saved ? (saved.feat ?? []) : undefined,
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
        ).flatMap(({ row, index }) => {
          const source = canonicalSource(row.source)
          const [type] = row.featureType
          const prerequisite = row.prerequisite?.[0].level
          if (!source || (type === 'EI' && row.consumes) || (type !== 'EI' && row.additionalSpells))
            return []
          if (
            typeof prerequisite === 'object' &&
            (prerequisite.class.name !== (type === 'EI' ? 'Warlock' : 'Fighter') ||
              (prerequisite.class.source !== undefined &&
                prerequisite.class.source !== classSource))
          )
            return []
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
      if (ref.split('|').length > 7 || depth > 5 || features.length >= MAX_ENTITIES) return false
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
      row: spells ? { ...option, homebrewSubclassSpells: spells } : option,
      featureIndices: features.map(({ index }) => index),
    })
  }
  return {
    canUseRows,
    feats,
    subclasses,
    projectSpecies,
    backgroundCandidates,
    copyIssues,
    projectOptionalFeatures,
  }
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
  const direct = projectDirectOptions(content, _meta, base, saved)
  const byParent = new Map<Class5e, Subclass5e[]>()
  for (const { parent, row } of direct.subclasses) {
    const rows = byParent.get(parent) ?? []
    rows.push(row)
    byParent.set(parent, rows)
  }
  const withSubclasses = byParent.size
    ? {
        ...base,
        classes: base.classes.map((parent) => {
          const added = byParent.get(parent)
          return added
            ? { ...parent, subclasses: [...(parent.subclasses ?? []), ...added] }
            : parent
        }),
      }
    : base
  const { spell: rawSpells, item: rawItems } = content
  const canUseSpellAndItemRows = direct.canUseRows && asObject(content._meta).unlisted !== true
  // Apply the playable cap after catalog validation so invalid rows can't displace usable ones.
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
  const unresolved: PackIssue[] = [...direct.copyIssues]
  if (saved) {
    for (const [family, rows, indexes] of [
      ['spell', spells, saved.spell],
      ['item', items, saved.item],
      ['feat', direct.feats, saved.feat ?? []],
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
      spells = spells.slice(0, MAX_ENTITIES)
      items = items.slice(0, MAX_ENTITIES)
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
  const { races, subraces } = direct.projectSpecies(playable.data)
  const optionalFeatures = direct.projectOptionalFeatures(playable.data)
  let backgrounds = direct.backgroundCandidates
  if (backgrounds.length) {
    const validateBackground = createHomebrewBackgroundValidator(
      playable.data,
      new Set(_meta.sources.map(({ json }) => nameKey(json))),
      direct.feats.map(({ row }) => row),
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
    ...(direct.feats.length && { feat: direct.feats.map(({ index }) => index) }),
    ...(direct.subclasses.length && { subclass: direct.subclasses.map(({ index }) => index) }),
    ...(optionalFeatures.length && {
      optionalfeature: optionalFeatures.map(({ index }) => index),
    }),
    ...(races.length && { race: races.map(({ index }) => index) }),
    ...(subraces.length && { subrace: subraces.map(({ index }) => index) }),
    ...(backgrounds.length && { background: backgrounds.map(({ index }) => index) }),
  }
  const approved = new Set([
    ...selection.spell.map((index) => `spell.${index}`),
    ...selection.item.map((index) => `item.${index}`),
    ...direct.feats.map(({ index }) => `feat.${index}`),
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
    !direct.feats.length &&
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
    ...direct.feats.map(({ index, row: { name, source } }) => ({
      name,
      source,
      id: `feat.${index}`,
      kind: 'Feat' as const,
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
      kind: row.featureType[0] === 'MV:B' ? ('Maneuver' as const) : ('Invocation' as const),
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
  const usedSources = new Set(additionalOptions.map(({ source }) => source))
  const registeredSources = new Set(playable.data.sources.map(({ abbreviation }) => abbreviation))
  return {
    ...playable,
    counts: {
      ...playable.counts,
      ...(direct.feats.length && { feats: direct.feats.length }),
      ...(direct.subclasses.length && { subclasses: direct.subclasses.length }),
      ...(optionalFeatures.length && { optionalFeatures: optionalFeatures.length }),
      ...(races.length && { species: races.length }),
      ...(subraces.length && { subspecies: subraces.length }),
      ...(backgrounds.length && { backgrounds: backgrounds.length }),
    },
    data: {
      ...playable.data,
      classes: withSubclasses.classes,
      optionalfeatures: optionalFeatures.length
        ? [
            ...base.optionalfeatures,
            ...parseOptionalFeatures(
              { optionalfeature: optionalFeatures.map(({ row }) => row) },
              `homebrew:${_meta.sources.map(({ json }) => json).join('|')}`,
            ).map((row, index) => ({
              ...asObject(row),
              homebrewChoice: optionalFeatures[index].choice,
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
      feats: direct.feats.length
        ? [
            ...playable.data.feats,
            ...parseFeats({ feat: direct.feats.map(({ row }) => row) }).map((row) => ({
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

/** Prepare an additive projection for a preview. The caller retains the original document. */
export function prepareHomebrewPack(
  raw: string,
  base: GameData,
  installed: readonly InstalledHomebrewPack[] = [],
  replacing?: InstalledHomebrewPack,
  allowMixed = false,
): PackPreview {
  if (replacing) {
    installed = installed.filter(({ id }) => id !== replacing.id)
    base = projectInstalledHomebrew(base, installed).data
  }
  const occupied = collectCatalogSourceIds(base)
  for (const pack of installed) {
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
  if (result.ok) result.data.lookups = buildGameDataLookups(result.data)
  return result
}

export function projectInstalledHomebrew(base: GameData, packs: readonly InstalledHomebrewPack[]) {
  let data = base
  const blocked: Record<string, PackIssue[]> = Object.create(null)
  const occupied = collectCatalogSourceIds(base)
  const sourceCollisions = packs.flatMap(({ sources }) =>
    sources.filter(({ id }) => occupied.has(sourceKey(id))).map(({ id }) => id),
  )
  for (const pack of packs) {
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
    if (result.partial?.unresolved.length) blocked[pack.id] = result.partial.unresolved
    for (const id of reportedSources) occupied.add(sourceKey(id))
  }
  if (data !== base) data.lookups = buildGameDataLookups(data)
  return { data, blocked, sourceCollisions }
}
