import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { RulesPreviewDescriptor } from '@/components/editor/rulesPreviewState'
import { HomebrewContentLink } from '@/components/homebrew/HomebrewContentLink'
import type { HomebrewEntry } from '@/lib/homebrew/libraryEntries'
import { buildRecursiveLookup } from '@/lib/renderer/recursiveTooltip'
import {
  homebrewCreatureFixture,
  homebrewPackFixture,
  homebrewPsionicFixture,
} from '../fixtures/homebrewPackFixture'

let preview: RulesPreviewDescriptor
let lookup = buildRecursiveLookup({})
vi.mock('@/hooks/data/useRecursiveLookup', () => ({ useRawRecursiveLookup: () => lookup }))
vi.mock('@/components/editor/RulesPreviewButton', () => ({
  RulesPreviewButton: ({
    descriptor,
  }: {
    descriptor: RulesPreviewDescriptor | (() => RulesPreviewDescriptor)
  }) => {
    preview = typeof descriptor === 'function' ? descriptor() : descriptor
    return null
  },
}))

function show(family: HomebrewEntry['family'], row: Record<string, unknown>) {
  const entry: HomebrewEntry = {
    id: 'archived-entry',
    family,
    index: 0,
    name: String(row.name),
    source: String(row.source),
    edition: '2024',
    memberships: [],
    bundleId: '',
    bundleName: '',
    status: 'Archived',
    pack: {
      id: 'archived-source',
      filename: 'archive.json',
      installed: false,
      sources: [],
      document: JSON.stringify({ _meta: homebrewPackFixture._meta, [family]: [row] }),
    },
  }
  renderToStaticMarkup(
    <HomebrewContentLink
      entry={{
        id: entry.id,
        family: entry.family,
        name: entry.name,
        source: entry.source,
        status: entry.status,
      }}
      row={row}
      onSelect={() => {}}
    />,
  )
  return preview
}

test('archived feat hover renders its own saved text instead of the active printing', () => {
  const row = { name: 'Shared Focus', source: 'Workshop', entries: ['Archived focus text.'] }
  lookup = buildRecursiveLookup({ feats: [{ ...row, entries: ['Active focus text.'] }] })
  const result = show('feat', row)
  expect(result.kind).toBe('generic')
  if (result.kind !== 'generic') throw new Error('Expected a feat preview')
  expect(result.html).toContain('Archived focus text.')
  expect(result.html).not.toContain('Active focus text.')
})

test('archived spell, creature and psionic hovers retain their own structured rules', () => {
  const row = homebrewPackFixture.spell[0]
  lookup = buildRecursiveLookup({ spells: [{ ...row, level: 9, entries: ['Active spell text.'] }] })
  const result = show('spell', row)
  expect(result.kind).toBe('spell')
  if (result.kind !== 'spell') throw new Error('Expected a spell card')
  expect(result.spell.level).toBe(1)
  expect(result.spell.time).toEqual([{ number: 1, unit: 'action' }])
  expect(result.spell.entries).toEqual(row.entries)
  const creature = show('monster', homebrewCreatureFixture)
  expect(creature.kind).toBe('generic')
  if (creature.kind !== 'generic') throw new Error('Expected a creature card')
  expect(creature.creature).toEqual(homebrewCreatureFixture)
  const psionic = show('psionic', homebrewPsionicFixture)
  expect(psionic.kind).toBe('generic')
  if (psionic.kind !== 'generic') throw new Error('Expected psionic rules')
  expect(psionic.html).toContain('Psionic talent')
  expect(psionic.html).toContain(homebrewPsionicFixture.entries[0])
})

test('item hover shows structured weight and value even when the saved item has no prose', () => {
  const row = { ...homebrewPackFixture.item[0], weight: 3, value: 200, entries: undefined }
  lookup = buildRecursiveLookup({ items: [{ ...row, weight: 99, value: 9999 }] })
  const result = show('item', row)
  expect(result.kind).toBe('generic')
  if (result.kind !== 'generic') throw new Error('Expected item details')
  expect(result.html).toContain('Weight')
  expect(result.html).toContain('3 lb')
  expect(result.html).toContain('2 gp')
  expect(result.html).not.toContain('99 lb')
})
