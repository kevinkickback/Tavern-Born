import { parseAdditionalSpellBlocks } from '@/lib/5etools/additionalSpells'
import { formatCoreFeatSpellFilter } from '@/lib/5etools/coreFeatSpellRules'
import type { AdditionalSpellBlock, AdditionalSpellItem } from '@/types/additionalSpells'

export interface FeatSpellScheduleRow {
  level: number
  source: 'known' | 'prepared' | 'innate'
  usage: string
  reference?: string
  filter?: string
  pool?: string[]
  count?: number
}
export function writeFeatSpellSchedule(
  rows: FeatSpellScheduleRow[],
  abilities: string[],
  name?: string,
  inherit = false,
): AdditionalSpellBlock {
  const block: AdditionalSpellBlock = {
    ability: inherit ? 'inherit' : { choose: abilities },
    ...(name && { name }),
  }
  for (const row of rows) {
    const item: AdditionalSpellItem = row.reference ?? {
      choose: row.pool ? { from: row.pool, count: row.count ?? 1 } : (row.filter ?? 'level=1'),
      count: row.count ?? 1,
    }
    const schedule = block[row.source] ?? {}
    block[row.source] = schedule
    const level = row.level ? String(row.level) : '_'
    const current = schedule[level]
    const group = !current ? {} : Array.isArray(current) ? { _: current } : current
    const [usage, limit] = row.usage.split(':')
    if (usage === 'direct' || usage === 'will' || usage === 'ritual') {
      const key = usage === 'direct' ? '_' : usage
      group[key] ??= []
      group[key].push(item)
    } else if (usage === 'daily' || usage === 'rest') {
      group[usage] ??= {}
      group[usage][limit] ??= []
      group[usage][limit].push(item)
    }
    schedule[level] = group
  }
  return block
}
export function readFeatSpellSchedule(block: AdditionalSpellBlock): FeatSpellScheduleRow[] {
  const [parsed] = parseAdditionalSpellBlocks([block], {
    includeGrantUsage: true,
    allowInheritedAbility: true,
    allowSchool: true,
    allowRitual: true,
    allowSpellAttack: true,
  })
  return [
    ...parsed.grants.map((grant) => ({
      level: grant.level,
      source: grant.source,
      usage: grant.usage ?? 'direct',
      reference:
        grant.spellName + (grant.isCantrip ? '#c' : grant.castLevel ? `#${grant.castLevel}` : ''),
    })),
    ...parsed.choices.map((choice) => ({
      level: choice.level,
      source: choice.source,
      usage: choice.usage,
      count: choice.count,
      ...(choice.pool
        ? {
            pool: choice.pool.map((reference) => (choice.isCantrip ? `${reference}#c` : reference)),
          }
        : choice.filter
          ? { filter: formatCoreFeatSpellFilter({ ...choice, filter: choice.filter }) }
          : {}),
    })),
  ]
}
