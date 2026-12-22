import { z } from 'zod'
import {
  getRaceAbilityData,
  getRaceAbilityDistributionIndices,
} from '@/lib/calculations/abilityScores'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Background5e, Class5e, GameData, Race5e, Subclass5e } from '@/types/5etools'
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
import { SP_SCHOOL_ABV_TO_FULL } from './constants'
import { getEntityLookupKey } from './entityIdentity'
import { prepareHomebrewOriginCopies } from './homebrewOriginCopies'
import {
  createHomebrewBackgroundValidator,
  homebrewBackgroundFields,
  homebrewSpeciesFields,
} from './homebrewOrigins'
import { collectHomebrewReferences } from './homebrewReferences'
import reservedSourceIds from './homebrewReservedSources.json'
import {
  createHomebrewSubclassSpellParser,
  homebrewSubclassSpellBlocks,
} from './homebrewSubclassSpells'
import { buildGameDataLookups } from './lookups'
import { parseBackgrounds, parseFeats, parseItems } from './parsers/basic'
import { parseClassDocument } from './parsers/classes'
import { parseRaces } from './parsers/races'
import { asObject } from './parsers/shared'
import { parseSpells } from './parsers/spells'
import playtestSourceIds from './playtestSourceIds.json'
import { associatePrimaryItemTypes } from './primaryItemTypes'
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
const prose = z
  .string()
  .min(1)
  .max(8192)
  .refine((value) => !value.includes('{#'), 'Entry references are unsupported.')
const entryList = (entry: z.ZodType) => z.array(entry).min(1).max(32)
const tableCell = z.union([prose, z.literal(''), z.number()])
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
})
const subrace = z.strictObject({
  ...originIdentity,
  ...homebrewSpeciesFields,
  size: homebrewSpeciesFields.size.optional(),
  speed: homebrewSpeciesFields.speed.optional(),
  raceName: identity,
  raceSource: identity,
  sizeEntry: originEntry.optional(),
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
    name: identity,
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
const measuredDistance = z.strictObject({
  type: z.enum(['feet', 'miles']),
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
const spell = z.strictObject({
  ...exactReference.shape,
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
    z.strictObject({
      type: z.literal('point'),
      distance: z.union([
        z.strictObject({ type: z.enum(['self', 'touch', 'sight', 'unlimited', 'plane']) }),
        measuredDistance,
      ]),
    }),
    z.strictObject({
      type: z.enum(['line', 'cone', 'radius', 'sphere', 'hemisphere', 'cylinder', 'cube']),
      distance: measuredDistance,
    }),
  ]),
  duration: z
    .array(
      z.discriminatedUnion('type', [
        z.strictObject({ type: z.literal('instant') }),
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
            consume: z.boolean().optional(),
          }),
        ])
        .optional(),
    })
    .optional(),
  meta: z.strictObject({ ritual: z.boolean().optional() }).optional(),
  damageInflict: tags([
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
  ]),
  conditionInflict: z.array(identity).max(32).optional(),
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
  entriesHigherLevel: z
    .array(z.strictObject({ type: z.literal('entries'), name: identity, entries }))
    .max(4)
    .optional(),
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

const item = z
  .strictObject({
    ...exactReference.shape,
    page,
    type: z
      .enum(['G', 'G|PHB', 'G|XPHB', 'A', 'A|PHB', 'A|XPHB', 'P', 'P|PHB', 'P|XPHB'])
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
    entries: entries.optional(),
  })
  .refine(({ type, wondrous }) => type || wondrous === true, {
    path: ['type'],
    message: 'Declare a supported item type or mark the item as wondrous.',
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
          kind: 'Feat' | 'Subclass' | 'Species' | 'Subspecies' | 'Background'
          id: string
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
    { spell: pack.spell?.map(withCanonicalSource) },
    {
      origin: `${HOMEBREW_SPELL_ORIGIN_PREFIX}${[...sources.values()].map((id) => id.toLowerCase()).join('|')}`,
    },
  ) as GameData['spells']
  const items = associatePrimaryItemTypes(
    parseItems({
      item: pack.item?.map(({ value, ...row }) => ({
        ...withCanonicalSource(row),
        ...(value != null && { value }),
      })),
    }) as GameData['items'],
    base.itemTypes,
    base.itemEntries ?? [],
  )
  for (const [index, row] of items.entries()) {
    if (!row.type && row.wondrous) continue
    if (!row.primaryItemTypeText || row.primaryItemTypeText.diagnostics?.length) {
      issues.push({
        kind: row.primaryItemTypeText ? 'conflict' : 'missing',
        path: `item.${index}.type`,
        message: `Item type ${row.type} must resolve to one usable definition.`,
      })
    }
  }
  if (issues.length) return { ok: false, issues }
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
])
// Supported origins resolve only exact dependencies, and equipment amounts are already in copper.
const directOriginMetadataKeys = new Set([
  ...directOptionMetadataKeys,
  'dependencies',
  'internalCopies',
  'currencyConversions',
])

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
    .slice(0, MAX_ENTITIES)
}

function directOptionBody(row: unknown) {
  // Asset pointers and availability flags have no bearing on the character record.
  const { foundryImg, hasFluff, hasFluffImages, ...body } = asObject(row)
  return body
}

function originBody(value: unknown) {
  const { fluff, foundrySystem, foundryEffects, alias, ...body } = directOptionBody(value)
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
  const canUseRows = metaKeys.every((key) => directOptionMetadataKeys.has(key))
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
  const children = Array.isArray(content.subrace) ? content.subrace : []
  const declaredParents = new Set(children.map(subraceParentKey))
  const childCandidates = selectOrigins(subrace, 'subrace', (row) => {
    const child = namedRowKey(row)
    const parent = subraceParentKey(row)
    if (child && parent) return `${parent}|${child}`
  })
  const compatibleSpecies = (row: z.infer<typeof subrace> | z.infer<typeof race>) =>
    metadata.edition === 'classic' || (!row.ability && !row.languageProficiencies)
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
  const candidates = canUseRows
    ? selectPlayableRows(
        subclass,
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
  for (const { row, index } of candidates) {
    const source = canonicalSource(row.source)
    if (!source || (row.edition && row.edition !== metadata.edition)) continue
    const parentKey = exactClassKey(row.className, row.classSource)
    if (shortNames.get(`${parentKey}|${entityKey(row.shortName, source)}`) !== 1) continue
    const owners = base.classes.filter(
      ({ name, source }) => exactClassKey(name, source) === parentKey,
    )
    const [parent] = owners
    if (owners.length !== 1 || parent.sourceIdentityConflict) continue
    const book = base.sources.find(
      ({ abbreviation }) => sourceKey(abbreviation) === sourceKey(parent.source),
    )
    if (!getSourceCompatibility(book ?? parent.source, edition).compatible) continue
    const selectionLevel = getDeclaredSubclassSelectionLevel(parent.classFeatureRefs)
    if (!selectionLevel) continue
    const spells =
      row.additionalSpells && parseSubclassSpells(row.additionalSpells, parent, selectionLevel)
    if (row.additionalSpells && !spells) continue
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
  return { feats, subclasses, races, subraces, backgroundCandidates }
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
  // Metadata directives can change record meaning. Only ordinary bookkeeping is
  // safe to ignore when projecting an otherwise supported row for character use.
  const canUseRows = Object.keys(asObject(content._meta)).every((key) =>
    playableMetadataKeys.has(key),
  )
  let spells = canUseRows ? selectPlayableRows(playableSpell, content.spell, saved?.spell) : []
  let items = canUseRows ? selectPlayableRows(item, content.item, saved?.item) : []
  let playable: Extract<PackPreview, { ok: true }> = envelope
  const unresolved: PackIssue[] = []
  if (saved) {
    for (const [family, rows, indexes] of [
      ['spell', spells, saved.spell],
      ['item', items, saved.item],
      ['feat', direct.feats, saved.feat ?? []],
      ['subclass', direct.subclasses, saved.subclass ?? []],
      ['race', direct.races, saved.race ?? []],
      ['subrace', direct.subraces, saved.subrace ?? []],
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
  for (const index of saved?.background ?? []) {
    if (!backgrounds.some((entry) => entry.index === index))
      unresolved.push({
        kind: 'unsupported',
        path: `background.${index}`,
        message: 'This previously installed character option no longer passes validation.',
      })
  }
  const selection: HomebrewSelection = saved ?? {
    spell: playable.counts.spells ? spells.map(({ index }) => index) : [],
    item: playable.counts.items ? items.map(({ index }) => index) : [],
    ...(direct.feats.length && { feat: direct.feats.map(({ index }) => index) }),
    ...(direct.subclasses.length && { subclass: direct.subclasses.map(({ index }) => index) }),
    ...(direct.races.length && { race: direct.races.map(({ index }) => index) }),
    ...(direct.subraces.length && { subrace: direct.subraces.map(({ index }) => index) }),
    ...(backgrounds.length && { background: backgrounds.map(({ index }) => index) }),
  }
  const approved = new Set([
    ...selection.spell.map((index) => `spell.${index}`),
    ...selection.item.map((index) => `item.${index}`),
    ...direct.feats.map(({ index }) => `feat.${index}`),
    ...direct.subclasses.map(({ index }) => `subclass.${index}`),
    ...direct.subclasses.flatMap(({ featureIndices }) =>
      featureIndices.map((index) => `subclassFeature.${index}`),
    ),
    ...direct.races.map(({ index }) => `race.${index}`),
    ...direct.subraces.map(({ index }) => `subrace.${index}`),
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
    !direct.races.length &&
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
    })),
    ...(
      [
        ['race', 'Species', direct.races],
        ['subrace', 'Subspecies', direct.subraces],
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
      ...(direct.races.length && { species: direct.races.length }),
      ...(direct.subraces.length && { subspecies: direct.subraces.length }),
      ...(backgrounds.length && { backgrounds: backgrounds.length }),
    },
    data: {
      ...playable.data,
      classes: withSubclasses.classes,
      races: direct.races.length
        ? [
            ...base.races,
            ...(parseRaces({
              race: direct.races.map(({ row }) => row),
              subrace: direct.subraces.map(({ row }) => row),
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
