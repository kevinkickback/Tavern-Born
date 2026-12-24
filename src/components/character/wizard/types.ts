import type { AbilityScoreMethod } from '@/lib/calculations/abilityScoreMethods'
import type {
  AbilityScores,
  OriginSystem,
  PortraitTransform,
  RaceAbilityDistributionIndex,
  RaceSize,
} from '@/types/character'

export type WizardStepId =
  | 'basics'
  | 'rules'
  | 'content'
  | 'race'
  | 'class'
  | 'background'
  | 'abilities'
  | 'review'

export interface WizardStep {
  id: WizardStepId
  label: string
  title: string
  section: string
  icon: React.ElementType
}

export interface CharacterWizardData {
  name: string
  age: number | null
  gender: string
  height: string
  weight: string
  eyes: string
  hair: string
  race: string
  raceSource: string
  subrace: string
  subraceSource: string
  raceSize?: RaceSize
  class: string
  classSource: string
  background: string
  backgroundSource: string
  originSystem: OriginSystem
  abilityScoreMethod: AbilityScoreMethod
  abilityScores: AbilityScores
  portrait: string
  portraitTransform: PortraitTransform
  allowedSources: string[]
  playtestSourceApprovals?: string[]
  raceAsiChoices: string[][]
  raceAsiBlockIndex: RaceAbilityDistributionIndex
  backgroundAsi?: { blockIndex: number; choices: string[] }
  variantRules: {
    optionalClassFeatures: boolean
    averageHitPoints: boolean
    anyRaceSubclasses: boolean
    preferNewerPrintings: boolean
    ignoreHeavyWeaponRequirements: boolean
    allowAbilityScoresAbove20: boolean
  }
}

export interface ValidationResult {
  valid: boolean
  error?: string
}

export interface StepProps {
  data: CharacterWizardData
  onChange: (updates: Partial<CharacterWizardData>) => void
}
