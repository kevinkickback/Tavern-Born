import {
  getRacialSourceDisplayName,
  type RaceDisplaySelection,
} from '@/lib/calculations/raceDisplay'
import { formatFeatClassSlot, getFeatClassSlot } from '@/lib/character/featClassSlot'
import type { CharacterClassEntry, Feat } from '@/types/character'
import { getFeatSelectionKey, getSelectedFeatOwnerKey } from './featSelectionIdentity'
import { normalizeKey, normalizeOwnerIdentity, stripItemTag, toDisplayName } from './normalization'
import type {
  ProficiencyProvenance,
  ProvenanceLedger,
  SourceRow,
  SourceTag,
  SourceType,
} from './types'

export function formatSourceType(type: SourceType): string {
  switch (type) {
    case 'optionalFeature':
      return 'optional feature'
    default:
      return type
  }
}

function getSourceTypes(tags: SourceTag[]): SourceType[] {
  return Array.from(new Set(tags.map((t) => t.sourceType)))
}

function formatTags(tags: SourceTag[]): string {
  if (tags.length === 0) return 'Unknown Source'
  return getSourceTypes(tags).map(formatSourceType).join(', ')
}

/** Strip trailing parentheticals that are pure flavor text (inner text > 30 chars). */
function trimFlavorParenthetical(name: string): string {
  return name.replace(/\s*\([^)]{31,}\)$/, '')
}

function rowsFromMap(map: Record<string, SourceTag[]>, category: string): SourceRow[] {
  return Object.entries(map).map(([key, tags]) => ({
    // Strip any stale {@item...} tags that may have been persisted before normalization
    itemName: trimFlavorParenthetical(toDisplayName(stripItemTag(key))),
    category,
    attribution: formatTags(tags),
    sourceTypes: getSourceTypes(tags),
    isPending: false,
  }))
}

/** Derive source rows for all proficiency categories merged with pending choice rows. */
export function getAllProficiencyRows(
  ledger: ProvenanceLedger,
  selection?: RaceDisplaySelection | null,
): {
  skills: SourceRow[]
  savingThrows: SourceRow[]
  armor: SourceRow[]
  weapons: SourceRow[]
  tools: SourceRow[]
  languages: SourceRow[]
  pendingChoices: SourceRow[]
} {
  const proficiencyDomains: Array<keyof ProficiencyProvenance> = [
    'skills',
    'savingThrows',
    'armor',
    'weapons',
    'tools',
    'languages',
  ]

  const pendingChoices: SourceRow[] = ledger.choices
    .filter(
      (c) =>
        proficiencyDomains.includes(c.domain as keyof ProficiencyProvenance) &&
        (c.status === 'pending' || c.status === 'partially-resolved'),
    )
    .map((c) => {
      const source = formatSourceType(c.sourceTag.sourceType)
      const domain = c.domain.charAt(0).toUpperCase() + c.domain.slice(1)
      const remaining = c.chooseCount - c.selected.length
      const pool =
        c.optionPool.length > 0
          ? ` from ${getRacialSourceDisplayName(selection, c.sourceTag)} options`
          : ''
      const label =
        c.status === 'partially-resolved'
          ? `choose ${remaining} more ${domain}${pool}`
          : `choose ${c.chooseCount} ${domain}${pool}`
      return {
        itemName: label,
        category: domain,
        attribution: source,
        sourceTypes: [c.sourceTag.sourceType],
        isPending: true,
      }
    })

  return {
    skills: rowsFromMap(ledger.proficiencies.skills, 'Skills'),
    savingThrows: rowsFromMap(ledger.proficiencies.savingThrows, 'Saving Throws'),
    armor: rowsFromMap(ledger.proficiencies.armor, 'Armor'),
    weapons: rowsFromMap(ledger.proficiencies.weapons, 'Weapons'),
    tools: rowsFromMap(ledger.proficiencies.tools, 'Tools'),
    languages: rowsFromMap(ledger.proficiencies.languages, 'Languages'),
    pendingChoices,
  }
}

/** Derive feat source rows. */
export function getFeatRows(
  ledger: ProvenanceLedger,
  selected: readonly Feat[] = [],
  classes?: readonly CharacterClassEntry[],
): SourceRow[] {
  const classFeats = new Map(
    selected.flatMap((feat) => {
      const slot = getFeatClassSlot(feat)
      const key = JSON.stringify([
        getFeatSelectionKey(feat),
        getSelectedFeatOwnerKey('ordinary', feat),
      ])
      return slot ? [[key, { feat, slot }] as const] : []
    }),
  )
  return Object.entries(ledger.feats).flatMap(([key, tags]) => {
    if (!tags.length) return rowsFromMap({ [key]: tags }, 'Feats')
    const displayed = new Set<string>()
    return tags.flatMap((tag): SourceRow[] => {
      const manualSelection =
        tag.sourceType === 'manual' &&
        tag.grantType === 'choice' &&
        normalizeKey(tag.sourceName) === key
      const classFeat = manualSelection
        ? classFeats.get(
            JSON.stringify([
              getFeatSelectionKey({ name: tag.sourceName, source: tag.sourceRef }),
              tag.grantVariant,
            ]),
          )
        : undefined
      const owner = classFeat
        ? formatFeatClassSlot(classFeat.slot, classes)
        : tag.sourceType === 'manual'
          ? tag.grantVariant === getSelectedFeatOwnerKey('bonus')
            ? 'Bonus'
            : 'Manual'
          : tag.sourceRef
            ? `${tag.sourceName} · ${tag.sourceRef}`
            : tag.sourceName
      const variant = tag.grantType === 'fixed' ? tag.grantVariant?.trim() : undefined
      const attribution = variant ? `${owner} · ${toDisplayName(variant)}` : owner
      const itemName =
        classFeat?.feat.name ?? (manualSelection ? tag.sourceName : toDisplayName(key))
      const itemSource = manualSelection ? tag.sourceRef : tag.grantSource
      const rowKey = JSON.stringify([itemName, normalizeOwnerIdentity(itemSource), attribution])
      if (displayed.has(rowKey)) return []
      displayed.add(rowKey)
      return [
        {
          itemName,
          itemSource,
          category: 'Feats',
          attribution,
          sourceTypes: [classFeat ? 'class' : tag.sourceType],
          isPending: false,
        },
      ]
    })
  })
}

/** Derive feature (optional features) source rows. */
export function getFeatureRows(ledger: ProvenanceLedger): SourceRow[] {
  return rowsFromMap(ledger.features, 'Features')
}

/** Derive spell source rows. */
export function getSpellRows(ledger: ProvenanceLedger): SourceRow[] {
  const rows = Object.entries(ledger.spells).flatMap(([key, tags]) => {
    const bySource = new Map<string, { source?: string; tags: SourceTag[] }>()
    for (const tag of tags) {
      const sourceKey = normalizeOwnerIdentity(tag.grantSource)
      const group = bySource.get(sourceKey) ?? { source: tag.grantSource, tags: [] }
      group.tags.push(tag)
      bySource.set(sourceKey, group)
    }
    return [...bySource.values()].map((group) => ({
      ...rowsFromMap({ [key]: group.tags }, 'Spells')[0],
      ...(group.source ? { itemSource: group.source } : {}),
    }))
  })
  const pending = ledger.choices
    .filter(
      (c) => c.domain === 'spells' && (c.status === 'pending' || c.status === 'partially-resolved'),
    )
    .map((c) => {
      const source = formatSourceType(c.sourceTag.sourceType)
      const pool = c.optionPool.length > 0 ? ` (${c.optionPool.join(', ')})` : ''
      return {
        itemName: `choose ${c.chooseCount} spells${pool}`,
        category: 'Spells',
        attribution: source,
        sourceTypes: [c.sourceTag.sourceType],
        isPending: true,
      }
    })
  return [...rows, ...pending]
}

/** Derive equipment source rows. */
export function getEquipmentRows(ledger: ProvenanceLedger): SourceRow[] {
  return rowsFromMap(ledger.equipment, 'Equipment')
}
