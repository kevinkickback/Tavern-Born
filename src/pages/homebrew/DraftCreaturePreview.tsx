import { CreatureStatBlock } from '@/components/creature/CreatureStatBlock'
import { GameContent } from '@/components/editor/GameContent'
import { GenericRulesPreviewContent } from '@/components/editor/GenericRulesPreviewContent'
import { rulesPreviewCardClass } from '@/components/editor/RulesPreviewShell'
import { useRecursiveLookup } from '@/hooks/data/useRecursiveLookup'
import { parseCreatures } from '@/lib/5etools/parsers/basic'
import { formatSourcePage } from '@/lib/5etools/sourceCitation'
import { str } from './EditorFields'

export function DraftCreaturePreview({ row }: { row: Record<string, unknown> }) {
  const lookup = useRecursiveLookup()
  const name = str(row.name) || 'Untitled creature'
  const creature = parseCreatures({ monster: [{ ...row, name }] })[0]
  return (
    <article className={rulesPreviewCardClass}>
      <GenericRulesPreviewContent
        title={name}
        subtitle={['Creature', str(row.source), formatSourcePage(row.page)]
          .filter(Boolean)
          .join(' • ')}
        scrollable={false}
      >
        {creature && (
          <CreatureStatBlock
            creature={creature}
            compact
            renderRule={(entry, className) => (
              <GameContent entry={entry} className={className} recursiveLookup={lookup} />
            )}
          />
        )}
      </GenericRulesPreviewContent>
    </article>
  )
}
