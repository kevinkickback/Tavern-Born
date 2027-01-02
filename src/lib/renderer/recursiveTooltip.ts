import {
  getClassFeatureIdentity,
  getSubclassFeatureIdentity,
} from '@/lib/5etools/classFeatureIdentity'
import { getItemRulesEntries, type ItemTextContext } from '@/lib/5etools/itemTypeEntries'
import { buildItemPropertyLookup } from '@/lib/5etools/lookups'
import { getPsionicEntries } from '@/lib/5etools/psionicEntries'
import { resolvePsionic } from '@/lib/5etools/psionics'
import { formatSourcePage } from '@/lib/5etools/sourceCitation'
import { itemGroupMemberReference } from '@/lib/5etools/startingEquipmentIdentity'
import { collectLayerSubclassFeatures } from '@/lib/5etools/subclassFeatureCatalog'
import {
  buildWeaponPreviewPropertyLookup,
  matchesWeaponPreviewProperties,
} from '@/lib/5etools/weaponPreviewFilter'
import {
  getArmorCategoryLabel,
  getNormalizedItemTraits,
  inferArmorCategory,
  inferWeaponRange,
} from '@/lib/calculations/itemClassification'
import { toTitleCase } from '@/lib/calculations/raceUtils'
import { buildCatalogItemDetailFields } from '@/lib/itemDetailFields'
import { ITEM_TAG_DEFAULT_SOURCE, renderEntry } from '@/lib/renderer'
import type {
  Class5e,
  Creature5e,
  Item5e,
  ItemProperty5e,
  Psionic5e,
  Spell5e,
} from '@/types/5etools'

interface TooltipEntityLike {
  name?: string
  shortName?: string
  source?: string
  page?: import('@/types/5etools').SourcePage
  level?: number
  sourceIdentityConflict?: boolean
  _sourceType?: string
  entries?: unknown[]
  className?: string
  classSource?: string
  subclassShortName?: string
  subclassSource?: string
}

export interface RecursiveReference {
  kind: string
  name: string
  source?: string
  className?: string
  classSource?: string
  subclassName?: string
  subclassSource?: string
  level?: number | null
}

export interface RecursiveTooltipData {
  title: string
  subtitle?: string
  html?: string
  key?: string
  creature?: Creature5e
}

export interface RecursiveLookup {
  itemTextContext?: ItemTextContext
  itemPropertyByAbbr?: Record<string, string>
  weaponPreviewPropertyLookup?: Record<string, string | undefined>
  spells: Map<string, Spell5e>
  getLoadedReferences?: () => RecursiveLookup
  items: Map<string, TooltipEntityLike>
  baseItems?: readonly Item5e[]
  feats: Map<string, TooltipEntityLike>
  races: Map<string, TooltipEntityLike>
  classes: Map<string, TooltipEntityLike>
  backgrounds: Map<string, TooltipEntityLike>
  optionalfeatures: Map<string, TooltipEntityLike>
  psionics?: Map<string, TooltipEntityLike>
  actions: Map<string, TooltipEntityLike>
  conditions: Map<string, TooltipEntityLike>
  diseases: Map<string, TooltipEntityLike>
  statuses: Map<string, TooltipEntityLike>
  deities: Map<string, TooltipEntityLike>
  skills: Map<string, TooltipEntityLike>
  senses: Map<string, TooltipEntityLike>
  variantrules: Map<string, TooltipEntityLike>
  languages: Map<string, TooltipEntityLike>
  traps: Map<string, TooltipEntityLike>
  hazards: Map<string, TooltipEntityLike>
  rewards: Map<string, TooltipEntityLike>
  creatures: Map<string, Creature5e>
  classFeatures: Map<string, TooltipEntityLike>
  subclasses: Map<string, TooltipEntityLike>
  subclassFeatures: Map<string, TooltipEntityLike>
}

export interface RecursiveTooltipCollections {
  itemProperties?: readonly ItemProperty5e[]
  spells?: readonly unknown[]
  items?: readonly unknown[]
  itemsBase?: readonly Item5e[]
  feats?: readonly unknown[]
  races?: readonly unknown[]
  classes?: readonly unknown[]
  backgrounds?: readonly unknown[]
  optionalfeatures?: readonly unknown[]
  psionics?: readonly Psionic5e[]
  actions?: readonly unknown[]
  conditions?: readonly unknown[]
  deities?: readonly unknown[]
  skills?: readonly unknown[]
  senses?: readonly unknown[]
  variantrules?: readonly unknown[]
  languages?: readonly unknown[]
  trapHazards?: readonly unknown[]
  rewards?: readonly unknown[]
  creatures?: readonly unknown[]
  classFeatures?: readonly unknown[]
}

function getEntityKey(name: string, source?: string): string {
  return `${name.trim()}|${source?.trim() ?? ''}`.toLowerCase()
}

export function resolveRecursiveEntity<T>(
  entities: Map<string, T>,
  name: string,
  source?: string,
): T | undefined {
  return entities.get(getEntityKey(name, source))
}

export function resolveRecursiveSpell(
  lookup: RecursiveLookup,
  { name, source }: RecursiveReference,
): Spell5e | undefined {
  return resolvePreviewRecord(
    lookup,
    (catalog) => catalog.spells,
    getEntityKey(name, source),
    !!source?.trim(),
    (spell) =>
      spell.sourceIdentityConflict === true ||
      !!spell.classSpellRouteDiagnostics?.some(({ code }) => code === 'ambiguous-target'),
  )
}

function resolvePreviewRecord<T extends TooltipEntityLike>(
  lookup: RecursiveLookup,
  collection: (catalog: RecursiveLookup) => ReadonlyMap<string, T> | undefined,
  key: string,
  exact: boolean,
  conflicts: (record: T) => boolean = (record) => record.sourceIdentityConflict === true,
) {
  const scoped = collection(lookup)?.get(key)
  const loaded = exact ? lookup.getLoadedReferences?.() : undefined
  const entity = loaded && collection(loaded)?.get(key)
  if ((scoped && conflicts(scoped)) || (entity && conflicts(entity))) return undefined
  return scoped ?? entity
}

function getClassScopedKey(
  name: string,
  source?: string,
  className?: string,
  classSource?: string,
): string {
  return `${getEntityKey(name, source)}|${className?.trim() ?? ''}|${classSource?.trim() ?? ''}`.toLowerCase()
}

function getSubclassScopedKey(
  name: string,
  source?: string,
  className?: string,
  classSource?: string,
  subclassName?: string,
  subclassSource?: string,
): string {
  return `${getClassScopedKey(name, source, className, classSource)}|${subclassName?.trim() ?? ''}|${subclassSource?.trim() ?? ''}`.toLowerCase()
}

function buildNameMap<T extends TooltipEntityLike>(items: readonly T[] = []): Map<string, T> {
  const map = new Map<string, T>()
  for (const item of items) {
    const name = item?.name?.trim()
    if (!name) continue

    const source = item.source?.trim()
    const withSource = getEntityKey(name, source)
    if (!map.has(withSource)) {
      map.set(withSource, item)
    }

    const withoutSource = getEntityKey(name)
    if (!map.has(withoutSource)) {
      map.set(withoutSource, item)
    }
  }
  return map
}

function asTooltipEntities(collection: readonly unknown[] | undefined): TooltipEntityLike[] {
  return (collection ?? []).filter(
    (entity): entity is TooltipEntityLike => typeof entity === 'object' && entity !== null,
  )
}

function buildRuleMap(records: readonly TooltipEntityLike[], kind: string) {
  return buildNameMap(
    records.filter(
      (record) =>
        record._sourceType === kind || (record._sourceType === undefined && kind !== 'disease'),
    ),
  )
}

function buildScopedFeatureMap(
  items: readonly TooltipEntityLike[],
  includeSubclass: boolean,
): Map<string, TooltipEntityLike> {
  const map = buildNameMap(items)
  for (const item of items) {
    if (!item.name) continue
    const key = includeSubclass
      ? getSubclassScopedKey(
          item.name,
          item.source,
          item.className,
          item.classSource,
          item.subclassShortName,
          item.subclassSource,
        )
      : getClassScopedKey(item.name, item.source, item.className, item.classSource)
    if (!map.has(key)) map.set(key, item)
    const exact = includeSubclass ? getSubclassFeatureIdentity(item) : getClassFeatureIdentity(item)
    if (exact && (item.entries?.length || item.sourceIdentityConflict)) {
      const previous = map.get(exact)
      if (!previous) map.set(exact, item)
      else if (previous !== item && previous.entries !== item.entries) {
        map.set(exact, { ...previous, sourceIdentityConflict: true })
      }
    }
  }
  return map
}

function buildSubclassMap(items: readonly TooltipEntityLike[]): Map<string, TooltipEntityLike> {
  const map = buildScopedFeatureMap(items, false)
  for (const item of items) {
    const shortName = item.shortName?.trim()
    if (!shortName || shortName === item.name) continue

    const sourceKey = getEntityKey(shortName, item.source)
    if (!map.has(sourceKey)) map.set(sourceKey, item)

    const nameKey = getEntityKey(shortName)
    if (!map.has(nameKey)) map.set(nameKey, item)

    const scopedKey = getClassScopedKey(shortName, item.source, item.className, item.classSource)
    if (!map.has(scopedKey)) map.set(scopedKey, item)
  }
  return map
}

function getNestedClassEntities(classes: readonly TooltipEntityLike[]): {
  subclasses: TooltipEntityLike[]
  subclassFeatures: TooltipEntityLike[]
} {
  const subclasses: TooltipEntityLike[] = []
  const subclassFeatures: TooltipEntityLike[] = []

  for (const classEntity of classes) {
    const nested = (classEntity as { subclasses?: unknown[] }).subclasses
    if (!Array.isArray(nested)) continue

    for (const value of nested) {
      if (!value || typeof value !== 'object') continue
      const subclass = value as TooltipEntityLike & {
        shortName?: string
        levelFeatures?: Array<{ level?: number; features?: unknown[] }>
        subclassFeatures?: unknown[]
      }
      const normalizedSubclass: TooltipEntityLike = {
        ...subclass,
        className: subclass.className ?? classEntity.name,
        classSource: subclass.classSource ?? classEntity.source,
      }
      subclasses.push(normalizedSubclass)

      const candidates = new Map<unknown, number | undefined>(
        (subclass.subclassFeatures ?? []).map((entry) => [entry, undefined]),
      )
      for (const { level, features } of subclass.levelFeatures ?? []) {
        for (const feature of features ?? []) candidates.set(feature, level)
      }
      for (const [candidate, level] of candidates) {
        if (!candidate || typeof candidate !== 'object') continue
        const feature = candidate as TooltipEntityLike
        subclassFeatures.push({
          ...feature,
          level: feature.level ?? level,
          className: feature.className ?? normalizedSubclass.className,
          classSource: feature.classSource ?? normalizedSubclass.classSource,
          subclassShortName:
            feature.subclassShortName ?? subclass.shortName ?? normalizedSubclass.name,
          subclassSource: feature.subclassSource ?? normalizedSubclass.source,
        })
      }
    }
  }

  return { subclasses, subclassFeatures }
}

export function buildRecursiveLookup(
  collections: RecursiveTooltipCollections,
  itemTextContext?: ItemTextContext,
): RecursiveLookup {
  const classes = asTooltipEntities(collections.classes)
  const nestedClassEntities = getNestedClassEntities(classes)
  const subclassFeatures = buildScopedFeatureMap(nestedClassEntities.subclassFeatures, true)
  // Authored links can target features attached through a nested subclass reference.
  for (const [identity, feature] of collectLayerSubclassFeatures([
    { classes: classes as Class5e[] },
  ])) {
    if (!subclassFeatures.has(identity)) subclassFeatures.set(identity, feature)
  }
  const conditions = asTooltipEntities(collections.conditions)
  const trapHazards = asTooltipEntities(collections.trapHazards)
  return {
    itemTextContext,
    itemPropertyByAbbr: buildItemPropertyLookup([...(collections.itemProperties ?? [])]),
    weaponPreviewPropertyLookup: buildWeaponPreviewPropertyLookup(collections.itemProperties ?? []),
    spells: buildNameMap(asTooltipEntities(collections.spells) as Spell5e[]),
    baseItems: collections.itemsBase,
    items: buildNameMap([
      ...asTooltipEntities(collections.items),
      ...asTooltipEntities(collections.itemsBase),
    ]),
    feats: buildNameMap(asTooltipEntities(collections.feats)),
    races: buildNameMap(asTooltipEntities(collections.races)),
    classes: buildNameMap(classes),
    backgrounds: buildNameMap(asTooltipEntities(collections.backgrounds)),
    optionalfeatures: buildNameMap(asTooltipEntities(collections.optionalfeatures)),
    psionics: buildNameMap(
      (collections.psionics ?? [])
        .filter((row) => !!resolvePsionic(row, collections.psionics))
        .map((row) => ({ ...row, entries: getPsionicEntries(row) })),
    ),
    actions: buildNameMap(asTooltipEntities(collections.actions)),
    conditions: buildRuleMap(conditions, 'condition'),
    diseases: buildRuleMap(conditions, 'disease'),
    statuses: buildRuleMap(conditions, 'status'),
    deities: buildNameMap(asTooltipEntities(collections.deities)),
    skills: buildNameMap(asTooltipEntities(collections.skills)),
    senses: buildNameMap(asTooltipEntities(collections.senses)),
    variantrules: buildNameMap(asTooltipEntities(collections.variantrules)),
    languages: buildNameMap(asTooltipEntities(collections.languages)),
    traps: buildRuleMap(trapHazards, 'trap'),
    hazards: buildRuleMap(trapHazards, 'hazard'),
    rewards: buildNameMap(asTooltipEntities(collections.rewards)),
    creatures: buildNameMap(asTooltipEntities(collections.creatures) as Creature5e[]),
    classFeatures: buildScopedFeatureMap(asTooltipEntities(collections.classFeatures), false),
    subclasses: buildSubclassMap(nestedClassEntities.subclasses),
    subclassFeatures,
  }
}

export function parseRecursiveReference(
  rawTitle: string,
  fallbackName: string,
  hoverType?: string,
  hoverName?: string,
  hoverSource?: string,
  hoverClassName?: string,
  hoverClassSource?: string,
  hoverSubclassName?: string,
  hoverSubclassSource?: string,
  hoverFeatureLevel?: string,
): RecursiveReference {
  if (hoverName?.trim()) {
    const level = Number(hoverFeatureLevel)
    return {
      kind: hoverType?.trim().toLowerCase() || 'note',
      name: hoverName.trim(),
      source: hoverSource?.trim() || undefined,
      className: hoverClassName?.trim() || undefined,
      classSource: hoverClassSource?.trim() || undefined,
      subclassName: hoverSubclassName?.trim() || undefined,
      subclassSource: hoverSubclassSource?.trim() || undefined,
      ...(hoverFeatureLevel !== undefined && {
        level: Number.isInteger(level) && level > 0 ? level : null,
      }),
    }
  }

  const match = /^([^:]+):\s*(.+)$/.exec(rawTitle)
  if (!match) {
    return {
      kind: 'note',
      name: fallbackName.trim() || rawTitle.trim(),
    }
  }

  return {
    kind: match[1].trim().toLowerCase(),
    name: match[2].trim(),
  }
}

export function normalizeKind(kind: string): string {
  const normalized = kind.trim().toLowerCase()
  const aliases: Record<string, string> = {
    condition: 'conditions',
    disease: 'diseases',
    status: 'statuses',
    action: 'actions',
    deity: 'deities',
    skill: 'skills',
    sense: 'senses',
    variantrule: 'variantrules',
    language: 'languages',
    item: 'items',
    feat: 'feats',
    race: 'races',
    class: 'classes',
    background: 'backgrounds',
    optionalfeature: 'optionalfeatures',
    psionic: 'psionics',
    optfeature: 'optionalfeatures',
    trap: 'traps',
    hazard: 'hazards',
    reward: 'rewards',
    creature: 'creatures',
    classfeature: 'classFeatures',
    subclass: 'subclasses',
    subclassfeature: 'subclassFeatures',
  }
  return aliases[normalized] ?? normalized
}

function getPreviewHtml(
  entries: unknown[] | undefined,
  formatSpellInfo?: (entry: unknown) => string,
): string | undefined {
  if (!entries?.length) return undefined
  const formatter = formatSpellInfo || ((entry: unknown) => getEntryWithHoverTitles(entry))
  return entries.slice(0, 2).map(formatter).join('')
}

type CreaturePreviewSource = Pick<Creature5e, 'name'> & Partial<Pick<Creature5e, 'source' | 'page'>>

export function getCreatureTooltipData(
  creature: CreaturePreviewSource,
  entries: readonly unknown[] = [],
): RecursiveTooltipData {
  return {
    title: creature.name,
    subtitle: `Creature${creature.source ? ` • ${creature.source}` : ''}${creature.page !== undefined ? ` ${formatSourcePage(creature.page)}` : ''}`,
    html: entries.length
      ? entries.map((entry) => `<div>${getEntryWithHoverTitles(entry)}</div>`).join('')
      : undefined,
  }
}

const proficiencyPreviews = new WeakMap<RecursiveLookup, Map<string, RecursiveTooltipData>>()
let proficiencySnapshot = 0

function qualifiedItemLink({ name, source }: Item5e): string {
  return `{@item ${name}|${source}|${name} (${source})}`.replace(/&/g, '&amp;')
}

function getProficiencyPreview(
  lookup: RecursiveLookup,
  { name, source }: RecursiveReference,
): RecursiveTooltipData | undefined {
  const [category, ...properties] = name.split(';')
  const title =
    source === 'armor'
      ? getArmorCategoryLabel(name as Parameters<typeof getArmorCategoryLabel>[0])
      : source === 'weapon' && (category === 'simple' || category === 'martial')
        ? `${toTitleCase(category)} Weapons${properties.length ? ` with ${properties.map(toTitleCase).join(' or ')}` : ''}`
        : null
  if (!title) return undefined

  let previews = proficiencyPreviews.get(lookup)
  if (!previews) {
    previews = new Map()
    proficiencyPreviews.set(lookup, previews)
  }
  const key = getEntityKey(name, source)
  const cached = previews.get(key)
  if (cached) return cached

  const items = (lookup.baseItems ?? [])
    .filter((item) => {
      if (
        item?.startingEquipmentCategory !== 'Basic' ||
        item.sourceIdentityConflict ||
        item.primaryItemTypeDiagnostics?.length ||
        !item.name ||
        !item.source ||
        /[|{}<>]/.test(item.name + item.source) ||
        lookup.items.get(getEntityKey(item.name, item.source)) !== item
      )
        return false
      const primary = item.primaryItemTypeText
      if (primary?.diagnostics?.length) return false
      if (source === 'armor')
        return (
          (primary
            ? inferArmorCategory(primary.name)
            : getNormalizedItemTraits(item).armorCategory) === name
        )
      return (
        item.weaponCategory === category &&
        (!properties.length ||
          primary ||
          (typeof item.type === 'string' && !item.type.includes('|'))) &&
        (primary
          ? !!inferWeaponRange(primary.name)
          : getNormalizedItemTraits(item).weaponRanges.length > 0) &&
        matchesWeaponPreviewProperties(item, properties, lookup.weaponPreviewPropertyLookup ?? {})
      )
    })
    .map(qualifiedItemLink)
  const preview = {
    title,
    key: `proficiency|${key}|${++proficiencySnapshot}`,
    html: getEntryWithHoverTitles(
      items.length
        ? { type: 'list', items: [...new Set(items)].sort() }
        : 'No matching base equipment is available in the selected books.',
    ),
  }
  previews.set(key, preview)
  return preview
}

const previewKindLabels = {
  items: 'Item',
  feats: 'Feat',
  races: 'Race',
  classes: 'Class',
  backgrounds: 'Background',
  optionalfeatures: 'Optional Feature',
  psionics: 'Psionic',
  actions: 'Action',
  conditions: 'Condition',
  diseases: 'Disease',
  statuses: 'Status',
  deities: 'Deity',
  skills: 'Skill',
  senses: 'Sense',
  variantrules: 'Variant Rule',
  languages: 'Language',
  traps: 'Trap',
  hazards: 'Hazard',
  rewards: 'Reward',
  creatures: 'Creature',
} satisfies Partial<Record<keyof RecursiveLookup, string>>
const previewKinds = new Set(Object.keys(previewKindLabels))

const ownedPreviewLabels = {
  classFeatures: 'Class Feature',
  subclassFeatures: 'Subclass Feature',
  subclasses: 'Subclass',
} as const

function resolveOwnedPreview(
  lookup: RecursiveLookup,
  kind: keyof typeof ownedPreviewLabels,
  reference: RecursiveReference,
) {
  const select = (catalog: RecursiveLookup) => catalog[kind]
  const { name, source, className, classSource, subclassName, subclassSource, level } = reference
  const hasExactOwner = !!(source && className && classSource)

  if (kind !== 'subclasses' && level !== undefined) {
    if (!hasExactOwner) return undefined
    const key =
      kind === 'classFeatures'
        ? getClassFeatureIdentity(reference)
        : subclassName && subclassSource
          ? getSubclassFeatureIdentity({ ...reference, subclassShortName: subclassName })
          : undefined
    return key ? resolvePreviewRecord(lookup, select, key, true) : undefined
  }

  if (!className && !classSource && !subclassName && !subclassSource) {
    return resolvePreviewRecord(lookup, select, getEntityKey(name, source), false)
  }
  const key =
    kind === 'subclassFeatures'
      ? getSubclassScopedKey(name, source, className, classSource, subclassName, subclassSource)
      : getClassScopedKey(name, source, className, classSource)
  return resolvePreviewRecord(lookup, select, key, kind === 'subclasses' && hasExactOwner)
}

export function getRecursiveTooltipData(
  reference: RecursiveReference,
  lookup: RecursiveLookup,
  rawTitle: string,
  formatSpellLevel?: (level: number) => string,
  getSchoolName?: (school: string) => string,
): RecursiveTooltipData {
  const simpleFallback: RecursiveTooltipData = {
    title: reference.name,
    subtitle: rawTitle,
  }

  if (!reference.name) return simpleFallback

  if (reference.kind === 'proficiency')
    return getProficiencyPreview(lookup, reference) ?? simpleFallback

  const normalizedKind = normalizeKind(reference.kind)
  if (normalizedKind === 'spell') {
    const spell = resolveRecursiveSpell(lookup, reference)
    if (!spell) return simpleFallback

    const levelStr = formatSpellLevel ? formatSpellLevel(spell.level) : `Level ${spell.level}`
    const schoolStr = getSchoolName ? getSchoolName(spell.school) : spell.school

    return {
      title: spell.name,
      subtitle: `${levelStr} ${schoolStr}${spell.source ? ` • ${spell.source}` : ''}`,
      html: getPreviewHtml(spell.entries),
    }
  }

  if (
    normalizedKind === 'classFeatures' ||
    normalizedKind === 'subclasses' ||
    normalizedKind === 'subclassFeatures'
  ) {
    const entity = resolveOwnedPreview(lookup, normalizedKind, reference)
    if (!entity) return simpleFallback

    return {
      title: entity.name ?? reference.name,
      subtitle: `${ownedPreviewLabels[normalizedKind]}${entity.source ? ` • ${entity.source}` : ''}${entity.page !== undefined ? ` ${formatSourcePage(entity.page)}` : ''}`,
      html: getPreviewHtml(entity.entries),
    }
  }

  if (!previewKinds.has(normalizedKind)) return simpleFallback
  const kind = normalizedKind as keyof typeof previewKindLabels
  const entity = resolvePreviewRecord<TooltipEntityLike>(
    lookup,
    (catalog) => catalog[kind],
    getEntityKey(reference.name, reference.source),
    !!reference.source?.trim(),
  )
  if (!entity) return simpleFallback
  if (normalizedKind === 'creatures') {
    const creature = entity as Creature5e
    return { ...getCreatureTooltipData(creature), creature }
  }

  const previewEntries =
    normalizedKind === 'items' ? getItemPreviewEntries(entity as Item5e, lookup) : entity.entries

  return {
    title: entity.name ?? reference.name,
    subtitle:
      normalizedKind === 'items'
        ? getItemPreviewSubtitle(entity as Item5e)
        : `${previewKindLabels[kind]}${entity.source ? ` • ${entity.source}` : ''}${entity.page !== undefined ? ` ${formatSourcePage(entity.page)}` : ''}`,
    html:
      (normalizedKind === 'items' || normalizedKind === 'psionics') && previewEntries?.length
        ? previewEntries.map(getEntryWithHoverTitles).join('')
        : getPreviewHtml(previewEntries),
  }
}

export function getItemPreviewSubtitle(item: Item5e) {
  const label = item.wondrous ? 'Wondrous item' : item.primaryItemTypeText?.name || 'Item'
  const rarity = item.rarity && item.rarity !== 'none' ? `, ${item.rarity}` : ''
  const attunement = item.reqAttune
    ? ` (requires attunement${item.reqAttune === true ? '' : ` ${item.reqAttune}`})`
    : ''
  return `${label}${rarity}${attunement}${item.source ? ` • ${item.source}` : ''}${item.page !== undefined ? ` ${formatSourcePage(item.page)}` : ''}`
}

export function getItemPreviewEntries(
  item: Item5e,
  lookup: Pick<RecursiveLookup, 'items' | 'itemTextContext' | 'itemPropertyByAbbr'>,
  savedDescription?: string,
): unknown[] {
  const fields = buildCatalogItemDetailFields(item, lookup.itemPropertyByAbbr ?? {})
  const entries = getItemRulesEntries(item, lookup.itemTextContext)
  if (!entries.length && savedDescription) entries.push(savedDescription)
  const group = getItemGroupPreviewEntry(item, lookup)
  if (group) entries.push(group)
  return [
    ...(fields.length
      ? [
          {
            type: 'table',
            colLabels: ['Detail', 'Value'],
            rows: fields.map((field) => [field.label, String(field.value)]),
          },
        ]
      : []),
    ...entries,
  ]
}

export function getItemGroupPreviewEntry(
  item: Item5e | undefined,
  lookup: Pick<RecursiveLookup, 'items'>,
) {
  if (
    !item ||
    item.sourceIdentityConflict ||
    item.itemsHidden ||
    !Array.isArray(item.items) ||
    !item.items.length
  )
    return undefined

  // Adapt 5etools' item-group list through the same exact item links as other previews.
  const members = new Set<string>()
  for (const value of item.items) {
    const reference = itemGroupMemberReference(value, ITEM_TAG_DEFAULT_SOURCE)
    if (!reference) continue
    const member = resolveRecursiveEntity(lookup.items, reference.name, reference.source) as
      | Item5e
      | undefined
    if (!member || member.sourceIdentityConflict || /[|{}<>]/.test(member.name + member.source))
      continue
    members.add(qualifiedItemLink(member))
  }

  return members.size
    ? {
        type: 'entries',
        name: 'Items in this group',
        entries: [{ type: 'list', items: [...members] }],
      }
    : 'No items from this group are available in the selected books.'
}

export function markRecursiveTooltipReferences(html: string): string {
  return html.replace(/<span([^>]*)>/g, (match, attributes: string) => {
    if (!/\sdata-hover-type="[^"]+"/.test(attributes)) return match
    const title = /\stitle="([^"]+)"/.exec(attributes)?.[1]
    if (!title) return match
    const withoutTitle = attributes.replace(/\stitle="[^"]+"/, '')
    return `<span${withoutTitle} data-recursive-title="${title}" tabindex="0" role="button" aria-haspopup="dialog" aria-expanded="false">`
  })
}

export function getEntryWithHoverTitles(entry: unknown): string {
  return markRecursiveTooltipReferences(renderEntry(entry) ?? '')
}
