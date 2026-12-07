import { isInvocationRitualTranscriptionSlot } from '@/lib/5etools/selectedFeatureSpellIdentity'
import type { ManagedClassSpellDomain, ManagedClassSpellSlot } from '@/types/classCasting'
import type { ClassFeatureDisplay } from '../components/DetailsPanel'

export interface SpellGain {
  cantrips: number
  spells: number
  maxSpellLevel: number
  picksByDomain?: Partial<Record<ManagedClassSpellDomain, number>>
  canSwap: boolean
  hasClassLevelReplacement?: true
  canTranscribeRituals?: true
  hasTranscribedRituals?: true
  savantSpellbook?: { name: string; count: number; maxSpellLevel: number }
  spellbookSpecialty?: { name: string; count: number }
}

export const countSpellGainChoices = (gain: SpellGain) =>
  gain.cantrips +
  gain.spells +
  (gain.savantSpellbook?.count ?? 0) +
  (gain.spellbookSpecialty?.count ?? 0)

export function isEarnedSpellChoice(slot: ManagedClassSpellSlot) {
  return (
    slot[1] !== 'subclass-spell-replacement' &&
    slot[1] !== 'class-level-spell-replacement' &&
    !isInvocationRitualTranscriptionSlot(slot)
  )
}

export function classSpellPickerLabel(
  gain: SpellGain | undefined,
  hasEarnedChoice: boolean,
  replacementAction: 'choose' | 'review' | 'separate' = 'choose',
) {
  if (gain && countSpellGainChoices(gain) === 0) {
    if (gain.canTranscribeRituals || gain.hasTranscribedRituals) return 'Manage rituals'
    if (replacementAction !== 'separate' && (gain.canSwap || gain.hasClassLevelReplacement)) {
      return replacementAction === 'review' && gain.hasClassLevelReplacement
        ? 'Review spell replacement'
        : 'Choose replacement spell'
    }
  }
  return hasEarnedChoice ? 'Change spells' : 'Choose spells'
}

interface ComputeLevelDisplayDataParams {
  level: number
  subclassLevel: number | undefined
  subclassFeatureName: string | null
  asiLevels: number[]
  spellChoicesByLevel: Map<number, SpellGain>
  featuresByLevel: Map<number, ClassFeatureDisplay[]>
}

export function computeLevelDisplayData({
  level,
  subclassLevel,
  subclassFeatureName,
  asiLevels,
  spellChoicesByLevel,
  featuresByLevel,
}: ComputeLevelDisplayDataParams): {
  isSubclassLevel: boolean
  isASILevel: boolean
  spellGain: SpellGain | undefined
  passiveFeatures: ClassFeatureDisplay[]
  choiceCount: number
} {
  const isSubclassLevel = level === subclassLevel
  const isASILevel = asiLevels.includes(level)
  const earnedSpells = spellChoicesByLevel.get(level)
  const spellGain =
    earnedSpells &&
    (earnedSpells.canSwap ||
      earnedSpells.hasClassLevelReplacement ||
      earnedSpells.canTranscribeRituals ||
      earnedSpells.hasTranscribedRituals ||
      countSpellGainChoices(earnedSpells) > 0)
      ? earnedSpells
      : undefined

  const passiveFeatures = (featuresByLevel.get(level) ?? []).filter((feature) => {
    if (feature.redundantSubclassGain) return false
    if (isSubclassLevel && subclassFeatureName && feature.name === subclassFeatureName) {
      return false
    }
    if (isASILevel && feature.name === 'Ability Score Improvement') {
      return false
    }
    return true
  })

  const choiceCount = (isSubclassLevel ? 1 : 0) + (isASILevel ? 1 : 0) + (spellGain ? 1 : 0)

  return {
    isSubclassLevel,
    isASILevel,
    spellGain,
    passiveFeatures,
    choiceCount,
  }
}
