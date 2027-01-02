import { GameContent } from '@/components/editor/GameContent'
import { rulesPreviewCardClass } from '@/components/editor/RulesPreviewShell'
import { type PreviewSpell, SpellPreviewContent } from '@/components/editor/SpellPreviewContent'
import { useRawRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { getHomebrewSpellPreviewTiming } from '@/lib/5etools/homebrewPack'
import { asObject } from '@/lib/5etools/parsers/shared'
import { isSourcePage } from '@/lib/5etools/sourceCitation'
import { cn } from '@/lib/utils'
import { str } from './EditorFields'

const number = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

function getDraftPreviewSpell(row: Record<string, unknown>): PreviewSpell {
  const components = asObject(row.components)
  const material = asObject(components.m)
  const consume = material.consume === 'optional' ? 'optional' : material.consume === true
  return {
    name: str(row.name) || 'Untitled spell',
    source: str(row.source),
    level: number(row.level) ?? 0,
    school: str(row.school),
    page: isSourcePage(row.page) ? row.page : undefined,
    subschools: Array.isArray(row.subschools)
      ? row.subschools.filter((value): value is string => typeof value === 'string')
      : undefined,
    ...getHomebrewSpellPreviewTiming(row),
    components: {
      v: components.v === true,
      s: components.s === true,
      m:
        str(components.m) ||
        (components.m
          ? { text: str(material.text), cost: number(material.cost), consume }
          : undefined),
    },
    entries: Array.isArray(row.entries) ? row.entries : undefined,
    entriesHigherLevel: Array.isArray(row.entriesHigherLevel) ? row.entriesHigherLevel : undefined,
  }
}

export function DraftSpellPreview({ row }: { row: Record<string, unknown> }) {
  const recursiveLookup = useRawRecursiveLookup()
  return (
    <article className={cn(rulesPreviewCardClass, 'border-border')}>
      <SpellPreviewContent
        scrollable={false}
        renderEntry={(entry, className) => (
          <GameContent entry={entry} className={className} recursiveLookup={recursiveLookup} />
        )}
        spell={getDraftPreviewSpell(row)}
      />
    </article>
  )
}
