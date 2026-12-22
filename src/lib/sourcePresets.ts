export interface SourcePreset {
  id: 'recommended' | 'expanded' | 'expanded-playtest'
  label: string
  description: string
  abbreviations: string[]
  includePlaytest?: true
}

const RECOMMENDED_SOURCES = ['XGE', 'TCE', 'MPMM', 'ERLW', 'EGW', 'MOT', 'VRGR']
const EXPANDED_SOURCES = [...RECOMMENDED_SOURCES, 'GGR', 'SCC', 'EFA', 'FRHOF', 'WOW']

export const SOURCE_PRESETS: SourcePreset[] = [
  {
    id: 'recommended',
    label: 'Standard',
    description: 'Popular player options compatible with both 2014 and 2024 editions.',
    abbreviations: RECOMMENDED_SOURCES,
  },
  {
    id: 'expanded',
    label: 'Expanded',
    description: 'Standard sources plus more campaign settings supported by your ruleset.',
    abbreviations: EXPANDED_SOURCES,
  },
  {
    id: 'expanded-playtest',
    label: 'Expanded + Unearthed Arcana',
    description: 'Expanded sources plus playable Unearthed Arcana supported by your ruleset.',
    abbreviations: EXPANDED_SOURCES,
    includePlaytest: true,
  },
]

export const IMPLICIT_SOURCES = new Set(['PHB', 'XPHB'])

export function getImplicitSource(originSystem: '2014' | '2024'): string {
  return originSystem === '2024' ? 'XPHB' : 'PHB'
}
