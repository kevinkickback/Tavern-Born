import { getSpellNameKey, getSpellReferenceKey } from '@/lib/calculations/spellIdentity'
import type { ManagedClassSpellStatus } from '@/lib/character/managedClassSpells'
import { normalizeOwnerIdentity } from '@/lib/provenance/normalization'
import type { Spell5e } from '@/types/5etools'
import type { RaceSpellChoice, SpellProfile } from '@/types/character'
import { countUniqueSpellNames } from './spellProfiles.profiles'

export interface SpellListItem {
  profileId: string
  profileLabel: string
  alwaysPrepared?: boolean
  levelUpPrepared?: boolean
  name: string
  level: number
  kind: 'cantrip' | 'spell'
  prepared: boolean
  isFixed?: boolean
  removable?: boolean
  castingNote?: string
  castOnly?: true
}

export interface PreparedCasterSpellItem {
  spell: Spell5e
  item: SpellListItem
}

interface SpellProfileLike {
  id: string
  type?: string
  label: string
  racial?: SpellProfile['racial']
  className?: string
  classSource?: string
  choices?: RaceSpellChoice[]
  alwaysPreparedSpells?: string[]
  preparedSpells?: string[]
}

interface SpellcastingDetailLike {
  profileId: string
  isPreparedCaster?: boolean
  isTruePreparedCaster?: boolean
  isLevelOnlyPreparedCaster?: boolean
  preparedSpellLimit?: number | null
}

export interface SpellProfileDisplayModel {
  profile: SpellProfileLike
  detail?: SpellcastingDetailLike
  items: SpellListItem[]
  isLevelOnly: boolean
  isTruePrepared: boolean
  availableClassItems: PreparedCasterSpellItem[]
  preparedCount: number
  preparedTotal: number
  displayedTotal: number
}

interface BuildSpellProfileDisplayModelsOptions {
  spellProfiles: SpellProfileLike[]
  managedClassSpellStatuses?: readonly ManagedClassSpellStatus[]
  detailsByProfileId: ReadonlyMap<string, SpellcastingDetailLike>
  groupedItems: ReadonlyMap<string, SpellListItem[]>
  preparedCasterItemsByProfile?: ReadonlyMap<string, PreparedCasterSpellItem[]>
}

export function buildSpellProfileDisplayModels({
  spellProfiles,
  managedClassSpellStatuses = [],
  detailsByProfileId,
  groupedItems,
  preparedCasterItemsByProfile,
}: BuildSpellProfileDisplayModelsOptions): SpellProfileDisplayModel[] {
  return spellProfiles.flatMap((profile) => {
    const items = groupedItems.get(profile.id) ?? []
    const detail = detailsByProfileId.get(profile.id)
    if (
      profile.type === 'racial' &&
      items.length === 0 &&
      !profile.choices?.some((choice) => choice.selected.length < choice.count)
    )
      return []
    if (
      profile.type === 'class' &&
      !detail &&
      !items.some((item) => item.castOnly) &&
      !managedClassSpellStatuses.some(
        ({ active, choice }) =>
          active &&
          (choice.slot[1] === 'feature-cantrip' || choice.slot[1] === 'feature-prepared') &&
          choice.slot[0][1] === normalizeOwnerIdentity(profile.className) &&
          choice.slot[0][2] === normalizeOwnerIdentity(profile.classSource),
      )
    )
      return []

    const isLevelOnly = profile.type === 'class' && !!detail?.isLevelOnlyPreparedCaster
    const isTruePrepared = profile.type === 'class' && !!detail?.isTruePreparedCaster
    const availableClassItems = isTruePrepared
      ? (preparedCasterItemsByProfile?.get(profile.id) ?? [])
      : []
    const alwaysPreparedSet = new Set(
      profile.alwaysPreparedSpells?.map((name) => getSpellReferenceKey(name)),
    )
    const preparedCount = isTruePrepared
      ? new Set(
          (profile.preparedSpells ?? [])
            .map((name) => getSpellReferenceKey(name))
            .filter((key) => !alwaysPreparedSet.has(key)),
        ).size
      : new Set(
          items
            .filter((item) => item.kind === 'spell' && item.prepared && !item.alwaysPrepared)
            .map((item) => getSpellNameKey(item.name)),
        ).size
    const preparableCount = isTruePrepared
      ? availableClassItems.filter(({ item }) => !item.alwaysPrepared).length
      : countUniqueSpellNames(
          items
            .filter((item) => item.kind === 'spell' && !item.alwaysPrepared)
            .map((item) => item.name),
        )
    const preparedTotal = detail?.isPreparedCaster
      ? (detail.preparedSpellLimit ?? preparableCount)
      : preparableCount
    return [
      {
        profile,
        detail,
        items,
        isLevelOnly,
        isTruePrepared,
        availableClassItems,
        preparedCount,
        preparedTotal,
        displayedTotal: isTruePrepared
          ? items.filter((item) => item.kind === 'cantrip' || item.castOnly).length +
            availableClassItems.length
          : items.length,
      },
    ]
  })
}
