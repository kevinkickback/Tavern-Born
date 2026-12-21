import { renderEntriesToText } from '@/lib/entryText'
import type { Background5e } from '@/types/5etools'

type Characteristic = 'personalityTraits' | 'ideals' | 'bonds' | 'flaws'

const characteristicColumns = new Map<string, Characteristic>([
  ['personality trait', 'personalityTraits'],
  ['trait', 'personalityTraits'],
  ['ideal', 'ideals'],
  ['bond', 'bonds'],
  ['flaw', 'flaws'],
])

export function getBackgroundCharacteristics(
  background: Background5e | undefined,
): Partial<Record<Characteristic, string[]>> {
  const suggestions: Partial<Record<Characteristic, string[]>> = {}
  if (!background || background.edition === 'one') return suggestions

  const visit = (entries: unknown[]) => {
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue
      const node = entry as Record<string, unknown>
      if (Array.isArray(node.entries)) visit(node.entries)
      if (node.type !== 'table' || !Array.isArray(node.colLabels) || !Array.isArray(node.rows))
        continue

      const [dice, label] = node.colLabels
      if (typeof dice !== 'string' || !/^d\d+$/i.test(dice) || typeof label !== 'string') continue
      const field = characteristicColumns.get(label.trim().toLowerCase())
      if (!field) continue

      const choices = node.rows.flatMap((row: unknown) => {
        if (!Array.isArray(row) || typeof row[1] !== 'string') return []
        const text = renderEntriesToText([row[1]]).replace(/ +([.,;!?])/g, '$1')
        return text ? [text] : []
      })
      if (choices.length)
        suggestions[field] = [...new Set([...(suggestions[field] ?? []), ...choices])]
    }
  }

  visit(background.entries ?? [])
  return suggestions
}
