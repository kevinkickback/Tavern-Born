export type PreparationFilter = 'all' | 'prepared' | 'unprepared'
export type SpellFilterTag = 'ritual' | 'concentration'
export type SpellFilterComponent = 'v' | 's' | 'm'

export interface SpellFilters {
  preparation: PreparationFilter
  level: string
  school: string
  tags: readonly SpellFilterTag[]
  components: readonly SpellFilterComponent[]
}

export const ALL_SPELL_FILTERS: SpellFilters = {
  preparation: 'all',
  level: 'all',
  school: 'all',
  tags: [],
  components: [],
}

export function countSpellFilters(filters: SpellFilters) {
  return (
    Number(filters.preparation !== 'all') +
    Number(filters.level !== 'all') +
    Number(filters.school !== 'all') +
    Number(filters.tags.length > 0) +
    Number(filters.components.length > 0)
  )
}
