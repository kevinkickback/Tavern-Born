import type { CharacterCalculationContext } from '@/lib/calculations/characterCalculationContext'
import type { BuildChoice } from '@/lib/character/buildChoices'
import type { ClassChoiceCatalogs } from '@/lib/character/classChoiceOptions'
import type { Feat5e, Spell5e } from '@/types/5etools'

export type CharacterReadinessSeverity = 'blocking' | 'recommendation'

export type CharacterReadinessSection =
  | 'identity'
  | 'rules'
  | 'race'
  | 'class'
  | 'background'
  | 'ability-scores'
  | 'proficiencies'
  | 'feats'
  | 'spells'
  | 'equipment'
  | 'companions'
  | 'portrait'
  | 'sources'

export interface CharacterReadinessIssue {
  id: string
  severity: CharacterReadinessSeverity
  section: CharacterReadinessSection
  title: string
  explanation: string
  navigationTarget: string
}

export interface CharacterReadinessResult {
  status: 'ready' | 'incomplete'
  issues: CharacterReadinessIssue[]
  blockingIssues: CharacterReadinessIssue[]
  recommendations: CharacterReadinessIssue[]
  buildChoices?: readonly BuildChoice[]
}

export interface CharacterReadinessContext {
  includeBuildChoices?: boolean
  calculation?: CharacterCalculationContext | null
  classChoiceCatalogs?: ClassChoiceCatalogs
  featsByKey?: Readonly<Record<string, Feat5e>>
  spellsByKey?: Readonly<Record<string, Spell5e>>
}
