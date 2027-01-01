import { useMemo } from 'react'
import { RulesPreviewButton } from '@/components/editor/RulesPreviewButton'
import { getSpellPreviewDescriptor } from '@/components/editor/rulesPreviewReferences'
import { formatSpellDisplayName } from '@/lib/calculations/spellUtils'
import type { RecursiveLookup } from '@/lib/renderer/recursiveTooltip'
import type { Spell5e } from '@/types/5etools'

interface SpellNameTooltipProps {
  name: string
  spell?: Spell5e
  recursiveLookup: RecursiveLookup
  sourceContext?: string
}

export function SpellNameTooltip({
  name,
  spell,
  recursiveLookup,
  sourceContext,
}: SpellNameTooltipProps) {
  const displayName = formatSpellDisplayName(name, spell?.name)
  const descriptor = useMemo(
    () => (spell ? getSpellPreviewDescriptor(spell, recursiveLookup, sourceContext) : null),
    [recursiveLookup, sourceContext, spell],
  )

  if (!descriptor) {
    return <span className="truncate text-sm">{displayName}</span>
  }

  return (
    <RulesPreviewButton
      descriptor={descriptor}
      className="max-w-full truncate bg-transparent p-0 text-left text-sm"
    >
      {displayName}
    </RulesPreviewButton>
  )
}
