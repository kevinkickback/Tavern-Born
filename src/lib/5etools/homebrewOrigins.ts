import { z } from 'zod'
import {
  getNormalizedItemTraits,
  isSelectableEquipmentItem,
} from '@/lib/calculations/itemClassification'
import { isCommonLanguage } from '@/lib/calculations/languageOrigin'
import { ALL_SKILLS } from '@/lib/calculations/skillNames'
import { parseFeatGrantBlocks } from '@/lib/provenance/applyFeatAndOptionalFeatureGrants'
import { getFeatSelectionKey } from '@/lib/provenance/featSelectionIdentity'
import { normalizeGenericToolChoice, normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import { getSourceCompatibility } from '@/lib/sourceCompatibility'
import type { Background5e, Feat5e, GameData, Item5e } from '@/types/5etools'
import type { StartingItemReference } from '@/types/character'
import { homebrewFixedArmorGrants, homebrewFixedWeaponGrants } from './homebrewChoiceRules'
import { buildItemTypeLookup } from './lookups'
import { isPublicCoreItem } from './playerItemAvailability'
import { DAMAGE_TYPE_LABEL_FALLBACKS } from './rulesetMetadata'
import type { EquipmentEntry } from './startingEquipment'
import { exactStartingItemUid, startingItemKey } from './startingEquipmentIdentity'
import {
  createStartingEquipmentPolicy,
  getStartingEquipmentCandidates,
} from './startingEquipmentPolicy'

const edition = z.enum(['classic', 'one']).optional()
const ability = z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha'])
const smallInteger = z.number().int().min(1).max(6)
const namedOption = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^|{}\p{Cc}]+$/u)
  .refine((name) => !(normalizeOwnerIdentity(name) in Object.prototype))
const unique = (values: string[]) =>
  new Set(values.map(normalizeOwnerIdentity)).size === values.length
const skills = new Set(ALL_SKILLS.map(normalizeOwnerIdentity))

function proficiencies(domain: 'skill' | 'tool' | 'language') {
  const known = (name: string) => {
    const key = normalizeOwnerIdentity(name)
    if (domain === 'skill') return skills.has(key)
    if (domain === 'language') return !['other', 'any', 'anystandard', 'choose'].includes(key)
    return true
  }
  const choice = z
    .strictObject({
      from: z
        .array(
          namedOption.refine(
            (name) => known(name) && (domain !== 'language' || !isCommonLanguage(name)),
          ),
        )
        .min(1)
        .max(24)
        .refine(unique),
      count: smallInteger.optional(),
    })
    .refine(({ from, count }) => from.length >= (count ?? 1))
  return z
    .array(
      z.record(namedOption, z.union([z.literal(true), smallInteger, choice])).refine((record) => {
        const fields = Object.entries(record)
        return (
          fields.length > 0 &&
          unique(fields.map(([key]) => key)) &&
          fields.every(([key, rule]) => {
            if (key === 'choose')
              return (
                domain !== 'tool' &&
                typeof rule === 'object' &&
                rule.from.filter(
                  (name) =>
                    !fields.some(
                      ([fixed, value]) =>
                        value === true &&
                        normalizeOwnerIdentity(fixed) === normalizeOwnerIdentity(name),
                    ),
                ).length >= (rule.count ?? 1)
              )
            if (key === 'anyStandard') return domain === 'language' && typeof rule === 'number'
            if (key === 'any') return typeof rule === 'number'
            if (domain === 'tool' && normalizeGenericToolChoice(key))
              return typeof rule !== 'object'
            return known(key) && rule === true
          })
        )
      }),
    )
    .length(1)
    .optional()
}

const abilityPool = z.array(ability).min(1).max(6).refine(unique)
const abilityChange = z
  .number()
  .int()
  .min(-4)
  .max(4)
  .refine((value) => value !== 0)
  .optional()
const speciesAbility = z
  .array(
    z
      .strictObject({
        str: abilityChange,
        dex: abilityChange,
        con: abilityChange,
        int: abilityChange,
        wis: abilityChange,
        cha: abilityChange,
        choose: z
          .union([
            z
              .strictObject({
                from: abilityPool.optional(),
                count: smallInteger.optional(),
                amount: z.number().int().min(1).max(4).optional(),
              })
              .refine(({ from, count }) => (from?.length ?? 6) >= (count ?? 1)),
            z.strictObject({
              weighted: z
                .strictObject({
                  from: abilityPool,
                  weights: z.array(z.number().int().min(1).max(4)).min(1).max(6),
                })
                .refine(({ from, weights }) => from.length >= weights.length),
            }),
          ])
          .optional(),
      })
      .refine((record) => Object.keys(record).length > 0),
  )
  .min(1)
  .max(3)
  .optional()
const move = z.number().int().min(0).max(200)
const mode = z.union([move, z.literal(true)]).optional()
const speed = z.union([
  move,
  z.strictObject({
    walk: move,
    climb: mode,
    swim: mode,
    fly: mode,
    burrow: mode,
    canHover: z.boolean().optional(),
  }),
])
const size = z
  .array(z.enum(['T', 'S', 'M', 'L', 'H', 'G']))
  .min(1)
  .max(6)
  .refine(unique)
const damageTypes = new Set(Object.values(DAMAGE_TYPE_LABEL_FALLBACKS).map(normalizeOwnerIdentity))
export const homebrewSpeciesConditions: ReadonlySet<string> = new Set([
  'blinded',
  'charmed',
  'deafened',
  'exhaustion',
  'frightened',
  'grappled',
  'incapacitated',
  'invisible',
  'paralyzed',
  'petrified',
  'poisoned',
  'prone',
  'restrained',
  'stunned',
  'unconscious',
])

export const homebrewSpeciesFields = {
  size,
  speed,
  edition,
  ability: speciesAbility,
  age: z
    .strictObject({
      mature: z.number().int().nonnegative().optional(),
      max: z.number().int().positive().optional(),
    })
    .optional(),
  creatureTypes: z.array(namedOption).min(1).max(4).refine(unique).optional(),
  traitTags: z.array(namedOption).max(32).optional(),
  darkvision: z.number().int().min(1).max(200).optional(),
  resist: z
    .array(namedOption.refine((type) => damageTypes.has(normalizeOwnerIdentity(type))))
    .max(16)
    .optional(),
  immune: z
    .array(namedOption.refine((type) => damageTypes.has(normalizeOwnerIdentity(type))))
    .max(16)
    .optional(),
  conditionImmune: z
    .array(
      namedOption.refine((name) => homebrewSpeciesConditions.has(normalizeOwnerIdentity(name))),
    )
    .max(16)
    .optional(),
  skillProficiencies: proficiencies('skill'),
  toolProficiencies: proficiencies('tool'),
  languageProficiencies: proficiencies('language'),
  armorProficiencies: homebrewFixedArmorGrants,
  weaponProficiencies: homebrewFixedWeaponGrants,
}

const backgroundAbility = z
  .array(
    z.strictObject({
      choose: z.strictObject({
        weighted: z.strictObject({
          from: abilityPool.min(3),
          weights: z.union([
            z.tuple([z.literal(2), z.literal(1)]),
            z.tuple([z.literal(1), z.literal(1), z.literal(1)]),
          ]),
        }),
      }),
    }),
  )
  .min(1)
  .max(2)
const featReference = z
  .string()
  .max(257)
  .regex(/^[^;|{}\p{Cc}]+\|[^|{}\p{Cc}]+$/u)
  .refine((uid) => uid.split('|').every((part) => part.trim()))
const backgroundFeat = z.tuple([
  z.union([
    z.strictObject({
      anyFromCategory: z.strictObject({
        category: z.tuple([z.literal('O')]),
        count: z.literal(1).optional(),
      }),
    }),
    z.record(featReference, z.literal(true)).refine((record) => Object.keys(record).length === 1),
  ]),
])
const itemUid = z
  .string()
  .max(257)
  .refine((uid) => !!exactStartingItemUid(uid))
const copper = z.number().int().min(0).max(1_000_000)
const quantity = z.number().int().min(1).max(100).optional()
const gearLabel = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .regex(/^[^{}\p{Cc}]+$/u)
const gear = z.union([
  itemUid,
  z.strictObject({
    item: itemUid,
    quantity,
    containsValue: copper.optional(),
    displayName: gearLabel.optional(),
  }),
  z.strictObject({ special: gearLabel, quantity, containsValue: copper.optional() }),
  z.strictObject({ value: copper }),
])
const blocksOf = <T extends z.ZodType>(entry: T, minimumEntries = 1) =>
  z
    .array(
      z
        .record(z.string().regex(/^(?:_|[a-zA-Z])$/), z.array(entry).min(minimumEntries).max(32))
        .refine((block) => Object.keys(block).length > 0 && unique(Object.keys(block))),
    )
    .max(16)

const equipmentBlocks = blocksOf(gear)
export const homebrewEquipmentChoiceTypes = [
  'weaponSimple',
  'weaponSimpleMelee',
  'weaponMartial',
  'weaponMartialMelee',
  'instrumentMusical',
  'toolArtisan',
  'setGaming',
] as const
const classEquipmentBlocks = blocksOf(
  z.union([
    ...gear.options,
    z.strictObject({
      equipmentType: z.enum(homebrewEquipmentChoiceTypes),
      quantity,
      displayName: gearLabel.optional(),
      containsValue: copper.optional(),
    }),
  ]),
  0,
)

export const homebrewClassEquipment = z.strictObject({
  defaultData: classEquipmentBlocks.optional(),
  additionalFromBackground: z.boolean().optional(),
  default: z.array(z.string().max(8192)).max(16).optional(),
  entries: z.array(z.string().max(8192)).max(32).optional(),
  goldAlternative: z.string().max(8192).optional(),
})

export const homebrewBackgroundFields = {
  edition,
  ability: backgroundAbility.optional(),
  feats: backgroundFeat.optional(),
  skillProficiencies: proficiencies('skill'),
  languageProficiencies: proficiencies('language'),
  toolProficiencies: proficiencies('tool'),
  startingEquipment: equipmentBlocks.optional(),
}

function createHomebrewOriginSourceValidator(
  data: GameData,
  incomingSources: ReadonlySet<string>,
  edition: 'classic' | 'one',
) {
  const books = new Map(
    data.sources.map((book) => [normalizeOwnerIdentity(book.abbreviation), book]),
  )
  const ruleset = edition === 'one' ? '2024' : '2014'
  return (source: string, owner: string) => {
    const id = normalizeOwnerIdentity(source)
    const book = books.get(id)
    return incomingSources.has(id)
      ? id === normalizeOwnerIdentity(owner)
      : book?.group !== 'homebrew' &&
          book?.hasCharacterOptions !== false &&
          getSourceCompatibility(book ?? source, ruleset).compatible
  }
}

export function createHomebrewItemReferenceResolver(
  data: GameData,
  incomingSources: ReadonlySet<string>,
  edition: 'classic' | 'one',
) {
  const canUse = createHomebrewOriginSourceValidator(data, incomingSources, edition)
  const ruleset = edition === 'one' ? '2024' : '2014'
  const items = new Map<string, Item5e | undefined>()
  for (const item of [...data.items, ...data.itemsBase]) {
    const key = startingItemKey(item)
    items.set(key, items.has(key) ? undefined : item)
  }
  return (source: string, reference: StartingItemReference): Item5e | undefined => {
    const item = items.get(startingItemKey(reference))
    return item &&
      (canUse(item.source, source) || isPublicCoreItem(item, ruleset)) &&
      isSelectableEquipmentItem(item) &&
      !item.sourceIdentityConflict
      ? item
      : undefined
  }
}

/** Resolve fixed weapon targets using the same permitted concrete items for every owner. */
export function createHomebrewWeaponReferenceValidator(
  data: GameData,
  incomingSources: ReadonlySet<string>,
  edition: 'classic' | 'one',
) {
  const resolveItem = createHomebrewItemReferenceResolver(data, incomingSources, edition)
  const items = [...data.items, ...data.itemsBase]
  return (source: string, reference: { name: string; source?: string }) => {
    const eligible = (target: StartingItemReference) => {
      const item = resolveItem(source, target)
      return !!item && getNormalizedItemTraits(item).isWeapon
    }
    return reference.source
      ? eligible({ name: reference.name, source: reference.source })
      : items.some(
          (item) =>
            normalizeOwnerIdentity(item.name) === normalizeOwnerIdentity(reference.name) &&
            eligible(item),
        )
  }
}

function createHomebrewStartingEquipmentValidator(
  data: GameData,
  incomingSources: ReadonlySet<string>,
  edition: 'classic' | 'one',
) {
  const resolveItem = createHomebrewItemReferenceResolver(data, incomingSources, edition)
  return (
    source: string,
    blocks: readonly Record<string, readonly EquipmentEntry[]>[] | undefined,
  ) =>
    (blocks ?? []).every((block) =>
      Object.values(block).every((entries) =>
        entries.every((entry) => {
          const uid = typeof entry === 'string' ? entry : 'item' in entry ? entry.item : undefined
          if (!uid) return true
          const reference = exactStartingItemUid(uid)
          return !!reference && !!resolveItem(source, reference)
        }),
      ),
    )
}

/** Certify native class selectors with the same declaration, pool and address used at selection. */
export function createHomebrewClassEquipmentValidator(
  data: GameData,
  incomingSources: ReadonlySet<string>,
  edition: 'classic' | 'one',
) {
  const resolveItem = createHomebrewItemReferenceResolver(data, incomingSources, edition)
  const canUse = createHomebrewOriginSourceValidator(data, incomingSources, edition)
  const ruleset = edition === 'one' ? '2024' : '2014'
  const items = [...data.items, ...data.itemsBase]
  const itemTypes = buildItemTypeLookup(data.itemTypes)
  return (owner: { name: string; source: string }, kit: z.infer<typeof homebrewClassEquipment>) => {
    // Native prose is manual setup; only explicit structured declarations grant equipment.
    if (kit.defaultData === undefined) return undefined
    let groupPolicy: ReturnType<typeof createStartingEquipmentPolicy> | undefined
    for (const [block, options] of kit.defaultData.entries()) {
      for (const [option, entries] of Object.entries(options)) {
        for (const [entryIndex, entry] of entries.entries()) {
          const uid = typeof entry === 'string' ? entry : 'item' in entry ? entry.item : undefined
          if (!uid) continue
          const reference = exactStartingItemUid(uid)
          if (!reference)
            return 'Starting items must name exact compatible printings from Game Data or this source.'
          if (resolveItem(owner.source, reference)) continue
          // Keep all exact identity evidence. A group is metadata, never a concrete grant.
          groupPolicy ??= createStartingEquipmentPolicy(
            { originSystem: ruleset, allowedSources: [owner.source] },
            { ...owner, kind: 'class' },
            kit,
            items,
            items,
            itemTypes,
          )
          const group = groupPolicy.raw.get(startingItemKey(reference))
          if (
            !group ||
            !Array.isArray(group.items) ||
            (!canUse(group.source, owner.source) && !isPublicCoreItem(group, ruleset))
          )
            return 'Starting items must name exact compatible printings from Game Data or this source.'
          const pool = getStartingEquipmentCandidates(groupPolicy, block, undefined, reference, {
            option,
            entry: entryIndex,
            displayName:
              typeof entry === 'object' && 'displayName' in entry ? entry.displayName : undefined,
          })
          if (pool.diagnostic) return pool.diagnostic
          if (pool.relation !== 'any')
            return 'Proficiency-dependent class equipment choices need manual review.'
          if (!pool.candidates.length)
            return 'This starting item group has no compatible available equipment.'
          if (pool.candidates.some((item) => !resolveItem(owner.source, item)))
            return 'Starting item group members must name exact compatible printings from Game Data or this source.'
        }
      }
    }
    const generic = kit.defaultData.flatMap((block, blockIndex) =>
      Object.entries(block).flatMap(([option, entries]) =>
        entries.flatMap((entry, entryIndex) =>
          typeof entry === 'object' && 'equipmentType' in entry
            ? [{ entry, block: blockIndex, option, entryIndex }]
            : [],
        ),
      ),
    )
    if (!generic.length) return undefined
    const eligible = items.filter((item) => resolveItem(owner.source, item))
    const policy = createStartingEquipmentPolicy(
      {
        originSystem: edition === 'one' ? '2024' : '2014',
        allowedSources: [...new Set([owner.source, ...eligible.map(({ source }) => source)])],
      },
      { ...owner, kind: 'class' },
      kit,
      eligible,
      eligible,
      itemTypes,
    )
    for (const { entry, block, option, entryIndex } of generic) {
      if (!kit.default?.[block]?.trim())
        return 'Add native equipment rules for every block with an item choice.'
      const pool = getStartingEquipmentCandidates(policy, block, entry.equipmentType, undefined, {
        option,
        entry: entryIndex,
        displayName: entry.displayName,
      })
      if (pool.diagnostic) return pool.diagnostic
      if (pool.relation !== 'any')
        return 'Proficiency-dependent class equipment choices need manual review.'
      if (!pool.candidates.length)
        return 'This starting item choice has no compatible available equipment.'
    }
    return undefined
  }
}

/** Check exact structured grant dependencies before the native parser can publish the option. */
export function createHomebrewBackgroundValidator(
  data: GameData,
  incomingSources: ReadonlySet<string>,
  localFeats: readonly Feat5e[],
  edition: 'classic' | 'one',
) {
  const canUse = createHomebrewOriginSourceValidator(data, incomingSources, edition)
  const validateEquipment = createHomebrewStartingEquipmentValidator(data, incomingSources, edition)
  const feats = [...data.feats, ...localFeats]
  return (
    background: Pick<
      Background5e,
      'ability' | 'feats' | 'startingEquipment' | 'languageProficiencies' | 'source'
    >,
  ) => {
    if (edition === 'classic' && (background.ability || background.feats)) return false
    if (edition === 'one') {
      if (!background.ability?.length || background.languageProficiencies) return false
      const [grant] = parseFeatGrantBlocks(background.feats)
      const eligible = (feat: Feat5e) =>
        feat.category === 'O' &&
        canUse(feat.source, background.source) &&
        !feat.sourceIdentityConflict
      if (grant?.type === 'fixed') {
        const matches = feats.filter(
          (feat) => getFeatSelectionKey(feat) === getFeatSelectionKey(grant),
        )
        if (matches.length !== 1 || !eligible(matches[0])) return false
      } else if (grant?.type !== 'chooseFromCategory' || !feats.some(eligible)) {
        return false
      }
    }
    const blocks = background.startingEquipment as z.infer<typeof equipmentBlocks> | undefined
    return validateEquipment(background.source, blocks)
  }
}
