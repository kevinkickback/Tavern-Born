import { useCallback } from 'react'
import { RulesPreviewButton } from '@/components/editor/RulesPreviewButton'
import { getSpellPreviewDescriptor } from '@/components/editor/rulesPreviewReferences'
import type { RulesPreviewDescriptor } from '@/components/editor/rulesPreviewState'
import type { PreviewSpell } from '@/components/editor/SpellPreviewContent'
import { useRawRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { hasHomebrewPreviewShape } from '@/lib/5etools/homebrewPack'
import { parseCreatures } from '@/lib/5etools/parsers/basic'
import { parsePsionics } from '@/lib/5etools/parsers/psionics'
import { asObject } from '@/lib/5etools/parsers/shared'
import { associatePrimaryItemTypes } from '@/lib/5etools/primaryItemTypes'
import { getPsionicEntries } from '@/lib/5etools/psionicEntries'
import type { HomebrewEntry } from '@/lib/homebrew/libraryEntries'
import { homebrewPackFamilies } from '@/lib/homebrewPackPresentation'
import { getEntryWithHoverTitles, getItemPreviewEntries } from '@/lib/renderer/recursiveTooltip'
import type { GameData, Item5e } from '@/types/5etools'
import type { HomebrewReference } from '@/types/homebrew'

export function HomebrewContentLink({
  entry,
  reference,
  onSelect,
  row = {},
  features = [],
  itemTypes,
  itemEntries,
}: {
  row?: Record<string, unknown>
  features?: unknown[]
  itemTypes?: GameData['itemTypes']
  itemEntries?: GameData['itemEntries']
  entry?: Pick<HomebrewEntry, 'id' | 'family' | 'name' | 'source' | 'status'>
  reference?: HomebrewReference
  onSelect: () => void
}) {
  const lookup = useRawRecursiveLookup()
  const descriptor = useCallback<() => RulesPreviewDescriptor>(() => {
    if (reference)
      return {
        kind: 'generic',
        key: `homebrew-reference:${reference.id}`,
        title: reference.name,
        subtitle: `${reference.category} · ${reference.source} · Reference only`,
        html: reference.entries.map(getEntryWithHoverTitles).join(''),
        recursiveLookup: lookup,
      }
    if (!entry)
      return { kind: 'generic', key: 'homebrew-empty', title: 'Homebrew', recursiveLookup: lookup }
    if (entry.family === 'spell' && hasHomebrewPreviewShape('spell', row)) {
      return {
        ...getSpellPreviewDescriptor(row as unknown as PreviewSpell, lookup),
        key: `homebrew-entry:${entry.id}`,
      }
    }
    if (entry.family === 'monster') {
      return {
        kind: 'generic',
        key: `homebrew-entry:${entry.id}`,
        title: entry.name,
        subtitle: entry.source,
        creature: parseCreatures({ monster: [row] })[0],
        recursiveLookup: lookup,
      }
    }
    const item =
      entry.family === 'item' && hasHomebrewPreviewShape('item', row)
        ? (row as unknown as Item5e)
        : undefined
    const body = item
      ? getItemPreviewEntries(
          itemTypes ? associatePrimaryItemTypes([item], itemTypes, itemEntries ?? [])[0] : item,
          lookup,
        )
      : entry.family === 'psionic' && hasHomebrewPreviewShape('psionic', row)
        ? getPsionicEntries(parsePsionics({ psionic: [row] })[0])
        : Array.isArray(row.entries)
          ? row.entries
          : asObject(row.inherits).entries
    const fallback = [
      ...(Array.isArray(body) ? body : []),
      ...(Array.isArray(row.entriesHigherLevel) ? row.entriesHigherLevel : []),
      ...features.map((feature) => {
        const row = asObject(feature)
        return {
          type: 'entries',
          name: row.name,
          entries: row.entries,
        }
      }),
    ]
      .map(getEntryWithHoverTitles)
      .join('')
    return {
      kind: 'generic',
      key: `homebrew-entry:${entry.id}`,
      title: entry.name,
      subtitle: [
        homebrewPackFamilies.find(([family]) => family === entry.family)?.[1],
        entry.source,
        entry.status !== 'In library' ? entry.status : undefined,
      ]
        .filter(Boolean)
        .join(' · '),
      html: fallback,
      recursiveLookup: lookup,
    }
  }, [entry, reference, lookup, row, features, itemTypes, itemEntries])
  return (
    <RulesPreviewButton descriptor={descriptor} onSelect={onSelect}>
      {entry?.name ?? reference?.name}
    </RulesPreviewButton>
  )
}
